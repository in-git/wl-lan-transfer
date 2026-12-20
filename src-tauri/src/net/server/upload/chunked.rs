use std::collections::{HashMap, HashSet};
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex as StdMutex, OnceLock};

use axum::body::Bytes;
use axum::extract::{ConnectInfo, State};
use axum::http::{HeaderMap, StatusCode};
use axum::Json;
use serde_json::{json, Value};
use tauri::Emitter;
use tokio::io::{AsyncSeekExt, AsyncWriteExt};
use tokio::sync::{Mutex as AsyncMutex, OwnedMutexGuard};

use crate::common::util::{
    ensure_peer_subdirs, notify_incoming, now_ms, sanitize_file_name, PEER_SUBDIR_CACHE,
};
use crate::core::model::{ChatMessage, TransferEvent, UploadMeta};
use crate::core::state::AppState;
use crate::t;

use super::common::{
    commit_received_file, emit_receive_message_update, emit_receive_update, header_str,
    is_bulk_total, legacy_upload_meta_path, parse_meta, receive_paths, sanitize_file_id,
    upload_meta_path,
};
use super::super::ctx::{Ctx, UploadSession};
use super::super::peer::ensure_peer;

/// 分片协商：PC→PC 通过 /init 请求头声明能力，响应头/JSON 回显；
/// 安卓和旧版本不发这些头，自动回退到 8MiB + 单路顺序分片。
const DEFAULT_CHUNK_SIZE: u64 = 8 * 1024 * 1024;
const MIN_CHUNK_SIZE: u64 = 1024 * 1024;
const MAX_CHUNK_SIZE: u64 = 32 * 1024 * 1024; // 低于 axum 的 64MiB body 上限
const MAX_CHUNK_WINDOW: u32 = 4;

fn negotiated_chunk_size(headers: &HeaderMap) -> u64 {
    header_str(headers, "x-lan-chunk-size")
        .and_then(|value| value.parse::<u64>().ok())
        .unwrap_or(DEFAULT_CHUNK_SIZE)
        .clamp(MIN_CHUNK_SIZE, MAX_CHUNK_SIZE)
}

fn negotiated_window(headers: &HeaderMap) -> u32 {
    header_str(headers, "x-lan-window")
        .and_then(|value| value.parse::<u32>().ok())
        .unwrap_or(1)
        .clamp(1, MAX_CHUNK_WINDOW)
}

fn chunk_count(size: u64, chunk_size: u64) -> u32 {
    size.div_ceil(chunk_size) as u32
}

/// 并行模式下 expectedIndex 是第一片还没落盘的分片，而不是已收字节数换算出的序号
fn contiguous_expected_index(received_chunks: &[u32], total: u32) -> u32 {
    let received: HashSet<u32> = received_chunks.iter().copied().collect();
    let mut expected = 0;
    while expected < total && received.contains(&expected) {
        expected += 1;
    }
    expected
}

/// 断点元数据节流：每 8MB 分片都重写一份 JSON 在大批量传输时是纯 I/O 浪费。
/// 完成、中止、中断、取消等终态仍会强制写入或删除，不影响续传正确性。
const META_SAVE_INTERVAL_MS: i64 = 1_000;
static META_SAVED_AT: OnceLock<StdMutex<HashMap<String, i64>>> = OnceLock::new();

fn meta_saved_at() -> &'static StdMutex<HashMap<String, i64>> {
    META_SAVED_AT.get_or_init(|| StdMutex::new(HashMap::new()))
}

fn should_save_upload_meta(id: &str) -> bool {
    let mut saved = meta_saved_at()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let now = now_ms();
    match saved.get(id) {
        Some(last) if now.saturating_sub(*last) < META_SAVE_INTERVAL_MS => false,
        _ => {
            saved.insert(id.to_string(), now);
            true
        }
    }
}

fn clear_upload_meta_throttle(id: &str) {
    let mut saved = meta_saved_at()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    saved.remove(id);
}

async fn maybe_save_upload_meta(ctx: &Ctx, id: &str, session: &UploadSession) {
    if should_save_upload_meta(id) {
        save_upload_meta(ctx, id, session).await;
    }
}

pub(in crate::net::server) async fn save_upload_meta_now(ctx: &Ctx, id: &str, session: &UploadSession) {
    save_upload_meta(ctx, id, session).await;
    clear_upload_meta_throttle(id);
}

/// 按上传 ID 串行化分片写盘，不同文件仍可并行写入。
/// 之前全局 uploads 锁覆盖文件写入，两个大文件分片会在写盘阶段互相排队。
static CHUNK_LOCKS: OnceLock<StdMutex<HashMap<String, Arc<AsyncMutex<()>>>>> = OnceLock::new();

fn chunk_locks() -> &'static StdMutex<HashMap<String, Arc<AsyncMutex<()>>>> {
    CHUNK_LOCKS.get_or_init(|| StdMutex::new(HashMap::new()))
}

