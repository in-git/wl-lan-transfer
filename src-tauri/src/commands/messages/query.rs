use std::sync::Arc;

use tauri::State;

use crate::core::model::{BatchFilesPage, BatchSummary, ChatMessage, HistoryPage};
use crate::core::state::AppState;

/// 按批次分页读取文件，附带当前页文件是否存在
#[tauri::command]
pub async fn get_batch_files_page(
    state: State<'_, Arc<AppState>>,
    batch_id: String,
    offset: usize,
    limit: usize,
) -> Result<BatchFilesPage, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || state.history.batch_page(&batch_id, offset, limit))
        .await
        .map_err(|err| err.to_string())
}

/// 仅返回每个设备的最新一条消息，用于会话列表
#[tauri::command]
pub async fn get_history_summaries(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<ChatMessage>, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || state.history.summaries())
        .await
        .map_err(|err| err.to_string())
}

/// 按游标分页读取单个会话的历史记录
#[tauri::command]
pub async fn get_history_page(
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    before_id: Option<String>,
    limit: usize,
) -> Result<HistoryPage, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        state
            .history
            .page(&peer_id, before_id.as_deref(), limit)
    })
    .await
    .map_err(|err| err.to_string())
}

/// 批次摘要对账：传输期间前端定时拉取最新进度，漏事件后卡片也能回到真实状态
#[tauri::command]
pub async fn get_batch_summaries(
    state: State<'_, Arc<AppState>>,
    batch_ids: Vec<String>,
) -> Result<Vec<BatchSummary>, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || state.history.batch_summaries(&batch_ids))
        .await
        .map_err(|err| err.to_string())
}

/// 上传队列快照：按批聚合，前端用它展示多个并发批次的排队 / 在途状态
#[tauri::command]
pub fn get_upload_queue(state: State<'_, Arc<AppState>>) -> crate::net::uploader::UploadQueueSnapshot {
    state.upload_scheduler.snapshot()
}
