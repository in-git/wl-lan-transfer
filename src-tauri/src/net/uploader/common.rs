use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use tauri::{AppHandle, Emitter};

use crate::core::model::{ChatMessage, TransferEvent};
use crate::core::state::AppState;

/// 进度落盘节流：每 1.5 秒最多写入一次，避免频繁序列化整份历史
const PROGRESS_SAVE_INTERVAL_MS: u64 = 1500;
static PROGRESS_SAVED_AT: Mutex<Option<HashMap<String, u64>>> = Mutex::new(None);

pub(crate) fn clear_progress_throttle(id: &str) {
    if let Ok(mut guard) = PROGRESS_SAVED_AT.lock() {
        if let Some(map) = guard.as_mut() {
            map.remove(id);
        }
    }
}

/// 每个上传任务最多尝试总次数（首次 + 自动重试）；连接闪断时自动续传
pub(crate) const AUTO_RETRY_ATTEMPTS: u32 = 3;

/// 自动重试退避：前两次失败后分别等待 300ms、900ms，网络恢复后立即续传
pub(crate) fn auto_retry_delay(failed_attempt: u32) -> std::time::Duration {
    std::time::Duration::from_millis(300 * 3u64.pow(failed_attempt.min(2)))
}

/// 100MB 以下直接整体上传，超过则分片上传
pub(crate) const SINGLE_UPLOAD_LIMIT: u64 = 100 * 1024 * 1024;
/// 接收端因批次暂停返回 423 时的统一错误标记：发送端保留任务待恢复，不判失败
pub(crate) const RECEIVER_PAUSED_MARKER: &str = "receiver-batch-paused";
pub(crate) const CHUNK_SIZE: usize = 8 * 1024 * 1024;
/// 大文件每次占槽最少连续发送的分片数，传完即让出槽位给队列里其它任务
const LARGE_CHUNK_QUANTUM_MIN: usize = 3;
/// 超大文件单次让槽前最多发送的分片数：避免每 3 片就重新 open/seek/init，
/// 大批量大文件时 task 创建与调度开销会成倍放大
const LARGE_CHUNK_QUANTUM_MAX: usize = 24;
/// 一次量子至少持续传输的字节数（约 96MB）：低于该值的文件用小量子保证公平
const LARGE_QUANTUM_MIN_BYTES: u64 = 12 * 8 * 1024 * 1024;

/// 按文件大小动态决定量子：小的大文件用最小量子保证公平，
/// 超过一个量子目标字节数的大文件用固定量子（一次多传几片），减少让槽/重开文件的次数。
/// 分片序号仍连续，传输协议不变，接收端无需改动。
pub(crate) fn large_chunk_quantum(size: u64) -> usize {
    if size <= LARGE_QUANTUM_MIN_BYTES {
        LARGE_CHUNK_QUANTUM_MIN
    } else {
        ((LARGE_QUANTUM_MIN_BYTES / CHUNK_SIZE as u64) as usize)
            .clamp(LARGE_CHUNK_QUANTUM_MIN, LARGE_CHUNK_QUANTUM_MAX)
    }
}

/// 单次上传的结果：分片上传可能只推进一个量子就主动让槽
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum UploadOutcome {
    Done,
    Paused,
    Requeue,
}

pub(crate) fn encode_header_value(value: &str) -> String {
    urlencoding::encode(value).into_owned()
}

pub(crate) fn transfer_error(key: &str, err: reqwest::Error) -> String {
    let mut message = format!("{}: {err}", crate::common::i18n::tr(key));
    let mut source = std::error::Error::source(&err);
    while let Some(cause) = source {
        message.push_str(&format!(": {cause}"));
        source = cause.source();
    }
    message
}

/// 从对端错误响应体提取失败原因（兼容 JSON `{ "error": "..." }` 与纯文本），避免只留下 HTTP 状态码
pub(crate) fn response_error_suffix(body: &str) -> String {
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let detail = serde_json::from_str::<serde_json::Value>(trimmed)
        .ok()
        .and_then(|value| {
            value
                .get("error")
                .and_then(|item| item.as_str())
                .map(str::to_string)
        })
        .unwrap_or_else(|| trimmed.to_string());
    let detail: String = detail.trim().chars().take(500).collect();
    if detail.is_empty() {
        String::new()
    } else {
        format!(": {detail}")
    }
}

/// 完成事件聚合：每个文件完成不再单独发 chat-message + transfer 两条事件，
/// 而是攒进缓冲按 200ms 批量下发，避免上万文件产生数万条 IPC。
static COMPLETION_BUF: Mutex<Vec<(ChatMessage, TransferEvent)>> = Mutex::new(Vec::new());
static COMPLETION_FLUSH_SCHEDULED: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);
const COMPLETION_FLUSH_MS: u64 = 200;
/// 缓冲达到该数量立即下发，不等待定时器
const COMPLETION_FLUSH_LIMIT: usize = 500;

