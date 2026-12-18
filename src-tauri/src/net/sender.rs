use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use super::uploader::{emit_transfer, new_group_id, UploadFileItem, UploadJob, UploadLane};
use crate::core::history::BULK_PREVIEW_LIMIT;
use crate::core::model::{ChatMessage, IncomingText, Peer, TransferEvent};
use crate::core::state::{AppState, SendControl, SmallBatchFile};
use crate::t;
use crate::common::util::{
    batch_name_and_rels, now_ms, primary_ip, BATCH_FILE_COUNT_THRESHOLD, BULK_BATCH_THRESHOLD,
};

/// 大批量消息分片下发：单条事件最多携带 200 条，避免数 MB JSON 一次性序列化并阻塞 WebView
const MESSAGE_EMIT_CHUNK: usize = 200;
/// PC→PC 小文件批量请求：吞吐优先，每组最多 128 个文件 / 8MB。
/// 接收端单批允许 256 个文件、单文件 1MB，这里留出余量。
pub(crate) const SMALL_BATCH_MAX_FILES: usize = 128;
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

fn supports_small_batch(platform: &str) -> bool {
    let platform = platform.to_ascii_lowercase();
    platform.contains("win") || platform.contains("desktop") || platform.contains("pc")
}

/// 恢复整批上传时进度事件的分片大小，避免单次数万条 IPC 打满 WebView
/// 注：上线自动续传已改为手动，保留供将来手动整批续传入口复用
#[allow(dead_code)]
const TRANSFER_EMIT_CHUNK: usize = 500;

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
fn enqueue_upload(app: &AppHandle, state: &Arc<AppState>, job: UploadJob, front: bool) {
    let group_id = job.group_id.clone();
    state.upload_scheduler.enqueue(app, state, group_id, vec![job], front);
}

/// 发送文本消息
pub async fn send_text(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    text: String,
    rich: bool,
) -> Result<ChatMessage, String> {
    if peer.port == 0 {
        return Err(t!("common.peerPortPending"));
    }

    let ts = now_ms();
    let message = ChatMessage {
        id: uuid::Uuid::new_v4().to_string(),
        peer_id: peer.id.clone(),
        peer_name: peer.nickname.clone(),
        direction: "out".to_string(),
        kind: "text".to_string(),
        text: Some(text.clone()),
        file_name: None,
        file_size: None,
        file_path: None,
        status: "done".to_string(),
        ts,
        seq: 0,
        sender_ts: ts,
        error_message: None,
        favorited: false,
        rich,
        transferred: 0,
        duration_ms: 0,
        batch_id: None,
        batch_name: None,
        batch_total: None,
        rel_path: None,
        pause_reason: None,
        retry_count: 0,
    };

    // 入口即写入 history 分配 seq，与文件发送保持一致；seq 不再依赖网络返回时序。
    // 此处不 emit：成功/失败由 deliver_text 用同一 id 回写状态并推送（upsert 保留 seq）。
    let stored = state.history.upsert(message);
    deliver_text(app, state, peer, stored, text, false).await
}

/// 对方离线时把文本消息写入待发队列，等其上线后自动补发
pub fn queue_text(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer_id: &str,
    text: String,
    rich: bool,
) -> Result<ChatMessage, String> {
    let ts = now_ms();
    let message = ChatMessage {
        id: uuid::Uuid::new_v4().to_string(),
        peer_id: peer_id.to_string(),
        peer_name: state
            .history
            .peer_name(peer_id)
            .unwrap_or_else(|| peer_id.to_string()),
        direction: "out".to_string(),
        kind: "text".to_string(),
        text: Some(text),
        file_name: None,
        file_size: None,
        file_path: None,
        status: "pending".to_string(),
        ts,
        seq: 0,
        sender_ts: ts,
        error_message: None,
        favorited: false,
        rich,
        transferred: 0,
        duration_ms: 0,
        batch_id: None,
        batch_name: None,
        batch_total: None,
        rel_path: None,
        pause_reason: None,
        retry_count: 0,
    };

    let stored = state.history.upsert(message);
    let _ = app.emit("chat-message", &stored);
    Ok(stored)
}

/// 一次遍历完成有效性过滤并读取大小，避免逐文件重复 stat
/// （此前 is_file / is_batch_small_file / metadata 每文件最多 4 次，上万文件时是数万次阻塞系统调用）
fn valid_sources_with_sizes(
    sources: Vec<(PathBuf, Option<String>)>,
    progress: Option<&PrepareProgress>,
) -> Vec<(PathBuf, Option<String>, u64)> {
    valid_sources_with_sizes_checked(sources, progress, &|| false).unwrap_or_default()
}

