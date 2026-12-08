use std::path::PathBuf;
use std::sync::Arc;

use base64::Engine;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncSeekExt};

use crate::core::model::{ChatMessage, IncomingText, Peer, TransferEvent, UploadMeta};
use crate::core::state::{AppState, SendControl};
use crate::t;
use crate::common::util::{now_ms, primary_ip};

/// 发送文本消息
pub async fn send_text(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    text: String,
    rich: bool,
) -> Result<ChatMessage, String> {
    if peer.port == 0 {
        return Err(t!("common.peerPortPending"));
    }

    let ts = now_ms();
    let message = ChatMessage {
        id: uuid::Uuid::new_v4().to_string(),
        peer_id: peer.id.clone(),
        peer_name: peer.nickname.clone(),
        direction: "out".to_string(),
        kind: "text".to_string(),
        text: Some(text.clone()),
        file_name: None,
        file_size: None,
        file_path: None,
        status: "done".to_string(),
        ts,
        seq: 0,
        sender_ts: ts,
        error_message: None,
        favorited: false,
        rich,
    };

    deliver_text(app, state, peer, message, text, false).await
}

/// 对方离线时把文本消息写入待发队列，等其上线后自动补发
pub fn queue_text(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer_id: &str,
    text: String,
    rich: bool,
) -> Result<ChatMessage, String> {
    let ts = now_ms();
    let message = ChatMessage {
        id: uuid::Uuid::new_v4().to_string(),
        peer_id: peer_id.to_string(),
        peer_name: state
            .history
            .peer_name(peer_id)
            .unwrap_or_else(|| peer_id.to_string()),
        direction: "out".to_string(),
        kind: "text".to_string(),
        text: Some(text),
        file_name: None,
        file_size: None,
        file_path: None,
        status: "pending".to_string(),
        ts,
        seq: 0,
        sender_ts: ts,
        error_message: None,
        favorited: false,
        rich,
    };

    let stored = state.history.upsert(message);
    let _ = app.emit("chat-message", &stored);
    Ok(stored)
}

/// 对方重新上线后，按写入顺序补发待发消息
pub async fn flush_pending(app: &AppHandle, state: &Arc<AppState>, peer: &Peer) {
    if !state.history.has_pending(&peer.id) || !state.try_begin_flush(&peer.id) {
        return;
    }
    for mut message in state.history.pending_texts(&peer.id) {
        let text = message.text.clone().unwrap_or_default();
        message.status = "sending".to_string();
        let stored = state.history.upsert(message.clone());
        let _ = app.emit("chat-message", &stored);
        if deliver_text(app, state, peer, message, text, true).await.is_err() {
            // 网络原因失败时恢复为待发，等下一次上线广播再试
            break;
        }
    }
    state.end_flush(&peer.id);
}

/// 实际投递一条文本消息，requeue_on_error 为 true 时网络失败会退回待发队列
async fn deliver_text(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    mut message: ChatMessage,
    text: String,
    requeue_on_error: bool,
) -> Result<ChatMessage, String> {
    let payload = IncomingText {
        id: message.id.clone(),
        from: state.self_id.clone(),
        from_name: state.nickname(),
        from_ip: primary_ip(),
        text,
        ts: message.ts,
        rich: message.rich,
    };

    let url = format!("http://{}:{}/api/message", peer.ip, peer.port);
    match state.client.post(url).json(&payload).send().await {
        Ok(resp) if resp.status().is_success() => {
            message.status = "done".to_string();
            message.error_message = None;
            let stored = state.history.upsert(message);
            let _ = app.emit("chat-message", &stored);
            Ok(stored)
        }
        Ok(resp) => {
            let failed = mark_failed(&message);
            let stored = state.history.upsert(failed);
            let _ = app.emit("chat-message", &stored);
            Err(t!("backend.sender.sendFailedStatus", status = resp.status()))
        }
        Err(err) => {
            let error = t!("backend.commands.peerUnreachableDetail", err = err);
            let next = if requeue_on_error {
                let mut pending = message.clone();
                pending.status = "pending".to_string();
                pending.error_message = Some(error.clone());
                pending
            } else {
                mark_failed(&message)
            };
            let stored = state.history.upsert(next);
            let _ = app.emit("chat-message", &stored);
            Err(error)
        }
    }
}

/// 创建一条发送中的文件消息，并在后台开始上传
pub fn start_send_file(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    path: PathBuf,
) -> Result<ChatMessage, String> {
    start_send_file_inner(app, state, peer, path, false)
}

/// 创建一条「文件已存在」待确认的文件消息，上传暂停，等待用户选择重传或取消
pub fn start_send_file_held(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    path: PathBuf,
) -> Result<ChatMessage, String> {
    start_send_file_inner(app, state, peer, path, true)
}