pub(crate) struct ChunkWriteGuard {
    id: String,
    inner: Arc<AsyncMutex<()>>,
    _guard: OwnedMutexGuard<()>,
}

pub(crate) async fn lock_chunk_write(id: &str) -> ChunkWriteGuard {
    let inner = {
        let mut locks = chunk_locks()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        locks
            .entry(id.to_string())
            .or_insert_with(|| Arc::new(AsyncMutex::new(())))
            .clone()
    };
    let guard = Arc::clone(&inner).lock_owned().await;
    ChunkWriteGuard {
        id: id.to_string(),
        inner,
        _guard: guard,
    }
}

impl Drop for ChunkWriteGuard {
    fn drop(&mut self) {
        // 正常只有 map、guard 自身、OwnedMutexGuard 三个引用。
        // 引用计数检查必须在 std map 锁内完成：否则等待者可能刚 clone 旧锁，
        // 此处却移除了 map 项，后来者会创建新锁并与它并发写同一文件。
        let mut locks = chunk_locks()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if Arc::strong_count(&self.inner) != 3 {
            return;
        }
        if locks
            .get(&self.id)
            .map(|lock| Arc::ptr_eq(lock, &self.inner))
            .unwrap_or(false)
        {
            locks.remove(&self.id);
        }
    }
}


pub(in crate::net::server) async fn save_upload_meta(ctx: &Ctx, id: &str, session: &UploadSession) {
    let root = ctx.state.download_dir.read().unwrap().clone();
    let path = upload_meta_path(
        &root,
        &session.message.peer_id,
        &session.message.peer_name,
        id,
    );
    if let Some(parent) = path.parent() {
        let _ = tokio::fs::create_dir_all(parent).await;
    }
    if let Ok(raw) = serde_json::to_vec_pretty(session) {
        let _ = tokio::fs::write(path, raw).await;
    }
}

pub(in crate::net::server) async fn remove_upload_meta(
    ctx: &Ctx,
    id: &str,
    session: &UploadSession,
) {
    let root = ctx.state.download_dir.read().unwrap().clone();
    let _ = tokio::fs::remove_file(upload_meta_path(
        &root,
        &session.message.peer_id,
        &session.message.peer_name,
        id,
    ))
    .await;
    let _ = tokio::fs::remove_file(legacy_upload_meta_path(&ctx.state.data_dir, id)).await;
    clear_upload_meta_throttle(id);
}

/// 回复临时文件兜底清理：除分片会话临时文件外，也清理按 id 固定的单文件断点 .part
async fn remove_upload_meta_anywhere(state: &AppState, id: &str) {
    let file_name = format!("{}.json", sanitize_file_id(id));
    let part_name = format!("{}.part", sanitize_file_id(id));
    let root = state.download_dir.read().unwrap().clone();
    if let Ok(mut entries) = tokio::fs::read_dir(&root).await {
        while let Ok(Some(entry)) = entries.next_entry().await {
            let dir = entry.path().join(PEER_SUBDIR_CACHE).join("uploads");
            let _ = tokio::fs::remove_file(dir.join(&file_name)).await;
            let _ = tokio::fs::remove_file(dir.join(&part_name)).await;
        }
    }
    let _ = tokio::fs::remove_file(legacy_upload_meta_path(&state.data_dir, id)).await;
}

/// 丢弃接收会话与断点续传临时文件：接收方取消接收、双方取消发送时立即清理
pub(crate) async fn discard_upload_session(state: &AppState, id: &str) {
    let _write_guard = lock_chunk_write(id).await;
    let session = state.uploads.lock().await.remove(id);
    if let Some(session) = session {
        let _ = tokio::fs::remove_file(&session.temp_path).await;
        let root = state.download_dir.read().unwrap().clone();
        let _ = tokio::fs::remove_file(upload_meta_path(
            &root,
            &session.message.peer_id,
            &session.message.peer_name,
            id,
        ))
        .await;
        let _ = tokio::fs::remove_file(legacy_upload_meta_path(&state.data_dir, id)).await;
        // 单文件断点 .part 按 id 固定存放，取消 / 删除时一并清理
        let part_name = format!("{}.part", sanitize_file_id(id));
        let root = state.download_dir.read().unwrap().clone();
        if let Ok(mut entries) = tokio::fs::read_dir(&root).await {
            while let Ok(Some(entry)) = entries.next_entry().await {
                let _ = tokio::fs::remove_file(
                    entry.path().join(PEER_SUBDIR_CACHE).join("uploads").join(&part_name),
                )
                .await;
            }
        }
    } else {
        remove_upload_meta_anywhere(state, id).await;
    }
    clear_upload_meta_throttle(id);
}

