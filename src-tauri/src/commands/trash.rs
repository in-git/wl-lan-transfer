use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, Emitter, State};

use crate::core::model::{ChatMessage, TrashCleanupEvent, TrashCleanupStart, TrashItemsPage};
use crate::core::state::AppState;

/// 回收站列表：按删除顺序倒序，最新删除的在最前；分页返回，批量文件只返回元信息，不整批拉取
#[tauri::command]
pub fn get_trash_items(
    state: State<'_, Arc<AppState>>,
    offset: usize,
    limit: usize,
    sort_by: Option<String>,
) -> TrashItemsPage {
    state.trash.page(offset, limit, sort_by.as_deref())
}

/// 恢复回收站条目：写回聊天记录并广播，让已打开的会话即时更新
#[tauri::command]
pub async fn restore_trash_items(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    ids: Vec<String>,
) -> Result<Vec<ChatMessage>, String> {
    let inner = state.inner().clone();
    // trash.json 全量写盘与历史写回放阻塞线程，避免大批量恢复占住主线程
    let restored = tauri::async_runtime::spawn_blocking(move || {
        let messages = inner.trash.take(&ids);
        if messages.is_empty() {
            return Vec::new();
        }
        // 未完成传输的任务已随删除销毁，恢复后只能作为失败任务重新发起
        let messages = messages
            .into_iter()
            .map(|mut message| {
                if message.kind == "file"
                    && matches!(
                        message.status.as_str(),
                        "pending" | "sending" | "receiving" | "paused"
                    )
                {
                    message.status = "failed".to_string();
                }
                message
            })
            .collect();
        inner.history.restore(messages)
    })
    .await
    .map_err(|err| err.to_string())?;
    let _ = app.emit("chat-messages", &restored);
    Ok(restored)
}

/// 收集已接收文件的去重路径；只处理接收文件，发送方本机原文件不受影响
pub(crate) fn received_file_paths(messages: &[ChatMessage]) -> Vec<PathBuf> {
    let mut seen = HashSet::new();
    messages
        .iter()
        .filter(|message| message.direction == "in" && message.kind == "file")
        .filter_map(|message| message.file_path.as_deref())
        .filter(|path| seen.insert((*path).to_string()))
        .map(PathBuf::from)
        .collect()
}

/// 把待删文件交给后台清理队列，返回启动回执；没有文件时返回 None
fn queue_cleanup(
    state: &Arc<AppState>,
    messages: &[ChatMessage],
    delete_files: bool,
) -> Option<TrashCleanupStart> {
    if !delete_files {
        return None;
    }
    let files = received_file_paths(messages);
    if files.is_empty() {
        return None;
    }
    let total = files.len();
    let task_id = state.trash_cleaner.enqueue(files);
    Some(TrashCleanupStart { task_id, total })
}

/// 彻底删除回收站条目：不写回聊天记录；同步移除元数据后立即返回，
/// 勾选删除文件时磁盘文件交由后台队列异步清理（trash-cleanup 事件回报进度）。
#[tauri::command]
pub async fn delete_trash_items(
    state: State<'_, Arc<AppState>>,
    ids: Vec<String>,
    delete_files: Option<bool>,
) -> Result<Option<TrashCleanupStart>, String> {
    let inner = state.inner().clone();
    // trash.json 全量写盘是阻塞 I/O，放到阻塞线程；磁盘文件删除不再在此等待
    let messages = tauri::async_runtime::spawn_blocking(move || {
        let (_, messages) = inner.trash.remove_with_messages(&ids);
        messages
    })
    .await
    .map_err(|err| err.to_string())?;
    Ok(queue_cleanup(
        state.inner(),
        &messages,
        delete_files.unwrap_or(false),
    ))
}

/// 一键清理：彻底清空回收站；同步清空元数据后立即返回，
/// 勾选删除文件时磁盘文件交由后台队列异步清理。
#[tauri::command]
pub async fn clear_trash(
    state: State<'_, Arc<AppState>>,
    delete_files: Option<bool>,
) -> Result<Option<TrashCleanupStart>, String> {
    let inner = state.inner().clone();
    let items = tauri::async_runtime::spawn_blocking(move || inner.trash.drain())
        .await
        .map_err(|err| err.to_string())?;
    let messages: Vec<ChatMessage> = items
        .iter()
        .flat_map(|item| item.messages.iter().cloned())
        .collect();
    Ok(queue_cleanup(
        state.inner(),
        &messages,
        delete_files.unwrap_or(false),
    ))
}

/// 取消后台文件清理：只拦下尚未开始删除的文件，已删文件不回滚
#[tauri::command]
pub fn cancel_trash_cleanup(state: State<'_, Arc<AppState>>, task_id: String) {
    state.trash_cleaner.cancel(&task_id);
}

/// 未完成清理任务的快照：前端重新进入回收站时还原队列，补上离开期间错过的事件
#[tauri::command]
pub fn get_trash_cleanup_queue(state: State<'_, Arc<AppState>>) -> Vec<TrashCleanupEvent> {
    state.trash_cleaner.snapshot()
}
