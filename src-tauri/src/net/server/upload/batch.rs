use std::collections::{HashMap, HashSet};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Mutex as StdMutex, OnceLock};

use axum::body::{BodyDataStream, Bytes};
use axum::extract::{ConnectInfo, Request, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use base64::Engine;
use futures_util::StreamExt;
use serde_json::{json, Value};
use tauri::Emitter;
use tokio::io::AsyncWriteExt;

use crate::common::util::{ensure_peer_subdirs, now_ms};
use crate::core::model::{ChatMessage, PeerCancelReceiveEvent, TransferEvent, UploadMeta};
use crate::t;

use super::chunked::remove_upload_meta;
use super::common::{
    commit_received_file, drain_body_stream, drain_request_body, emit_receive_update,
    is_bulk_total, queue_receive_completion, receive_paths_with_file_cached,
};
use super::super::ctx::Ctx;
use super::super::peer::ensure_peer;

type PendingFile = (usize, PathBuf, PathBuf);

/// bulk 小文件合批在接收端不保留逐文件明细；仅用内存记录已落盘 id，
/// 供发送端断线重发同一批时跳过已成功文件。只增不减的内存成本很小且不写盘。
static BATCH_DONE_IDS: OnceLock<StdMutex<HashMap<String, HashSet<String>>>> = OnceLock::new();

fn batch_done_ids() -> &'static StdMutex<HashMap<String, HashSet<String>>> {
    BATCH_DONE_IDS.get_or_init(|| StdMutex::new(HashMap::new()))
}

fn batch_file_done(batch_id: &str, id: &str) -> bool {
    batch_done_ids()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .get(batch_id)
        .map(|ids| ids.contains(id))
        .unwrap_or(false)
}

fn mark_batch_files_done(batch_id: &str, ids: &[String]) {
    if ids.is_empty() {
        return;
    }
    let mut map = batch_done_ids()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    map.entry(batch_id.to_string())
        .or_default()
        .extend(ids.iter().cloned());
}

fn clear_batch_files_done(batch_id: &str) {
    batch_done_ids()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .remove(batch_id);
}

/// 跳过已成功 / 已取消文件对应的 body 字节，保证后续文件偏移不错位
async fn consume_body_bytes(
    stream: &mut BodyDataStream,
    carry: &mut Option<Bytes>,
    mut left: u64,
) -> Result<(), String> {
    if let Some(bytes) = carry.take() {
        let take = left.min(bytes.len() as u64) as usize;
        left -= take as u64;
        if take < bytes.len() {
            *carry = Some(bytes.slice(take..));
        }
    }
    while left > 0 {
        let Some(chunk) = stream.next().await else {
            return Err("body ended early".to_string());
        };
        let bytes = chunk.map_err(|err| err.to_string())?;
        let take = left.min(bytes.len() as u64) as usize;
        left -= take as u64;
        if take < bytes.len() {
            *carry = Some(bytes.slice(take..));
        }
    }
    Ok(())
}

async fn cleanup_pending(pending: &[PendingFile]) {
    for (_, _, temp) in pending {
        let _ = tokio::fs::remove_file(temp).await;
    }
}

/// 流读取完成后统一提交：rename / 入库 / 事件不再阻塞 socket 主循环。
async fn commit_written_files(
    ctx: &Ctx,
    metas: &[UploadMeta],
    pending: Vec<PendingFile>,
    preview_slots: &mut usize,
) -> Result<
    (Vec<ChatMessage>, Vec<TransferEvent>, u32, u64, Vec<String>),
    (String, String, Vec<PendingFile>),