pub(in crate::net::server) async fn restore_uploads(ctx: &Ctx) {
    let root = ctx.state.download_dir.read().unwrap().clone();
    let mut files: Vec<PathBuf> = Vec::new();
    if let Ok(mut entries) = tokio::fs::read_dir(&root).await {
        while let Ok(Some(entry)) = entries.next_entry().await {
            let dir = entry.path().join(PEER_SUBDIR_CACHE).join("uploads");
            let Ok(mut items) = tokio::fs::read_dir(dir).await else {
                continue;
            };
            while let Ok(Some(item)) = items.next_entry().await {
                let path = item.path();
                if path.extension().and_then(|value| value.to_str()) == Some("json") {
                    files.push(path);
                }
            }
        }
    }
    // 兼容旧版本 AppData/uploads 下的续传元数据
    let legacy_dir = ctx.state.data_dir.join("uploads");
    if let Ok(mut items) = tokio::fs::read_dir(&legacy_dir).await {
        while let Ok(Some(item)) = items.next_entry().await {
            let path = item.path();
            if path.extension().and_then(|value| value.to_str()) == Some("json") {
                files.push(path);
            }
        }
    }
    let mut uploads = ctx.uploads.lock().await;
    for path in files {
        let Ok(raw) = tokio::fs::read_to_string(&path).await else {
            continue;
        };
        let Ok(mut session) = serde_json::from_str::<UploadSession>(&raw) else {
            continue;
        };
        if !session.temp_path.exists() || session.received >= session.size {
            let _ = tokio::fs::remove_file(&path).await;
            continue;
        }
        if session.parallel {
            session.expected_index = contiguous_expected_index(
                &session.received_chunks,
                chunk_count(session.size, session.chunk_size),
            );
            truncate_temp(&session.temp_path, session.size).await;
        }
        session.interrupted = true;
        session.message.status = "paused".to_string();
        session.message.pause_reason = Some("network".to_string());
        session.message.error_message = Some(t!("common.transferInterrupted"));
        let stored = ctx.state.history.upsert(session.message.clone());
        session.message = stored.clone();
        emit_receive_update(
            &ctx.app,
            &ctx.state,
            &stored,
            TransferEvent {
                id: stored.id.clone(),
                peer_id: stored.peer_id.clone(),
                direction: "in".to_string(),
                file_name: stored.file_name.clone().unwrap_or_default(),
                size: session.size,
                transferred: session.received,
                status: "paused".to_string(),
            },
        );
        // 旧位置元数据迁移到设备 cache/uploads，避免继续散落在 AppData
        let target = upload_meta_path(
            &root,
            &session.message.peer_id,
            &session.message.peer_name,
            &session.message.id,
        );
        if path != target {
            if let Some(parent) = target.parent() {
                let _ = tokio::fs::create_dir_all(parent).await;
            }
            if let Ok(raw) = serde_json::to_vec_pretty(&session) {
                if tokio::fs::write(&target, raw).await.is_ok() {
                    let _ = tokio::fs::remove_file(&path).await;
                }
            }
        }
        uploads.insert(session.message.id.clone(), session);
    }
}

pub(in crate::net::server) fn spawn_upload_watchdog(ctx: Ctx) {
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(std::time::Duration::from_secs(5));
        loop {
            ticker.tick().await;
            let now = now_ms();
            let mut interrupted = Vec::new();
            let mut cancelled = Vec::new();
            {
                let mut uploads = ctx.uploads.lock().await;
                for (id, session) in uploads.iter_mut() {
                    // 已取消的会话直接丢弃：清理断点临时文件，避免取消后卡片被看门狗改写为暂停
                    if ctx.state.is_upload_cancelled(id) {
                        cancelled.push(id.clone());
                        continue;
                    }
                    if session.interrupted
                        || session.sender_paused
                        || session.received >= session.size
                    {
                        continue;
                    }
                    // 接收方主动暂停期间不判定为传输中断
                    if ctx.state.is_upload_paused(id) {
                        continue;
                    }
                    if now - session.last_chunk_ts > 15_000 {
                        session.interrupted = true;
                        session.message.status = "paused".to_string();
                        session.message.pause_reason = Some("network".to_string());
                        session.message.error_message = Some(t!("common.transferInterrupted"));
                        interrupted.push((id.clone(), session.clone()));
                    }
                }
            }
            for id in cancelled {
                discard_upload_session(&ctx.state, &id).await;
            }
            for (id, _) in interrupted {
                // 判定中断到写回之间数据可能仍在落盘：等待该 id 的分片写完，以最新会话为准
                let _write_guard = lock_chunk_write(&id).await;
                let latest = ctx.uploads.lock().await.get(&id).cloned();
                let Some(session) = latest else { continue };
                if !session.interrupted {
                    continue;
                }
                let stored = ctx.state.history.upsert(session.message.clone());
                emit_receive_update(
                    &ctx.app,
                    &ctx.state,
                    &stored,
                    TransferEvent {
                        id: stored.id.clone(),
                        peer_id: stored.peer_id.clone(),
                        direction: "in".to_string(),
                        file_name: stored.file_name.clone().unwrap_or_default(),
                        size: session.size,
                        transferred: session.received,
                        status: "paused".to_string(),
                    },
                );
                // 批量文件的断线提示由批次卡片汇总，避免整批中断时逐文件刷 toast
                if session.message.batch_id.as_deref().unwrap_or_default().is_empty() {
                    let _ = ctx.app.emit("notice", t!("common.transferInterrupted"));
                }
                save_upload_meta_now(&ctx, &id, &session).await;
            }
        }
    });
}

