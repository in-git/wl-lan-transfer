use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tauri::{AppHandle, Emitter};

use crate::core::model::{BatchRetryingEvent, ChatMessage};
use crate::core::state::AppState;
use crate::net::sender;

use super::common::send_batch_control;

/// 批次收尾检查防抖：最后几个文件的完成事件可能挨得很近
const RETRY_ROUND_CHECK_DELAY_MS: u64 = 600;

#[derive(Default)]
struct BatchRetryTracker {
    /// 用户已发起重试轮次、等待收尾检查的批次
    pending: HashSet<String>,
    /// 已排定收尾检查的批次
    scheduled: HashSet<String>,
    /// 已通知处于重传中的批次
    retrying: HashSet<String>,
    /// 批次对应的设备，重传状态变化时通知对端
    peers: HashMap<String, String>,
}

static BATCH_RETRY: Mutex<Option<BatchRetryTracker>> = Mutex::new(None);

fn with_batch_retry<R>(action: impl FnOnce(&mut BatchRetryTracker) -> R) -> R {
    let mut guard = BATCH_RETRY.lock().unwrap();
    action(guard.get_or_insert_with(BatchRetryTracker::default))
}

/// 通知对端批次的重传状态
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct BatchRetryingPayload {
    batch_id: String,
    retrying: bool,
    from: String,
}

/// 批次内文件上传完成：若该批处于重试轮次，继续安排收尾检查
pub(crate) fn note_batch_file_settled(app: &AppHandle, state: &Arc<AppState>, batch_id: &str) {
    let pending = with_batch_retry(|tracker| tracker.pending.contains(batch_id));
    if pending {
        schedule_batch_retry_check(app, state, batch_id);
    }
}

/// 批次内文件上传失败：只在用户已发起的重传轮次内继续安排收尾检查；
/// 普通失败仅保留状态，不再自动重传。用户点“重试失败文件”时由 begin_batch_retry 开启轮次。
pub(crate) fn note_batch_file_failed(
    app: &AppHandle,
    state: &Arc<AppState>,
    message: &ChatMessage,
) {
    let Some(batch_id) = message.batch_id.clone() else {
        return;
    };
    let in_retry = with_batch_retry(|tracker| tracker.pending.contains(&batch_id));
    if in_retry {
        schedule_batch_retry_check(app, state, &batch_id);
    }
}

/// 手动重试整批失败文件：同样让两端卡片保持到本轮重传结束
pub(crate) fn begin_batch_retry(app: &AppHandle, state: &Arc<AppState>, batch_id: &str) {
    let peer_id = state
        .history
        .batch_messages(batch_id, "out")
        .first()
        .map(|message| message.peer_id.clone());
    with_batch_retry(|tracker| {
        tracker.pending.insert(batch_id.to_string());
        if let Some(peer_id) = peer_id {
            tracker.peers.insert(batch_id.to_string(), peer_id);
        }
    });
    mark_batch_retrying(app, state, batch_id, true);
    schedule_batch_retry_check(app, state, batch_id);
}

/// 取消 / 删除批次时清理自动重传状态，避免残留标记卡住接收端
pub(crate) fn clear_batch_retry(app: &AppHandle, state: &Arc<AppState>, batch_id: &str) {
    finish_batch_retry(app, state, batch_id);
}

fn schedule_batch_retry_check(app: &AppHandle, state: &Arc<AppState>, batch_id: &str) {
    let inserted = with_batch_retry(|tracker| tracker.scheduled.insert(batch_id.to_string()));
    if !inserted {
        return;
    }
    let app = app.clone();
    let state = state.clone();
    let batch_id = batch_id.to_string();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(RETRY_ROUND_CHECK_DELAY_MS)).await;
        with_batch_retry(|tracker| {
            tracker.scheduled.remove(&batch_id);
        });
        let check_app = app.clone();
        let check_state = state.clone();
        let check_batch = batch_id.clone();
        // 扫描整批 + 逐个 stat 源文件，放阻塞线程避免占用异步 worker
        let _ = tauri::async_runtime::spawn_blocking(move || {
            check_batch_retry(&check_app, &check_state, &check_batch);
        })
        .await;
    });
}

/// 重试轮次内、本批没有在途 / 暂停文件后检查失败文件：逐个重传，每个文件最多一次机会。
/// 文件丢失标记 missing，机会用尽仍失败标记 abandoned。
fn check_batch_retry(app: &AppHandle, state: &Arc<AppState>, batch_id: &str) {
    // 批次可能已被取消失效：迟到的检查任务不能再把文件拉起来
    let pending = with_batch_retry(|tracker| tracker.pending.contains(batch_id));
    if !pending {
        return;
    }
    // 批次暂停中：暂缓重试轮次，不把失败文件升级为 abandoned；继续后重新调度收尾检查
    if state.history.is_bulk_user_paused(batch_id) {
        return;
    }
    let messages = state.history.batch_messages(batch_id, "out");
    // 等其他文件全部结束（含暂停）再重传，避免与在途任务争抢槽位
    if messages.iter().any(|message| {
        matches!(message.status.as_str(), "sending" | "pending" | "paused")
    }) {
        // 后续完成 / 恢复事件会再次触发检查
        return;
    }
    // 逐个处理失败文件：记录丢失、放弃或重新入队，返回本轮实际重启的数量
    let restarted = sender::retry_failed_files(app, state, batch_id);
    if restarted.is_empty() {
        finish_batch_retry(app, state, batch_id);
    }
    // 有重启则保持 pending：这些文件结束后会再次触发检查
}

fn finish_batch_retry(app: &AppHandle, state: &Arc<AppState>, batch_id: &str) {
    let (was_retrying, peer_id) = with_batch_retry(|tracker| {
        tracker.pending.remove(batch_id);
        tracker.scheduled.remove(batch_id);
        (tracker.retrying.remove(batch_id), tracker.peers.remove(batch_id))
    });
    if was_retrying {
        set_batch_retrying(app, state, batch_id, false, peer_id.as_deref());
    }
}

fn mark_batch_retrying(app: &AppHandle, state: &Arc<AppState>, batch_id: &str, retrying: bool) {
    let changed = with_batch_retry(|tracker| {
        if retrying {
            tracker.retrying.insert(batch_id.to_string())
        } else {
            tracker.retrying.remove(batch_id)
        }
    });
    if !changed {
        return;
    }
    let peer_id = with_batch_retry(|tracker| tracker.peers.get(batch_id).cloned());
    set_batch_retrying(app, state, batch_id, retrying, peer_id.as_deref());
}

/// 写回批次重传标记并广播：本地事件立即更新卡片，远端通过批次控制接口同步
fn set_batch_retrying(
    app: &AppHandle,
    state: &Arc<AppState>,
    batch_id: &str,
    retrying: bool,
    peer_id: Option<&str>,
) {
    state.history.set_batch_retrying(batch_id, retrying);
    let _ = app.emit(
        "batch-retrying",
        BatchRetryingEvent {
            batch_id: batch_id.to_string(),
            retrying,
        },
    );
    crate::core::events::notify_batch_summary(app, state, batch_id);
    let Some(peer_id) = peer_id else {
        return;
    };
    let inner = state.clone();
    let peer = peer_id.to_string();
    let batch_id = batch_id.to_string();
    tauri::async_runtime::spawn(async move {
        let payload = BatchRetryingPayload {
            batch_id,
            retrying,
            from: inner.self_id.clone(),
        };
        let _ = send_batch_control(&inner, &peer, "/api/batch/retrying", &payload).await;
    });
}