> {
    let mut messages = Vec::with_capacity(pending.len());
    let mut events = Vec::with_capacity(pending.len());
    let mut written_count = 0u32;
    let mut written_bytes = 0u64;
    let mut fresh_bulk_batches: Vec<String> = Vec::new();
    let bulk_batch_id = bulk_batch_of(metas);
    let mut iter = pending.into_iter();

    while let Some((index, target_dir, temp_path)) = iter.next() {
        let meta = &metas[index];
        let target = match commit_received_file(&target_dir, &temp_path, &meta.file_name).await {
            Ok(path) => path,
            Err(err) => {
                let _ = tokio::fs::remove_file(&temp_path).await;
                let mut remaining = vec![(index, target_dir, temp_path)];
                remaining.extend(iter);
                return Err(("commit".to_string(), err, remaining));
            }
        };
        written_count = written_count.saturating_add(1);
        written_bytes = written_bytes.saturating_add(meta.size);
        let ts = now_ms();
        if bulk_batch_id.is_some() {
            if *preview_slots > 0 {
                *preview_slots -= 1;
                messages.push(ChatMessage {
                    id: meta.id.clone(),
                    peer_id: meta.from.clone(),
                    peer_name: meta.from_name.clone(),
                    direction: "in".to_string(),
                    kind: "file".to_string(),
                    text: None,
                    file_name: Some(meta.file_name.clone()),
                    file_size: Some(meta.size),
                    file_path: Some(target.to_string_lossy().to_string()),
                    status: "done".to_string(),
                    ts,
                    seq: 0,
                    sender_ts: if meta.ts > 0 { meta.ts } else { ts },
                    error_message: None,
                    favorited: false,
                    rich: false,
                    transferred: meta.size,
                    duration_ms: 0,
                    batch_id: meta.batch_id.clone(),
                    batch_name: meta.batch_name.clone(),
                    batch_total: meta.batch_total,
                    rel_path: meta.rel_path.clone(),
                    pause_reason: None,
                    retry_count: 0,
                });
            }
            continue;
        }
        messages.push(ChatMessage {
            id: meta.id.clone(),
            peer_id: meta.from.clone(),
            peer_name: meta.from_name.clone(),
            direction: "in".to_string(),
            kind: "file".to_string(),
            text: None,
            file_name: Some(meta.file_name.clone()),
            file_size: Some(meta.size),
            file_path: Some(target.to_string_lossy().to_string()),
            status: "done".to_string(),
            ts,
            seq: 0,
            sender_ts: if meta.ts > 0 { meta.ts } else { ts },
            error_message: None,
            favorited: false,
            rich: false,
            transferred: meta.size,
            duration_ms: 0,
            batch_id: meta.batch_id.clone(),
            batch_name: meta.batch_name.clone(),
            batch_total: meta.batch_total,
            rel_path: meta.rel_path.clone(),
            pause_reason: None,
            retry_count: 0,
        });
        events.push(TransferEvent {
            id: meta.id.clone(),
            peer_id: meta.from.clone(),
            direction: "in".to_string(),
            file_name: meta.file_name.clone(),
            size: meta.size,
            transferred: meta.size,
            status: "done".to_string(),
        });
        if is_bulk_total(meta.batch_total) {
            if let Some(batch_id) = meta.batch_id.as_deref() {
                if !ctx.state.history.batch_exists(batch_id)
                    && !fresh_bulk_batches
                        .iter()
                        .any(|item| item.as_str() == batch_id)
                {
                    fresh_bulk_batches.push(batch_id.to_string());
                }
            }
        }
    }
    Ok((messages, events, written_count, written_bytes, fresh_bulk_batches))
}