/// 创建分片上传会话；安卓端不调用 /init，收到首片时按明文头自动创建
async fn begin_upload(
    ctx: &Ctx,
    meta: &UploadMeta,
    auto_complete: bool,
) -> Result<String, (StatusCode, String)> {
    if meta.size == 0 {
        return Err((StatusCode::BAD_REQUEST, t!("backend.server.invalidFileSize")));
    }
    ensure_peer(ctx, &meta.from, &meta.from_name, &meta.from_ip);

    let file_name = if meta.file_name.trim().is_empty() {
        t!("common.unnamedFile")
    } else {
        meta.file_name.clone()
    };
    let id = if meta.id.is_empty() {
        uuid::Uuid::new_v4().to_string()
    } else {
        meta.id.clone()
    };
    ctx.state.set_upload_paused(&id, false);
    ctx.state.set_sender_paused(&id, false);

    {
        let mut uploads = ctx.uploads.lock().await;
        if let Some(existing) = uploads.get_mut(&id) {
            if existing.temp_path.exists() && existing.received < existing.size {
                existing.sender_paused = false;
                if existing.parallel {
                    // 并行模式文件按最终大小预分配，不能截断到已收字节数
                    existing.expected_index = contiguous_expected_index(
                        &existing.received_chunks,
                        chunk_count(existing.size, existing.chunk_size),
                    );
                }
                let snapshot = existing.clone();
                drop(uploads);
                let keep_len = if snapshot.parallel {
                    snapshot.size
                } else {
                    snapshot.received
                };
                truncate_temp(&snapshot.temp_path, keep_len).await;
                return Ok(id);
            }
        }
    }
    let root = ctx.state.download_dir.read().unwrap().clone();
    let target_meta = upload_meta_path(&root, &meta.from, &meta.from_name, &id);
    let mut restored: Option<(PathBuf, UploadSession)> = None;
    for candidate in [
        target_meta.clone(),
        legacy_upload_meta_path(&ctx.state.data_dir, &id),
    ] {
        let Ok(raw) = tokio::fs::read_to_string(&candidate).await else {
            continue;
        };
        let Ok(session) = serde_json::from_str::<UploadSession>(&raw) else {
            continue;
        };
        if session.temp_path.exists() && session.received < session.size {
            restored = Some((candidate, session));
            break;
        }
    }
    if let Some((found_path, mut session)) = restored {
        if session.parallel {
            session.expected_index = contiguous_expected_index(
                &session.received_chunks,
                chunk_count(session.size, session.chunk_size),
            );
        }
        let keep_len = if session.parallel {
            session.size
        } else {
            session.received
        };
        truncate_temp(&session.temp_path, keep_len).await;
        session.message.status = "paused".to_string();
        session.message.error_message = Some(t!("common.transferInterrupted"));
        session.interrupted = true;
        let stored = ctx.state.history.upsert(session.message.clone());
        session.message = stored;
        // 旧位置元数据迁移到设备 cache/uploads
        if found_path != target_meta {
            if let Some(parent) = target_meta.parent() {
                let _ = tokio::fs::create_dir_all(parent).await;
            }
            if let Ok(raw) = serde_json::to_vec_pretty(&session) {
                if tokio::fs::write(&target_meta, raw).await.is_ok() {
                    let _ = tokio::fs::remove_file(&found_path).await;
                }
            }
        }
        ctx.uploads.lock().await.insert(id.clone(), session);
        return Ok(id);
    }

    let device_dir = ensure_peer_subdirs(
        &root,
        &meta.from_name,
        &meta.from,
    )
    .map_err(|err| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            t!("backend.commands.createReceiveDirFailed", err = err),
        )
    })?;
    let (target_dir, temp_path) = receive_paths(&device_dir, &meta, &file_name)
        .await
        .map_err(|err| (StatusCode::INTERNAL_SERVER_ERROR, err))?;
    tokio::fs::File::create(&temp_path)
        .await
        .map_err(|err| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                t!("backend.server.createTempFileFailed", err = err),
            )
        })?;
    let ts = now_ms();
    let sender_ts = if meta.ts > 0 { meta.ts } else { ts };
    // 暂停通知早于 /api/upload/init 或首片到达时，会话直接以暂停态建立
    let paused_at_start = ctx.state.is_sender_paused(&id)
        || ctx.state.is_upload_paused(&id)
        || ctx.state.is_batch_sender_paused(&meta.from, meta.batch_id.as_deref())
        || ctx.state.is_batch_upload_paused(&meta.from, meta.batch_id.as_deref());
    let message = ChatMessage {
        id: id.clone(),
        peer_id: meta.from.clone(),
        peer_name: meta.from_name.clone(),
        direction: "in".to_string(),
        kind: "file".to_string(),
        text: None,
        file_name: Some(file_name.clone()),
        file_size: Some(meta.size),
        file_path: None,
        status: if paused_at_start { "paused" } else { "receiving" }.to_string(),
        ts,
        seq: 0,
        sender_ts,
        error_message: None,
        favorited: false,
        rich: false,
        transferred: 0,
        duration_ms: 0,
        batch_id: meta.batch_id.clone(),
        batch_name: meta.batch_name.clone(),
        batch_total: meta.batch_total,
        rel_path: meta.rel_path.clone(),
        pause_reason: if paused_at_start {
            Some("user".to_string())
        } else {
            None
        },
        retry_count: 0,
    };

    let bulk = is_bulk_total(meta.batch_total);
    let first_bulk = bulk
        && meta
            .batch_id
            .as_deref()
            .map(|batch_id| !ctx.state.history.batch_exists(batch_id))
            .unwrap_or(true);
    let stored = ctx.state.history.upsert(message.clone());
    if bulk && first_bulk {
        let _ = ctx.app.emit("chat-message", &stored);
    }
    ctx.state.mark_receive_activity(&message.id);
    if ctx.state.take_batch_notice(meta.batch_id.as_deref()) {
        notify_incoming(&ctx.app);
    }
    emit_receive_update(
        &ctx.app,
        &ctx.state,
        &stored,
        TransferEvent {
            id: message.id.clone(),
            peer_id: message.peer_id.clone(),
            direction: "in".to_string(),
            file_name: file_name.clone(),
            size: meta.size,
            transferred: 0,
            status: if paused_at_start { "paused" } else { "receiving" }.to_string(),
        },
    );

    let session = UploadSession {
        temp_path,
        // 仅用于记录落盘目录；正式路径在收齐时原子占用，避免会话创建时就抢占同名文件
        final_path: target_dir.join(sanitize_file_name(&file_name)),
        size: meta.size,
        received: 0,
        expected_index: 0,
        message,
        auto_complete,
        last_chunk_ts: now_ms(),
        interrupted: false,
        sender_paused: paused_at_start && !ctx.state.is_upload_paused(&id),
        sender_paused_at: if paused_at_start { now_ms() } else { 0 },
        chunk_size: DEFAULT_CHUNK_SIZE,
        parallel: false,
        received_chunks: Vec::new(),
    };
    {
        let mut uploads = ctx.uploads.lock().await;
        if let Some(old) = uploads.remove(&id) {
            let _ = tokio::fs::remove_file(&old.temp_path).await;
        }
        uploads.insert(id.clone(), session.clone());
    }
    save_upload_meta(ctx, &id, &session).await;

    Ok(id)
}