/// 可中止的有效性过滤与大小读取：每 500 条检查一次取消，bulk 建批在 stat 阶段即可终止
#[allow(dead_code)]
pub(crate) fn valid_sources_cancellable(
    sources: Vec<(PathBuf, Option<String>)>,
    progress: Option<&PrepareProgress>,
    cancelled: &dyn Fn() -> bool,
) -> Result<Vec<(PathBuf, Option<String>, u64)>, ()> {
    valid_sources_with_sizes_checked(sources, progress, cancelled)
}

fn valid_sources_with_sizes_checked(
    sources: Vec<(PathBuf, Option<String>)>,
    progress: Option<&PrepareProgress>,
    cancelled: &dyn Fn() -> bool,
) -> Result<Vec<(PathBuf, Option<String>, u64)>, ()> {
    let total = sources.len();
    let mut processed = 0usize;
    let mut bytes = 0u64;
    let mut result = Vec::with_capacity(total);
    for (path, rel) in sources {
        if processed % 500 == 0 && cancelled() {
            return Err(());
        }
        if let Ok(meta) = std::fs::metadata(&path) {
            if meta.is_file() {
                let size = meta.len();
                bytes += size;
                result.push((path, rel, size));
            }
        }
        processed += 1;
        if let Some(progress) = progress {
            progress(processed, total, bytes);
        }
    }
    Ok(result)
}

/// 用已 stat 的源文件构建文件消息：批次名 / 相对路径 / 批次总数统一在此填充
fn build_file_messages(
    peer_id: &str,
    peer_name: &str,
    sources: &[(PathBuf, Option<String>, u64)],
    batch_id: Option<String>,
    status: &str,
    cancelled: &dyn Fn() -> bool,
) -> Result<Vec<ChatMessage>, ()> {
    if sources.is_empty() {
        return Ok(Vec::new());
    }
    // 超过阈值才算批量：小 / 中 / 大文件同属一个批次，接收端只显示一张卡片
    let share_batch = sources.len() > BATCH_FILE_COUNT_THRESHOLD;
    let batch_id = if share_batch {
        batch_id.or_else(|| Some(uuid::Uuid::new_v4().to_string()))
    } else {
        None
    };
    // 拖入单个文件夹时批次名取文件夹名、相对路径去掉首段，接收端在批次目录下镜像子目录
    let (batch_name, rels) = batch_name_and_rels(sources);
    // 批次总数随文件一起下发，接收端据此在收齐前显示批次占位卡片
    let batch_total = if share_batch {
        sources.len() as u32
    } else {
        0
    };
    // 同一批消息复用同一个 ts，减少十万次时间读取与排序抖动
    let ts = now_ms();
    let mut messages = Vec::with_capacity(sources.len());
    for (index, (path, _, size)) in sources.iter().enumerate() {
        // bulk 建批时每 500 条检查一次取消，几十万条构建也能立刻中止
        if index > 0 && index % 500 == 0 && cancelled() {
            return Err(());
        }
        let file_name = path
            .file_name()
            .and_then(|name| name.to_str())
            .map(|name| name.to_string())
            .unwrap_or_else(|| t!("common.unnamedFile"));
        messages.push(ChatMessage {
            id: uuid::Uuid::new_v4().to_string(),
            peer_id: peer_id.to_string(),
            peer_name: peer_name.to_string(),
            direction: "out".to_string(),
            kind: "file".to_string(),
            text: None,
            file_name: Some(file_name),
            file_size: Some(*size),
            file_path: Some(path.to_string_lossy().to_string()),
            status: status.to_string(),
            ts,
            seq: 0,
            sender_ts: ts,
            error_message: None,
            favorited: false,
            rich: false,
            transferred: 0,
            duration_ms: 0,
            batch_id: if share_batch { batch_id.clone() } else { None },
            // 文件夹整体拖入时批次名统一挂到每条消息，接收端落到同一接收目录
            batch_name: batch_name.clone(),
            batch_total: if share_batch { Some(batch_total) } else { None },
            rel_path: rels.get(index).cloned().flatten(),
            pause_reason: None,
            retry_count: 0,
        });
    }
    Ok(messages)
}

/// 对方离线时把文件写入待发队列，等其上线后自动上传
pub fn queue_files(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer_id: &str,
    sources: Vec<(PathBuf, Option<String>)>,
) -> Result<Vec<ChatMessage>, String> {
    // 同一批离线排队文件共享批次 ID，上线补发时接收端只提醒一次
    let sources = valid_sources_with_sizes(sources, None);
    let peer_name = state
        .history
        .peer_name(peer_id)
        .unwrap_or_else(|| peer_id.to_string());
    let queued = build_file_messages(peer_id, &peer_name, &sources, None, "pending", &|| false)
        .unwrap_or_default();
    // 一次性写入内存并标脏，避免逐条重写整份历史；分片事件下发（bulk 只发占位消息）
    let messages = state.history.upsert_many_owned(queued);
    if !messages.is_empty() {
        emit_messages(app, &messages);
    }
    Ok(messages)
}

