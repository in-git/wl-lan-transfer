use std::sync::Arc;

use tauri::{AppHandle, Emitter, State};

use crate::core::model::{ChatMessage, MessagesCleared};
use crate::core::state::AppState;
use crate::t;

use super::batch_retry::clear_batch_retry;
use super::common::{notify_peer_remove, notify_peer_remove_batch};

/// 删除本地消息；recall 时同时通知对方删除对应消息
#[tauri::command]
pub async fn delete_message(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
    peer_id: String,
    recall: bool,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let target = inner
        .history
        .all()
        .into_iter()
        .find(|message| message.id == id);
    let favorited = target
        .as_ref()
        .map(|message| {
            message.favorited
                || message
                    .batch_id
                    .as_deref()
                    .map(|batch_id| inner.batch_favorites.is_favorited(batch_id))
                    .unwrap_or(false)
        })
        .unwrap_or(false);
    if favorited {
        return Err(t!("backend.commands.favoritedCannotDelete"));
    }
    inner.history.remove(&id);
    if let Some(message) = target {
        inner.trash.add(vec![message], "manual");
    }
    let _ = app.emit("message-removed", &id);
    if recall {
        notify_peer_remove(inner, peer_id, vec![id]);
    }
    Ok(())
}

/// 批量删除本地消息；recall 时逐条通知对方，但只广播一次删除事件
#[tauri::command]
pub async fn delete_messages(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    ids: Vec<String>,
    peer_id: String,
    recall: bool,
) -> Result<(), String> {
    if ids.is_empty() {
        return Ok(());
    }
    let inner = state.inner().clone();
    let targets: Vec<ChatMessage> = inner
        .history
        .all()
        .into_iter()
        .filter(|message| ids.contains(&message.id))
        .collect();
    if targets.iter().any(|message| {
        message.favorited
            || message
                .batch_id
                .as_deref()
                .map(|batch_id| inner.batch_favorites.is_favorited(batch_id))
                .unwrap_or(false)
    }) {
        return Err(t!("backend.commands.favoritedCannotDelete"));
    }
    inner.history.remove_many(&ids);
    if !targets.is_empty() {
        inner.trash.add(targets, "manual");
    }
    let _ = app.emit("messages-removed", &ids);
    if recall {
        notify_peer_remove(inner, peer_id, ids);
    }
    Ok(())
}

/// 按批次删除全部消息；recall 时逐条通知对方，但只广播一次删除事件
#[tauri::command]
pub async fn delete_batch(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    batch_id: String,
    recall: bool,
) -> Result<(), String> {
    let inner = state.inner().clone();
    if inner.batch_favorites.is_favorited(&batch_id) {
        return Err(t!("backend.commands.favoritedCannotDelete"));
    }
    let mut batch: Vec<ChatMessage> = inner.history.batch_messages(&batch_id, "out");
    batch.extend(inner.history.batch_messages(&batch_id, "in"));
    if batch.is_empty() {
        return Ok(());
    }
    if batch.iter().any(|message| message.favorited) {
        return Err(t!("backend.commands.favoritedCannotDelete"));
    }
    let peer_id = batch[0].peer_id.clone();
    let ids: Vec<String> = batch.iter().map(|message| message.id.clone()).collect();
    // 先删本地、先广播，让卡片立即消失；对端通知放后台，一次请求整批撤回
    inner.history.remove_many(&ids);
    inner.trash.add(batch, "manual");
    let _ = app.emit("messages-removed", &ids);
    let _ = app.emit("batch-removed", &batch_id);
    // 删除批次时清理自动重传标记，避免后台继续补传已删除的文件
    clear_batch_retry(&app, &inner, &batch_id);
    if recall {
        notify_peer_remove_batch(inner, peer_id, batch_id, ids);
    }
    Ok(())
}

/// 清空当前设备的聊天记录；keep_favorite 为 true 时保留收藏文件；
/// into_trash 为 false 时彻底删除（不放入回收站），配合「彻底删除对话和文件」选项
#[tauri::command]
pub fn clear_messages(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    keep_favorite: bool,
    into_trash: bool,
) -> Vec<ChatMessage> {
    let inner = state.inner().clone();
    // 清空前先留档：保留收藏时，收藏批次内的文件也视为保留
    let keep_batches = inner.batch_favorites.batch_ids();
    let kept = |message: &ChatMessage| {
        keep_favorite
            && (message.favorited
                || message
                    .batch_id
                    .as_deref()
                    .map(|batch_id| keep_batches.contains(batch_id))
                    .unwrap_or(false))
    };
    let removed: Vec<ChatMessage> = inner
        .history
        .all()
        .into_iter()
        .filter(|message| message.peer_id == peer_id && !kept(message))
        .collect();
    inner.history.clear_peer(&peer_id, keep_favorite, &keep_batches);
    // 连带删除会话时，批次收藏也一并清掉，避免留下已失效的收藏卡
    if !keep_favorite {
        inner.batch_favorites.remove_peer(&peer_id);
    }
    if !removed.is_empty() && into_trash {
        inner.trash.add(removed, "clear");
    }
    let remaining: Vec<ChatMessage> = inner
        .history
        .all()
        .into_iter()
        .filter(|message| message.peer_id == peer_id)
        .collect();
    let _ = app.emit(
        "messages-cleared",
        MessagesCleared {
            peer_id,
            messages: remaining.clone(),
        },
    );
    remaining
}
