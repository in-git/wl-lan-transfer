use std::collections::HashSet;
use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::common::util::BULK_BATCH_THRESHOLD;
use crate::core::model::ChatMessage;
use crate::core::state::AppState;
use crate::net::uploader::UploadJob;

/// 大批量消息分片下发：单条事件最多携带 200 条，避免数 MB JSON 一次性序列化并阻塞 WebView
const MESSAGE_EMIT_CHUNK: usize = 200;
/// PC→PC 小文件批量请求：吞吐优先，每组最多 240 个文件 / 8MB。
/// 接收端单批允许 256 个文件、单文件 1MB，这里留出余量。
pub(crate) const SMALL_BATCH_MAX_FILES: usize = 240;
pub(crate) const SMALL_BATCH_MAX_BYTES: u64 = 8 * 1024 * 1024;
pub(crate) const SMALL_BATCH_FILE_LIMIT: u64 = 1024 * 1024;

/// 批量准备进度回调：(已处理数, 总数, 已处理字节)
pub(crate) type PrepareProgress = dyn Fn(usize, usize, u64) + Send + Sync;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadPrepareEvent {
    pub batch_id: String,
    pub peer_id: String,
    pub processed: usize,
    pub total: usize,
    pub bytes: u64,
}

pub(super) fn supports_small_batch(platform: &str) -> bool {
    let platform = platform.to_ascii_lowercase();
    platform.contains("win") || platform.contains("desktop") || platform.contains("pc")
}

/// bulk 批次判定：批次总数超过阈值时明细不再逐条下发前端，由 batch-summary + 分页提供
pub(crate) fn is_bulk_message(message: &ChatMessage) -> bool {
    message
        .batch_total
        .map(|total| total as usize > BULK_BATCH_THRESHOLD)
        .unwrap_or(false)
}

pub(crate) fn emit_messages(app: &AppHandle, messages: &[ChatMessage]) {
    // bulk 批次只保留首条占位消息，避免几十万条消息分片打爆 WebView 事件队列
    let mut seen_bulk: HashSet<&str> = HashSet::new();
    let mut filtered: Vec<&ChatMessage> = Vec::with_capacity(messages.len());
    for message in messages {
        if is_bulk_message(message) {
            let batch = message.batch_id.as_deref().unwrap_or_default();
            if !seen_bulk.insert(batch) {
                continue;
            }
        }
        filtered.push(message);
    }
    for chunk in filtered.chunks(MESSAGE_EMIT_CHUNK) {
        let _ = app.emit("chat-messages", chunk);
    }
}

/// 统一入队：调度器负责限流、公平轮询与状态跟踪
pub(super) fn enqueue_upload(
    app: &AppHandle,
    state: &Arc<AppState>,
    job: UploadJob,
    front: bool,
) {
    let group_id = job.group_id.clone();
    state.upload_scheduler.enqueue(app, state, group_id, vec![job], front);
}
