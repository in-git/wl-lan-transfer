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
    if state.history.is_bulk_user_paused(batch_id) {
        return Vec::new();
    }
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
    if state.history.is_bulk_user_paused(batch_id) {
        return Vec::new();
    }
    let targets: Vec<ChatMessage> = state
        .history
        .batch_messages(batch_id, "out")
        .into_iter()
        .filter(|message| message.status == "failed")
        .collect();
    // 计入并检查重传机会：retry_count >= 1 的自动放弃，能传的 +1
    retry_targets(app, state, targets)
}

/// 单个重传目标的判定结果：写回终态、离线跳过、或进入重传队列
enum RetryDecision {
    Settled(ChatMessage),
    Skipped,
    Upload {
        message: ChatMessage,
        path: PathBuf,
        size: u64,
    },
}

/// 判定单个失败文件是否还能重传：每个文件仅一次机会，机会用尽放弃、源文件失效标记 missing、
/// 对端离线保持原状态且不消耗机会
fn decide_retry_target(mut message: ChatMessage, peer_online: bool) -> RetryDecision {
    // 机会已用尽：直接放弃（手动重试已在入口清零 retry_count）
    if message.retry_count >= 1 {
        message.status = "abandoned".to_string();
        message.error_message = Some(t!("chat.sendFailed"));
        return RetryDecision::Settled(message);
    }
    let Some(path) = message.file_path.clone().map(PathBuf::from) else {
        // 没有源路径视为丢失
        message.status = "missing".to_string();
        message.error_message = Some(t!("status.status.fileInvalid"));
        return RetryDecision::Settled(message);
    };
    // 重传前先检查文件是否仍存在，丢失则标记 missing，不再尝试
    let size = match std::fs::metadata(&path) {
        Ok(meta) if meta.is_file() => meta.len(),
        _ => {
            message.status = "missing".to_string();
            message.error_message = Some(t!("status.status.fileInvalid"));
            return RetryDecision::Settled(message);
        }
    };
    if !peer_online {
        // 对端离线：保持 failed，不消耗重传机会；需用户再次手动重试
        return RetryDecision::Skipped;
    }
    message.file_size = Some(size);
    message.status = "sending".to_string();
    message.pause_reason = None;
    message.error_message = None;
    message.retry_count = message.retry_count.saturating_add(1);
    RetryDecision::Upload {
        message,
        path,
        size,
    }
}

/// 处理一批重传目标：检查重传机会与源文件是否存在，能传的重新入队。
/// 机会用尽（retry_count >= 1）的标记 abandoned，能传的 retry_count +1。
/// 手动重试入口会先把 retry_count 清零，因此同样适用这套规则。
fn retry_targets(
    app: &AppHandle,
    state: &Arc<AppState>,
    targets: Vec<ChatMessage>,
) -> Vec<ChatMessage> {
    if let Some(batch_id) = targets
        .iter()
        .find_map(|message| message.batch_id.as_deref())
    {
        if state.history.is_bulk_user_paused(batch_id) {
            return Vec::new();
        }
    }
    let mut changed: Vec<ChatMessage> = Vec::new();
    let mut uploading: Vec<(usize, PathBuf, u64)> = Vec::new();
    for message in targets {
        let online = state
            .peers
            .lock()
            .unwrap()
            .get(&message.peer_id)
            .map(|peer| peer.port > 0)
            .unwrap_or(false);
        match decide_retry_target(message, online) {
            RetryDecision::Settled(updated) => changed.push(updated),
            RetryDecision::Skipped => {}
            RetryDecision::Upload { message, path, size } => {
                uploading.push((changed.len(), path, size));
                changed.push(message);
            }
        }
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

#[cfg(test)]
mod tests {
    use super::*;

    fn message(id: &str, path: Option<PathBuf>, retry_count: u32) -> ChatMessage {
        ChatMessage {
            id: id.to_string(),
            peer_id: "peer-1".to_string(),
            peer_name: "peer".to_string(),
            direction: "out".to_string(),
            kind: "file".to_string(),
            text: None,
            file_name: Some(format!("{id}.txt")),
            file_size: Some(10),
            file_path: path.map(|path| path.to_string_lossy().to_string()),
            status: "failed".to_string(),
            ts: 1,
            seq: 0,
            sender_ts: 1,
            error_message: Some("failed".to_string()),
            favorited: false,
            rich: false,
            transferred: 0,
            duration_ms: 0,
            batch_id: Some("batch-1".to_string()),
            batch_name: None,
            batch_total: Some(3),
            rel_path: None,
            pause_reason: None,
            retry_count,
        }
    }

    fn temp_file(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "lan-transfer-retry-{}-{}.txt",
            std::process::id(),
            name
        ));
        std::fs::write(&path, b"0123456789").unwrap();
        path
    }

    #[test]
    fn retry_target_gets_only_one_attempt() {
        let path = temp_file("one-attempt");
        let existing = message("f1", Some(path.clone()), 0);
        match decide_retry_target(existing, true) {
            RetryDecision::Upload {
                message, size, ..
            } => {
                assert_eq!(message.status, "sending");
                assert_eq!(message.retry_count, 1);
                assert_eq!(size, 10);
            }
            _ => panic!("first retry should schedule upload"),
        }
        let exhausted = message("f2", Some(path.clone()), 1);
        match decide_retry_target(exhausted, true) {
            RetryDecision::Settled(message) => {
                assert_eq!(message.status, "abandoned");
                assert_eq!(message.retry_count, 1);
            }
            _ => panic!("retry_count >= 1 must be abandoned"),
        }
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn retry_target_marks_missing_and_skips_offline_without_consuming_attempt() {
        let missing_path = std::env::temp_dir().join(format!(
            "lan-transfer-retry-missing-{}.txt",
            std::process::id()
        ));
        let _ = std::fs::remove_file(&missing_path);
        match decide_retry_target(message("f1", Some(missing_path), 0), true) {
            RetryDecision::Settled(message) => assert_eq!(message.status, "missing"),
            _ => panic!("missing source file must be marked missing"),
        }
        match decide_retry_target(message("f2", None, 0), true) {
            RetryDecision::Settled(message) => assert_eq!(message.status, "missing"),
            _ => panic!("missing path must be marked missing"),
        }

        let path = temp_file("offline");
        match decide_retry_target(message("f3", Some(path.clone()), 0), false) {
            RetryDecision::Skipped => {}
            _ => panic!("offline peer must skip without consuming attempt"),
        }
        let _ = std::fs::remove_file(path);
    }
}