/// 大文件分片上传：初始化会话（PC 端协议）
pub(in crate::net::server) async fn upload_init(
    State(ctx): State<Ctx>,
    headers: HeaderMap,
    Json(meta): Json<UploadMeta>,
) -> Result<Json<Value>, (StatusCode, String)> {
    let chunk_size = negotiated_chunk_size(&headers);
    let mut window = negotiated_window(&headers);
    // 接收端已完成但确认包丢失：直接返回完成，发送端不再整文件重传
    if !meta.id.is_empty() {
        if let Some(existing) = ctx.state.history.get(&meta.id) {
            if existing.direction == "in" && existing.status == "done" {
                return Ok(Json(json!({
                    "ok": true,
                    "uploadId": meta.id,
                    "received": meta.size,
                    "expectedIndex": 0,
                    "complete": true,
                    "chunkSize": chunk_size,
                    "window": window,
                })));
            }
        }
    }
    // 接收方已取消：拒绝重建会话，避免取消后重新生成断点临时文件
    if !meta.id.is_empty() && ctx.state.is_upload_cancelled(&meta.id) {
        return Err((StatusCode::CONFLICT, t!("common.receiverCancelled")));
    }
    let id = begin_upload(&ctx, &meta, false).await?;
    clear_upload_meta_throttle(&id);
    let (received, expected_index, negotiated_snapshot) = {
        let mut uploads = ctx.uploads.lock().await;
        match uploads.get_mut(&id) {
            Some(session) => {
                // 顺序会话已有断点但缺少分片位图，不能中途切成并行，否则会从 0 重传
                let can_parallel = session.received == 0 || session.parallel;
                let enabled = window > 1 && can_parallel;
                if enabled {
                    session.parallel = true;
                    session.chunk_size = chunk_size;
                    session.expected_index = contiguous_expected_index(
                        &session.received_chunks,
                        chunk_count(session.size, session.chunk_size),
                    );
                    if let Ok(file) = tokio::fs::OpenOptions::new()
                        .write(true)
                        .open(&session.temp_path)
                        .await
                    {
                        let _ = file.set_len(session.size).await;
                    }
                } else if window > 1 {
                    window = 1;
                }
                (
                    session.received,
                    session.expected_index,
                    if enabled { Some(session.clone()) } else { None },
                )
            }
            None => (0, 0, None),
        }
    };
    if let Some(snapshot) = negotiated_snapshot {
        save_upload_meta_now(&ctx, &id, &snapshot).await;
    }
    Ok(Json(json!({
        "ok": true,
        "uploadId": id,
        "received": received,
        "expectedIndex": expected_index,
        "chunkSize": chunk_size,
        "window": window,
    })))
}