fn start_send_file_inner(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    path: PathBuf,
    hold: bool,
) -> Result<ChatMessage, String> {
    if peer.port == 0 {
        return Err(t!("common.peerPortPending"));
    }
    let meta = std::fs::metadata(&path)
        .map_err(|err| t!("backend.sender.readFileFailed", err = err))?;
    if !meta.is_file() {
        return Err(t!("backend.sender.filesOnly"));
    }
    let size = meta.len();
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or(&t!("common.unnamedFile"))
        .to_string();
    let status = if hold { "confirm" } else { "sending" };

    let ts = now_ms();
    let message = ChatMessage {
        id: uuid::Uuid::new_v4().to_string(),
        peer_id: peer.id.clone(),
        peer_name: peer.nickname.clone(),
        direction: "out".to_string(),
        kind: "file".to_string(),
        text: None,
        file_name: Some(file_name),
        file_size: Some(size),
        file_path: Some(path.to_string_lossy().to_string()),
        status: status.to_string(),
        ts,
        seq: 0,
        sender_ts: ts,
        error_message: None,
        favorited: false,
        rich: false,
    };

    state.clear_upload_cancel(&message.id);
    let stored = state.history.upsert(message.clone());
    let _ = app.emit("chat-message", &stored);
    emit_transfer(app, &stored, size, 0, status);

    let control = state.register_send_control(&stored.id);
    if hold {
        let _ = control.set_paused(true);
    }

    let app = app.clone();
    let state = state.clone();
    let peer = peer.clone();
    let message_for_task = stored.clone();
    tauri::async_runtime::spawn(async move {
        run_upload(app, state, peer, path, message_for_task, size, control).await;
    });

    Ok(stored)
}

/// 重新发起一条处于 confirm 状态的文件上传。
/// 用于应用重启等场景：内存中的上传任务已丢失，但历史里仍保留待确认消息，
/// 用户点击「重传」时需要从磁盘重新开始上传。
pub fn resume_send_file(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    path: PathBuf,
    message: ChatMessage,
    size: u64,
) -> Result<(), String> {
    if peer.port == 0 {
        return Err(t!("common.peerPortPending"));
    }
    state.clear_upload_cancel(&message.id);
    let control = state.register_send_control(&message.id);
    let app = app.clone();
    let state = state.clone();
    let peer = peer.clone();
    tauri::async_runtime::spawn(async move {
        run_upload(app, state, peer, path, message, size, control).await;
    });
    Ok(())
}

/// 检测对方接收目录是否已存在同名文件；接口不支持或请求失败时视为不存在
pub async fn peer_has_file(state: &Arc<AppState>, peer: &Peer, file_name: &str) -> bool {
    if peer.port == 0 || file_name.is_empty() {
        return false;
    }
    let url = format!("http://{}:{}/api/upload/check", peer.ip, peer.port);
    let response = state
        .client
        .post(url)
        .timeout(std::time::Duration::from_secs(3))
        .json(&crate::core::model::UploadCheckRequest {
            file_name: file_name.to_string(),
        })
        .send()
        .await;
    let Ok(response) = response else {
        return false;
    };
    if !response.status().is_success() {
        return false;
    }
    match response.json::<serde_json::Value>().await {
        Ok(body) => body.get("exists").and_then(|value| value.as_bool()).unwrap_or(false),
        Err(_) => false,
    }
}

async fn run_upload(
    app: AppHandle,
    state: Arc<AppState>,
    peer: Peer,
    path: PathBuf,
    mut message: ChatMessage,
    size: u64,
    control: Arc<SendControl>,
) {
    let result = upload(
        app.clone(),
        &state,
        &peer,
        &path,
        &message,
        size,
        control.clone(),
    )
    .await;
    control.finish();
    state.remove_send_control(&message.id);
    match result {
        Ok(()) => {
            message.status = "done".to_string();
            let stored = state.history.upsert(message.clone());
            let _ = app.emit("chat-message", &stored);
            emit_transfer(&app, &stored, size, size, "done");
        }
        Err(err) => {
            // 用户主动取消：卡片已删除，不再写回状态
            if state.is_upload_cancelled(&message.id) {
                state.clear_upload_cancel(&message.id);
                return;
            }
            message.status = "failed".to_string();
            let stored = state.history.upsert(message.clone());
            let _ = app.emit("chat-message", &stored);
            // 失败时保留已传进度，不用 0 覆盖；状态由 chat-message 切到失败态
            let _ = app.emit(
                "notice",
                t!("backend.sender.sendFailedNamed", name = stored.file_name.clone().unwrap_or_default(), err = err),
            );
        }
    }
}

