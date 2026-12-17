use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tauri::{AppHandle, Emitter, State};

use crate::core::model::{
    BatchFavorite, BatchFilesPage, BatchRemoveAction, BatchRetryingEvent, BatchSummary,
    ChatMessage, HistoryPage, MessageAction, MessagesCleared, TransferEvent, TransferPause,
};
use crate::core::state::AppState;
use crate::common::util;
use crate::net::sender;
use crate::t;

/// 单条撤回通知的超时：对端离线或长时间不回包时不能把 invoke 一直挂住
const RECALL_NOTIFY_TIMEOUT: Duration = Duration::from_secs(3);

/// 后台通知对方删除这些消息
///
/// 本地删除已经完成，对端是否可达不应影响本次操作返回：通知放进异步任务并逐条超时，
/// 避免大批量撤回时前端 invoke 长时间等不到响应。
fn notify_peer_remove(state: Arc<AppState>, peer_id: String, ids: Vec<String>) {
    if ids.is_empty() {
        return;
    }
    tokio::spawn(async move {
        let peer = {
            let peers = state.peers.lock().unwrap();
            peers.get(&peer_id).cloned()
        };
        let Some(peer) = peer else {
            return;
        };
        for id in ids {
            notify_one_removed(&state, &peer, id).await;
        }
    });
}

/// 后台通知对方按批次号整批撤回：一次请求让对方删除整个批次的消息；
/// 对端不支持批量接口（旧版本 404）时回退为逐条通知
fn notify_peer_remove_batch(
    state: Arc<AppState>,
    peer_id: String,
    batch_id: String,
    ids: Vec<String>,
) {
    if ids.is_empty() {
        return;
    }
    tokio::spawn(async move {
        let peer = {
            let peers = state.peers.lock().unwrap();
            peers.get(&peer_id).cloned()
        };
        let Some(peer) = peer else {
            return;
        };
        let url = format!("http://{}:{}/api/message/remove-batch", peer.ip, peer.port);
        let action = BatchRemoveAction {
            batch_id,
            from: state.self_id.clone(),
            from_name: state.nickname(),
            from_ip: util::primary_ip(),
            ts: util::now_ms(),
        };
        let request = state.client.post(&url).json(&action).send();
        let ok = matches!(
            tokio::time::timeout(RECALL_NOTIFY_TIMEOUT, request).await,
            Ok(Ok(response)) if response.status().is_success()
        );
        if !ok {
            for id in ids {
                notify_one_removed(&state, &peer, id).await;
            }
        }
    });
}

/// 单条撤回通知：逐条超时，对端离线时不把整个通知任务拖死
async fn notify_one_removed(state: &Arc<AppState>, peer: &crate::core::model::Peer, id: String) {
    let url = format!("http://{}:{}/api/message/remove", peer.ip, peer.port);
    let action = MessageAction {
        id,
        from: state.self_id.clone(),
        from_name: state.nickname(),
        from_ip: util::primary_ip(),
        ts: util::now_ms(),
    };
    let request = state.client.post(&url).json(&action).send();
    let _ = tokio::time::timeout(RECALL_NOTIFY_TIMEOUT, request).await;
}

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

