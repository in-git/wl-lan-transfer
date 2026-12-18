use std::path::PathBuf;
use std::sync::Arc;

use base64::Engine;
use tauri::AppHandle;
use tokio::io::AsyncReadExt;

use crate::common::util::primary_ip;
use crate::core::model::{ChatMessage, Peer, TransferEvent, UploadMeta};
use crate::core::state::{AppState, SendControl};
use crate::t;

use super::{emit_progress, encode_header_value, transfer_error, upload_log};

pub(super) async fn single_upload(
    app: AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    path: &PathBuf,
    message: &ChatMessage,
    size: u64,
    control: Arc<SendControl>,
) -> Result<(), String> {
    let file = tokio::fs::File::open(path)
        .await
        .map_err(|err| t!("backend.sender.openFileFailed", err = err))?;

    let meta = UploadMeta {
        id: message.id.clone(),
        file_name: message.file_name.clone().unwrap_or_default(),
        size,
        from: state.self_id.clone(),
        from_name: state.nickname(),
        from_ip: primary_ip(),
        ts: message.ts,
        batch_id: message.batch_id.clone(),
        batch_name: message.batch_name.clone(),
        batch_total: message.batch_total,
        rel_path: message.rel_path.clone(),
    };
    let meta_json = serde_json::to_vec(&meta).map_err(|err| err.to_string())?;
    let meta_b64 = base64::engine::general_purpose::STANDARD.encode(meta_json);

    let app_for_stream = app.clone();
    let message_for_stream = message.clone();
    let state_for_stream = state.clone();
    let mut last_emit = 0u64;

    let stream = async_stream::stream! {
        let mut reader = file;
        // 1MiB 缓冲：tokio::fs::File 单次 read 上限约 2MiB，1MiB 能减少小 medium 文件的
        // 读取/拷贝次数，又不会让 4 个小文件槽位占用过多内存。
        let mut buf = vec![0u8; 1024 * 1024];
        let mut sent = 0u64;
        loop {
            control.wait_if_paused().await;
            if state_for_stream.is_upload_cancelled(&message_for_stream.id) {
                yield Err(std::io::Error::new(
                    std::io::ErrorKind::Interrupted,
                    t!("common.receiverCancelled"),
                ));
                break;
            }
            match reader.read(&mut buf).await {
                Ok(0) => break,
                Ok(n) => {
                    sent += n as u64;
                    // 只按 1MB 间隔发中间进度；小文件不发（完成事件紧跟其后，
                    // 上万小文件的批次否则每文件多一条无用事件）
                    if sent - last_emit >= 1024 * 1024 {
                        last_emit = sent;
                        emit_progress(
                            &app_for_stream,
                            &state_for_stream,
                            TransferEvent {
                                id: message_for_stream.id.clone(),
                                peer_id: message_for_stream.peer_id.clone(),
                                direction: "out".to_string(),
                                file_name: message_for_stream.file_name.clone().unwrap_or_default(),
                                size,
                                transferred: sent,
                                status: "sending".to_string(),
                            },
                        );
                    }
                    yield Ok::<bytes::Bytes, std::io::Error>(bytes::Bytes::copy_from_slice(&buf[..n]));
                }
                Err(err) => {
                    yield Err(err);
                    break;
                }
            }
        }
    };

    let url = format!("http://{}:{}/api/upload", peer.ip, peer.port);
    upload_log(
        &app,
        format!("single id={} size={} -> {}", message.id, size, url),
    );
    let resp = state
        .transfer_client
        .post(url)
        // Android 服务端强制要求 Content-Length，流式 body 默认使用 chunked 会返回 411。
        .header("content-length", size.to_string())
        .header("x-lan-meta", meta_b64)
        // Android 端不解析 x-lan-meta，补充它认识的明文头。
        .header("x-message-id", meta.id.as_str())
        .header("x-sender-code", meta.from.as_str())
        .header("x-sender-name", encode_header_value(&meta.from_name))
        .header("x-sender-platform", "windows")
        .header("x-file-name", encode_header_value(&meta.file_name))
        .header("x-file-size", meta.size.to_string())
        .header("x-mime-type", "application/octet-stream")
        // 明文批次头：安卓端不解析 x-lan-meta，整批撤回/批量控制需要 batchId
        .header("x-batch-id", meta.batch_id.as_deref().unwrap_or_default())
        .header("x-batch-name", encode_header_value(meta.batch_name.as_deref().unwrap_or_default()))
        .header("content-type", "application/octet-stream")
        .body(reqwest::Body::wrap_stream(stream))
        .send()
        .await
        .map_err(|err| transfer_error("backend.sender.uploadInterrupted", err))?;
    upload_log(
        &app,
        format!("single id={} resp={}", message.id, resp.status()),
    );

    let status = resp.status();
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        eprintln!(
            "[upload_single] receiver rejected: id={} name={:?} status={status} body={body}",
            message.id, message.file_name
        );
        return Err(t!("backend.sender.receiverFailedStatus", status = status));
    }
    Ok(())
}