/// PC 小文件批量接收：元数据在 x-lan-batch-meta 里按顺序列出，body 按同样顺序拼接。
/// 一次请求完成多个小文件的落盘与事件上报，避免两万文件产生两万次 HTTP/IPC 开销。
pub(in crate::net::server) async fn receive_batch_file(
    State(ctx): State<Ctx>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    req: Request,
) -> Response {
    const MAX_BATCH_FILES: usize = 256;
    const MAX_BATCH_FILE_SIZE: u64 = 1024 * 1024;

    let metas = parse_batch_metas(req.headers(), &addr.ip().to_string());
    if metas.is_empty() || metas.len() > MAX_BATCH_FILES {
        drain_request_body(req).await;
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": "invalid batch meta" })),
        )
            .into_response();
    }

    let bulk_batch_id = bulk_batch_of(&metas);
    if let Some(batch_id) = bulk_batch_id.as_deref() {
        if ctx.state.is_receive_batch_cancelled(batch_id) {
            drain_request_body(req).await;
            return (
                StatusCode::GONE,
                Json(json!({ "ok": false, "error": "batch cancelled" })),
            )
                .into_response();
        }
    }
    let bulk_declared_total = metas.first().and_then(|meta| meta.batch_total).unwrap_or(0);
    let bulk_batch_name = metas.first().and_then(|meta| meta.batch_name.clone());
    let bulk_from = metas
        .first()
        .map(|meta| (meta.from.clone(), meta.from_name.clone()))
        .unwrap_or_default();
    let mut preview_slots = bulk_batch_id
        .as_deref()
        .map(|batch_id| ctx.state.history.bulk_preview_slots(batch_id))
        .unwrap_or(0);
    let mut stream = req.into_body().into_data_stream();
    let mut carry: Option<Bytes> = None;
    let mut pending: Vec<PendingFile> = Vec::with_capacity(metas.len());
    let mut written_ids: Vec<String> = Vec::with_capacity(metas.len());
    let download_root = ctx.state.download_dir.read().unwrap().clone();
    let first = &metas[0];
    let device_dir = match ensure_peer_subdirs(&download_root, &first.from_name, &first.from) {
        Ok(dir) => dir,
        Err(err) => {
            drain_body_stream(stream).await;
            return batch_error_response("ensure_peer_subdirs", &err.to_string());
        }
    };
    let mut created_dirs: HashSet<PathBuf> = HashSet::new();

    for (index, meta) in metas.iter().enumerate() {
        if meta.id.is_empty() || meta.size == 0 || meta.size > MAX_BATCH_FILE_SIZE {
            cleanup_pending(&pending).await;
            drain_body_stream(stream).await;
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "ok": false, "error": "invalid batch file" })),
            )
                .into_response();
        }
        ensure_peer(&ctx, &meta.from, &meta.from_name, &meta.from_ip);
        let already_done = ctx
            .state
            .history
            .get(&meta.id)
            .map(|message| message.direction == "in" && message.status == "done")
            .unwrap_or(false)
            || bulk_batch_id
                .as_deref()
                .map(|batch_id| batch_file_done(batch_id, &meta.id))
                .unwrap_or(false);
        if already_done {
            if let Err(err) = consume_body_bytes(&mut stream, &mut carry, meta.size).await {
                cleanup_pending(&pending).await;
                return batch_error_response("skip_done_body", &err);
            }
            continue;
        }
        if ctx.state.is_upload_cancelled(&meta.id) {
            // 已取消的文件仍需按长度消费 body，否则后续文件会错位
            if let Err(err) = consume_body_bytes(&mut stream, &mut carry, meta.size).await {
                cleanup_pending(&pending).await;
                return batch_error_response("cancel_read_body", &err);
            }
            continue;
        }

        let (target_dir, temp_path, mut file) = match receive_paths_with_file_cached(
            &device_dir,
            meta,
            &meta.file_name,
            &mut created_dirs,
        )
        .await
        {
            Ok(paths) => paths,
            Err(err) => {
                cleanup_pending(&pending).await;
                drain_body_stream(stream).await;
                return batch_error_response("receive_paths", &err);
            }
        };
        let mut left = meta.size;
        if let Some(bytes) = carry.take() {
            let take = left.min(bytes.len() as u64) as usize;
            if let Err(err) = file.write_all(&bytes[..take]).await {
                let _ = tokio::fs::remove_file(&temp_path).await;
                cleanup_pending(&pending).await;
                drain_body_stream(stream).await;
                return batch_error_response("write_carry", &err.to_string());
            }
            left -= take as u64;
            if take < bytes.len() {
                carry = Some(bytes.slice(take..));
            }
        }
        while left > 0 {
            let Some(chunk) = stream.next().await else {
                let _ = tokio::fs::remove_file(&temp_path).await;
                cleanup_pending(&pending).await;
                return batch_error_response("read_body", "body ended early");
            };
            let bytes = match chunk {
                Ok(bytes) => bytes,
                Err(err) => {
                    let _ = tokio::fs::remove_file(&temp_path).await;
                    cleanup_pending(&pending).await;
                    return batch_error_response("read_body", &err.to_string());
                }
            };
            let take = left.min(bytes.len() as u64) as usize;
            if take == 0 {
                continue;
            }
            if let Err(err) = file.write_all(&bytes[..take]).await {
                let _ = tokio::fs::remove_file(&temp_path).await;
                cleanup_pending(&pending).await;
                drain_body_stream(stream).await;
                return batch_error_response("write_body", &err.to_string());
            }
            left -= take as u64;
            if take < bytes.len() {
                carry = Some(bytes.slice(take..));
            }
        }
        if let Err(err) = file.flush().await {
            let _ = tokio::fs::remove_file(&temp_path).await;
            cleanup_pending(&pending).await;
            drain_body_stream(stream).await;
            return batch_error_response("flush", &err.to_string());
        }
        drop(file);
        pending.push((index, target_dir, temp_path));
        written_ids.push(meta.id.clone());
    }

    let (messages, events, written_count, written_bytes, fresh_bulk_batches) =
        match commit_written_files(&ctx, &metas, pending, &mut preview_slots).await {
            Ok(result) => result,
            Err((step, err, remaining)) => {
                cleanup_pending(&remaining).await;
                return batch_error_response(&step, &err);
            }
        };

    if let Some(batch_id) = bulk_batch_id.as_deref() {
        mark_batch_files_done(batch_id, &written_ids);
        if written_count > 0
            && !ctx.state.is_receive_batch_cancelled(batch_id)
            && !ctx.state.history.is_bulk_canceled(batch_id)
        {
            let (from_id, from_name) = bulk_from;
            ctx.state.history.bulk_receive_append(
                batch_id,
                &from_id,
                &from_name,
                bulk_batch_name,
                bulk_declared_total,
                written_count,
                written_bytes,
                messages,
            );
            crate::core::events::notify_batch_summary(&ctx.app, &ctx.state, batch_id);
        }
        return (
            StatusCode::OK,
            Json(json!({ "ok": true, "count": written_count })),
        )
            .into_response();
    }

    let stored = ctx.state.history.upsert_many_owned(messages);
    let count = stored.len();
    // bulk 批次只在首次出现时下发一条占位消息，随后靠 batch-summary 更新卡片
    for batch_id in &fresh_bulk_batches {
        if let Some(first) = stored
            .iter()
            .find(|message| message.batch_id.as_deref() == Some(batch_id.as_str()))
        {
            let _ = ctx.app.emit("chat-message", first);
        }
    }
    for (message, event) in stored.into_iter().zip(events) {
        queue_receive_completion(&ctx.app, &ctx.state, message, event);
    }
    (StatusCode::OK, Json(json!({ "ok": true, "count": count }))).into_response()
}