/// 100MB 以下直接整体上传，超过则分片上传
const SINGLE_UPLOAD_LIMIT: u64 = 100 * 1024 * 1024;
const CHUNK_SIZE: usize = 8 * 1024 * 1024;

fn encode_header_value(value: &str) -> String {
    urlencoding::encode(value).into_owned()
}

fn transfer_error(key: &str, err: reqwest::Error) -> String {
    let mut message = format!("{}: {err}", crate::common::i18n::tr(key));
    let mut source = std::error::Error::source(&err);
    while let Some(cause) = source {
        message.push_str(&format!(": {cause}"));
        source = cause.source();
    }
    message
}

async fn upload(
    app: AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    path: &PathBuf,
    message: &ChatMessage,
    size: u64,
    control: Arc<SendControl>,
) -> Result<(), String> {
    control.wait_if_paused().await;
    if state.is_upload_cancelled(&message.id) {
        return Err(t!("common.receiverCancelled"));
    }
    if size >= SINGLE_UPLOAD_LIMIT {
        chunked_upload(app, state, peer, path, message, size, control).await
    } else {
        single_upload(app, state, peer, path, message, size, control).await
    }
}

async fn single_upload(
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
    };
    let meta_json = serde_json::to_vec(&meta).map_err(|err| err.to_string())?;
    let meta_b64 = base64::engine::general_purpose::STANDARD.encode(meta_json);

    let app_for_stream = app.clone();
    let message_for_stream = message.clone();
    let state_for_stream = state.clone();
    let mut last_emit = 0u64;

    let stream = async_stream::stream! {
        let mut reader = file;
        let mut buf = vec![0u8; 128 * 1024];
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
                    if sent - last_emit >= 1024 * 1024 || sent >= size {
                        last_emit = sent;
                        let _ = app_for_stream.emit(
                            "transfer",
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
    let resp = state
        .client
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
        .header("content-type", "application/octet-stream")
        .body(reqwest::Body::wrap_stream(stream))
        .send()
        .await
        .map_err(|err| transfer_error("backend.sender.uploadInterrupted", err))?;

    if !resp.status().is_success() {
        return Err(t!("backend.sender.receiverFailedStatus", status = resp.status()));
    }
    Ok(())
}

async fn chunked_upload(
    app: AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    path: &PathBuf,
    message: &ChatMessage,
    size: u64,
    control: Arc<SendControl>,
) -> Result<(), String> {
    let base = format!("http://{}:{}/api/upload", peer.ip, peer.port);
    let meta = UploadMeta {
        id: message.id.clone(),
        file_name: message.file_name.clone().unwrap_or_default(),
        size,
        from: state.self_id.clone(),
        from_name: state.nickname(),
        from_ip: primary_ip(),
        ts: message.ts,
    };

    let init = state
        .client
        .post(format!("{base}/init"))
        .json(&meta)
        .send()
        .await
        .map_err(|err| t!("backend.sender.initChunkUploadFailed", err = err))?;
    if !init.status().is_success() {
        return Err(t!("backend.sender.receiverRejectedStatus", status = init.status()));
    }

    let init_body = init
        .json::<serde_json::Value>()
        .await
        .map_err(|err| t!("backend.sender.parseResumeFailed", err = err))?;
    let received = init_body
        .get("received")
        .and_then(|value| value.as_u64())
        .unwrap_or(0)
        .min(size);
    let mut index = init_body
        .get("expectedIndex")
        .and_then(|value| value.as_u64())
        .and_then(|value| u32::try_from(value).ok())
        .unwrap_or_else(|| (received / CHUNK_SIZE as u64) as u32);

    let mut file = tokio::fs::File::open(path)
        .await
        .map_err(|err| t!("backend.sender.openFileFailed", err = err))?;
    if received > 0 {
        file.seek(std::io::SeekFrom::Start(received))
            .await
            .map_err(|err| t!("backend.sender.seekResumeFailed", err = err))?;
        let _ = app.emit(
            "transfer",
            TransferEvent {
                id: message.id.clone(),
                peer_id: message.peer_id.clone(),
                direction: "out".to_string(),
                file_name: message.file_name.clone().unwrap_or_default(),
                size,
                transferred: received,
                status: "sending".to_string(),
            },
        );
    }

    let total_chunks = size.div_ceil(CHUNK_SIZE as u64).to_string();
    let encoded_file_name = encode_header_value(&meta.file_name);
    let encoded_sender_name = encode_header_value(&meta.from_name);

    let result: Result<(), String> = async {
        let mut reader = file;
        let mut buf = vec![0u8; CHUNK_SIZE];
        let mut sent: u64 = received;

        loop {
            control.wait_if_paused().await;
            if state.is_upload_cancelled(&message.id) {
                return Err(t!("common.receiverCancelled"));
            }
            // tokio::fs::File 单次 read 最多返回 2MB，必须填满一个 8MB 分片再发送，
            // 否则实际分片数与 x-total-chunks 不一致，安卓端会提前合并出损坏文件。
            let mut filled = 0usize;
            while filled < CHUNK_SIZE {
                control.wait_if_paused().await;
                if state.is_upload_cancelled(&message.id) {
                    return Err(t!("common.receiverCancelled"));
                }
                let read = reader
                    .read(&mut buf[filled..])
                    .await
                    .map_err(|err| t!("backend.sender.readFileChunkFailed", err = err))?;
                if read == 0 {
                    break;
                }
                filled += read;
            }
            if filled == 0 {
                break;
            }
            control.wait_if_paused().await;
            if state.is_upload_cancelled(&message.id) {
                return Err(t!("common.receiverCancelled"));
            }
            let chunk = bytes::Bytes::copy_from_slice(&buf[..filled]);
            let resp = state
                .client
                .post(format!("{base}/chunk"))
                .header("content-length", filled.to_string())
                .header("x-lan-upload-id", &message.id)
                .header("x-lan-chunk-index", index.to_string())
                .header("x-file-id", &message.id)
                .header("x-file-name", &encoded_file_name)
                .header("x-total-size", meta.size.to_string())
                .header("x-chunk-index", index.to_string())
                .header("x-total-chunks", total_chunks.as_str())
                .header("x-message-id", meta.id.as_str())
                .header("x-sender-code", meta.from.as_str())
                .header("x-sender-name", &encoded_sender_name)
                .header("x-sender-platform", "windows")
                .header("content-type", "application/octet-stream")
                .body(chunk)
                .send()
                .await
                .map_err(|err| transfer_error("backend.sender.chunkUploadInterrupted", err))?;
            if !resp.status().is_success() {
                return Err(t!("backend.sender.chunkUploadFailedStatus", status = resp.status()));
            }
            index += 1;
            sent += filled as u64;
            let _ = app.emit(
                "transfer",
                TransferEvent {
                    id: message.id.clone(),
                    peer_id: message.peer_id.clone(),
                    direction: "out".to_string(),
                    file_name: message.file_name.clone().unwrap_or_default(),
                    size,
                    transferred: sent,
                    status: "sending".to_string(),
                },
            );
        }

        control.wait_if_paused().await;
        if state.is_upload_cancelled(&message.id) {
            return Err(t!("common.receiverCancelled"));
        }
        let complete = state
            .client
            .post(format!("{base}/complete"))
            .header("x-lan-upload-id", &message.id)
            .send()
            .await
            .map_err(|err| t!("backend.sender.finishUploadFailed", err = err))?;
        if !complete.status().is_success() {
            return Err(t!("backend.sender.receiverConfirmFailed", status = complete.status()));
        }
        Ok(())
    }
    .await;

    if result.is_err() && !state.is_upload_cancelled(&message.id) {
        // 网络中断时保留接收方已落盘分片；只有用户显式取消才清理。
        let _ = state
            .client
            .post(format!("{base}/abort"))
            .header("x-lan-upload-id", &message.id)
            .header("x-lan-reason", "interrupted")
            .send()
            .await;
    }

    result
}

fn mark_failed(message: &ChatMessage) -> ChatMessage {
    let mut failed = message.clone();
    failed.status = "failed".to_string();
    failed
}

fn emit_transfer(
    app: &AppHandle,
    message: &ChatMessage,
    size: u64,
    transferred: u64,
    status: &str,
) {
    let _ = app.emit(
        "transfer",
        TransferEvent {
            id: message.id.clone(),
            peer_id: message.peer_id.clone(),
            direction: message.direction.clone(),
            file_name: message.file_name.clone().unwrap_or_default(),
            size,
            transferred,
            status: status.to_string(),
        },
    );
}

#[cfg(test)]
mod tests {
    use super::encode_header_value;
    use reqwest::header::HeaderValue;

    #[test]
    fn header_values_support_android_and_unicode_names() {
        let values = [
            "output-metadata.json",
            "中文 文件+%.json",
            "手机 昵称",
            "PC+%",
        ];

        for value in values {
            let encoded = encode_header_value(value);
            HeaderValue::from_bytes(encoded.as_bytes()).expect("编码后的 Header 必须合法");
            assert_eq!(urlencoding::decode(&encoded).expect("UTF-8 解码"), value);
        }
        assert_eq!(encode_header_value("a b+%"), "a%20b%2B%25");
    }
}
