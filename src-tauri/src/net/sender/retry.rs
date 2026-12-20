use std::path::PathBuf;
use std::sync::Arc;

use tauri::AppHandle;

use crate::core::model::{ChatMessage, Peer};
use crate::core::state::AppState;
use crate::net::uploader::{UploadJob, UploadLane};
use crate::t;

use super::emit::{emit_messages, enqueue_upload};

/// 手动重试整批文件：failed 文件重置重传机会并重传，paused 文件也一并恢复。
/// 用户主动重试视为给一次全新机会，因此把 retry_count 清零。
pub fn retry_failed_batch(
    app: &AppHandle,
    state: &Arc<AppState>,
    batch_id: &str,
) -> Vec<ChatMessage> {
    let targets: Vec<ChatMessage> = state
        .history
        .batch_messages(batch_id, "out")
        .into_iter()
        .filter(|message| {
            matches!(message.status.as_str(), "failed" | "abandoned" | "paused")
        })
        .map(|mut message| {
            // 手动重试给所有目标（含暂停文件）一次全新机会
            message.retry_count = 0;
            message
        })
        .collect();
    retry_targets(app, state, targets)
}

/// 重试轮次内重传失败文件：等其他文件全部结束后，逐个处理 failed 文件。
/// 每个文件最多一次机会：已用过则标记 abandoned；文件不存在标记 missing；
/// 否则重传并把 retry_count +1。返回本轮实际重启的文件，供批次收尾判断。
pub(crate) fn retry_failed_files(
    app: &AppHandle,
    state: &Arc<AppState>,
    batch_id: &str,
) -> Vec<ChatMessage> {
    let targets: Vec<ChatMessage> = state
        .history
        .batch_messages(batch_id, "out")
        .into_iter()
        .filter(|message| message.status == "failed")
        .collect();
    // 计入并检查重传机会：retry_count >= 1 的自动放弃，能传的 +1
    retry_targets(app, state, targets)
}

/// 处理一批重传目标：检查重传机会与源文件是否存在，能传的重新入队。
/// 机会用尽（retry_count >= 1）的标记 abandoned，能传的 retry_count +1。
/// 手动重试入口会先把 retry_count 清零，因此同样适用这套规则。
fn retry_targets(
    app: &AppHandle,
    state: &Arc<AppState>,
    targets: Vec<ChatMessage>,
) -> Vec<ChatMessage> {
    let mut changed: Vec<ChatMessage> = Vec::new();
    let mut uploading: Vec<(usize, PathBuf, u64)> = Vec::new();
    for mut message in targets {
        // 机会已用尽：直接放弃（手动重试已在入口清零 retry_count）
        if message.retry_count >= 1 {
            message.status = "abandoned".to_string();
            message.error_message = Some(t!("chat.sendFailed"));
            changed.push(message);
            continue;
        }
        let Some(path) = message.file_path.clone().map(PathBuf::from) else {
            // 没有源路径视为丢失
            message.status = "missing".to_string();
            message.error_message = Some(t!("status.status.fileInvalid"));
            changed.push(message);
            continue;
        };
        // 重传前先检查文件是否仍存在，丢失则标记 missing，不再尝试
        let size = match std::fs::metadata(&path) {
            Ok(meta) if meta.is_file() => meta.len(),
            _ => {
                message.status = "missing".to_string();
                message.error_message = Some(t!("status.status.fileInvalid"));
                changed.push(message);
                continue;
            }
        };
        let online = state
            .peers
            .lock()
            .unwrap()
            .get(&message.peer_id)
            .map(|peer| peer.port > 0)
            .unwrap_or(false);
        if !online {
            // 对端离线：保持 failed，不消耗重传机会；需用户再次手动重试
            continue;
        }
        message.file_size = Some(size);
        message.status = "sending".to_string();
        message.pause_reason = None;
        message.error_message = None;
        message.retry_count = message.retry_count.saturating_add(1);
        uploading.push((changed.len(), path, size));
        changed.push(message);
    }
    // 一次写回、分片下发，避免大批量重传逐条 upsert / emit
    let stored = state.history.upsert_many(changed);
    if !stored.is_empty() {
        emit_messages(app, &stored);
        if let Some(batch_id) = stored
            .first()
            .and_then(|message| message.batch_id.clone())
        {
            crate::core::events::notify_batch_summary(app, state, &batch_id);
        }
    }
    let mut restarted: Vec<ChatMessage> = Vec::new();
    for (index, path, size) in uploading {
        let Some(message) = stored.get(index).cloned() else {
            continue;
        };
        let peer = state.peers.lock().unwrap().get(&message.peer_id).cloned();
        if let Some(peer) = peer.filter(|item| item.port > 0) {
            match resume_send_file(app, state, &peer, path, message.clone(), size) {
                Ok(()) => restarted.push(message),
                Err(_) => {}
            }
        }
    }
    restarted
}

/// 为已落库的离线排队文件启动上传（上线补发时使用）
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
    // 断线 / 用户暂停遗留的控制句柄必须解除暂停；已结束的旧句柄换新，避免任务无法启动
    let control = match state.send_control(&message.id) {
        Some(existing) => {
            if existing.set_paused(false).is_ok() {
                existing
            } else {
                state.remove_send_control(&message.id);
                state.register_send_control(&message.id)
            }
        }
        None => state.register_send_control(&message.id),
    };
    let job = UploadJob::new(
        message.id.clone(),
        message.peer_id.clone(),
        message.batch_id.clone(),
        path,
        size,
        control,
        UploadLane::for_size(size),
    )
    .resuming();
    enqueue_upload(app, state, job, true);
    Ok(())
}