fn batch_error_response(step: &str, err: &str) -> Response {
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(json!({ "ok": false, "error": format!("{step}: {err}") })),
    )
        .into_response()
}

/// 整批元数据属于同一个 bulk 批次时返回批次号
fn bulk_batch_of(metas: &[UploadMeta]) -> Option<String> {
    let first = metas.first()?;
    if !is_bulk_total(first.batch_total) {
        return None;
    }
    let batch_id = first.batch_id.as_deref().filter(|id| !id.is_empty())?;
    if metas
        .iter()
        .all(|meta| meta.batch_id.as_deref() == Some(batch_id))
    {
        Some(batch_id.to_string())
    } else {
        None
    }
}

fn parse_batch_metas(headers: &HeaderMap, remote_ip: &str) -> Vec<UploadMeta> {
    let Some(encoded) = headers
        .get("x-lan-batch-meta")
        .and_then(|value| value.to_str().ok())
    else {
        return Vec::new();
    };
    let Some(raw) = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .ok()
    else {
        return Vec::new();
    };
    let Ok(mut metas) = serde_json::from_slice::<Vec<UploadMeta>>(&raw) else {
        return Vec::new();
    };
    for meta in &mut metas {
        if meta.from_ip.trim().is_empty() {
            meta.from_ip = remote_ip.to_string();
        }
    }
    metas
}

/// 接收方对整批文件的操作请求（暂停 / 取消）
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::net::server) struct BatchControl {
    pub batch_id: String,
    #[serde(default)]
    pub paused: bool,
    /// 发起方设备 id：发送方取消整批时用来定位本端的入站接收卡片
    #[serde(default)]
    pub from: String,
}

