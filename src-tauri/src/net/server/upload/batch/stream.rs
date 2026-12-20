use axum::body::{BodyDataStream, Bytes};
use futures_util::StreamExt;

/// 跳过已成功 / 已取消文件对应的 body 字节，保证后续文件偏移不错位
pub(super) async fn consume_body_bytes(
    stream: &mut BodyDataStream,
    carry: &mut Option<Bytes>,
    mut left: u64,
) -> Result<(), String> {
    if let Some(bytes) = carry.take() {
        let take = left.min(bytes.len() as u64) as usize;
        left -= take as u64;
        if take < bytes.len() {
            *carry = Some(bytes.slice(take..));
        }
    }
    while left > 0 {
        let Some(chunk) = stream.next().await else {
            return Err("body ended early".to_string());
        };
        let bytes = chunk.map_err(|err| err.to_string())?;
        let take = left.min(bytes.len() as u64) as usize;
        left -= take as u64;
        if take < bytes.len() {
            *carry = Some(bytes.slice(take..));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn consume_body_bytes_preserves_carry_and_boundaries() {
        let body = axum::body::Body::from_stream(futures_util::stream::iter(vec![
            Ok::<Bytes, std::io::Error>(Bytes::from_static(b"abcdef")),
            Ok(Bytes::from_static(b"ghij")),
            Ok(Bytes::from_static(b"klmn")),
        ]));
        let mut stream = body.into_data_stream();
        let mut carry = None;

        consume_body_bytes(&mut stream, &mut carry, 4)
            .await
            .unwrap();
        assert_eq!(carry.as_deref(), Some(&b"ef"[..]));

        consume_body_bytes(&mut stream, &mut carry, 5)
            .await
            .unwrap();
        assert_eq!(carry.as_deref(), Some(&b"j"[..]));

        consume_body_bytes(&mut stream, &mut carry, 5)
            .await
            .unwrap();
        assert!(carry.is_none());

        assert!(consume_body_bytes(&mut stream, &mut carry, 1).await.is_err());
    }
}