/// 对方重新上线后，按写入顺序补发待发消息与离线排队的文件
pub async fn flush_pending(app: &AppHandle, state: &Arc<AppState>, peer: &Peer) {
    if !state.history.has_pending(&peer.id) || !state.try_begin_flush(&peer.id) {
        return;
    }
    for mut message in state.history.pending_texts(&peer.id) {
        let text = message.text.clone().unwrap_or_default();
        message.status = "sending".to_string();
        let stored = state.history.upsert(message.clone());
        let _ = app.emit("chat-message", &stored);
        if deliver_text(app, state, peer, message, text, true).await.is_err() {
            // 网络原因失败时恢复为待发，等下一次上线广播再试
            break;
        }
    }
    flush_pending_files(app, state, peer).await;
    state.end_flush(&peer.id);
}

/// 补发离线期间排队的文件：批量写回、分片下发后逐个恢复上传
async fn flush_pending_files(app: &AppHandle, state: &Arc<AppState>, peer: &Peer) {
    if peer.port == 0 {
        // HTTP 端口未就绪，保持待发，等下一次上线广播再试
        return;
    }
    let app = app.clone();
    let state = state.clone();
    let peer = peer.clone();
    // 逐个文件 stat 源文件并写回：放到阻塞线程，避免占用异步 worker
    let _ = tauri::async_runtime::spawn_blocking(move || {
        let mut changed = Vec::new();
        let mut uploading: Vec<(usize, PathBuf, u64)> = Vec::new();
        for mut message in state.history.pending_files(&peer.id) {
            let Some(path) = message.file_path.clone().map(PathBuf::from) else {
                continue;
            };
            let size = match std::fs::metadata(&path) {
                Ok(meta) if meta.is_file() => meta.len(),
                _ => {
                    // 排队期间源文件被移动或删除：置为失败并提示
                    message.status = "failed".to_string();
                    message.error_message = Some(t!("backend.commands.fileGone"));
                    changed.push(message);
                    continue;
                }
            };
            message.file_size = Some(size);
            message.status = "sending".to_string();
            uploading.push((changed.len(), path, size));
            changed.push(message);
        }
        let stored = state.history.upsert_many(changed);
        if !stored.is_empty() {
            emit_messages(&app, &stored);
            if let Some(batch_id) = stored
                .iter()
                .find(|message| is_bulk_message(message))
                .and_then(|message| message.batch_id.clone())
            {
                crate::core::events::notify_batch_summary(&app, &state, &batch_id);
            }
        }
        for (index, path, size) in uploading {
            let Some(message) = stored.get(index).cloned() else {
                continue;
            };
            let _ = resume_send_file(&app, &state, &peer, path, message, size);
        }
    })
    .await;
}

/// 对端重新上线后，续传因断线暂停的发送文件
/// 注：上线自动触发已移除，保留供将来手动整批续传入口复用
#[allow(dead_code)]
pub async fn resume_network_paused(app: &AppHandle, state: &Arc<AppState>, peer: &Peer) {
    if peer.port == 0 || !state.try_begin_flush(&peer.id) {
        return;
    }
    let queue_app = app.clone();
    let queue_state = state.clone();
    let queue_peer_id = peer.id.clone();
    let app = app.clone();
    let state = state.clone();
    let peer = peer.clone();
    // 整批恢复要逐文件 stat 源文件并写回历史：放到阻塞线程，
    // 避免启动/上线时占用异步 worker 导致前端请求排队
    let _ = tauri::async_runtime::spawn_blocking(move || {
        let pending = state.history.network_paused_files(&peer.id);
        if pending.is_empty() {
            state.end_flush(&peer.id);
            return;
        }
        let mut prepared: Vec<(ChatMessage, PathBuf, u64)> = Vec::new();
        let mut failed: Vec<ChatMessage> = Vec::new();
        for mut message in pending {
            let Some(path) = message.file_path.clone().map(PathBuf::from) else {
                continue;
            };
            let size = match std::fs::metadata(&path) {
                Ok(meta) if meta.is_file() => meta.len(),
                _ => {
                    message.status = "failed".to_string();
                    message.pause_reason = None;
                    message.error_message = Some(t!("backend.commands.fileGone"));
                    failed.push(message);
                    continue;
                }
            };
            message.file_size = Some(size);
            message.status = "sending".to_string();
            message.pause_reason = None;
            message.error_message = None;
            prepared.push((message, path, size));
        }
        let mut all: Vec<ChatMessage> =
            prepared.iter().map(|(message, _, _)| message.clone()).collect();
        all.extend(failed);
        let stored = state.history.upsert_many(all);
        if !stored.is_empty() {
            emit_messages(&app, &stored);
        }
        let mut stored_iter = stored.into_iter();
        let resumed: Vec<(ChatMessage, PathBuf, u64)> = prepared
            .into_iter()
            .filter_map(|(_, path, size)| stored_iter.next().map(|message| (message, path, size)))
            .collect();
        let events: Vec<TransferEvent> = resumed
            .iter()
            .filter(|(message, _, _)| !is_bulk_message(message))
            .map(|(message, _, size)| TransferEvent {
                id: message.id.clone(),
                peer_id: message.peer_id.clone(),
                direction: message.direction.clone(),
                file_name: message.file_name.clone().unwrap_or_default(),
                size: *size,
                transferred: message.transferred,
                status: "sending".to_string(),
            })
            .collect();
        // 分片下发，避免单次数万条进度事件在 WebView 侧一次性展开
        for chunk in events.chunks(TRANSFER_EMIT_CHUNK) {
            let _ = app.emit("transfers", chunk);
        }
        let mut summary_batches: Vec<String> = Vec::new();
        for (message, _, _) in &resumed {
            if is_bulk_message(message) {
                if let Some(batch_id) = message.batch_id.as_deref() {
                    if !summary_batches.iter().any(|item| item == batch_id) {
                        summary_batches.push(batch_id.to_string());
                    }
                }
            }
        }
        for batch_id in summary_batches {
            crate::core::events::notify_batch_summary(&app, &state, &batch_id);
        }
        for (message, path, size) in resumed {
            // 排队中的任务还持有控制句柄：直接唤醒即可从断点继续，避免重复注册
            if let Some(control) = state.send_control(&message.id) {
                state.mark_resumed_wakeup(&message.id);
                control.wake();
                continue;
            }
            let _ = resume_send_file(&app, &state, &peer, path, message, size);
        }
        state.end_flush(&peer.id);
    })
    .await;
    // 解冻该设备此前冻结的队列组，让仍在排队的批次继续取槽
    queue_state
        .upload_scheduler
        .peer_online(&queue_app, &queue_state, &queue_peer_id);
}

