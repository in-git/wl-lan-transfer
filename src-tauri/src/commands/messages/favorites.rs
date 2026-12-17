use std::sync::Arc;

use tauri::State;

use crate::core::model::{BatchFavorite, ChatMessage};
use crate::core::state::AppState;

/// 收藏或取消收藏消息
#[tauri::command]
pub fn set_message_favorite(
    state: State<'_, Arc<AppState>>,
    id: String,
    favorited: bool,
) -> Option<ChatMessage> {
    let inner = state.inner().clone();
    if !inner.history.set_favorited(&id, favorited) {
        return None;
    }
    inner.history.all().into_iter().find(|item| item.id == id)
}

/// 批量收藏或取消收藏消息；收藏页文件夹整体取消收藏时使用
#[tauri::command]
pub fn set_messages_favorite(
    state: State<'_, Arc<AppState>>,
    ids: Vec<String>,
    favorited: bool,
) -> Vec<ChatMessage> {
    let inner = state.inner().clone();
    inner.history.set_favorited_many(&ids, favorited)
}

/// 获取全部收藏消息
#[tauri::command]
pub fn get_favorite_files(state: State<'_, Arc<AppState>>) -> Vec<ChatMessage> {
    let inner = state.inner().clone();
    inner.batch_favorites.migrate(&inner.history);
    inner.history.favorite_messages()
}

/// 收藏 / 取消收藏整批文件：只写一条批次记录，不逐条修改消息
#[tauri::command]
pub fn set_batch_favorite(
    state: State<'_, Arc<AppState>>,
    batch_id: String,
    favorited: bool,
) -> Option<BatchFavorite> {
    state.batch_favorites.set(&state.history, &batch_id, favorited)
}

/// 全部批次收藏（打开收藏页时调用，顺带把传输进度合并回快照）
#[tauri::command]
pub fn get_batch_favorites(state: State<'_, Arc<AppState>>) -> Vec<BatchFavorite> {
    let inner = state.inner().clone();
    inner.batch_favorites.migrate(&inner.history);
    inner.batch_favorites.refresh(&inner.history)
}

/// 已收藏的批次 id 列表：聊天页启动时只取这个判断星标状态
#[tauri::command]
pub fn get_batch_favorite_ids(state: State<'_, Arc<AppState>>) -> Vec<String> {
    let inner = state.inner().clone();
    inner.batch_favorites.migrate(&inner.history);
    inner.batch_favorites.ids()
}

/// 批量取消批次收藏：收藏页一键清空时一次完成
#[tauri::command]
pub fn remove_batch_favorites(state: State<'_, Arc<AppState>>, batch_ids: Vec<String>) {
    state.batch_favorites.remove_many(&batch_ids);
}
