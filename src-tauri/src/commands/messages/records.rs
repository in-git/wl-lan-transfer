use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, Emitter, State};

use crate::commands::trash::received_file_paths;
use crate::core::model::{ChatMessage, MessagesCleared};
use crate::core::state::AppState;
use crate::t;

use super::batch_retry::clear_batch_retry;
use super::common::{notify_peer_remove, notify_peer_remove_batch};

/// 删除本次操作涉及的接收文件；发送方本机原文件不受影响。
/// 放到后台线程执行，不阻塞删除命令返回与卡片清理
fn remove_received_files(files: Vec<PathBuf>) {
    if files.is_empty() {
        return;
    }
    tauri::async_runtime::spawn_blocking(move || {
        for path in files {
            let _ = std::fs::remove_file(path);
        }
    });
}

/// 删除本地消息；recall 时同时通知对方删除对应消息
#[tauri::command]
pub async fn delete_message(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
    peer_id: String,
    recall: bool,
    delete_file: Option<bool>,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let target = inner.history.get(&id);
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
    let files = match (&target, delete_file.unwrap_or(false)) {
        (Some(message), true) => received_file_paths(std::slice::from_ref(message)),
        _ => Vec::new(),
    };
    inner.history.remove(&id);
    let _ = app.emit("message-removed", &id);
    if let Some(message) = target {
        inner.trash.add(vec![message], "manual");
    }
    if recall {
        notify_peer_remove(inner, peer_id, vec![id]);
    }
    remove_received_files(files);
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
    delete_file: Option<bool>,
) -> Result<(), String> {
    if ids.is_empty() {
        return Ok(());
    }
    let inner = state.inner().clone();
    let targets: Vec<ChatMessage> = inner.history.by_ids(&ids);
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
    let files = if delete_file.unwrap_or(false) {
        received_file_paths(&targets)
    } else {
        Vec::new()
    };
    inner.history.remove_many(&ids);
    let _ = app.emit("messages-removed", &ids);
    if !targets.is_empty() {
        inner.trash.add(targets, "manual");
    }
    if recall {
        notify_peer_remove(inner, peer_id, ids);
    }
    remove_received_files(files);
    Ok(())
}

/// 按批次删除全部消息；recall 时逐条通知对方，但只广播一次删除事件
#[tauri::command]
pub async fn delete_batch(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    batch_id: String,
    recall: bool,
    delete_file: Option<bool>,
) -> Result<(), String> {
    let inner = state.inner().clone();
    if inner.batch_favorites.is_favorited(&batch_id) {
        return Err(t!("backend.commands.favoritedCannotDelete"));
    }
    let is_bulk = inner.history.is_bulk_batch(&batch_id);
    let batch: Vec<ChatMessage> = if is_bulk {
        // bulk 历史只保留前 40 条预览，按预览删除整个批次
        match inner.history.bulk_preview(&batch_id) {
            Some(preview) if !preview.is_empty() => preview,
            _ => {
                inner.history.remove_bulk_batch(&batch_id);
                let _ = app.emit("batch-removed", &batch_id);
                clear_batch_retry(&app, &inner, &batch_id);
                return Ok(());
            }
        }
    } else {
        let mut batch: Vec<ChatMessage> = inner.history.batch_messages(&batch_id, "out");
        batch.extend(inner.history.batch_messages(&batch_id, "in"));
        if batch.is_empty() {
            return Ok(());
        }
        batch
    };
    if batch.iter().any(|message| message.favorited) {
        return Err(t!("backend.commands.favoritedCannotDelete"));
    }
    let files = if delete_file.unwrap_or(false) {
        received_file_paths(&batch)
    } else {
        Vec::new()
    };
    let peer_id = batch[0].peer_id.clone();
    let ids: Vec<String> = batch.iter().map(|message| message.id.clone()).collect();
    // 先删本地、先广播，让卡片立即消失；对端通知放后台，一次请求整批撤回
    if is_bulk {
        inner.history.remove_bulk_batch(&batch_id);
    } else {
        inner.history.remove_many(&ids);
    }
    let _ = app.emit("messages-removed", &ids);
    let _ = app.emit("batch-removed", &batch_id);
    inner.trash.add(batch, "manual");
    // 删除批次时清理自动重传标记，避免后台继续补传已删除的文件
    clear_batch_retry(&app, &inner, &batch_id);
    if recall {
        notify_peer_remove_batch(inner, peer_id, batch_id, ids);
    }
    remove_received_files(files);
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