/// 按批次分页读取文件，附带当前页文件是否存在
#[tauri::command]
pub fn get_batch_files_page(
    state: State<'_, Arc<AppState>>,
    batch_id: String,
    offset: usize,
    limit: usize,
) -> BatchFilesPage {
    state.history.batch_page(&batch_id, offset, limit)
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

/// 后台逐条通知对端删除对应接收卡片；失败不影响本地取消
fn notify_peer_upload_cancel(state: Arc<AppState>, peer_id: String, ids: Vec<String>) {
    tokio::spawn(async move {
        let peer = state.peers.lock().unwrap().get(&peer_id).cloned();
        let Some(peer) = peer else {
            return;
        };
        let url = format!("http://{}:{}/api/upload/cancel", peer.ip, peer.port);
        let from_ip = util::primary_ip();
        for id in ids {
            let action = MessageAction {
                id,
                from: state.self_id.clone(),
                from_name: state.nickname(),
                from_ip: from_ip.clone(),
                ts: util::now_ms(),
            };
            let request = state.client.post(&url).json(&action).send();
            let _ = tokio::time::timeout(RECALL_NOTIFY_TIMEOUT, request).await;
        }
    });
}

/// 发送端整批取消：一次标记 + 一次扫描批量更新状态 + 单个批量事件，
/// 替代前端逐个 invoke cancel_receive（上万文件时是上万次 IPC × 全表扫描）
#[tauri::command]
pub async fn cancel_sends(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    ids: Vec<String>,
    peer_id: String,
) -> Result<(), String> {
    if ids.is_empty() {
        return Ok(());
    }
    let inner = state.inner().clone();
    for id in &ids {
        inner.mark_upload_cancelled(id);
        // 唤醒可能处于暂停等待的上传任务，让其立即观察到取消标记
        if let Some(control) = inner.send_control(id) {
            let _ = control.set_paused(false);
        }
    }
    let updated = inner.history.set_transfer_status_many(&ids, "canceled");
    if !updated.is_empty() {
        // 取消是终态：立即落盘，确保本命令返回成功时状态已持久化。
        // 否则只标脏等 400ms 合并写，期间强杀进程会残留 sending/pending，重启后复活。
        inner.history.persist_now();
        let _ = app.emit("chat-messages", &updated);
        let events: Vec<TransferEvent> = updated
            .iter()
            .map(|message| TransferEvent {
                id: message.id.clone(),
                peer_id: message.peer_id.clone(),
                direction: "out".to_string(),
                file_name: message.file_name.clone().unwrap_or_default(),
                size: message.file_size.unwrap_or(0),
                transferred: message.transferred,
                status: "canceled".to_string(),
            })
            .collect();
        let _ = app.emit("transfers", &events);
    }
    notify_peer_upload_cancel(inner, peer_id, ids);
    Ok(())
}

/// 接收方取消正在接收的文件：通知发送方、清理本地消息与临时文件
/// 取消发送（direction=out）时消息保留并标记为已取消，唯一可执行操作是删除
#[tauri::command]
pub async fn cancel_receive(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
    peer_id: String,
) -> Result<(), String> {
    let inner = state.inner().clone();
    inner.mark_upload_cancelled(&id);
    // 取消接收：先删本地断点续传临时文件与会话，再通知对方停止上传
    crate::net::server::discard_upload_session(&inner, &id).await;

    let peer = inner.peers.lock().unwrap().get(&peer_id).cloned();
    if let Some(peer) = peer {
        let action = MessageAction {
            id: id.clone(),
            from: inner.self_id.clone(),
            from_name: inner.nickname(),
            from_ip: util::primary_ip(),
            ts: util::now_ms(),
        };
        let url = format!("http://{}:{}/api/upload/cancel", peer.ip, peer.port);
        let _ = inner.client.post(url).json(&action).send().await;
    }

    // 取消发送：不删除消息，标记为已取消并回执前端
    if inner
        .history
        .all()
        .into_iter()
        .any(|message| message.id == id && message.direction == "out")
    {
        if let Some(updated) = inner.history.set_status(&id, "canceled") {
            let _ = app.emit(
                "transfer",
                crate::core::model::TransferEvent {
                    id,
                    peer_id,
                    direction: "out".to_string(),
                    file_name: updated.file_name.unwrap_or_default(),
                    size: updated.file_size.unwrap_or(0),
                    transferred: updated.transferred,
                    status: "canceled".to_string(),
                },
            );
        }
        return Ok(());
    }

    inner.history.remove(&id);
    let _ = app.emit("message-removed", &id);
    let notice_id = format!("{id}-notice");
    inner.history.remove(&notice_id);
    let _ = app.emit("message-removed", &notice_id);
    let _ = app.emit(
        "transfer",
        crate::core::model::TransferEvent {
            id: id.clone(),
            peer_id,
            direction: "in".to_string(),
            file_name: String::new(),
            size: 0,
            transferred: 0,
            status: "failed".to_string(),
        },
    );
    Ok(())
}

/// 仅返回每个设备的最新一条消息，用于会话列表
#[tauri::command]
pub fn get_history_summaries(state: State<'_, Arc<AppState>>) -> Vec<ChatMessage> {
    state.history.summaries()
}

/// 按游标分页读取单个会话的历史记录
#[tauri::command]
pub fn get_history_page(
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    before_id: Option<String>,
    limit: usize,
) -> HistoryPage {
    state
        .history
        .page(&peer_id, before_id.as_deref(), limit)
}

/// 批次摘要对账：传输期间前端定时拉取最新进度，漏事件后卡片也能回到真实状态
#[tauri::command]
pub fn get_batch_summaries(
    state: State<'_, Arc<AppState>>,
    batch_ids: Vec<String>,
) -> Vec<BatchSummary> {
    state.history.batch_summaries(&batch_ids)
}

/// 上传队列快照：按批聚合，前端用它展示多个并发批次的排队 / 在途状态
#[tauri::command]
pub fn get_upload_queue(state: State<'_, Arc<AppState>>) -> crate::net::uploader::UploadQueueSnapshot {
    state.upload_scheduler.snapshot()
}

#[tauri::command]
pub async fn send_text(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    text: String,
    rich: Option<bool>,
) -> Result<ChatMessage, String> {
    let inner = state.inner().clone();
    let is_rich = rich.unwrap_or(false);

    if text.trim().is_empty() {
        return Err(t!("backend.commands.messageRequired"));
    }

    let peer = {
        let peers = inner.peers.lock().unwrap();
        peers.get(&peer_id).cloned()
    };

    let Some(peer) = peer else {
        // 对方离线：先落库为待发消息，等其上线后自动补发
        return sender::queue_text(&app, &inner, &peer_id, text, is_rich);
    };

    // 富文本消息可能内嵌图片 data URL，不能按普通长文本转成文件。
    let long_text_chars = if is_rich { 10 * 1024 * 1024 } else { 2000 };
    if text.chars().count() > long_text_chars {
        let dir = inner.data_dir.join("long-text");
        std::fs::create_dir_all(&dir).map_err(|err| t!("backend.commands.createTextDirFailed", err = err))?;
        let file_name = t!("backend.commands.longTextFile", ts = util::now_ms());
        let path = dir.join(&file_name);
        std::fs::write(&path, text.as_bytes())
            .map_err(|err| t!("backend.commands.saveLongTextFailed", err = err))?;
        return sender::start_send_file(&app, &inner, &peer, path, None, None);
    }

    sender::send_text(&app, &inner, &peer, text, is_rich).await
}

/// 批量发送返回的摘要：只带批次信息与前 40 条预览，完整消息由 chat-messages 分片事件送达
const SEND_RESULT_PREVIEW: usize = 40;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SendFilesResult {
    batch_id: Option<String>,
    total: usize,
    total_bytes: u64,
    /// 整批是否进入离线待发队列（status = pending）
    queued: bool,
    preview: Vec<ChatMessage>,
}

#[tauri::command]
pub async fn send_files(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    paths: Vec<String>,
    // 与 paths 一一对应的相对路径（拖入文件夹时保留目录结构），可为空或含空值
    rel_paths: Option<Vec<Option<String>>>,
) -> Result<SendFilesResult, String> {
    let inner = state.inner().clone();
    let peer = {
        let peers = inner.peers.lock().unwrap();
        peers.get(&peer_id).cloned()
    };
    let rels = rel_paths.unwrap_or_default();
    // 相对路径与路径一一配对，后续过滤无效文件时同步丢弃
    let sources: Vec<(PathBuf, Option<String>)> = paths
        .into_iter()
        .enumerate()
        .map(|(index, path)| (PathBuf::from(path), rels.get(index).cloned().flatten()))
        .collect();
    let app = app.clone();
    let inner = inner.clone();
    let peer_id = peer_id.clone();
    // 超过阈值的多文件发送归为同一批，接收端只提醒一次并归入同一文件夹
    let batch_id =
        (sources.len() > util::BATCH_FILE_COUNT_THRESHOLD).then(|| uuid::Uuid::new_v4().to_string());
    // 大批量文件准备阶段包含上万次阻塞 stat，放到阻塞线程池执行，
    // 避免占死 async worker 让前端长时间等不到响应
    let prepared = tauri::async_runtime::spawn_blocking(move || {
        let Some(peer) = peer else {
            // 对方离线：文件进入待发队列，等其上线后自动上传
            return sender::queue_files(&app, &inner, &peer_id, sources);
        };
        // 批次号会交给 start_send_files 复核：有效文件数不足阈值时不合并
        sender::start_send_files(&app, &inner, &peer, sources, batch_id)
    })
    .await
    .map_err(|err| err.to_string())?;
    let prepared = prepared?;
    let total = prepared.len();
    let batch_id = prepared.first().and_then(|message| message.batch_id.clone());
    let total_bytes = prepared
        .iter()
        .map(|message| message.file_size.unwrap_or(0))
        .sum();
    let queued = !prepared.is_empty() && prepared.iter().all(|message| message.status == "pending");
    let preview: Vec<ChatMessage> = prepared.iter().take(SEND_RESULT_PREVIEW).cloned().collect();
    Ok(SendFilesResult {
        batch_id,
        total,
        total_bytes,
        queued,
        preview,
    })
}

/// 重新发送失败的文件：复用原消息卡片，从已传断点继续上传
#[tauri::command]
pub async fn retry_send(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<ChatMessage, String> {
    let inner = state.inner().clone();
    let mut message = inner
        .history
        .all()
        .into_iter()
        .find(|message| message.id == id)
        .ok_or_else(|| t!("backend.commands.sendTaskMissing"))?;
    if message.direction != "out" || message.kind == "text" {
        return Err(t!("backend.commands.notFileTask"));
    }
    if message.status != "failed" {
        return Ok(message);
    }
    let path = message
        .file_path
        .clone()
        .ok_or_else(|| t!("backend.commands.fileGone"))?;
    let source = PathBuf::from(&path);
    let size = std::fs::metadata(&source)
        .map_err(|_| t!("backend.commands.fileGone"))?
        .len();
    let peer = inner
        .peers
        .lock()
        .unwrap()
        .get(&message.peer_id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.targetOffline"))?;
    if peer.port == 0 {
        return Err(t!("common.peerPortPending"));
    }
    message.file_size = Some(size);
    message.status = "sending".to_string();
    message.error_message = None;
    let stored = inner.history.upsert(message);
    let _ = app.emit("chat-message", &stored);
    sender::resume_send_file(&app, &inner, &peer, source, stored.clone(), size)?;
    crate::net::socket::spawn_transfer_control(&inner, &peer, "resume", &stored.id);
    Ok(stored)
}

/// 进入文件列表 / 收藏时扫描：把已中断或长时间无进展的传输标记为失败
#[tauri::command]
pub async fn scan_file_statuses(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<ChatMessage>, String> {
    const RECEIVE_STALE_MS: u128 = 20_000;
    let inner = state.inner().clone();
    // 上万条消息的全库扫描与写回放到阻塞线程，避免同步命令占住主线程
    tauri::async_runtime::spawn_blocking(move || {
        let mut changed = Vec::new();
        for mut message in inner.history.all() {
            if message.kind != "file" {
                continue;
            }
            let interrupted = message
                .error_message
                .as_deref()
                .map(|value| !value.trim().is_empty())
                .unwrap_or(false);
            let failed = match message.status.as_str() {
                // 接收中但长时间没有收到任何数据
                "receiving" => inner
                    .receive_idle(&message.id)
                    .map(|idle| idle.as_millis() > RECEIVE_STALE_MS)
                    .unwrap_or(true),
                // 中断导致的暂停在扫描时转为失败，露出重传入口
                "paused" => interrupted,
                // 发送中但已没有上传任务
                "sending" => {
                    message.direction == "out" && inner.send_control(&message.id).is_none()
                }
                _ => false,
            };
            if !failed {
                continue;
            }
            message.status = "failed".to_string();
            message.error_message = Some(t!("common.transferInterrupted"));
            inner.clear_receive_activity(&message.id);
            inner.remove_send_control(&message.id);
            changed.push(message);
        }
        // 一次写回，替代逐条 upsert 的 O(n²)；失败状态分片下发
        let stored = inner.history.upsert_many(changed);
        if stored.is_empty() {
            return stored;
        }
        // 先标记重传中再下发失败状态，避免批次卡片闪回九宫格
        let mut batches: HashMap<String, &ChatMessage> = HashMap::new();
        for message in &stored {
            if message.direction != "out" {
                continue;
            }
            if let Some(batch_id) = message.batch_id.as_ref() {
                batches.entry(batch_id.clone()).or_insert(message);
            }
        }
        for message in batches.values() {
            note_batch_file_failed(&app, &inner, message);
        }
        sender::emit_messages(&app, &stored);
        let events: Vec<TransferEvent> = stored
            .iter()
            .map(|message| TransferEvent {
                id: message.id.clone(),
                peer_id: message.peer_id.clone(),
                direction: message.direction.clone(),
                file_name: message.file_name.clone().unwrap_or_default(),
                size: message.file_size.unwrap_or_default(),
                transferred: message.transferred,
                status: "failed".to_string(),
            })
            .collect();
        for chunk in events.chunks(500) {
            let _ = app.emit("transfers", chunk);
        }
        stored
    })
    .await
    .map_err(|err| err.to_string())
}

/// 接收方请求对方重传失败的文件
#[tauri::command]
pub async fn retry_receive(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<ChatMessage, String> {
    let inner = state.inner().clone();
    let mut message = inner
        .history
        .all()
        .into_iter()
        .find(|message| message.id == id)
        .ok_or_else(|| t!("backend.commands.sendTaskMissing"))?;
    if message.direction != "in" || message.kind == "text" {
        return Err(t!("backend.commands.notFileTask"));
    }
    if message.status != "failed" && message.status != "paused" {
        return Err(t!("common.transferEnded"));
    }
    let peer = inner
        .peers
        .lock()
        .unwrap()
        .get(&message.peer_id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.targetOffline"))?;
    if peer.port == 0 {
        return Err(t!("common.peerPortPending"));
    }
    let action = MessageAction {
        id: id.clone(),
        from: inner.self_id.clone(),
        from_name: inner.nickname(),
        from_ip: util::primary_ip(),
        ts: util::now_ms(),
    };
    let response = inner
        .client
        .post(format!("http://{}:{}/api/upload/retry", peer.ip, peer.port))
        .json(&action)
        .send()
        .await
        .map_err(|_| t!("backend.commands.targetOffline"))?;
    if !response.status().is_success() {
        return Err(t!("backend.commands.retryRejected"));
    }
    inner.clear_upload_cancel(&id);
    // 给发送方留出重新发起上传的时间，避免紧接着的扫描又判失败
    inner.mark_receive_activity(&id);
    message.status = "receiving".to_string();
    message.error_message = None;
    let stored = inner.history.upsert(message.clone());
    let _ = app.emit("chat-message", &stored);
    let _ = app.emit(
        "transfer",
        TransferEvent {
            id: stored.id.clone(),
            peer_id: stored.peer_id.clone(),
            direction: "in".to_string(),
            file_name: stored.file_name.clone().unwrap_or_default(),
            size: stored.file_size.unwrap_or_default(),
            transferred: stored.transferred,
            status: "receiving".to_string(),
        },
    );
    Ok(stored)
}

/// 接收方暂停 / 继续接收：同步发送方暂停状态
#[tauri::command]
pub async fn set_receive_paused(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
    paused: bool,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let mut message = inner
        .history
        .all()
        .into_iter()
        .find(|message| message.id == id)
        .ok_or_else(|| t!("backend.commands.sendTaskMissing"))?;
    if message.direction != "in" || message.kind == "text" {
        return Err(t!("backend.commands.notFileTask"));
    }
    if message.status != "receiving" && message.status != "paused" {
        return Err(t!("common.transferEnded"));
    }
    let peer = inner
        .peers
        .lock()
        .unwrap()
        .get(&message.peer_id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.notifyPeerFailed"))?;

    let payload = TransferPause {
        id: id.clone(),
        paused,
        from: inner.self_id.clone(),
    };
    // 先落暂停标记，确保暂停瞬间在途分片的进度事件仍显示为暂停状态
    inner.set_upload_paused(&id, paused);
    let result = async {
        let response = inner
            .client
            .post(format!("http://{}:{}/api/upload/pause", peer.ip, peer.port))
            .json(&payload)
            .send()
            .await
            .map_err(|_| t!("backend.commands.notifyPeerFailed"))?;
        if !response.status().is_success() {
            return Err(t!("backend.commands.notifyPeerFailed"));
        }
        Ok(())
    }
    .await;
    if let Err(err) = result {
        inner.set_upload_paused(&id, !paused);
        return Err(err);
    }

    message.status = if paused { "paused" } else { "receiving" }.to_string();
    message.error_message = None;
    let stored = inner.history.upsert(message);
    let _ = app.emit("chat-message", &stored);
    Ok(())
}

/// 通知对方整批暂停 / 取消的请求体
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct BatchControlPayload {
    batch_id: String,
    paused: bool,
    from: String,
}

/// 把整批控制请求发给对方；失败时返回错误供调用方回滚
async fn send_batch_control<P: serde::Serialize + ?Sized>(
    inner: &Arc<AppState>,
    peer_id: &str,
    path: &str,
    payload: &P,
) -> Result<(), String> {
    let peer = inner.peers.lock().unwrap().get(peer_id).cloned();
    let Some(peer) = peer else {
        return Err(t!("backend.commands.notifyPeerFailed"));
    };
    let request = inner
        .client
        .post(format!("http://{}:{}{path}", peer.ip, peer.port))
        .json(payload)
        .send();
    let sent = tokio::time::timeout(std::time::Duration::from_secs(3), request).await;
    match sent {
        Ok(Ok(response)) if response.status().is_success() => Ok(()),
        _ => Err(t!("backend.commands.notifyPeerFailed")),
    }
}

/// 接收方暂停 / 继续整批接收：本地标记 + 通知对方暂停该批次剩余文件
#[tauri::command]
pub async fn set_receive_batch_paused(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    batch_id: String,
    peer_id: String,
    paused: bool,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let targets: Vec<ChatMessage> = inner
        .history
        .all()
        .into_iter()
        .filter(|message| {
            message.direction == "in"
                && message.batch_id.as_deref() == Some(batch_id.as_str())
                && matches!(message.status.as_str(), "receiving" | "paused")
        })
        .collect();
    let ids: Vec<String> = targets.iter().map(|message| message.id.clone()).collect();
    for message in targets {
        // 暂停期间接收看门狗不判定为传输中断
        inner.set_upload_paused(&message.id, paused);
        let mut message = message;
        message.status = if paused { "paused" } else { "receiving" }.to_string();
        message.error_message = None;
        let stored = inner.history.upsert(message);
        let _ = app.emit("chat-message", &stored);
    }
    let payload = BatchControlPayload {
        batch_id,
        paused,
        from: inner.self_id.clone(),
    };
    if let Err(err) = send_batch_control(&inner, &peer_id, "/api/batch/pause", &payload).await {
        // 对方没收到暂停指令就不改本地状态，避免界面显示暂停但文件还在传
        for id in ids {
            inner.set_upload_paused(&id, !paused);
            if let Some(stored) = inner
                .history
                .set_status(&id, if paused { "receiving" } else { "paused" })
            {
                let _ = app.emit("chat-message", &stored);
            }
        }
        return Err(err);
    }
    Ok(())
}

/// 接收方取消整批接收：删除本批次的接收卡片，并让对方停止剩余文件
#[tauri::command]
pub async fn cancel_receive_batch(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    batch_id: String,
    peer_id: String,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let targets: Vec<ChatMessage> = inner
        .history
        .all()
        .into_iter()
        .filter(|message| {
            message.direction == "in" && message.batch_id.as_deref() == Some(batch_id.as_str())
        })
        .collect();
    let ids: Vec<String> = targets.iter().map(|message| message.id.clone()).collect();
    for id in &ids {
        // 标记取消后，对方对已完成分片之外的上传会被直接拒绝
        inner.mark_upload_cancelled(id);
        inner.set_upload_paused(id, false);
        // 删除断点续传的临时文件与会话
        crate::net::server::discard_upload_session(&inner, id).await;
    }
    inner.history.remove_many(&ids);
    let _ = app.emit("messages-removed", &ids);
    let _ = app.emit("batch-removed", &batch_id);
    let payload = BatchControlPayload {
        batch_id,
        paused: false,
        from: inner.self_id.clone(),
    };
    if let Err(err) = send_batch_control(&inner, &peer_id, "/api/batch/cancel", &payload).await {
        // 本地已清理完成，对方没收到只是提醒一下，避免剩余文件继续白传
        let _ = app.emit("notice", err);
    }
    Ok(())
}

/// 批次收尾检查防抖：最后几个文件的完成事件可能挨得很近
const AUTO_RETRY_CHECK_DELAY_MS: u64 = 600;

#[derive(Default)]
struct BatchRetryTracker {
    /// 出现过失败、等待自动重传的批次
    pending: HashSet<String>,
    /// 已排定收尾检查的批次
    scheduled: HashSet<String>,
    /// 已通知处于重传中的批次
    retrying: HashSet<String>,
    /// 批次对应的设备，重传状态变化时通知对端
    peers: HashMap<String, String>,
}

static BATCH_RETRY: Mutex<Option<BatchRetryTracker>> = Mutex::new(None);

fn with_batch_retry<R>(action: impl FnOnce(&mut BatchRetryTracker) -> R) -> R {
    let mut guard = BATCH_RETRY.lock().unwrap();
    action(guard.get_or_insert_with(BatchRetryTracker::default))
}

/// 通知对端批次的重传状态
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct BatchRetryingPayload {
    batch_id: String,
    retrying: bool,
    from: String,
}

/// 批次内文件上传完成：若该批出现过失败，继续安排收尾检查
pub(crate) fn note_batch_file_settled(app: &AppHandle, state: &Arc<AppState>, batch_id: &str) {
    let pending = with_batch_retry(|tracker| tracker.pending.contains(batch_id));
    if pending {
        schedule_batch_retry_check(app, state, batch_id);
    }
}

/// 批次内文件上传失败：只在用户已发起的重传轮次内继续安排收尾检查；
/// 普通失败仅保留状态，不再自动重传。用户点“重试失败文件”时由 begin_batch_retry 开启轮次。
pub(crate) fn note_batch_file_failed(
    app: &AppHandle,
    state: &Arc<AppState>,
    message: &ChatMessage,
) {
    let Some(batch_id) = message.batch_id.clone() else {
        return;
    };
    let in_retry = with_batch_retry(|tracker| tracker.pending.contains(&batch_id));
    if in_retry {
        schedule_batch_retry_check(app, state, &batch_id);
    }
}

/// 手动重试整批失败文件：同样让两端卡片保持到本轮重传结束
pub(crate) fn begin_batch_retry(app: &AppHandle, state: &Arc<AppState>, batch_id: &str) {
    let peer_id = state
        .history
        .batch_messages(batch_id, "out")
        .first()
        .map(|message| message.peer_id.clone());
    with_batch_retry(|tracker| {
        tracker.pending.insert(batch_id.to_string());
        if let Some(peer_id) = peer_id {
            tracker.peers.insert(batch_id.to_string(), peer_id);
        }
    });
    mark_batch_retrying(app, state, batch_id, true);
    schedule_batch_retry_check(app, state, batch_id);
}

/// 取消 / 删除批次时清理自动重传状态，避免残留标记卡住接收端
pub(crate) fn clear_batch_retry(app: &AppHandle, state: &Arc<AppState>, batch_id: &str) {
    finish_batch_retry(app, state, batch_id);
}

fn schedule_batch_retry_check(app: &AppHandle, state: &Arc<AppState>, batch_id: &str) {
    let inserted = with_batch_retry(|tracker| tracker.scheduled.insert(batch_id.to_string()));
    if !inserted {
        return;
    }
    let app = app.clone();
    let state = state.clone();
    let batch_id = batch_id.to_string();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(AUTO_RETRY_CHECK_DELAY_MS)).await;
        with_batch_retry(|tracker| {
            tracker.scheduled.remove(&batch_id);
        });
        let check_app = app.clone();
        let check_state = state.clone();
        let check_batch = batch_id.clone();
        // 扫描整批 + 逐个 stat 源文件，放阻塞线程避免占用异步 worker
        let _ = tauri::async_runtime::spawn_blocking(move || {
            check_batch_retry(&check_app, &check_state, &check_batch);
        })
        .await;
    });
}

/// 本批没有在途 / 暂停文件后检查失败文件：逐个重传，每个文件最多一次机会。
/// 文件丢失标记 missing，机会用尽仍失败标记 abandoned。
fn check_batch_retry(app: &AppHandle, state: &Arc<AppState>, batch_id: &str) {
    // 批次可能已被取消失效：迟到的检查任务不能再把文件拉起来
    let pending = with_batch_retry(|tracker| tracker.pending.contains(batch_id));
    if !pending {
        return;
    }
    let messages = state.history.batch_messages(batch_id, "out");
    // 等其他文件全部结束（含暂停）再重传，避免与在途任务争抢槽位
    if messages.iter().any(|message| {
        matches!(message.status.as_str(), "sending" | "pending" | "paused")
    }) {
        // 后续完成 / 恢复事件会再次触发检查
        return;
    }
    // 逐个处理失败文件：记录丢失、放弃或重新入队，返回本轮实际重启的数量
    let restarted = sender::retry_failed_files(app, state, batch_id);
    if restarted.is_empty() {
        finish_batch_retry(app, state, batch_id);
    }
    // 有重启则保持 pending：这些文件结束后会再次触发检查
}

fn finish_batch_retry(app: &AppHandle, state: &Arc<AppState>, batch_id: &str) {
    let (was_retrying, peer_id) = with_batch_retry(|tracker| {
        tracker.pending.remove(batch_id);
        tracker.scheduled.remove(batch_id);
        (tracker.retrying.remove(batch_id), tracker.peers.remove(batch_id))
    });
    if was_retrying {
        set_batch_retrying(app, state, batch_id, false, peer_id.as_deref());
    }
}

fn mark_batch_retrying(app: &AppHandle, state: &Arc<AppState>, batch_id: &str, retrying: bool) {
    let changed = with_batch_retry(|tracker| {
        if retrying {
            tracker.retrying.insert(batch_id.to_string())
        } else {
            tracker.retrying.remove(batch_id)
        }
    });
    if !changed {
        return;
    }
    let peer_id = with_batch_retry(|tracker| tracker.peers.get(batch_id).cloned());
    set_batch_retrying(app, state, batch_id, retrying, peer_id.as_deref());
}

/// 写回批次重传标记并广播：本地事件立即更新卡片，远端通过批次控制接口同步
fn set_batch_retrying(
    app: &AppHandle,
    state: &Arc<AppState>,
    batch_id: &str,
    retrying: bool,
    peer_id: Option<&str>,
) {
    state.history.set_batch_retrying(batch_id, retrying);
    let _ = app.emit(
        "batch-retrying",
        BatchRetryingEvent {
            batch_id: batch_id.to_string(),
            retrying,
        },
    );
    let Some(peer_id) = peer_id else {
        return;
    };
    let inner = state.clone();
    let peer = peer_id.to_string();
    let batch_id = batch_id.to_string();
    tauri::async_runtime::spawn(async move {
        let payload = BatchRetryingPayload {
            batch_id,
            retrying,
            from: inner.self_id.clone(),
        };
        let _ = send_batch_control(&inner, &peer, "/api/batch/retrying", &payload).await;
    });
}

/// 发送方暂停 / 继续整批发送：只影响仍在传输或排队（对方离线）的文件，
/// 已完成 / 失败 / 已取消的不动
#[tauri::command]
pub async fn set_send_batch_paused(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    batch_id: String,
    paused: bool,
) -> Result<(), String> {
    let inner = state.inner().clone();
    // 整批扫描、状态写回与消息下发都要遍历上万条消息：放到阻塞线程，
    // 避免同步命令占住主线程导致点击暂停 / 继续时界面卡住
    tauri::async_runtime::spawn_blocking(move || {
        pause_send_batch(&app, &inner, &batch_id, paused)
    })
    .await
    .map_err(|err| err.to_string())?
}

fn pause_send_batch(
    app: &AppHandle,
    inner: &Arc<AppState>,
    batch_id: &str,
    paused: bool,
) -> Result<(), String> {
    let targets: Vec<ChatMessage> = inner
        .history
        .batch_messages(batch_id, "out")
        .into_iter()
        .filter(|message| matches!(message.status.as_str(), "sending" | "paused" | "pending"))
        .collect();
    let peer_id = targets.first().map(|message| message.peer_id.clone());
    let peer = peer_id
        .as_deref()
        .and_then(|id| inner.peers.lock().unwrap().get(id).cloned());
    // 对端不在线时“继续”不能把文件置为 sending：没有上传任务会一直悬着，
    // 应回到 pending 待发队列，等上线广播后自动补发
    let online = peer.as_ref().map(|item| item.port > 0).unwrap_or(false);
    // 已经开始传输的文件需要通知对方同步暂停；排队中的文件轮到时自然会停在闸门前
    let started: Vec<String> = targets
        .iter()
        .filter(|message| message.transferred > 0)
        .map(|message| message.id.clone())
        .collect();
    // 断线暂停后原上传任务已结束：继续时按文件重新拉起断点续传
    let mut restarted: Vec<(usize, PathBuf, u64)> = Vec::new();
    let mut changed = Vec::new();
    for mut message in targets {
        let was_network = message.pause_reason.as_deref() == Some("network");
        match inner.send_control(&message.id) {
            Some(control) => {
                if control.set_paused(paused).is_err() {
                    continue;
                }
                // 从断线暂停恢复的在途任务连接可能已失效，失败时回到暂停而不是判失败
                if !paused && was_network {
                    inner.mark_resumed_wakeup(&message.id);
                }
                message.status = if paused { "paused" } else { "sending" }.to_string();
            }
            None if !paused => {
                if !online {
                    // 离线队列里的文件：恢复成待发，等对端上线后自动补发
                    if message.status == "pending" && message.pause_reason.is_none() {
                        continue;
                    }
                    message.status = "pending".to_string();
                } else {
                    let Some(path) = message.file_path.clone().map(PathBuf::from) else {
                        continue;
                    };
                    let size = match std::fs::metadata(&path) {
                        Ok(meta) if meta.is_file() => meta.len(),
                        _ => continue,
                    };
                    restarted.push((changed.len(), path, size));
                    message.file_size = Some(size);
                    message.status = "sending".to_string();
                }
            }
            None => {
                // 离线排队中、尚未开始上传的文件：暂停后不再随对端上线自动补发
                message.status = "paused".to_string();
            }
        }
        message.pause_reason = if paused {
            Some("user".to_string())
        } else {
            None
        };
        message.error_message = None;
        changed.push(message);
    }
    let stored = inner.history.upsert_many(changed);
    if !stored.is_empty() {
        sender::emit_messages(app, &stored);
    }
    // 调度器同步排队状态：暂停的批次不再取槽；继续时把仍暂停的项插回队首
    if paused {
        inner.upload_scheduler.pause_group(app, batch_id);
    } else {
        inner.upload_scheduler.resume_group(app, inner, batch_id);
    }
    // 用写回结果的下标直接取消息，避免逐个 id 全量扫描历史（上万文件时是 O(n²)）
    for (index, path, size) in restarted {
        let Some(message) = stored.get(index).cloned() else {
            continue;
        };
        let peer = inner.peers.lock().unwrap().get(&message.peer_id).cloned();
        if let Some(peer) = peer.filter(|item| item.port > 0) {
            let _ = sender::resume_send_file(app, inner, &peer, path, message, size);
        }
    }
    if let Some(peer) = peer {
        // 在途文件的逐条推送：接收端立即冻结分片会话，避免看门狗把暂停误判为中断
        for id in started {
            crate::net::socket::spawn_transfer_control(
                inner,
                &peer,
                if paused { "pause" } else { "resume" },
                &id,
            );
        }
        // 批次级通知：接收端整批卡片同步暂停 / 继续（含已建会话但还没收到数据的文件）
        let payload = BatchControlPayload {
            batch_id: batch_id.to_string(),
            paused,
            from: inner.self_id.clone(),
        };
        let control_state = inner.clone();
        let control_peer = peer.id.clone();
        // 阻塞线程上没有 tokio 运行时上下文，必须走 tauri 的运行时
        tauri::async_runtime::spawn(async move {
            let _ = send_batch_control(&control_state, &control_peer, "/api/batch/pause", &payload)
                .await;
        });
    }
    Ok(())
}

/// 发送方取消整批发送：剩余文件标记为已取消，并让接收方移除该批次的接收卡片
#[tauri::command]
pub async fn cancel_send_batch(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    batch_id: String,
    peer_id: String,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let out_msgs = inner.history.batch_messages(&batch_id, "out");
    let in_count = inner.history.batch_messages(&batch_id, "in").len();
    let mut status_counts: HashMap<&str, usize> = HashMap::new();
    for m in &out_msgs {
        *status_counts.entry(m.status.as_str()).or_insert(0) += 1;
    }
    eprintln!(
        "[cancel_send_batch] enter batch_id={} peer_id={} out_msgs={} in_msgs={} status_counts={:?}",
        batch_id,
        peer_id,
        out_msgs.len(),
        in_count,
        status_counts
    );
    for m in out_msgs.iter().take(10) {
        eprintln!(
            "[cancel_send_batch] sample id={} status={} name={:?}",
            m.id, m.status, m.file_name
        );
    }
    let ids: Vec<String> = out_msgs.iter().map(|message| message.id.clone()).collect();
    // 排队项一次摘除，避免上万文件逐个抢槽后才检查取消标记
    inner.upload_scheduler.cancel_group(&app, &batch_id);
    let mut with_control = 0usize;
    for id in &ids {
        inner.mark_upload_cancelled(id);
        // 唤醒可能处于暂停等待的上传任务，让其立即观察到取消标记
        if let Some(control) = inner.send_control(id) {
            with_control += 1;
            let _ = control.set_paused(false);
        }
    }
    eprintln!(
        "[cancel_send_batch] marked ids={} with_send_control={}",
        ids.len(),
        with_control
    );
    let updated = inner.history.set_transfer_status_many(&ids, "canceled");
    let updated_ids: HashSet<&str> = updated.iter().map(|m| m.id.as_str()).collect();
    let mut not_updated_status: HashMap<&str, usize> = HashMap::new();
    for m in &out_msgs {
        if !updated_ids.contains(m.id.as_str()) {
            *not_updated_status.entry(m.status.as_str()).or_insert(0) += 1;
        }
    }
    eprintln!(
        "[cancel_send_batch] status_updated={} not_updated={:?}",
        updated.len(),
        not_updated_status
    );
    if !updated.is_empty() {
        // 取消是终态：立即落盘，确保本命令返回成功时状态已持久化。
        // 否则只标脏等 400ms 合并写，期间强杀进程会残留 sending/pending，重启后复活。
        inner.history.persist_now();
        // 按批分片下发：取消上万文件时单次数 MB 事件会卡住 WebView
        sender::emit_messages(&app, &updated);
        let events: Vec<TransferEvent> = updated
            .iter()
            .map(|message| TransferEvent {
                id: message.id.clone(),
                peer_id: message.peer_id.clone(),
                direction: "out".to_string(),
                file_name: message.file_name.clone().unwrap_or_default(),
                size: message.file_size.unwrap_or(0),
                transferred: message.transferred,
                status: "canceled".to_string(),
            })
            .collect();
        for chunk in events.chunks(500) {
            let _ = app.emit("transfers", chunk);
        }
        // 取消可能让本批最后几个在途文件归零：推进自动重传的收尾检查
        let batches: HashSet<String> = updated
            .iter()
            .filter_map(|message| message.batch_id.clone())
            .collect();
        for batch_id in batches {
            note_batch_file_settled(&app, &inner, &batch_id);
        }
    }
    // 接收方移除这批未完成的接收卡片；通知失败只提示，不影响本地取消结果
    clear_batch_retry(&app, &inner, &batch_id);
    let payload = BatchControlPayload {
        batch_id,
        paused: false,
        from: inner.self_id.clone(),
    };
    if let Err(err) = send_batch_control(&inner, &peer_id, "/api/batch/cancel", &payload).await {
        eprintln!("[cancel_send_batch] notify peer cancel failed: {}", err);
        let _ = app.emit("notice", err);
    } else {
        eprintln!("[cancel_send_batch] notify peer cancel ok peer_id={}", peer_id);
    }
    eprintln!("[cancel_send_batch] done batch_id={}", payload.batch_id);
    Ok(())
}

/// 发送方重试整批失败的文件：复用原消息，从已传断点继续上传
#[tauri::command]
pub async fn retry_send_batch(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    batch_id: String,
) -> Result<(), String> {
    let inner = state.inner().clone();
    // 手动重试也让两端保持批次卡片，等本轮重传结束再落九宫格
    begin_batch_retry(&app, &inner, &batch_id);
    // 每个文件都要 stat 一次源文件，放到阻塞线程池避免卡住 async worker
    tauri::async_runtime::spawn_blocking(move || {
        sender::retry_failed_batch(&app, &inner, &batch_id);
    })
    .await
    .map_err(|err| err.to_string())?;
    Ok(())
}

/// 接收方重试整批失败的文件：请求对方重新发送该批次
#[tauri::command]
pub async fn retry_receive_batch(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    batch_id: String,
    peer_id: String,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let payload = BatchControlPayload {
        batch_id: batch_id.clone(),
        paused: false,
        from: inner.self_id.clone(),
    };
    send_batch_control(&inner, &peer_id, "/api/batch/retry", &payload).await?;
    // 对方已重新开始上传：本地失败文件回到接收中，避免扫描再次判失败
    let mut changed = Vec::new();
    for mut message in inner.history.all() {
        if message.direction != "in"
            || message.batch_id.as_deref() != Some(batch_id.as_str())
            || !matches!(message.status.as_str(), "failed" | "paused")
        {
            continue;
        }
        inner.clear_upload_cancel(&message.id);
        inner.mark_receive_activity(&message.id);
        message.status = "receiving".to_string();
        message.error_message = None;
        changed.push(message);
    }
    let stored = inner.history.upsert_many(changed);
    if !stored.is_empty() {
        sender::emit_messages(&app, &stored);
    }
    Ok(())
}

/// 文件已存在时用户选择取消：删除卡片并终止等待中的上传
#[tauri::command]
pub fn cancel_send(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let message = inner
        .history
        .all()
        .into_iter()
        .find(|message| message.id == id);
    inner.mark_upload_cancelled(&id);
    inner.upload_scheduler.cancel_ids(&app, &[id.clone()]);
    if let Some(control) = inner.send_control(&id) {
        let _ = control.set_paused(false);
    }
    inner.history.remove(&id);
    let _ = app.emit("message-removed", &id);
    // 取消单个文件可能让本批凑齐终态：推进自动重传的收尾检查
    if let Some(batch_id) = message.as_ref().and_then(|item| item.batch_id.as_deref()) {
        note_batch_file_settled(&app, &inner, batch_id);
    }
    // 通知接收方同步取消：移除卡片并清理已落盘分片
    if let Some(message) = message {
        if let Some(peer) = inner.peers.lock().unwrap().get(&message.peer_id).cloned() {
            crate::net::socket::spawn_transfer_control(&inner, &peer, "cancel", &id);
        }
    }
    Ok(())
}

#[tauri::command]
pub fn set_send_paused(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
    paused: bool,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let mut message = inner
        .history
        .all()
        .into_iter()
        .find(|message| message.id == id)
        .ok_or_else(|| t!("backend.commands.sendTaskMissing"))?;
    if message.direction != "out" || message.kind == "text" {
        return Err(t!("backend.commands.notFileTask"));
    }
    if message.status != "sending" && message.status != "paused" {
        return Err(t!("common.transferEnded"));
    }
    let control = inner.send_control(&id);
    match control {
        Some(control) => control.set_paused(paused)?,
        None => {
            if paused {
                return Err(t!("common.transferEnded"));
            }
            // 任务已结束（如对方掉线被自动暂停）：从断点重新拉起上传
            let path = message
                .file_path
                .clone()
                .ok_or_else(|| t!("backend.commands.fileGone"))?;
            let source = PathBuf::from(&path);
            let size = std::fs::metadata(&source)
                .map_err(|_| t!("backend.commands.fileGone"))?
                .len();
            let peer = inner
                .peers
                .lock()
                .unwrap()
                .get(&message.peer_id)
                .cloned()
                .ok_or_else(|| t!("backend.commands.targetOffline"))?;
            if peer.port == 0 {
                return Err(t!("common.peerPortPending"));
            }
            message.file_size = Some(size);
            message.status = "sending".to_string();
            message.pause_reason = None;
            message.error_message = None;
            let stored = inner.history.upsert(message);
            let _ = app.emit("chat-message", &stored);
            sender::resume_send_file(&app, &inner, &peer, source, stored.clone(), size)?;
            crate::net::socket::spawn_transfer_control(&inner, &peer, "resume", &id);
            return Ok(());
        }
    }
    message.status = if paused { "paused" } else { "sending" }.to_string();
    message.pause_reason = if paused {
        Some("user".to_string())
    } else {
        None
    };
    let stored = inner.history.upsert(message.clone());
    let _ = app.emit("chat-message", &stored);
    if paused {
        inner.upload_scheduler.pause_ids(&app, &[id.clone()]);
    } else {
        inner.upload_scheduler.resume_ids(&app, &inner, &[id.clone()]);
    }
    // 通过 WebSocket 实时通知接收方，避免其只能靠 15 秒看门狗超时感知
    if let Some(peer) = inner.peers.lock().unwrap().get(&stored.peer_id).cloned() {
        crate::net::socket::spawn_transfer_control(
            &inner,
            &peer,
            if paused { "pause" } else { "resume" },
            &id,
        );
    }
    Ok(())
}
