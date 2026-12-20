use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, Emitter};

use crate::common::util::now_ms;
use crate::core::model::{ChatMessage, Peer};
use crate::core::state::{AppState, SmallBatchFile};
use crate::net::uploader::{emit_transfer, new_group_id, UploadJob, UploadLane};
use crate::t;

use super::emit::{
    emit_messages, enqueue_upload, is_bulk_message, supports_small_batch, PrepareProgress,
    SMALL_BATCH_FILE_LIMIT, SMALL_BATCH_MAX_BYTES, SMALL_BATCH_MAX_FILES,
};
use super::prepare::prepare_batch_messages;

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