/// 实际投递一条文本消息，requeue_on_error 为 true 时网络失败会退回待发队列
async fn deliver_text(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    mut message: ChatMessage,
    text: String,
    requeue_on_error: bool,
) -> Result<ChatMessage, String> {
    let payload = IncomingText {
        id: message.id.clone(),
        from: state.self_id.clone(),
        from_name: state.nickname(),
        from_ip: primary_ip(),
        text,
        ts: message.ts,
        rich: message.rich,
    };

    let url = format!("http://{}:{}/api/message", peer.ip, peer.port);
    match state.client.post(url).json(&payload).send().await {
        Ok(resp) if resp.status().is_success() => {
            message.status = "done".to_string();
            message.error_message = None;
            let stored = state.history.upsert(message);
            let _ = app.emit("chat-message", &stored);
            Ok(stored)
        }
        Ok(resp) => {
            let failed = mark_failed(&message);
            let stored = state.history.upsert(failed);
            let _ = app.emit("chat-message", &stored);
            Err(t!("backend.sender.sendFailedStatus", status = resp.status()))
        }
        Err(err) => {
            let error = t!("backend.commands.peerUnreachableDetail", err = err);
            let next = if requeue_on_error {
                let mut pending = message.clone();
                pending.status = "pending".to_string();
                pending.error_message = Some(error.clone());
                pending
            } else {
                mark_failed(&message)
            };
            let stored = state.history.upsert(next);
            let _ = app.emit("chat-message", &stored);
            Err(error)
        }
    }
}

/// 创建一条发送中的文件消息，并在后台开始上传
pub fn start_send_file(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    path: PathBuf,
    batch_id: Option<String>,
    batch_name: Option<String>,
) -> Result<ChatMessage, String> {
    if peer.port == 0 {
        return Err(t!("common.peerPortPending"));
    }
    let meta = std::fs::metadata(&path)
        .map_err(|err| t!("backend.sender.readFileFailed", err = err))?;
    if !meta.is_file() {
        return Err(t!("backend.sender.filesOnly"));
    }
    let size = meta.len();
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or(&t!("common.unnamedFile"))
        .to_string();
    let status = "sending";

    let ts = now_ms();
    let message = ChatMessage {
        id: uuid::Uuid::new_v4().to_string(),
        peer_id: peer.id.clone(),
        peer_name: peer.nickname.clone(),
        direction: "out".to_string(),
        kind: "file".to_string(),
        text: None,
        file_name: Some(file_name),
        file_size: Some(size),
        file_path: Some(path.to_string_lossy().to_string()),
        status: status.to_string(),
        ts,
        seq: 0,
        sender_ts: ts,
        error_message: None,
        favorited: false,
        rich: false,
        transferred: 0,
        duration_ms: 0,
        batch_id,
        batch_name,
        batch_total: None,
        rel_path: None,
        pause_reason: None,
        retry_count: 0,
    };

    state.clear_upload_cancel(&message.id);
    let stored = state.history.upsert(message.clone());
    let _ = app.emit("chat-message", &stored);
    emit_transfer(app, &stored, size, 0, status);

    let control = state.register_send_control(&stored.id);
    let job = UploadJob::new(
        stored.id.clone(),
        stored.peer_id.clone(),
        stored.batch_id.clone(),
        path,
        size,
        control,
        UploadLane::for_size(size),
    );
    enqueue_upload(app, state, job, false);

    Ok(stored)
}