/// 整批暂停 / 继续：接收方发起时作用在本端出站任务（对方是发送方）；
/// 发送方发起时（from 为其设备 id）作用在本端入站卡片，保证两端状态同步
pub(in crate::net::server) async fn pause_batch(State(ctx): State<Ctx>, Json(action): Json<BatchControl>) -> Json<Value> {
    let targets: Vec<ChatMessage> = ctx
        .state
        .history
        .batch_messages(&action.batch_id, "out");
    let mut restarted: Vec<(usize, PathBuf, u64)> = Vec::new();
    let mut changed = Vec::new();
    for mut message in targets {
        if !matches!(message.status.as_str(), "sending" | "paused" | "pending") {
            continue;
        }
        let was_network = message.pause_reason.as_deref() == Some("network");
        match ctx.state.send_control(&message.id) {
            Some(control) => {
                let _ = control.set_paused(action.paused);
                // 从断线暂停恢复的在途任务连接可能已失效，失败时回到暂停而不是判失败
                if !action.paused && was_network {
                    ctx.state.mark_resumed_wakeup(&message.id);
                }
            }
            // 断线暂停后任务已结束：继续时按文件重新拉起
            None if !action.paused => {
                if let Some(path) = message.file_path.clone().map(PathBuf::from) {
                    if let Ok(meta) = std::fs::metadata(&path) {
                        if meta.is_file() {
                            message.file_size = Some(meta.len());
                            restarted.push((changed.len(), path, meta.len()));
                        }
                    }
                }
            }
            None => {}
        }
        message.status = if action.paused { "paused" } else { "sending" }.to_string();
        message.pause_reason = if action.paused {
            Some("user".to_string())
        } else {
            None
        };
        message.error_message = None;
        changed.push(message);
    }
    let stored = ctx.state.history.upsert_many(changed);
    if !stored.is_empty() {
        crate::net::sender::emit_messages(&ctx.app, &stored);
        crate::core::events::notify_batch_summary(&ctx.app, &ctx.state, &action.batch_id);
    }
    // 用写回结果的下标直接取消息，避免逐个 id 全量扫描历史（上万文件时是 O(n²)）
    for (index, path, size) in restarted {
        let Some(message) = stored.get(index).cloned() else {
            continue;
        };
        let peer = ctx.state.peers.lock().unwrap().get(&message.peer_id).cloned();
        if let Some(peer) = peer.filter(|item| item.port > 0) {
            let _ = crate::net::sender::resume_send_file(
                &ctx.app,
                &ctx.state,
                &peer,
                path,
                message,
                size,
            );
        }
    }
    if !action.from.is_empty() {
        pause_incoming_batch(&ctx, &action).await;
    }
    Json(json!({ "ok": true }))
}

/// 发送方发起的整批暂停 / 继续：把本端该批次的入站卡片与会话同步到相同状态。
/// 接收方本地已自行暂停的文件以本地为准，不被发送方的“继续”覆盖。
async fn pause_incoming_batch(ctx: &Ctx, action: &BatchControl) {
    // 暂停指令可能早于文件请求到达：先记住批次状态，后到的文件直接以暂停态建卡
    ctx.state
        .set_batch_sender_paused(&action.from, &action.batch_id, action.paused);
    let inbound: Vec<ChatMessage> = ctx
        .state
        .history
        .batch_messages(&action.batch_id, "in")
        .into_iter()
        .filter(|message| {
            message.peer_id == action.from
                && matches!(message.status.as_str(), "receiving" | "paused" | "pending")
        })
        .collect();
    if inbound.is_empty() {
        crate::core::events::notify_batch_summary(&ctx.app, &ctx.state, &action.batch_id);
        return;
    }
    let ids: Vec<String> = inbound.iter().map(|message| message.id.clone()).collect();
    {
        let mut uploads = ctx.uploads.lock().await;
        for id in &ids {
            if let Some(session) = uploads.get_mut(id) {
                if action.paused {
                    // 与断线中断分开标记：暂停期间看门狗不判中断，在途分片也不会翻回接收中
                    session.sender_paused = true;
                    session.sender_paused_at = now_ms();
                    session.message.status = "paused".to_string();
                    session.message.pause_reason = Some("user".to_string());
                } else if !ctx.state.is_upload_paused(id) {
                    // 接收方自己也在暂停的文件保持原状态，不被发送方的继续覆盖
                    session.sender_paused = false;
                    session.interrupted = false;
                    session.message.status = "receiving".to_string();
                    session.message.pause_reason = None;
                }
                session.message.error_message = None;
            }
        }
    }
    let mut changed = Vec::new();
    for mut message in inbound {
        if !action.paused && ctx.state.is_upload_paused(&message.id) {
            continue;
        }
        ctx.state.set_sender_paused(&message.id, action.paused);
        message.status = if action.paused { "paused" } else { "receiving" }.to_string();
        message.pause_reason = if action.paused {
            Some("user".to_string())
        } else {
            None
        };
        message.error_message = None;
        changed.push(message);
    }
    let stored = ctx.state.history.upsert_many(changed);
    if !stored.is_empty() {
        crate::net::sender::emit_messages(&ctx.app, &stored);
    }
    // 本地暂停的文件不改变状态，但批次卡片仍需刷新为暂停
    crate::core::events::notify_batch_summary(&ctx.app, &ctx.state, &action.batch_id);
}

