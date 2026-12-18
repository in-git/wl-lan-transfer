use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Listener};

use crate::core::state::AppState;

/// 批次摘要事件的节流间隔：同一批次最多 200ms 下发一次，终态（无在途任务）窗口结束后补发
const BATCH_SUMMARY_INTERVAL_MS: u64 = 200;

/// 主窗口需要订阅的局域网业务事件
const LAN_EVENTS: &[&str] = &[
    "peers-updated",
    "chat-message",
    "chat-messages",
    "message-removed",
    "messages-removed",
    "batch-removed",
    "messages-cleared",
    "batch-summary",
    "batch-retrying",
    "transfer",
    "transfers",
    "notice",
    "peer-recall",
    "peer-cancel-receive",
    "trust-request",
    "trust-result",
    "trust-cancel",
    "trust-revoked",
    "access-request",
    "access-request-cancelled",
    "access-state",
    "access-shared",
    "remote-download",
    "shared-download",
    "shared-activity",
    "external-drag",
    "external-drag-over",
    "external-drop-started",
    "external-drop",
    "native-drag-end",
    "native-drag-log",
    "context-share-pick",
];

/// 批次状态变化后通知前端：按 batchId 节流下发完整摘要（含前 40 条预览）。
/// 节流窗口内若批次已无在途任务（终态 / 暂停 / 取消），在窗口结束时补发一次，避免状态丢失。
pub fn notify_batch_summary(app: &AppHandle, state: &Arc<AppState>, batch_id: &str) {
    if batch_id.is_empty() {
        return;
    }
    let now = Instant::now();
    let allowed = {
        let mut sent = state.batch_summary_sent.lock().unwrap();
        if sent.len() > 256 {
            sent.retain(|_, at| now.duration_since(*at) < Duration::from_secs(60));
        }
        match sent.get(batch_id) {
            Some(last) if now.duration_since(*last) < Duration::from_millis(BATCH_SUMMARY_INTERVAL_MS) => {
                false
            }
            _ => {
                sent.insert(batch_id.to_string(), now);
                true
            }
        }
    };
    if allowed {
        emit_batch_summary_now(app, state, batch_id);
        return;
    }
    if !state.history.batch_is_settled(batch_id) {
        return;
    }
    if !state
        .batch_summary_pending
        .lock()
        .unwrap()
        .insert(batch_id.to_string())
    {
        return;
    }
    let app = app.clone();
    let state = state.clone();
    let batch_id = batch_id.to_string();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(BATCH_SUMMARY_INTERVAL_MS)).await;
        state.batch_summary_pending.lock().unwrap().remove(&batch_id);
        state
            .batch_summary_sent
            .lock()
            .unwrap()
            .insert(batch_id.clone(), Instant::now());
        emit_batch_summary_now(&app, &state, &batch_id);
    });
}

/// 立即计算并下发一条 batch-summary；单文件 / 已删除批次没有摘要时不发
pub fn emit_batch_summary_now(app: &AppHandle, state: &Arc<AppState>, batch_id: &str) {
    if let Some(summary) = state
        .history
        .batch_summaries(&[batch_id.to_string()])
        .into_iter()
        .next()
    {
        let _ = app.emit("batch-summary", &summary);
    }
}

/// 把上述事件转发到统一的 lan-event，前端只需注册一个监听器，避免启动时一次性发起二十多条 IPC。
pub fn bridge_lan_events(app: &AppHandle) {
    for name in LAN_EVENTS {
        let handle = app.clone();
        let event_name = (*name).to_string();
        app.listen(event_name.clone(), move |event| {
            let payload: Value = serde_json::from_str(event.payload()).unwrap_or(Value::Null);
            let _ = handle.emit(
                "lan-event",
                json!({ "event": event_name, "payload": payload }),
            );
        });
    }
}