/// 批量消息准备：过滤无效路径、构建消息卡片并填好批次信息（立即发送 / 延迟发送共用）
fn prepare_batch_messages(
    peer: &Peer,
    sources: Vec<(PathBuf, Option<String>)>,
    batch_id: Option<String>,
    status: &str,
    progress: Option<&PrepareProgress>,
) -> Result<Vec<ChatMessage>, String> {
    if peer.port == 0 {
        return Err(t!("common.peerPortPending"));
    }
    // 一次遍历完成有效性过滤并读取大小，避免每文件多次重复 stat
    let sources = valid_sources_with_sizes(sources, progress);
    if sources.is_empty() {
        return Err(t!("backend.sender.filesOnly"));
    }
    let prepared = build_file_messages(
        &peer.id,
        &peer.nickname,
        &sources,
        batch_id,
        status,
        &|| false,
    )
    .map_err(|_| t!("backend.sender.filesOnly"))?;
    if let Some(progress) = progress {
        let bytes = prepared.iter().map(|item| item.file_size.unwrap_or(0)).sum();
        progress(prepared.len(), prepared.len(), bytes);
    }
    Ok(prepared)
}

/// 批量发送文件：一次性写入历史、只发一条批次事件，避免上万文件逐条事件把界面打爆。
/// 无效文件会被跳过，全部无效时返回错误。
fn enqueue_small_batch_group(
    state: &Arc<AppState>,
    jobs: &mut Vec<UploadJob>,
    group: Vec<SmallBatchFile>,
    peer_id: &str,
    batch_id: Option<&str>,
) {
    let mut iter = group.into_iter();
    let Some(primary) = iter.next() else {
        return;
    };
    let siblings: Vec<SmallBatchFile> = iter.collect();
    state
        .small_batches
        .lock()
        .unwrap()
        .insert(primary.id.clone(), siblings);
    jobs.push(UploadJob::new(
        primary.id,
        peer_id.to_string(),
        batch_id.map(str::to_string),
        primary.path,
        primary.size,
        primary.control,
        UploadLane::Small,
    ));
}

/// bulk 后台扫描请求：路径所有权已从待发送缓存取出
pub(crate) struct BulkScanRequest {
    pub batch_id: String,
    pub peer_id: String,
    pub peer: Option<Peer>,
    pub peer_name: String,
    pub batch_name: Option<String>,
    pub paths: Vec<String>,
    pub rels: Vec<String>,
    pub token: String,
    pub declared_total: u32,
}

fn bulk_scan_cancelled(state: &AppState, batch_id: &str, token: &str) -> bool {
    state.is_drop_cancelled(token) || state.history.is_bulk_canceled(batch_id)
}

fn push_bulk_group_job(
    peer_id: &str,
    batch_id: &str,
    files: &mut Vec<UploadFileItem>,
    bytes: &mut u64,
    jobs: &mut Vec<UploadJob>,
) {
    if files.is_empty() {
        return;
    }
    let items = std::mem::take(files);
    *bytes = 0;
    jobs.push(UploadJob::new_group(
        peer_id.to_string(),
        batch_id.to_string(),
        items,
        Arc::new(SendControl::new()),
    ));
}

