use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, Emitter};

use crate::core::model::{ChatMessage, Peer};
use crate::core::state::AppState;
use crate::t;

use super::emit::{emit_messages, is_bulk_message};
use super::prepare::{build_file_messages, valid_sources_with_sizes};
use super::retry::resume_send_file;
use super::text::deliver_text;

/// 对方离线时把文件写入待发队列，等其上线后自动上传
pub fn queue_files(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer_id: &str,
    sources: Vec<(PathBuf, Option<String>)>,
) -> Result<Vec<ChatMessage>, String> {
    // 同一批离线排队文件共享批次 ID，上线补发时接收端只提醒一次
    let sources = valid_sources_with_sizes(sources, None);
    let peer_name = state
        .history
        .peer_name(peer_id)
        .unwrap_or_else(|| peer_id.to_string());
    let queued = build_file_messages(peer_id, &peer_name, &sources, None, "pending", &|| false)
        .unwrap_or_default();
    // 一次性写入内存并标脏，避免逐条重写整份历史；分片事件下发（bulk 只发占位消息）
    let messages = state.history.upsert_many_owned(queued);
    if !messages.is_empty() {
        emit_messages(app, &messages);
    }
    Ok(messages)
}

/// 对方重新上线后，按写入顺序补发待发消息与离线排队的文件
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
    flush_pending_files(app, state, peer).await;
    state.end_flush(&peer.id);
}

/// 补发离线期间排队的文件：批量写回、分片下发后逐个恢复上传
async fn flush_pending_files(app: &AppHandle, state: &Arc<AppState>, peer: &Peer) {
    if peer.port == 0 {
        // HTTP 端口未就绪，保持待发，等下一次上线广播再试
        return;
    }
    let app = app.clone();
    let state = state.clone();
    let peer = peer.clone();
    // 逐个文件 stat 源文件并写回：放到阻塞线程，避免占用异步 worker
    let _ = tauri::async_runtime::spawn_blocking(move || {
        let mut changed = Vec::new();
        let mut uploading: Vec<(usize, PathBuf, u64)> = Vec::new();
        for mut message in state.history.pending_files(&peer.id) {
            let Some(path) = message.file_path.clone().map(PathBuf::from) else {
                continue;
            };
            let size = match std::fs::metadata(&path) {
                Ok(meta) if meta.is_file() => meta.len(),
                _ => {
                    // 排队期间源文件被移动或删除：置为失败并提示
                    message.status = "failed".to_string();
                    message.error_message = Some(t!("backend.commands.fileGone"));
                    changed.push(message);
                    continue;
                }
            };
            message.file_size = Some(size);
            message.status = "sending".to_string();
            uploading.push((changed.len(), path, size));
            changed.push(message);
        }
        let stored = state.history.upsert_many(changed);
        if !stored.is_empty() {
            emit_messages(&app, &stored);
            if let Some(batch_id) = stored
                .iter()
                .find(|message| is_bulk_message(message))
                .and_then(|message| message.batch_id.clone())
            {
                crate::core::events::notify_batch_summary(&app, &state, &batch_id);
            }
        }
        for (index, path, size) in uploading {
            let Some(message) = stored.get(index).cloned() else {
                continue;
            };
            let _ = resume_send_file(&app, &state, &peer, path, message, size);
        }
    })
    .await;
}