/// 大文件分片上传：接收单个分片
pub(in crate::net::server) async fn upload_chunk(
    State(ctx): State<Ctx>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Json<Value>, (StatusCode, String)> {
    let id = header_str(&headers, "x-lan-upload-id")
        .or_else(|| header_str(&headers, "x-file-id"))
        .ok_or((StatusCode::BAD_REQUEST, t!("backend.server.missingUploadId")))?
        .to_string();
    let index: u32 = header_str(&headers, "x-lan-chunk-index")
        .or_else(|| header_str(&headers, "x-chunk-index"))
        .and_then(|value| value.parse().ok())
        .unwrap_or(0);
    if body.is_empty() {
        return Err((StatusCode::BAD_REQUEST, t!("backend.server.chunkEmpty")));
    }
    if ctx.state.is_upload_cancelled(&id) {
        return Err((StatusCode::CONFLICT, t!("common.receiverCancelled")));
    }

    // 同一文件的分片仍严格串行；全局 uploads 锁只保护会话状态，文件写入放在锁外，
    // 否则多个大文件的分片会在写盘阶段被同一把全局锁串起来。
    let _write_guard = lock_chunk_write(&id).await;
    let mut uploads = ctx.uploads.lock().await;
    if !uploads.contains_key(&id) {
        // 安卓端直接发送分片，不调用 /init；按明文头补建会话。
        let meta = parse_meta(&headers, &addr.ip().to_string());
        drop(uploads);
        begin_upload(&ctx, &meta, true).await?;
        uploads = ctx.uploads.lock().await;
    }
    let session = uploads
        .get(&id)
        .ok_or((StatusCode::NOT_FOUND, t!("backend.server.uploadSessionMissing")))?;
    let parallel = session.parallel;
    let chunk_size = session.chunk_size;
    let size = session.size;
    let temp_path = session.temp_path.clone();
    let window = if parallel { MAX_CHUNK_WINDOW } else { 1 };

    if parallel {
        let total = chunk_count(size, chunk_size);
        if index >= total {
            return Err((StatusCode::BAD_REQUEST, t!("backend.server.chunkExceedsFile")));
        }
        let offset = index as u64 * chunk_size;
        let expected_len = std::cmp::min(chunk_size, size.saturating_sub(offset));
        if body.len() as u64 != expected_len {
            return Err((StatusCode::BAD_REQUEST, t!("backend.server.chunkExceedsFile")));
        }
        if session.received_chunks.contains(&index) {
            return Ok(Json(json!({
                "ok": true,
                "duplicate": true,
                "received": session.received,
                "size": size,
                "expectedIndex": session.expected_index,
                "chunkSize": chunk_size,
                "window": window,
            })));
        }
    } else {
        if index < session.expected_index {
            return Ok(Json(json!({
                "ok": true,
                "duplicate": true,
                "received": session.received,
                "size": size,
                "expectedIndex": session.expected_index,
                "chunkSize": chunk_size,
                "window": window,
            })));
        }
        if index > session.expected_index {
            return Err((
                StatusCode::CONFLICT,
                t!(
                    "backend.server.chunkOrderError",
                    expected = session.expected_index,
                    actual = index
                ),
            ));
        }
        if session.received + body.len() as u64 > size {
            return Err((StatusCode::BAD_REQUEST, t!("backend.server.chunkExceedsFile")));
        }
    }
    drop(uploads);

    // 顺序模式继续 append；并行模式按分片序号 seek 到固定偏移写入预分配文件。
    let mut options = tokio::fs::OpenOptions::new();
    options.write(true);
    if !parallel {
        options.append(true);
    }
    let mut file = options.open(&temp_path).await.map_err(|err| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            t!("backend.server.writeTempFileFailed", err = err),
        )
    })?;
    if parallel {
        file.seek(std::io::SeekFrom::Start(index as u64 * chunk_size))
            .await
            .map_err(|err| {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    t!("backend.server.writeTempFileFailed", err = err),
                )
            })?;
    }
    file.write_all(&body).await.map_err(|err| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            t!("backend.server.writeTempFileFailed", err = err),
        )
    })?;
    file.flush().await.map_err(|err| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            t!("backend.server.writeTempFileFailed", err = err),
        )
    })?;
    drop(file);

    // 写盘期间其它终态操作也会先拿同一把按 id 的锁，因此这里理论上不会失配；
    // 仍然复核一次，避免异常路径把字节写进已被移除/重建的会话。
    let mut uploads = ctx.uploads.lock().await;
    let session = uploads
        .get_mut(&id)
        .ok_or((StatusCode::NOT_FOUND, t!("backend.server.uploadSessionMissing")))?;
    if session.temp_path != temp_path
        || session.parallel != parallel
        || session.chunk_size != chunk_size
    {
        return Err((
            StatusCode::CONFLICT,
            t!(
                "backend.server.chunkOrderError",
                expected = session.expected_index,
                actual = index
            ),
        ));
    }
    if parallel {
        if !session.received_chunks.contains(&index) {
            session.received_chunks.push(index);
            session.received += body.len() as u64;
            session.expected_index = contiguous_expected_index(
                &session.received_chunks,
                chunk_count(size, chunk_size),
            );
        }
    } else {
        if session.expected_index != index || session.received + body.len() as u64 > size {
            return Err((
                StatusCode::CONFLICT,
                t!(
                    "backend.server.chunkOrderError",
                    expected = session.expected_index,
                    actual = index
                ),
            ));
        }
        session.received += body.len() as u64;
        session.expected_index += 1;
    }
    session.last_chunk_ts = now_ms();
    ctx.state.mark_receive_activity(&id);
    if session.sender_paused && now_ms() - session.sender_paused_at > 5_000 {
        // 暂停生效 5 秒后仍有分片到达：发送方已恢复而恢复通知丢失，视为继续接收
        session.sender_paused = false;
    }
    if session.interrupted && !session.sender_paused {
        session.interrupted = false;
        session.message.status = "receiving".to_string();
        session.message.error_message = None;
        let resumed = ctx.state.history.upsert(session.message.clone());
        session.message = resumed.clone();
        emit_receive_message_update(&ctx.app, &ctx.state, &resumed);
    }
    let transferred = session.received;
    let size = session.size;
    let message = session.message.clone();
    let auto_complete = session.auto_complete;
    let user_paused = ctx.state.is_upload_paused(&id);
    let sender_paused = session.sender_paused;
    let session_for_meta = session.clone();
    drop(uploads);
    // 写盘期间被取消：不再回写断点与进度，避免取消后文件被重建
    if ctx.state.is_upload_cancelled(&id) {
        return Err((StatusCode::CONFLICT, t!("common.receiverCancelled")));
    }
    maybe_save_upload_meta(&ctx, &id, &session_for_meta).await;

    if !crate::net::sender::is_bulk_message(&message) {
        let _ = ctx.app.emit(
            "transfer",
            TransferEvent {
                id: message.id,
                peer_id: message.peer_id,
                direction: "in".to_string(),
                file_name: message.file_name.unwrap_or_default(),
                size,
                transferred,
                status: if user_paused || sender_paused {
                    "paused"
                } else {
                    "receiving"
                }
                .to_string(),
            },
        );
    }

    // finalize 会重新获取按 id 的写锁，先释放本请求的锁避免自锁
    drop(_write_guard);
    if auto_complete && transferred >= size {
        finalize_upload(&ctx, &id).await?;
    }

    Ok(Json(json!({
        "ok": true,
        "received": transferred,
        "size": size,
        "expectedIndex": session_for_meta.expected_index,
        "chunkSize": session_for_meta.chunk_size,
        "window": window,
    })))
}