/// bulk 后台扫描：分块 stat、建预览/大文件明细、组织小文件组并边扫描边入队
pub(crate) fn run_bulk_scan(app: &AppHandle, state: &Arc<AppState>, req: BulkScanRequest) {
    let BulkScanRequest {
        batch_id,
        peer_id,
        peer,
        peer_name,
        batch_name,
        paths,
        rels,
        token,
        declared_total,
    } = req;
    let ts = now_ms();
    let batch_enabled = peer
        .as_ref()
        .map(|item| supports_small_batch(&item.platform))
        .unwrap_or(true);
    let online = peer.as_ref().map(|item| item.port > 0).unwrap_or(false);
    let mut iter = paths.into_iter().zip(rels.into_iter());
    let mut valid_seq: u32 = 0;
    let mut cancelled = false;
    let mut finished = false;
    let mut group_items: Vec<UploadFileItem> = Vec::new();
    let mut group_bytes = 0u64;

    while !finished && !cancelled {
        if bulk_scan_cancelled(state, &batch_id, &token) {
            cancelled = true;
            break;
        }
        let mut messages: Vec<ChatMessage> = Vec::new();
        let mut jobs: Vec<UploadJob> = Vec::new();
        let mut untracked_count: u32 = 0;
        let mut untracked_bytes: u64 = 0;
        let mut processed = 0usize;
        while processed < 512 {
            if processed > 0
                && processed % 128 == 0
                && bulk_scan_cancelled(state, &batch_id, &token)
            {
                cancelled = true;
                break;
            }
            let Some((path_str, rel_str)) = iter.next() else {
                finished = true;
                break;
            };
            processed += 1;
            let path = PathBuf::from(path_str);
            let Ok(meta) = std::fs::metadata(&path) else {
                continue;
            };
            if !meta.is_file() {
                continue;
            }
            let size = meta.len();
            let seq = valid_seq;
            valid_seq = valid_seq.saturating_add(1);
            let id = format!("{batch_id}-{seq}");
            let file_name = path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_else(|| t!("common.unnamedFile"));
            let rel = if rel_str.trim().is_empty() {
                None
            } else {
                Some(rel_str)
            };
            let is_preview = (seq as usize) < BULK_PREVIEW_LIMIT;
            let small_eligible = batch_enabled && size > 0 && size <= SMALL_BATCH_FILE_LIMIT;
            if is_preview || !small_eligible {
                messages.push(ChatMessage {
                    id: id.clone(),
                    peer_id: peer_id.clone(),
                    peer_name: peer_name.clone(),
                    direction: "out".to_string(),
                    kind: "file".to_string(),
                    text: None,
                    file_name: Some(file_name.clone()),
                    file_size: Some(size),
                    file_path: Some(path.to_string_lossy().to_string()),
                    status: "pending".to_string(),
                    ts,
                    seq: 0,
                    sender_ts: ts,
                    error_message: None,
                    favorited: false,
                    rich: false,
                    transferred: 0,
                    duration_ms: 0,
                    batch_id: Some(batch_id.clone()),
                    batch_name: batch_name.clone(),
                    batch_total: Some(declared_total),
                    rel_path: rel.clone(),
                    pause_reason: None,
                    retry_count: 0,
                });
            }
            if small_eligible {
                group_items.push(UploadFileItem {
                    id: id.clone(),
                    path: path.clone(),
                    size,
                    file_name,
                    rel_path: rel,
                });
                group_bytes = group_bytes.saturating_add(size);
                if !is_preview {
                    untracked_count = untracked_count.saturating_add(1);
                    untracked_bytes = untracked_bytes.saturating_add(size);
                }
                if group_items.len() >= SMALL_BATCH_MAX_FILES
                    || group_bytes >= SMALL_BATCH_MAX_BYTES
                {
                    push_bulk_group_job(
                        &peer_id,
                        &batch_id,
                        &mut group_items,
                        &mut group_bytes,
                        &mut jobs,
                    );
                }
            } else if online {
                jobs.push(UploadJob::new(
                    id,
                    peer_id.clone(),
                    Some(batch_id.clone()),
                    path,
                    size,
                    Arc::new(SendControl::new()),
                    UploadLane::for_size(size),
                ));
            }
        }
        if cancelled {
            break;
        }
        if finished && !group_items.is_empty() {
            push_bulk_group_job(
                &peer_id,
                &batch_id,
                &mut group_items,
                &mut group_bytes,
                &mut jobs,
            );
        }
        if bulk_scan_cancelled(state, &batch_id, &token) {
            cancelled = true;
            break;
        }
        if !messages.is_empty() {
            state.history.upsert_many_owned(messages);
        }
        if untracked_count > 0 || untracked_bytes > 0 {
            state
                .history
                .bulk_add_scan_progress(&batch_id, untracked_count, untracked_bytes);
        }
        if online && !jobs.is_empty() {
            state
                .upload_scheduler
                .enqueue(app, state, batch_id.clone(), jobs, false);
        }
        crate::core::events::notify_batch_summary(app, state, &batch_id);
    }

    state.clear_drop_cancel(&token);
    if cancelled {
        if !state.history.is_bulk_canceled(&batch_id) {
            state.history.bulk_cancel(&batch_id);
        }
        state.history.persist_now();
        crate::core::events::emit_batch_summary_now(app, state, &batch_id);
        return;
    }
    if valid_seq == 0 {
        state.history.remove_bulk_batch(&batch_id);
        let _ = app.emit("batch-removed", &batch_id);
        let _ = app.emit("notice", t!("backend.sender.filesOnly"));
        return;
    }
    state.history.bulk_finish_scan(&batch_id);
    crate::core::events::emit_batch_summary_now(app, state, &batch_id);
}

pub fn start_send_files(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    sources: Vec<(PathBuf, Option<String>)>,
    batch_id: Option<String>,
    progress: Option<&PrepareProgress>,
) -> Result<Vec<ChatMessage>, String> {
    let prepared = prepare_batch_messages(peer, sources, batch_id, "sending", progress)?;
    let stored = state.history.upsert_many_owned(prepared);
    start_send_stored(app, state, Some(peer), stored)
}

