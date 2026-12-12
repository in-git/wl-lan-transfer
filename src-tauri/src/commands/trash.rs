use std::sync::Arc;

use tauri::{AppHandle, Emitter, State};

use crate::core::model::{ChatMessage, TrashItemsPage};
use crate::core::state::AppState;

/// 回收站列表：按删除顺序倒序，最新删除的在最前；分页返回，批量文件只返回元信息，不整批拉取
#[tauri::command]
pub fn get_trash_items(
    state: State<'_, Arc<AppState>>,
    offset: usize,
    limit: usize,
) -> TrashItemsPage {
    state.trash.page(offset, limit)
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

/// 删除消息对应的接收文件；只处理已接收的文件，发送方本机的原文件不受影响，
/// 文件可能已被移动或清理，删除失败一律忽略
fn remove_received_files(messages: &[ChatMessage]) {
    for message in messages {
        if message.direction != "in" || message.kind != "file" {
            continue;
        }
        if let Some(path) = message.file_path.as_deref() {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// 彻底删除回收站条目：不写回聊天记录；勾选删除文件时连带删除接收到的磁盘文件
#[tauri::command]
pub fn delete_trash_items(
    state: State<'_, Arc<AppState>>,
    ids: Vec<String>,
    delete_files: Option<bool>,
) -> usize {
    let inner = state.inner().clone();
    let (removed, messages) = inner.trash.remove_with_messages(&ids);
    if removed > 0 && delete_files.unwrap_or(false) {
        remove_received_files(&messages);
    }
    removed
}

/// 一键清理：彻底清空回收站；勾选删除文件时连带删除所有接收到的磁盘文件
#[tauri::command]
pub fn clear_trash(state: State<'_, Arc<AppState>>, delete_files: Option<bool>) -> usize {
    let inner = state.inner().clone();
    let items = inner.trash.drain();
    if !items.is_empty() && delete_files.unwrap_or(false) {
        let messages: Vec<ChatMessage> = items
            .iter()
            .flat_map(|item| item.messages.iter().cloned())
            .collect();
        remove_received_files(&messages);
    }
    items.len()
}