/// 分片会话落盘为正式文件并完成历史记录
async fn finalize_upload(ctx: &Ctx, id: &str) -> Result<String, (StatusCode, String)> {
    let _write_guard = lock_chunk_write(id).await;
    ctx.state.set_upload_paused(id, false);
    ctx.state.set_sender_paused(id, false);
    let session = ctx
        .uploads
        .lock()
        .await
        .get(id)
        .cloned()
        .ok_or((StatusCode::NOT_FOUND, t!("backend.server.uploadSessionMissing")))?;
    // 未收满的会话不允许落盘，避免把截断文件标记为完成
    if session.received < session.size
        || (session.parallel
            && (session.received != session.size
                || session.received_chunks.len() as u32
                    != chunk_count(session.size, session.chunk_size)))
    {
        return Err((StatusCode::CONFLICT, t!("common.transferInterrupted")));
    }
    ctx.uploads.lock().await.remove(id);
    ctx.state.clear_receive_activity(id);
    remove_upload_meta(ctx, id, &session).await;

    // 落盘瞬间原子占用正式路径，避免并发同名文件互相覆盖或被 Windows rename 判失败
    let file_name = session.message.file_name.clone().unwrap_or_default();
    let dir = session
        .final_path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| ctx.state.download_dir.read().unwrap().clone());
    let final_path = commit_received_file(&dir, &session.temp_path, &file_name)
        .await
        .map_err(|err| (StatusCode::INTERNAL_SERVER_ERROR, err))?;

    let mut message = session.message.clone();
    message.status = "done".to_string();
    message.file_path = Some(final_path.to_string_lossy().to_string());
    message.file_size = Some(session.received);
    let stored = ctx.state.history.upsert(message.clone());
    emit_receive_update(
        &ctx.app,
        &ctx.state,
        &stored,
        TransferEvent {
            id: message.id.clone(),
            peer_id: message.peer_id.clone(),
            direction: "in".to_string(),
            file_name: message.file_name.clone().unwrap_or_default(),
            size: session.size,
            transferred: session.received,
            status: "done".to_string(),
        },
    );
    // 批量上传的逐文件完成不再弹“收到文件”提示，避免一批文件弹一串 toast；单文件接收仍提醒
    if message.batch_id.as_deref().unwrap_or_default().is_empty() {
        let _ = ctx.app.emit(
            "notice",
            t!(
                "backend.server.fileReceivedFrom",
                name = message.peer_name,
                file = message.file_name.clone().unwrap_or_default()
            ),
        );
    }

    Ok(message.file_path.unwrap_or_default())
}