/// 已 stat 的批量发送入口（bulk 通道复用）：写历史、按批次规则下发事件并加入发送队列。
/// `peer` 为 None 表示对端离线，消息按 pending 写入待发队列。
#[allow(dead_code)]
pub fn start_send_prepared(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer: Option<&Peer>,
    peer_id: &str,
    sized: Vec<(PathBuf, Option<String>, u64)>,
    batch_id: Option<String>,
    progress: Option<&PrepareProgress>,
    cancelled: Option<&dyn Fn() -> bool>,
) -> Result<Vec<ChatMessage>, String> {
    if sized.is_empty() {
        return Err(t!("backend.sender.filesOnly"));
    }
    let online = peer.map(|item| item.port > 0).unwrap_or(false);
    let (status, peer_name) = if online {
        (
            "sending",
            peer.map(|item| item.nickname.clone()).unwrap_or_default(),
        )
    } else {
        (
            "pending",
            state
                .history
                .peer_name(peer_id)
                .unwrap_or_else(|| peer_id.to_string()),
        )
    };
    let messages = build_file_messages(
        peer_id,
        &peer_name,
        &sized,
        batch_id,
        status,
        cancelled.unwrap_or(&|| false),
    )
    .map_err(|_| "__drop_cancelled__".to_string())?;
    let stored = state.history.upsert_many_owned(messages);
    if let Some(progress) = progress {
        let bytes: u64 = sized.iter().map(|(_, _, size)| *size).sum();
        progress(sized.len(), sized.len(), bytes);
    }
    start_send_stored(app, state, peer.filter(|_| online), stored)
}

/// 已写入历史的文件消息的统一出口：按 bulk / 普通批次下发事件并加入上传队列
fn start_send_stored(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer: Option<&Peer>,
    stored: Vec<ChatMessage>,
) -> Result<Vec<ChatMessage>, String> {
    let batch_id = stored.first().and_then(|message| message.batch_id.clone());
    if let Some(batch_id) = batch_id.as_deref() {
        crate::core::events::notify_batch_summary(app, state, batch_id);
    }
    if stored
        .first()
        .map(is_bulk_message)
        .unwrap_or(false)
    {
        // bulk 只下发首条占位消息，前 40 条预览由 send_drop_batch 返回给前端
        if let Some(first) = stored.first() {
            let _ = app.emit("chat-message", first);
        }
    } else {
        // 分片下发，前端合并后再渲染，避免整批数 MB JSON 一次性打到 WebView
        emit_messages(app, &stored);
    }
    if let Some(peer) = peer {
        enqueue_stored_files(app, state, peer, &stored, batch_id);
    }
    Ok(stored)
}

/// 把已写入历史的文件消息加入上传调度队列
fn enqueue_stored_files(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    stored: &[ChatMessage],
    batch_id: Option<String>,
) {
    let mut jobs = Vec::with_capacity(stored.len());
    let mut small_group: Vec<SmallBatchFile> = Vec::new();
    let mut small_group_bytes = 0u64;
    let batch_enabled = supports_small_batch(&peer.platform);
    for message in stored {
        let Some(path) = message.file_path.clone().map(PathBuf::from) else {
            continue;
        };
        state.clear_upload_cancel(&message.id);
        let size = message.file_size.unwrap_or(0);
        let control = state.register_send_control(&message.id);
        if batch_enabled && size > 0 && size <= SMALL_BATCH_FILE_LIMIT {
            small_group.push(SmallBatchFile {
                id: message.id.clone(),
                path,
                size,
                control,
            });
            small_group_bytes += size;
            if small_group.len() >= SMALL_BATCH_MAX_FILES
                || small_group_bytes >= SMALL_BATCH_MAX_BYTES
            {
                enqueue_small_batch_group(
                    state,
                    &mut jobs,
                    std::mem::take(&mut small_group),
                    &peer.id,
                    batch_id.as_deref(),
                );
                small_group_bytes = 0;
            }
            continue;
        }
        jobs.push(UploadJob::new(
            message.id.clone(),
            message.peer_id.clone(),
            message.batch_id.clone(),
            path,
            size,
            control,
            UploadLane::for_size(size),
        ));
    }
    if !small_group.is_empty() {
        enqueue_small_batch_group(
            state,
            &mut jobs,
            small_group,
            &peer.id,
            batch_id.as_deref(),
        );
    }
    if !jobs.is_empty() {
        let group_id = batch_id.unwrap_or_else(new_group_id);
        state.upload_scheduler.enqueue(app, state, group_id, jobs, false);
    }
}

/// 手动重试整批文件：failed 文件重置重传机会并重传，paused 文件也一并恢复。
/// 用户主动重试视为给一次全新机会，因此把 retry_count 清零。
pub fn retry_failed_batch(
    app: &AppHandle,
    state: &Arc<AppState>,
    batch_id: &str,
) -> Vec<ChatMessage> {
    let targets: Vec<ChatMessage> = state
        .history
        .batch_messages(batch_id, "out")
        .into_iter()
        .filter(|message| {
            matches!(message.status.as_str(), "failed" | "abandoned" | "paused")
        })
        .map(|mut message| {
            if matches!(message.status.as_str(), "failed" | "abandoned") {
                message.retry_count = 0;
            }
            message
        })
        .collect();
    retry_targets(app, state, targets)
}

