use std::sync::Arc;

use tauri::{AppHandle, Emitter, State};

use crate::core::model::{ChatMessage, TrashItemSummary};
use crate::core::state::AppState;

/// 回收站列表：按删除顺序倒序，最新删除的在最前；批量文件只返回元信息，不整批拉取
#[tauri::command]
pub fn get_trash_items(state: State<'_, Arc<AppState>>) -> Vec<TrashItemSummary> {
    state.trash.summaries()
}

/// 恢复回收站条目：写回聊天记录并广播，让已打开的会话即时更新
#[tauri::command]
pub fn restore_trash_items(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    ids: Vec<String>,
) -> Vec<ChatMessage> {
    let inner = state.inner().clone();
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
    let restored = inner.history.restore(messages);
    let _ = app.emit("chat-messages", &restored);
    restored
}

/// 彻底删除回收站条目：不写回聊天记录，返回删除的条目数
#[tauri::command]
pub fn delete_trash_items(state: State<'_, Arc<AppState>>, ids: Vec<String>) -> usize {
    state.trash.remove(&ids)
}

/// 一键清理：彻底清空回收站，返回清理掉的条目数
#[tauri::command]
pub fn clear_trash(state: State<'_, Arc<AppState>>) -> usize {
    state.trash.clear()
}