/// 大文件分片上传：全部完成，落盘为正式文件（PC 端协议）
pub(in crate::net::server) async fn upload_complete(
    State(ctx): State<Ctx>,
    headers: HeaderMap,
) -> Result<Json<Value>, (StatusCode, String)> {
    let id = header_str(&headers, "x-lan-upload-id")
        .ok_or((StatusCode::BAD_REQUEST, t!("backend.server.missingUploadId")))?
        .to_string();
    if ctx.state.is_upload_cancelled(&id) {
        return Err((StatusCode::CONFLICT, t!("common.receiverCancelled")));
    }
    match finalize_upload(&ctx, &id).await {
        Ok(path) => Ok(Json(json!({ "ok": true, "path": path }))),
        // 安卓端没有 complete 步骤，重复收到 complete 时视为已成功
        Err((StatusCode::NOT_FOUND, _)) => Ok(Json(json!({ "ok": true }))),
        Err(err) => Err(err),
    }
}

/// 大文件分片上传：中止并清理临时文件
pub(in crate::net::server) async fn upload_abort(State(ctx): State<Ctx>, headers: HeaderMap) -> Json<Value> {
    if let Some(id) = header_str(&headers, "x-lan-upload-id") {
        let _write_guard = lock_chunk_write(id).await;
        ctx.state.set_upload_paused(id, false);
        let interrupted = header_str(&headers, "x-lan-reason") == Some("interrupted");
        let session = if interrupted {
            ctx.uploads.lock().await.get(id).cloned()
        } else {
            ctx.uploads.lock().await.remove(id)
        };
        if let Some(session) = session {
            ctx.state.clear_receive_activity(id);
            let mut message = session.message.clone();
            if interrupted {
                message.status = "paused".to_string();
                message.error_message = Some(t!("common.transferInterrupted"));
                let stored = ctx.state.history.upsert(message.clone());
                emit_receive_update(
                    &ctx.app,
                    &ctx.state,
                    &stored,
                    TransferEvent {
                        id: message.id.clone(),
                        peer_id: message.peer_id.clone(),
                        direction: "in".to_string(),
                        file_name: message.file_name.clone().unwrap_or_default(),
                        size: session.size,
                        transferred: session.received,
                        status: "paused".to_string(),
                    },
                );
                if message.batch_id.as_deref().unwrap_or_default().is_empty() {
                    let _ = ctx.app.emit("notice", t!("common.transferInterrupted"));
                }
                save_upload_meta_now(&ctx, id, &session).await;
            } else {
                remove_upload_meta(&ctx, id, &session).await;
                let _ = tokio::fs::remove_file(&session.temp_path).await;
                message.status = "failed".to_string();
                let stored = ctx.state.history.upsert(message.clone());
                emit_receive_message_update(&ctx.app, &ctx.state, &stored);
                let notice_id = notice_id(&message.id);
                ctx.state.history.remove(&notice_id);
                let _ = ctx.app.emit("message-removed", &notice_id);
            }
        }
    }
    Json(json!({ "ok": true }))
}

fn notice_id(id: &str) -> String {
    format!("{id}-notice")
}

/// 续传前把临时文件截断到已确认接收的字节数，丢弃上次半写分片留下的多余数据
async fn truncate_temp(path: &PathBuf, len: u64) {
    if let Ok(file) = tokio::fs::OpenOptions::new().write(true).open(path).await {
        let _ = file.set_len(len).await;
    }
}
