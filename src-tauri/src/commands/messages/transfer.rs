use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use tauri::{AppHandle, Emitter, State};

use crate::common::util;
use crate::core::model::{BatchSummary, ChatMessage, MessageAction, TransferEvent, TransferPause};
use crate::core::state::AppState;
use crate::net::sender::{self, UploadPrepareEvent};
use crate::t;

use super::batch_retry::{note_batch_file_failed, note_batch_file_settled};
use super::common::RECALL_NOTIFY_TIMEOUT;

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
        // 准备阶段每 500 个文件回报一次进度，避免几十万文件时弹窗停在 0
        let progress_app = app.clone();
        let progress_peer = peer_id.clone();
        let progress_batch = batch_id.clone().unwrap_or_default();
        let last_emitted = std::sync::atomic::AtomicUsize::new(0);
        let progress = move |processed: usize, total: usize, bytes: u64| {
            let prev = last_emitted.load(std::sync::atomic::Ordering::Relaxed);
            if processed == total || processed.saturating_sub(prev) >= 500 {
                last_emitted.store(processed, std::sync::atomic::Ordering::Relaxed);
                let _ = progress_app.emit(
                    "upload-prepare",
                    UploadPrepareEvent {
                        batch_id: progress_batch.clone(),
                        peer_id: progress_peer.clone(),
                        processed,
                        total,
                        bytes,
                    },
                );
            }
        };
        // 批次号会交给 start_send_files 复核：有效文件数不足阈值时不合并
        sender::start_send_files(&app, &inner, &peer, sources, batch_id, Some(&progress))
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

/// bulk 建批返回：摘要 + 前 40 条预览，明细由 batch-summary / 批次分页按需提供
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BulkSendResult {
    batch_id: Option<String>,
    total: usize,
    total_bytes: u64,
    queued: bool,
    invalid_count: usize,
    summary: Option<BatchSummary>,
    preview: Vec<ChatMessage>,
}

/// 读取外部拖入结果的前 limit 个路径：陌生设备发送确认弹窗只展示文件名
#[tauri::command]
pub fn peek_drop_batch(token: String, limit: usize, state: State<'_, Arc<AppState>>) -> Vec<String> {
    state.peek_drop_paths(&token, limit.clamp(1, 50))
}

/// 标记 bulk 建批取消：`send_drop_batch` 的过滤 / 建消息循环会尽快终止
#[tauri::command]
pub fn cancel_drop_batch(token: String, state: State<'_, Arc<AppState>>) {
    state.mark_drop_cancelled(&token);
}

