use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use base64::Engine;
use tauri::AppHandle;
use tokio::io::{AsyncReadExt, AsyncSeekExt};

use crate::common::util::primary_ip;
use crate::core::model::{ChatMessage, Peer, TransferEvent, UploadMeta};
use crate::core::state::{AppState, SendControl};
use crate::t;

use super::{
    auto_retry_delay, emit_progress, encode_header_value, response_error_suffix, transfer_error,
    AUTO_RETRY_ATTEMPTS, RECEIVER_PAUSED_MARKER,
};

enum ResumeState {
    Unknown,
    Complete,
    Offset(u64),
}

struct AttemptError {
    message: String,
    retryable: bool,
}

/// 重新入队的文件（含断线继续时 retry_count 仍为 0 的情况）需要先查询断点偏移
fn should_probe_offset(try_resume: bool, retry_count: u32) -> bool {
    try_resume || retry_count > 0
}

/// 查询接收端已保存的单文件断点长度；旧版本无此接口时返回 Unknown 并按全新上传重试
async fn query_resume_state(
    state: &Arc<AppState>,
    offset_url: &str,
    meta_b64: &str,
    meta_id: &str,
    size: u64,
) -> ResumeState {
    let response = state
        .transfer_client
        .post(offset_url)
        .timeout(Duration::from_secs(5))
        .header("x-lan-meta", meta_b64)
        .header("x-message-id", meta_id)
        .header("x-file-id", meta_id)
        .send()
        .await;
    let Ok(response) = response else {
        return ResumeState::Unknown;
    };
    if !response.status().is_success() {
        return ResumeState::Unknown;
    }
    let body = response.text().await.unwrap_or_default();
    let Ok(value) = serde_json::from_str::<serde_json::Value>(&body) else {
        return ResumeState::Unknown;
    };
    if value
        .get("complete")
        .and_then(|item| item.as_bool())
        .unwrap_or(false)
    {
        return ResumeState::Complete;
    }
    let received = value
        .get("received")
        .and_then(|item| item.as_u64())
        .unwrap_or(0)
        .min(size);
    if received == 0 {
        ResumeState::Unknown
    } else {
        ResumeState::Offset(received)
    }
}

pub(super) async fn single_upload(
    app: AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    path: &PathBuf,
    message: &ChatMessage,
    size: u64,
    control: Arc<SendControl>,
    try_resume: bool,
) -> Result<(), String> {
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
    let url = format!("http://{}:{}/api/upload", peer.ip, peer.port);
    let offset_url = format!("{url}/offset");

    // 重新入队（断线继续 / 手动重试 / 重启重试）先尝试续传；首次发送不发额外请求，避免大批量小文件多一次往返。
    let mut offset = if should_probe_offset(try_resume, message.retry_count) {
        match query_resume_state(state, &offset_url, &meta_b64, &meta.id, size).await {
            ResumeState::Complete => return Ok(()),
            ResumeState::Offset(received) => received,
            ResumeState::Unknown => 0,
        }
    } else {
        0
    };

    let mut last_error = String::new();
    for attempt in 0..AUTO_RETRY_ATTEMPTS {
        if attempt > 0 {
            if state.is_upload_cancelled(&message.id) {
                return Err(t!("common.receiverCancelled"));
            }
            if control.is_paused() {
                return Err(t!("common.transferInterrupted"));
            }
            tokio::time::sleep(auto_retry_delay(attempt - 1)).await;
            if state.is_upload_cancelled(&message.id) {
                return Err(t!("common.receiverCancelled"));
            }
            if control.is_paused() {
                return Err(t!("common.transferInterrupted"));
            }
            offset = match query_resume_state(state, &offset_url, &meta_b64, &meta.id, size).await {
                ResumeState::Complete => return Ok(()),
                ResumeState::Offset(received) => received,
                ResumeState::Unknown => 0,
            };
        }

        let mut file = match tokio::fs::File::open(path).await {
            Ok(file) => file,
            Err(err) => return Err(t!("backend.sender.openFileFailed", err = err)),
        };
        if offset > 0 {
            file.seek(std::io::SeekFrom::Start(offset))
                .await
                .map_err(|err| t!("backend.sender.seekResumeFailed", err = err))?;
        }
        let app_for_stream = app.clone();
        let message_for_stream = message.clone();
        let state_for_stream = state.clone();
        let control_for_stream = control.clone();
        let mut last_emit = offset;
        let stream = async_stream::stream! {
            let mut reader = file;
            let mut sent = offset;
            let mut buf = vec![0u8; 1024 * 1024];
            loop {
                control_for_stream.wait_if_paused().await;
                if state_for_stream.is_upload_cancelled(&message_for_stream.id) {
                    yield Err(std::io::Error::new(
                        std::io::ErrorKind::Interrupted,
                        t!("common.receiverCancelled"),
                    ));
                    break;
                }
                let left = size.saturating_sub(sent);
                if left == 0 {
                    break;
                }
                let to_read = (buf.len() as u64).min(left) as usize;
                match reader.read(&mut buf[..to_read]).await {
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

        let remaining = size.saturating_sub(offset);
        let mut request = state
            .transfer_client
            .post(&url)
            // 安卓服务端强制要求 Content-Length；续传时只发送剩余字节
            .header("content-length", remaining.to_string())
            .header("x-lan-meta", &meta_b64)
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
            .header(
                "x-batch-name",
                encode_header_value(meta.batch_name.as_deref().unwrap_or_default()),
            )
            .header("content-type", "application/octet-stream")
            .body(reqwest::Body::wrap_stream(stream));
        if offset > 0 {
            request = request.header("x-lan-offset", offset.to_string());
        }

        match request.send().await {
            Ok(response) => {
                let status = response.status();
                if status.is_success() {
                    return Ok(());
                }
                if status == reqwest::StatusCode::LOCKED {
                    // 接收端批次暂停：保留文件断点，等恢复后重新入队
                    return Err(RECEIVER_PAUSED_MARKER.to_string());
                }
                let body = response.text().await.unwrap_or_default();
                let retryable = status.is_server_error()
                    || status == reqwest::StatusCode::REQUEST_TIMEOUT
                    || status == reqwest::StatusCode::TOO_MANY_REQUESTS;
                let failure = AttemptError {
                    message: format!(
                        "{}{}",
                        t!("backend.sender.receiverFailedStatus", status = status),
                        response_error_suffix(&body)
                    ),
                    retryable,
                };
                last_error = failure.message;
                if !failure.retryable {
                    return Err(last_error);
                }
            }
            Err(err) => {
                // 连接失败交给上层做对端可达性判断并整体暂停；连接中途断开则自动续传
                let retryable = !err.is_connect() && !err.is_timeout();
                last_error = transfer_error("backend.sender.uploadInterrupted", err);
                if !retryable {
                    return Err(last_error);
                }
            }
        }
    }
    Err(last_error)
}

#[cfg(test)]
mod tests {
    use super::should_probe_offset;

    #[test]
    fn resumed_job_probes_offset_without_retry_count() {
        assert!(should_probe_offset(true, 0));
        assert!(should_probe_offset(false, 1));
        assert!(!should_probe_offset(false, 0));
    }
}