/// 重试轮次内重传失败文件：等其他文件全部结束后，逐个处理 failed 文件。
/// 每个文件最多一次机会：已用过则标记 abandoned；文件不存在标记 missing；
/// 否则重传并把 retry_count +1。返回本轮实际重启的文件，供批次收尾判断。
pub(crate) fn retry_failed_files(
    app: &AppHandle,
    state: &Arc<AppState>,
    batch_id: &str,
) -> Vec<ChatMessage> {
    let targets: Vec<ChatMessage> = state
        .history
        .batch_messages(batch_id, "out")
        .into_iter()
        .filter(|message| message.status == "failed")
        .collect();
    // 计入并检查重传机会：retry_count >= 1 的自动放弃，能传的 +1
    retry_targets(app, state, targets)
}

/// 处理一批重传目标：检查重传机会与源文件是否存在，能传的重新入队。
/// 机会用尽（retry_count >= 1）的标记 abandoned，能传的 retry_count +1。
/// 手动重试入口会先把 retry_count 清零，因此同样适用这套规则。
fn retry_targets(
    app: &AppHandle,
    state: &Arc<AppState>,
    targets: Vec<ChatMessage>,
) -> Vec<ChatMessage> {
    let mut changed: Vec<ChatMessage> = Vec::new();
    let mut uploading: Vec<(usize, PathBuf, u64)> = Vec::new();
    for mut message in targets {
        // 机会已用尽：直接放弃（手动重试已在入口清零 retry_count）
        if message.retry_count >= 1 {
            message.status = "abandoned".to_string();
            message.error_message = Some(t!("chat.chat.sendFailed"));
            changed.push(message);
            continue;
        }
        let Some(path) = message.file_path.clone().map(PathBuf::from) else {
            // 没有源路径视为丢失
            message.status = "missing".to_string();
            message.error_message = Some(t!("status.status.fileInvalid"));
            changed.push(message);
            continue;
        };
        // 重传前先检查文件是否仍存在，丢失则标记 missing，不再尝试
        let size = match std::fs::metadata(&path) {
            Ok(meta) if meta.is_file() => meta.len(),
            _ => {
                message.status = "missing".to_string();
                message.error_message = Some(t!("status.status.fileInvalid"));
                changed.push(message);
                continue;
            }
        };
        let online = state
            .peers
            .lock()
            .unwrap()
            .get(&message.peer_id)
            .map(|peer| peer.port > 0)
            .unwrap_or(false);
        if !online {
            // 对端离线：保持 failed，不消耗重传机会；需用户再次手动重试
            continue;
        }
        message.file_size = Some(size);
        message.status = "sending".to_string();
        message.pause_reason = None;
        message.error_message = None;
        message.retry_count = message.retry_count.saturating_add(1);
        uploading.push((changed.len(), path, size));
        changed.push(message);
    }
    // 一次写回、分片下发，避免大批量重传逐条 upsert / emit
    let stored = state.history.upsert_many(changed);
    if !stored.is_empty() {
        emit_messages(app, &stored);
        if let Some(batch_id) = stored
            .first()
            .and_then(|message| message.batch_id.clone())
        {
            crate::core::events::notify_batch_summary(app, state, &batch_id);
        }
    }
    let mut restarted: Vec<ChatMessage> = Vec::new();
    for (index, path, size) in uploading {
        let Some(message) = stored.get(index).cloned() else {
            continue;
        };
        let peer = state.peers.lock().unwrap().get(&message.peer_id).cloned();
        if let Some(peer) = peer.filter(|item| item.port > 0) {
            let _ = resume_send_file(app, state, &peer, path, message.clone(), size);
            restarted.push(message);
        }
    }
    restarted
}

/// 为已落库的离线排队文件启动上传（上线补发时使用）
pub fn resume_send_file(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    path: PathBuf,
    message: ChatMessage,
    size: u64,
) -> Result<(), String> {
    if peer.port == 0 {
        return Err(t!("common.peerPortPending"));
    }
    state.clear_upload_cancel(&message.id);
    let control = state
        .send_control(&message.id)
        .or_else(|| state.register_send_control_if_absent(&message.id));
    let Some(control) = control else {
        return Ok(());
    };
    let job = UploadJob::new(
        message.id.clone(),
        message.peer_id.clone(),
        message.batch_id.clone(),
        path,
        size,
        control,
        UploadLane::for_size(size),
    );
    enqueue_upload(app, state, job, true);
    Ok(())
}

fn mark_failed(message: &ChatMessage) -> ChatMessage {
    let mut failed = message.clone();
    failed.status = "failed".to_string();
    failed
}