/// 把一条完成消息与对应的进度事件放入聚合缓冲；缓冲满时立即批量下发。
/// bulk 批次不逐文件下发，只节流刷新 batch-summary。
pub(crate) fn queue_completion(
    app: &AppHandle,
    state: &Arc<AppState>,
    stored: ChatMessage,
    event: TransferEvent,
) {
    use std::sync::atomic::Ordering;

    if crate::net::sender::is_bulk_message(&stored) {
        crate::core::events::notify_batch_summary(
            app,
            state,
            stored.batch_id.as_deref().unwrap_or_default(),
        );
        return;
    }
    let flush_now = {
        let Ok(mut buf) = COMPLETION_BUF.lock() else {
            return;
        };
        buf.push((stored, event));
        buf.len() >= COMPLETION_FLUSH_LIMIT
    };
    if flush_now {
        flush_completions(app);
        return;
    }
    // 未排定刷新时排一个延时刷新，保证最后一批也会被发出
    if !COMPLETION_FLUSH_SCHEDULED.swap(true, Ordering::AcqRel) {
        let handle = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(COMPLETION_FLUSH_MS)).await;
            COMPLETION_FLUSH_SCHEDULED.store(false, Ordering::Release);
            flush_completions(&handle);
        });
    }
}

/// 一次性把缓冲里的完成消息与进度事件批量下发
fn flush_completions(app: &AppHandle) {
    let items = match COMPLETION_BUF.lock() {
        Ok(mut buf) if !buf.is_empty() => std::mem::take(&mut *buf),
        _ => return,
    };
    let (messages, events): (Vec<ChatMessage>, Vec<TransferEvent>) =
        items.into_iter().unzip();
    let _ = app.emit("chat-messages", &messages);
    let _ = app.emit("transfers", &events);
}

/// 上报发送进度，并按节流把进度写入历史，应用退出后可恢复
pub(crate) fn emit_progress(app: &AppHandle, state: &Arc<AppState>, event: TransferEvent) {
    // 已取消的文件不再上报进度：在途分片的迟到回写会把落盘的 canceled 覆盖回去，
    // 同时给前端发出错误的 sending 事件，导致刷新后卡片又显示为传输中。
    if state.is_upload_cancelled(&event.id) {
        return;
    }
    // bulk 批次明细不下发前端（进度由 batch-summary 呈现），但进度落盘逻辑保留
    let bulk = state.history.is_bulk_transfer(&event.id);
    // 主窗口隐藏到托盘时跳过高频进度事件：WebView 会积压，重新显示时一次性处理会卡顿。
    // 进度仍会落盘，重新显示后由批次摘要轮询与后续事件追平。
    let progress = event.status == "sending" || event.status == "receiving";
    if !bulk && (!progress || crate::platform::window::main_visible()) {
        let _ = app.emit("transfer", &event);
    }
    let now = crate::common::util::now_ms().max(0) as u64;
    let should_save = {
        let Ok(mut guard) = PROGRESS_SAVED_AT.lock() else {
            return;
        };
        let map = guard.get_or_insert_with(HashMap::new);
        match map.get(&event.id) {
            Some(last) if now.saturating_sub(*last) < PROGRESS_SAVE_INTERVAL_MS => false,
            _ => {
                map.insert(event.id.clone(), now);
                true
            }
        }
    };
    if should_save {
        if let Some(stored) = state
            .history
            .update_transfer(&event.id, event.transferred, &event.status)
        {
            // bulk 文件进度不逐条下发前端，通过节流后的批次摘要推进进度条
            if bulk {
                crate::core::events::notify_batch_summary(
                    app,
                    state,
                    stored.batch_id.as_deref().unwrap_or_default(),
                );
            }
        }
    }
}

pub(crate) fn emit_transfer(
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

/// 单文件状态变更下发：bulk 批次不逐条 emit，只刷新批次摘要
pub(crate) fn emit_file_update(
    app: &AppHandle,
    state: &Arc<AppState>,
    stored: &ChatMessage,
    size: u64,
    transferred: u64,
    status: &str,
) {
    if crate::net::sender::is_bulk_message(stored) {
        crate::core::events::notify_batch_summary(
            app,
            state,
            stored.batch_id.as_deref().unwrap_or_default(),
        );
        return;
    }
    let _ = app.emit("chat-message", stored);
    emit_transfer(app, stored, size, transferred, status);
}

#[cfg(test)]
mod tests {
    use super::response_error_suffix;

    #[test]
    fn extracts_error_from_json_body() {
        assert_eq!(
            response_error_suffix(r#"{"ok":false,"error":"disk full"}"#),
            ": disk full"
        );
        assert_eq!(
            response_error_suffix(r#"{"ok":false,"error":"  "}"#),
            ""
        );
    }

    #[test]
    fn keeps_plain_text_detail_and_ignores_empty() {
        assert_eq!(
            response_error_suffix("  upstream reset \n"),
            ": upstream reset"
        );
        assert_eq!(response_error_suffix("   "), "");
    }

    #[test]
    fn truncates_detail_to_500_chars() {
        let body = serde_json::json!({ "error": "错".repeat(600) }).to_string();
        let expected = format!(": {}", "错".repeat(500));
        assert_eq!(response_error_suffix(&body), expected);
    }
}