/// 接收方请求：重试整批失败的文件，复用原消息从断点继续上传
pub(in crate::net::server) async fn retry_batch(State(ctx): State<Ctx>, Json(action): Json<BatchControl>) -> Json<Value> {
    let state = ctx.state.clone();
    let app = ctx.app.clone();
    // 接收方请求重传：两端批次卡片保持到本轮重传结束
    crate::commands::messages::begin_batch_retry(&ctx.app, &ctx.state, &action.batch_id);
    // 每个文件都要 stat 一次源文件，放到阻塞线程池避免卡住 HTTP 运行时
    let _ = tokio::task::spawn_blocking(move || {
        crate::net::sender::retry_failed_batch(&app, &state, &action.batch_id);
    })
    .await;
    Json(json!({ "ok": true }))
}

/// 对端通知：批次正在自动重传失败文件。
/// 接收端据此把批次继续标记为传输态，等重传结束才落九宫格
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::net::server) struct BatchRetryingControl {
    pub batch_id: String,
    pub retrying: bool,
}

pub(in crate::net::server) async fn batch_retrying(
    State(ctx): State<Ctx>,
    Json(action): Json<BatchRetryingControl>,
) -> Json<Value> {
    ctx.state
        .history
        .set_batch_retrying(&action.batch_id, action.retrying);
    let _ = ctx.app.emit(
        "batch-retrying",
        crate::core::model::BatchRetryingEvent {
            batch_id: action.batch_id.clone(),
            retrying: action.retrying,
        },
    );
    crate::core::events::notify_batch_summary(&ctx.app, &ctx.state, &action.batch_id);
    Json(json!({ "ok": true }))
}