/// bulk 大批次建批通道：路径所有权留在后端，只做一次 stat 并直接写历史 / 入队，
/// 避免几十万路径经 IPC 回传 WebView 再整包回传后端。
#[tauri::command]
pub async fn send_drop_batch(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    token: String,
) -> Result<BulkSendResult, String> {
    let inner = state.inner().clone();
    let peer = inner.peers.lock().unwrap().get(&peer_id).cloned();
    if matches!(&peer, Some(item) if item.port == 0) {
        return Err(t!("common.peerPortPending"));
    }
    let app_task = app.clone();
    let inner_task = inner.clone();
    let peer_id_task = peer_id.clone();
    let batch_id = uuid::Uuid::new_v4().to_string();
    let batch_id_task = batch_id.clone();
    let token_task = token.clone();
    // 几十万文件的 stat / 建消息 / 写历史全部放到阻塞线程
    tauri::async_runtime::spawn_blocking(move || {
        let Some((paths, rels)) = inner_task.take_dropped_batch(&token_task) else {
            return Err(t!("common.transferEnded"));
        };
        let total_input = paths.len();
        let sources: Vec<(PathBuf, Option<String>)> = paths
            .into_iter()
            .enumerate()
            .map(|(index, path)| {
                let rel = rels
                    .get(index)
                    .cloned()
                    .filter(|value| !value.trim().is_empty());
                (PathBuf::from(path), rel)
            })
            .collect();
        // 准备进度按 100ms 节流上报，几千次 IPC 合并成每秒最多 10 次
        let last_emitted = Arc::new(AtomicU64::new(0));
        let progress_app = app_task.clone();
        let progress_peer = peer_id_task.clone();
        let progress_batch = batch_id_task.clone();
        let progress = move |processed: usize, total: usize, bytes: u64| {
            if processed != total {
                let now = util::now_ms().max(0) as u64;
                let previous = last_emitted.load(Ordering::Relaxed);
                if now.saturating_sub(previous) < 100 {
                    return;
                }
                last_emitted.store(now, Ordering::Relaxed);
            } else {
                last_emitted.store(util::now_ms().max(0) as u64, Ordering::Relaxed);
            }
            let _ = progress_app.emit(
                "upload-prepare",
                UploadPrepareEvent {
                    batch_id: progress_batch.clone(),
                    peer_id: progress_peer.clone(),
                    processed,
                    total,
                    bytes,
                },
            );
        };
        let cancel_state = inner_task.clone();
        let cancel_token = token_task.clone();
        let cancelled = move || cancel_state.is_drop_cancelled(&cancel_token);
        let sized = match sender::valid_sources_cancellable(
            sources,
            Some(&progress),
            &cancelled,
        ) {
            Ok(sized) => sized,
            Err(()) => {
                inner_task.clear_drop_cancel(&token_task);
                return Err("__drop_cancelled__".to_string());
            }
        };
        let invalid_count = total_input.saturating_sub(sized.len());
        if sized.is_empty() {
            inner_task.clear_drop_cancel(&token_task);
            return Err(t!("backend.sender.filesOnly"));
        }
        let stored = match sender::start_send_prepared(
            &app_task,
            &inner_task,
            peer.as_ref(),
            &peer_id_task,
            sized,
            Some(batch_id_task.clone()),
            Some(&progress),
            Some(&cancelled),
        ) {
            Ok(stored) => stored,
            Err(err) => {
                inner_task.clear_drop_cancel(&token_task);
                return Err(err);
            }
        };
        inner_task.clear_drop_cancel(&token_task);
        let total = stored.len();
        let total_bytes = stored
            .iter()
            .map(|message| message.file_size.unwrap_or(0))
            .sum();
        let queued = !stored.is_empty() && stored.iter().all(|message| message.status == "pending");
        let used_batch = stored
            .first()
            .and_then(|message| message.batch_id.clone())
            .unwrap_or(batch_id_task);
        let summary = inner_task
            .history
            .batch_summaries(&[used_batch.clone()])
            .into_iter()
            .next();
        let preview: Vec<ChatMessage> = stored.iter().take(SEND_RESULT_PREVIEW).cloned().collect();
        Ok(BulkSendResult {
            batch_id: stored.first().and_then(|message| message.batch_id.clone()),
            total,
            total_bytes,
            queued,
            invalid_count,
            summary,
            preview,
        })
    })
    .await
    .map_err(|err| err.to_string())?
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
            .filter(|message| !sender::is_bulk_message(message))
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
        // bulk 批次失败同样要通过摘要反映到卡片
        let mut bulk_batches: Vec<String> = Vec::new();
        for message in &stored {
            if sender::is_bulk_message(message) {
                if let Some(batch_id) = message.batch_id.as_deref() {
                    if !bulk_batches.iter().any(|item| item == batch_id) {
                        bulk_batches.push(batch_id.to_string());
                    }
                }
            }
        }
        for batch_id in bulk_batches {
            crate::core::events::notify_batch_summary(&app, &inner, &batch_id);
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
    // 主任务若带着小批量 siblings，取消后 run_upload 不会执行，
    // siblings 会永远停在 sending 让整批卡在"传输中"：这里一并结算掉
    crate::net::uploader::settle_orphan_small_batch(&app, &inner, &id);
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