/// 整批取消：发送方发起时移除本端该批次的接收卡片；
/// 接收方发起时作废本端尚未上传完的文件（尚未上传的文件也一并作废）
pub(in crate::net::server) async fn cancel_batch(State(ctx): State<Ctx>, Json(action): Json<BatchControl>) -> Json<Value> {
    // 批次取消：清理自动重传标记，避免残留“重传中”状态卡住任一端卡片
    crate::commands::messages::clear_batch_retry(&ctx.app, &ctx.state, &action.batch_id);
    clear_batch_files_done(&action.batch_id);
    ctx.state.clear_batch_pauses(&action.from, &action.batch_id);
    // 标记已取消的批次号：后续在途 bulk 批量请求不得再重建接收卡片
    if !action.batch_id.is_empty() {
        ctx.state.mark_receive_batch_cancelled(&action.batch_id);
    }
    // 发送方取消：本端存在该批次的入站消息，直接清理接收卡片
    let is_bulk_inbound = ctx.state.history.is_bulk_batch(&action.batch_id);
    let inbound: Vec<ChatMessage> = if is_bulk_inbound {
        ctx.state
            .history
            .bulk_preview(&action.batch_id)
            .unwrap_or_default()
            .into_iter()
            .filter(|message| message.direction == "in")
            .filter(|message| action.from.is_empty() || message.peer_id == action.from)
            .collect()
    } else {
        ctx.state
            .history
            .batch_messages(&action.batch_id, "in")
            .into_iter()
            .filter(|message| action.from.is_empty() || message.peer_id == action.from)
            .collect()
    };
    if !inbound.is_empty() {
        let ids: Vec<String> = inbound.iter().map(|message| message.id.clone()).collect();
        for id in &ids {
            // 标记取消后，对方仍在途的分片会被直接拒绝
            ctx.state.mark_upload_cancelled(id);
            ctx.state.set_upload_paused(id, false);
            ctx.state.clear_receive_activity(id);
            if let Some(session) = ctx.uploads.lock().await.remove(id) {
                remove_upload_meta(&ctx, id, &session).await;
                let _ = tokio::fs::remove_file(&session.temp_path).await;
            }
        }
        if is_bulk_inbound {
            ctx.state.mark_receive_batch_cancelled(&action.batch_id);
            ctx.state.history.remove_bulk_batch(&action.batch_id);
        } else {
            ctx.state.history.remove_many(&ids);
        }
        let _ = ctx.app.emit("messages-removed", &ids);
        let _ = ctx.app.emit("batch-removed", &action.batch_id);
        return Json(json!({ "ok": true }));
    }
    if ctx.state.history.is_bulk_batch(&action.batch_id) {
        let previews = ctx
            .state
            .history
            .bulk_preview(&action.batch_id)
            .unwrap_or_default();
        if previews.iter().any(|message| message.direction == "out") {
            ctx.state.upload_scheduler.cancel_group(&ctx.app, &action.batch_id);
            let entry_ids = ctx.state.history.bulk_entry_ids(&action.batch_id);
            for id in &entry_ids {
                ctx.state.mark_upload_cancelled(id);
                if let Some(control) = ctx.state.send_control(id) {
                    let _ = control.set_paused(false);
                    control.wake();
                }
            }
            ctx.state.history.bulk_cancel(&action.batch_id);
            ctx.state.history.persist_now();
            crate::core::events::emit_batch_summary_now(&ctx.app, &ctx.state, &action.batch_id);
            let total = ctx
                .state
                .history
                .batch_summaries(&[action.batch_id.clone()])
                .first()
                .map(|summary| summary.total as u32)
                .unwrap_or(0);
            if total > 0 {
                if let Some(first) = previews.first() {
                    let _ = ctx.app.emit(
                        "peer-cancel-receive",
                        PeerCancelReceiveEvent {
                            peer_id: first.peer_id.clone(),
                            peer_name: first.peer_name.clone(),
                            file_name: None,
                            batch_id: Some(action.batch_id.clone()),
                            batch_name: first.batch_name.clone(),
                            count: total,
                        },
                    );
                }
            }
            return Json(json!({ "ok": true }));
        }
    }
    let targets: Vec<ChatMessage> = ctx
        .state
        .history
        .batch_messages(&action.batch_id, "out");
    let total = targets.len() as u32;
    let peer_id = targets
        .first()
        .map(|message| message.peer_id.clone())
        .unwrap_or_default();
    let peer_name = targets
        .first()
        .map(|message| message.peer_name.clone())
        .unwrap_or_default();
    let batch_name = targets
        .first()
        .and_then(|message| message.batch_name.clone());
    for mut message in targets {
        ctx.state.mark_upload_cancelled(&message.id);
        if let Some(control) = ctx.state.send_control(&message.id) {
            let _ = control.set_paused(false);
            control.wake();
        }
        if message.status == "done" || message.status == "failed" {
            continue;
        }
        message.status = "failed".to_string();
        message.error_message = Some(t!("common.receiverCancelled"));
        let stored = ctx.state.history.upsert(message);
        emit_receive_update(
            &ctx.app,
            &ctx.state,
            &stored,
            TransferEvent {
                id: stored.id.clone(),
                peer_id: stored.peer_id.clone(),
                direction: "out".to_string(),
                file_name: stored.file_name.clone().unwrap_or_default(),
                size: stored.file_size.unwrap_or(0),
                transferred: stored.transferred,
                status: "failed".to_string(),
            },
        );
    }
    if total > 0 {
        let _ = ctx.app.emit(
            "peer-cancel-receive",
            PeerCancelReceiveEvent {
                peer_id,
                peer_name,
                file_name: None,
                batch_id: Some(action.batch_id),
                batch_name,
                count: total,
            },
        );
    }
    Json(json!({ "ok": true }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn consume_body_bytes_preserves_carry_and_boundaries() {
        let body = axum::body::Body::from_stream(futures_util::stream::iter(vec![
            Ok::<Bytes, std::io::Error>(Bytes::from_static(b"abcdef")),
            Ok(Bytes::from_static(b"ghij")),
            Ok(Bytes::from_static(b"klmn")),
        ]));
        let mut stream = body.into_data_stream();
        let mut carry = None;

        consume_body_bytes(&mut stream, &mut carry, 4)
            .await
            .unwrap();
        assert_eq!(carry.as_deref(), Some(&b"ef"[..]));

        consume_body_bytes(&mut stream, &mut carry, 5)
            .await
            .unwrap();
        assert_eq!(carry.as_deref(), Some(&b"j"[..]));

        consume_body_bytes(&mut stream, &mut carry, 5)
            .await
            .unwrap();
        assert!(carry.is_none());

        assert!(consume_body_bytes(&mut stream, &mut carry, 1).await.is_err());
    }
}
