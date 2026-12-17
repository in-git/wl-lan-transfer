use std::collections::{HashMap, HashSet};
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex as StdMutex, OnceLock};

use axum::body::Bytes;
use axum::extract::{ConnectInfo, Request, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use base64::Engine;
use futures_util::StreamExt;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncSeekExt, AsyncWriteExt};
use tokio::sync::{Mutex as AsyncMutex, OwnedMutexGuard};

use crate::common::util::{
    date_folder_name, device_download_dir, notify_incoming, now_ms, sanitize_file_name,
    unique_dir_name, unique_path,
};
use crate::core::state::AppState;
use crate::core::model::{
    ChatMessage, MessageAction, PeerCancelReceiveEvent, TransferEvent, TransferPause,
    UploadCheckRequest, UploadMeta,
};
use crate::t;

use super::ctx::{Ctx, UploadSession};
use super::peer::ensure_peer;

/// 接收完成事件聚合：小文件批次逐条发 chat-message + transfer 会产生数万条 IPC，
/// 这里攒成 chat-messages / transfers 批量下发，数量达到阈值立即刷新。
static RECEIVE_COMPLETION_BUF: StdMutex<Vec<(ChatMessage, TransferEvent)>> =
    StdMutex::new(Vec::new());
static RECEIVE_COMPLETION_SCHEDULED: AtomicBool = AtomicBool::new(false);
const RECEIVE_COMPLETION_FLUSH_MS: u64 = 200;
const RECEIVE_COMPLETION_FLUSH_LIMIT: usize = 1000;

fn queue_receive_completion(app: &AppHandle, stored: ChatMessage, event: TransferEvent) {
    let flush_now = {
        let Ok(mut buf) = RECEIVE_COMPLETION_BUF.lock() else {
            return;
        };
        buf.push((stored, event));
        buf.len() >= RECEIVE_COMPLETION_FLUSH_LIMIT
    };
    if flush_now {
        flush_receive_completions(app);
        return;
    }
    if !RECEIVE_COMPLETION_SCHEDULED.swap(true, Ordering::AcqRel) {
        let handle = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(RECEIVE_COMPLETION_FLUSH_MS))
                .await;
            RECEIVE_COMPLETION_SCHEDULED.store(false, Ordering::Release);
            flush_receive_completions(&handle);
        });
    }
}

fn flush_receive_completions(app: &AppHandle) {
    let items = match RECEIVE_COMPLETION_BUF.lock() {
        Ok(mut buf) if !buf.is_empty() => std::mem::take(&mut *buf),
        _ => return,
    };
    let (messages, events): (Vec<ChatMessage>, Vec<TransferEvent>) = items.into_iter().unzip();
    crate::net::sender::emit_messages(app, &messages);
    for chunk in events.chunks(RECEIVE_COMPLETION_FLUSH_LIMIT) {
        let _ = app.emit("transfers", chunk);
    }
}

fn upload_meta_path(data_dir: &Path, id: &str) -> PathBuf {
    data_dir
        .join("uploads")
        .join(format!("{}.json", sanitize_file_id(id)))
}

fn sanitize_file_id(id: &str) -> String {
    id.chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
                ch
            } else {
                '_'
            }
        })
        .collect()
}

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

pub(super) async fn save_upload_meta_now(ctx: &Ctx, id: &str, session: &UploadSession) {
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

/// 批次归组键：同批发过来的文件必须落到同一个接收目录。
/// 大批次有唯一 batch_id；小批次只有批名，按设备+批名+发送分钟归组。
fn batch_receive_key(meta: &UploadMeta, batch_name: &str, batch_id: Option<&str>) -> String {
    match batch_id {
        Some(id) => format!("id:{id}"),
        None => {
            let ts = if meta.ts > 0 { meta.ts } else { now_ms() };
            format!("name:{}:{}:{}", meta.from, batch_name, ts / 60_000)
        }
    }
}

/// 批量文件的接收目录：<设备目录>/<批量文件名>（重名时取新名字）；无批次时按发送日期归档到日期文件夹
async fn batch_download_dir(ctx: &Ctx, base: &Path, meta: &UploadMeta) -> Result<PathBuf, String> {
    let batch_name = meta
        .batch_name
        .as_deref()
        .map(str::trim)
        .filter(|name| !name.is_empty());
    let batch_id = meta
        .batch_id
        .as_deref()
        .map(str::trim)
        .filter(|id| !id.is_empty());
    let (raw, cache_key) = match (batch_name, batch_id) {
        (Some(name), _) => {
            (
                name.to_string(),
                Some(batch_receive_key(meta, name, batch_id)),
            )
        }
        // 有批次 ID 但没有名称：用 ID 生成稳定的默认文件夹名
        (None, Some(batch_id)) => {
            let short: String = batch_id
                .chars()
                .filter(|ch| ch.is_ascii_alphanumeric())
                .take(8)
                .collect();
            (
                crate::common::i18n::trf("backend.sender.batchFolderFallback", &[("id", short)]),
                Some(format!("id:{batch_id}")),
            )
        }
        // 单文件：按发送日期建文件夹（中文 年_月_日，英文 月_日_年）
        (None, None) => (
            date_folder_name(if meta.ts > 0 { meta.ts } else { now_ms() }),
            None,
        ),
    };

    // 同批后续文件复用已分配的目录，否则每个文件会各自再建一个带后缀的文件夹
    if let Some(key) = &cache_key {
        if let Some(dir) = ctx.state.batch_receive_dir(key) {
            tokio::fs::create_dir_all(&dir)
                .await
                .map_err(|err| t!("backend.commands.createReceiveDirFailed", err = err))?;
            return Ok(dir);
        }
    }

    let name = match &cache_key {
        Some(_) => unique_dir_name(base, &raw),
        None => sanitize_file_name(&raw),
    };
    let dir = base.join(name);
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|err| t!("backend.commands.createReceiveDirFailed", err = err))?;
    if let Some(key) = cache_key {
        ctx.state.remember_batch_receive_dir(key, dir.clone());
    }
    Ok(dir)
}

/// 按发送方相对路径在批次目录下镜像子目录；只取文件名之前的目录段，出现 .. 退回平铺
async fn rel_download_dir(base: &Path, meta: &UploadMeta) -> Result<PathBuf, String> {
    let Some(rel) = meta
        .rel_path
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    else {
        return Ok(base.to_path_buf());
    };
    let comps: Vec<&str> = rel
        .split(['/', '\\'])
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .collect();
    // 最后一段是文件名，目录段最多 16 层；. / .. 段直接跳过，避免路径穿越又不整体丢结构
    let dir_count = comps.len().saturating_sub(1);
    let mut dir = base.to_path_buf();
    for comp in comps[..dir_count].iter().take(16) {
        if *comp == ".." || *comp == "." {
            continue;
        }
        dir = dir.join(sanitize_file_name(comp));
    }
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|err| t!("backend.commands.createReceiveDirFailed", err = err))?;
    Ok(dir)
}

pub(super) async fn save_upload_meta(ctx: &Ctx, id: &str, session: &UploadSession) {
    let path = upload_meta_path(&ctx.state.data_dir, id);
    if let Some(parent) = path.parent() {
        let _ = tokio::fs::create_dir_all(parent).await;
    }
    if let Ok(raw) = serde_json::to_vec_pretty(session) {
        let _ = tokio::fs::write(path, raw).await;
    }
}

pub(super) async fn remove_upload_meta(ctx: &Ctx, id: &str) {
    let _ = tokio::fs::remove_file(upload_meta_path(&ctx.state.data_dir, id)).await;
    clear_upload_meta_throttle(id);
}

/// 丢弃接收会话与断点续传临时文件：接收方取消接收、双方取消发送时立即清理
pub(crate) async fn discard_upload_session(state: &AppState, id: &str) {
    let _write_guard = lock_chunk_write(id).await;
    if let Some(session) = state.uploads.lock().await.remove(id) {
        let _ = tokio::fs::remove_file(&session.temp_path).await;
    }
    let _ = tokio::fs::remove_file(upload_meta_path(&state.data_dir, id)).await;
    clear_upload_meta_throttle(id);
}

pub(super) async fn restore_uploads(ctx: &Ctx) {
    let dir = ctx.state.data_dir.join("uploads");
    let Ok(mut entries) = tokio::fs::read_dir(dir).await else {
        return;
    };
    let mut uploads = ctx.uploads.lock().await;
    while let Ok(Some(entry)) = entries.next_entry().await {
        let path = entry.path();
        if path.extension().and_then(|value| value.to_str()) != Some("json") {
            continue;
        }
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
        session.message.error_message = Some(t!("common.transferInterrupted"));
        let stored = ctx.state.history.upsert(session.message.clone());
        session.message = stored.clone();
        let _ = ctx.app.emit("chat-message", &stored);
        let _ = ctx.app.emit(
            "transfer",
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
        uploads.insert(session.message.id.clone(), session);
    }
}

pub(super) fn spawn_upload_watchdog(ctx: Ctx) {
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
                let _ = ctx.app.emit("chat-message", &stored);
                let _ = ctx.app.emit(
                    "transfer",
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

/// 接收来自其他设备的文件流
pub(super) async fn receive_file(
    State(ctx): State<Ctx>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    req: Request,
) -> Response {
    let meta = parse_meta(req.headers(), &addr.ip().to_string());
    // 接收端已完成但发送端没拿到确认（ACK 丢失）时会重发同一 id：直接告知成功，避免重复落盘
    if !meta.id.is_empty() {
        if let Some(existing) = ctx.state.history.get(&meta.id) {
            if existing.direction == "in" && existing.status == "done" {
                return (
                    StatusCode::OK,
                    Json(json!({ "ok": true, "path": existing.file_path.unwrap_or_default() })),
                )
                    .into_response();
            }
        }
    }
    ensure_peer(&ctx, &meta.from, &meta.from_name, &meta.from_ip);

    let file_name = meta.file_name.clone();
    let download_root = ctx.state.download_dir.read().unwrap().clone();
    let device_dir = device_download_dir(&download_root, &meta.from_name, &meta.from);
    if let Err(err) = tokio::fs::create_dir_all(&device_dir).await {
        let error = t!("backend.commands.createReceiveDirFailed", err = err);
        eprintln!("[lanlink] 创建接收目录失败：{error}");
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": error })),
        )
            .into_response();
    }
    let target = match batch_download_dir(&ctx, &device_dir, &meta).await {
        Ok(dir) => match rel_download_dir(&dir, &meta).await {
            Ok(dir) => unique_path(&dir, &file_name),
            Err(error) => {
                eprintln!("[lanlink] 创建接收子目录失败：{error}");
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "ok": false, "error": error })),
                )
                    .into_response();
            }
        },
        Err(error) => {
            eprintln!("[lanlink] 创建批量接收目录失败：{error}");
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "ok": false, "error": error })),
            )
                .into_response();
        }
    };
    let ts = now_ms();
    let sender_ts = if meta.ts > 0 { meta.ts } else { ts };
    // 先写 .part，收全后再改名：中断不会留下一个看似完整的同名文件
    let temp_path = part_path(&target);

    let mut message = ChatMessage {
        id: if meta.id.is_empty() {
            uuid::Uuid::new_v4().to_string()
        } else {
            meta.id.clone()
        },
        peer_id: meta.from.clone(),
        peer_name: meta.from_name.clone(),
        direction: "in".to_string(),
        kind: "file".to_string(),
        text: None,
        file_name: Some(file_name.clone()),
        file_size: Some(meta.size),
        file_path: None,
        status: "receiving".to_string(),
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
        pause_reason: None,
        retry_count: 0,
    };

    let stored = ctx.state.history.upsert(message.clone());
    let _ = ctx.app.emit("chat-message", &stored);
    ctx.state.mark_receive_activity(&message.id);
    if ctx.state.take_batch_notice(meta.batch_id.as_deref()) {
        notify_incoming(&ctx.app);
    }
    let _ = ctx.app.emit(
        "transfer",
        TransferEvent {
            id: message.id.clone(),
            peer_id: message.peer_id.clone(),
            direction: "in".to_string(),
            file_name: file_name.clone(),
            size: meta.size,
            transferred: 0,
            status: "receiving".to_string(),
        },
    );

    let body = req.into_body();
    let mut stream = body.into_data_stream();
    let mut written: u64 = 0;
    let mut last_emit: u64 = 0;

    let result: Result<(), String> = async {
        let mut file = tokio::fs::File::create(&temp_path)
            .await
            .map_err(|err| t!("backend.server.createFileFailed", err = err))?;
        while let Some(chunk) = stream.next().await {
            let bytes = chunk.map_err(|err| t!("backend.server.receiveDataFailed", err = err))?;
            // 发送方已取消：立即停止落盘，避免取消后仍写入剩余在途数据
            if ctx.state.is_upload_cancelled(&message.id) {
                return Err(t!("common.senderCancelled"));
            }
            file.write_all(&bytes)
                .await
                .map_err(|err| t!("backend.server.writeFileFailed", err = err))?;
            written += bytes.len() as u64;
            // 写盘期间可能被取消：不再发进度事件，避免覆盖已取消状态
            if ctx.state.is_upload_cancelled(&message.id) {
                return Err(t!("common.senderCancelled"));
            }
            ctx.state.mark_receive_activity(&message.id);
            if written - last_emit >= 1024 * 1024 || (meta.size > 0 && written >= meta.size) {
                last_emit = written;
                // 发送方或接收方暂停期间到达的在途数据不覆盖暂停状态
                let paused = ctx.state.is_upload_paused(&message.id)
                    || ctx.state.is_sender_paused(&message.id);
                let _ = ctx.app.emit(
                    "transfer",
                    TransferEvent {
                        id: message.id.clone(),
                        peer_id: message.peer_id.clone(),
                        direction: "in".to_string(),
                        file_name: file_name.clone(),
                        size: meta.size.max(written),
                        transferred: written,
                        status: if paused { "paused" } else { "receiving" }.to_string(),
                    },
                );
            }
        }
        file.flush()
            .await
            .map_err(|err| t!("backend.server.writeFileFailed", err = err))?;
        drop(file);
        tokio::fs::rename(&temp_path, &target)
            .await
            .map_err(|err| t!("backend.server.saveFileFailed", err = err))?;
        Ok(())
    }
    .await;

    if let Err(err) = result {
        // 发送方已取消：卡片已标记为已取消，清理半截临时文件后不再写回中断状态
        if ctx.state.is_upload_cancelled(&message.id) {
            let _ = tokio::fs::remove_file(&temp_path).await;
            ctx.state.clear_receive_activity(&message.id);
            ctx.state.set_sender_paused(&message.id, false);
            return (
                StatusCode::CONFLICT,
                Json(json!({ "ok": false, "error": t!("common.senderCancelled") })),
            )
                .into_response();
        }
        // 单文件（≤100MB）没有断点续传语义，失败时清掉半截 .part，避免留下孤儿文件；
        // 消息仍保留暂停态与已收字节数，重试由发送端从头重传。
        let _ = tokio::fs::remove_file(&temp_path).await;
        message.status = "paused".to_string();
        message.error_message = Some(t!("common.transferInterrupted"));
        message.file_size = Some(written.max(message.file_size.unwrap_or_default()));
        ctx.state.clear_receive_activity(&message.id);
        ctx.state.set_sender_paused(&message.id, false);
        let stored = ctx.state.history.upsert(message.clone());
        let _ = ctx.app.emit("chat-message", &stored);
        let _ = ctx.app.emit(
            "transfer",
            TransferEvent {
                id: message.id.clone(),
                peer_id: message.peer_id.clone(),
                direction: "in".to_string(),
                file_name: file_name.clone(),
                size: meta.size.max(written),
                transferred: written,
                status: "paused".to_string(),
            },
        );
        // 批量文件的断线提示由批次卡片汇总
        if message.batch_id.as_deref().unwrap_or_default().is_empty() {
            let _ = ctx.app.emit("notice", t!("common.transferInterrupted"));
        }
        eprintln!("[lanlink] 接收中断，已保留进度：{err}");
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": err })),
        )
            .into_response();
    }

    message.status = "done".to_string();
    message.file_path = Some(target.to_string_lossy().to_string());
    message.file_size = Some(written);
    ctx.state.clear_receive_activity(&message.id);
    ctx.state.set_sender_paused(&message.id, false);
    let stored = ctx.state.history.upsert(message.clone());
    queue_receive_completion(
        &ctx.app,
        stored,
        TransferEvent {
            id: message.id.clone(),
            peer_id: message.peer_id.clone(),
            direction: "in".to_string(),
            file_name: file_name.clone(),
            size: written.max(meta.size),
            transferred: written,
            status: "done".to_string(),
        },
    );
    // 批量上传的逐文件完成不再弹“收到文件”提示，避免一批文件弹一串 toast；单文件接收仍提醒
    if meta.batch_id.as_deref().unwrap_or_default().is_empty() {
        let _ = ctx.app.emit(
            "notice",
            t!(
                "backend.server.fileReceivedFrom",
                name = message.peer_name,
                file = file_name
            ),
        );
    }

    (
        StatusCode::OK,
        Json(json!({ "ok": true, "path": target.to_string_lossy() })),
    )
        .into_response()
}

/// PC 小文件批量接收：元数据在 x-lan-batch-meta 里按顺序列出，body 按同样顺序拼接。
/// 一次请求完成多个小文件的落盘与事件上报，避免两万文件产生两万次 HTTP/IPC 开销。
pub(super) async fn receive_batch_file(
    State(ctx): State<Ctx>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    req: Request,
) -> Response {
    const MAX_BATCH_FILES: usize = 256;
    const MAX_BATCH_FILE_SIZE: u64 = 1024 * 1024;

    let metas = parse_batch_metas(req.headers(), &addr.ip().to_string());
    if metas.is_empty() || metas.len() > MAX_BATCH_FILES {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": "invalid batch meta" })),
        )
            .into_response();
    }

    let mut stream = req.into_body().into_data_stream();
    let mut carry: Option<Bytes> = None;
    let mut messages = Vec::with_capacity(metas.len());
    let mut events = Vec::with_capacity(metas.len());
    let download_root = ctx.state.download_dir.read().unwrap().clone();

    for meta in metas {
        if meta.id.is_empty() || meta.size == 0 || meta.size > MAX_BATCH_FILE_SIZE {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "ok": false, "error": "invalid batch file" })),
            )
                .into_response();
        }
        ensure_peer(&ctx, &meta.from, &meta.from_name, &meta.from_ip);
        if ctx.state.is_upload_cancelled(&meta.id) {
            // 已取消的文件仍需按长度消费 body，否则后续文件会错位
            let mut left = meta.size;
            if let Some(bytes) = carry.take() {
                let take = left.min(bytes.len() as u64) as usize;
                left -= take as u64;
                if take < bytes.len() {
                    carry = Some(bytes.slice(take..));
                }
            }
            while left > 0 {
                let Some(chunk) = stream.next().await else {
                    return batch_error_response("body ended early");
                };
                let bytes = match chunk {
                    Ok(bytes) => bytes,
                    Err(err) => return batch_error_response(&err.to_string()),
                };
                let take = left.min(bytes.len() as u64) as usize;
                left -= take as u64;
                if take < bytes.len() {
                    carry = Some(bytes.slice(take..));
                }
            }
            continue;
        }

        let device_dir = device_download_dir(&download_root, &meta.from_name, &meta.from);
        let dir = match batch_download_dir(&ctx, &device_dir, &meta).await {
            Ok(dir) => match rel_download_dir(&dir, &meta).await {
                Ok(dir) => dir,
                Err(err) => return batch_error_response(&err),
            },
            Err(err) => return batch_error_response(&err),
        };
        if let Err(err) = tokio::fs::create_dir_all(&dir).await {
            return batch_error_response(&err.to_string());
        }
        let target = unique_path(&dir, &meta.file_name);
        let temp_path = part_path(&target);
        let mut file = match tokio::fs::File::create(&temp_path).await {
            Ok(file) => file,
            Err(err) => return batch_error_response(&err.to_string()),
        };
        let mut left = meta.size;
        if let Some(bytes) = carry.take() {
            let take = left.min(bytes.len() as u64) as usize;
            if let Err(err) = file.write_all(&bytes[..take]).await {
                let _ = tokio::fs::remove_file(&temp_path).await;
                return batch_error_response(&err.to_string());
            }
            left -= take as u64;
            if take < bytes.len() {
                carry = Some(bytes.slice(take..));
            }
        }
        while left > 0 {
            let Some(chunk) = stream.next().await else {
                let _ = tokio::fs::remove_file(&temp_path).await;
                return batch_error_response("body ended early");
            };
            let bytes = match chunk {
                Ok(bytes) => bytes,
                Err(err) => {
                    let _ = tokio::fs::remove_file(&temp_path).await;
                    return batch_error_response(&err.to_string());
                }
            };
            let take = left.min(bytes.len() as u64) as usize;
            if take == 0 {
                continue;
            }
            if let Err(err) = file.write_all(&bytes[..take]).await {
                let _ = tokio::fs::remove_file(&temp_path).await;
                return batch_error_response(&err.to_string());
            }
            left -= take as u64;
            if take < bytes.len() {
                carry = Some(bytes.slice(take..));
            }
        }
        if let Err(err) = file.flush().await {
            let _ = tokio::fs::remove_file(&temp_path).await;
            return batch_error_response(&err.to_string());
        }
        drop(file);
        if let Err(err) = tokio::fs::rename(&temp_path, &target).await {
            let _ = tokio::fs::remove_file(&temp_path).await;
            return batch_error_response(&err.to_string());
        }

        let ts = now_ms();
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
    }

    let stored = ctx.state.history.upsert_many(messages);
    let count = stored.len();
    for (message, event) in stored.into_iter().zip(events) {
        queue_receive_completion(&ctx.app, message, event);
    }
    (StatusCode::OK, Json(json!({ "ok": true, "count": count }))).into_response()
}

fn batch_error_response(err: &str) -> Response {
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(json!({ "ok": false, "error": err })),
    )
        .into_response()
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
    if let Ok(raw) = tokio::fs::read_to_string(upload_meta_path(&ctx.state.data_dir, &id)).await {
        if let Ok(session) = serde_json::from_str::<UploadSession>(&raw) {
            if session.temp_path.exists() && session.received < session.size {
                let mut session = session;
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
                ctx.uploads.lock().await.insert(id.clone(), session);
                return Ok(id);
            }
        }
    }

    let device_dir = device_download_dir(
        ctx.state.download_dir.read().unwrap().as_path(),
        &meta.from_name,
        &meta.from,
    );
    tokio::fs::create_dir_all(&device_dir)
        .await
        .map_err(|err| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                t!("backend.commands.createReceiveDirFailed", err = err),
            )
        })?;
    let batch_dir = batch_download_dir(ctx, &device_dir, &meta).await.map_err(|err| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            err,
        )
    })?;
    let final_dir = rel_download_dir(&batch_dir, &meta).await.map_err(|err| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            err,
        )
    })?;
    let final_path = unique_path(&final_dir, &file_name);
    let temp_path = part_path(&final_path);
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
        status: "receiving".to_string(),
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
        pause_reason: None,
        retry_count: 0,
    };

    let stored = ctx.state.history.upsert(message.clone());
    let _ = ctx.app.emit("chat-message", &stored);
    ctx.state.mark_receive_activity(&message.id);
    if ctx.state.take_batch_notice(meta.batch_id.as_deref()) {
        notify_incoming(&ctx.app);
    }
    let _ = ctx.app.emit(
        "transfer",
        TransferEvent {
            id: message.id.clone(),
            peer_id: message.peer_id.clone(),
            direction: "in".to_string(),
            file_name: file_name.clone(),
            size: meta.size,
            transferred: 0,
            status: "receiving".to_string(),
        },
    );

    let session = UploadSession {
        temp_path,
        final_path,
        size: meta.size,
        received: 0,
        expected_index: 0,
        message,
        auto_complete,
        last_chunk_ts: now_ms(),
        interrupted: false,
        sender_paused: false,
        sender_paused_at: 0,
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

/// 发送前检测：接收目录是否已存在同名文件
pub(super) async fn upload_check(
    State(ctx): State<Ctx>,
    Json(payload): Json<UploadCheckRequest>,
) -> Json<Value> {
    let name = payload.file_name.trim();
    let exists = if name.is_empty() {
        false
    } else {
        let dir = ctx.state.download_dir.read().unwrap().clone();
        dir.join(sanitize_file_name(name)).exists()
    };
    Json(json!({ "ok": true, "exists": exists }))
}

/// 大文件分片上传：初始化会话（PC 端协议）
pub(super) async fn upload_init(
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
pub(super) async fn upload_chunk(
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
        let _ = ctx.app.emit("chat-message", &resumed);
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
    remove_upload_meta(ctx, id).await;

    // Windows 下 rename 不会覆盖同名文件；落盘前重新生成不重名路径，保留对方已有文件。
    let file_name = session.message.file_name.clone().unwrap_or_default();
    let dir = session
        .final_path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| ctx.state.download_dir.read().unwrap().clone());
    let final_path = if session.final_path.exists() {
        unique_path(&dir, &file_name)
    } else {
        session.final_path.clone()
    };

    tokio::fs::rename(&session.temp_path, &final_path)
        .await
        .map_err(|err| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                t!("backend.commands.saveFileFailed", err = err),
            )
        })?;

    let mut message = session.message.clone();
    message.status = "done".to_string();
    message.file_path = Some(final_path.to_string_lossy().to_string());
    message.file_size = Some(session.received);
    let stored = ctx.state.history.upsert(message.clone());
    let _ = ctx.app.emit("chat-message", &stored);

    let _ = ctx.app.emit(
        "transfer",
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
pub(super) async fn upload_complete(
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
pub(super) async fn upload_abort(State(ctx): State<Ctx>, headers: HeaderMap) -> Json<Value> {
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
                let _ = ctx.app.emit("chat-message", &stored);
                let _ = ctx.app.emit(
                    "transfer",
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
                remove_upload_meta(&ctx, id).await;
                let _ = tokio::fs::remove_file(&session.temp_path).await;
                message.status = "failed".to_string();
                let stored = ctx.state.history.upsert(message.clone());
                let _ = ctx.app.emit("chat-message", &stored);
                let notice_id = notice_id(&message.id);
                ctx.state.history.remove(&notice_id);
                let _ = ctx.app.emit("message-removed", &notice_id);
            }
        }
    }
    Json(json!({ "ok": true }))
}

/// 发送方通知：传输取消。接收方取消接收时把发送方卡片标记为失败；
/// 发送方取消发送时终止接收、保留接收卡片并标记为已取消
pub(super) async fn cancel_upload(
    State(ctx): State<Ctx>,
    Json(action): Json<MessageAction>,
) -> Json<Value> {
    ctx.state.mark_upload_cancelled(&action.id);
    ctx.state.set_upload_paused(&action.id, false);
    ctx.state.set_sender_paused(&action.id, false);
    if let Some(control) = ctx.state.send_control(&action.id) {
        control.wake();
    }
    if let Some(mut message) = ctx
        .state
        .history
        .all()
        .into_iter()
        .find(|message| message.id == action.id)
    {
        // 仅当本地是发送方（direction=out）时，才是“对方取消了接收”
        if message.direction == "out" {
            if message.status != "done" && message.status != "failed" {
                message.status = "failed".to_string();
                message.error_message = Some(t!("common.receiverCancelled"));
                let stored = ctx.state.history.upsert(message.clone());
                let _ = ctx.app.emit("chat-message", &stored);
                let _ = ctx.app.emit(
                    "transfer",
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
            let _ = ctx.app.emit(
                "peer-cancel-receive",
                PeerCancelReceiveEvent {
                    peer_id: message.peer_id,
                    peer_name: message.peer_name,
                    file_name: message.file_name,
                    batch_id: message.batch_id,
                    batch_name: message.batch_name,
                    count: 1,
                },
            );
        } else if message.status != "done"
            && message.status != "failed"
            && message.status != "canceled"
        {
            // 对方取消了发送：清理分片会话与断点临时文件，本端卡片保留为已取消
            ctx.state.clear_receive_activity(&action.id);
            discard_upload_session(&ctx.state, &action.id).await;
            message.status = "canceled".to_string();
            message.error_message = Some(t!("common.senderCancelled"));
            let stored = ctx.state.history.upsert(message);
            let _ = ctx.app.emit("chat-message", &stored);
            let _ = ctx.app.emit(
                "transfer",
                TransferEvent {
                    id: stored.id.clone(),
                    peer_id: stored.peer_id.clone(),
                    direction: "in".to_string(),
                    file_name: stored.file_name.clone().unwrap_or_default(),
                    size: stored.file_size.unwrap_or(0),
                    transferred: stored.transferred,
                    status: "canceled".to_string(),
                },
            );
            // 批量文件的提示由批次卡片汇总，单文件弹一次
            if stored.batch_id.as_deref().unwrap_or_default().is_empty() {
                let _ = ctx.app.emit("notice", t!("common.senderCancelled"));
            }
        }
    }
    Json(json!({ "ok": true }))
}

/// 接收方请求：暂停 / 继续发送中的大文件
pub(super) async fn pause_upload(
    State(ctx): State<Ctx>,
    Json(action): Json<TransferPause>,
) -> Json<Value> {
    let found = ctx
        .state
        .history
        .all()
        .into_iter()
        .find(|message| message.id == action.id);
    if let Some(mut message) = found {
        let from_receiver = action.from.is_empty() || message.peer_id == action.from;
        let active = message.status == "sending" || message.status == "paused";
        if from_receiver && message.direction == "out" && active {
            if let Some(control) = ctx.state.send_control(&action.id) {
                let _ = control.set_paused(action.paused);
            }
            message.status = if action.paused { "paused" } else { "sending" }.to_string();
            message.error_message = None;
            let stored = ctx.state.history.upsert(message);
            let _ = ctx.app.emit("chat-message", &stored);
        }
    }
    Json(json!({ "ok": true }))
}

/// 接收方请求重传失败的文件：复用原消息，从已传断点继续
pub(super) async fn retry_upload(
    State(ctx): State<Ctx>,
    Json(action): Json<MessageAction>,
) -> Result<Json<Value>, (StatusCode, String)> {
    let state = ctx.state.clone();
    let mut message = state
        .history
        .all()
        .into_iter()
        .find(|message| message.id == action.id)
        .ok_or((StatusCode::NOT_FOUND, t!("backend.commands.sendTaskMissing")))?;
    if message.direction != "out" || message.kind == "text" {
        return Err((StatusCode::BAD_REQUEST, t!("backend.commands.notFileTask")));
    }
    if message.status == "sending" {
        return Ok(Json(json!({ "ok": true })));
    }
    if message.status != "failed" && message.status != "paused" {
        return Err((StatusCode::CONFLICT, t!("common.transferEnded")));
    }
    let path = message
        .file_path
        .clone()
        .ok_or((StatusCode::CONFLICT, t!("backend.commands.fileGone")))?;
    let source = PathBuf::from(&path);
    let size = std::fs::metadata(&source)
        .map_err(|_| (StatusCode::CONFLICT, t!("backend.commands.fileGone")))?
        .len();
    let peer = state
        .peers
        .lock()
        .unwrap()
        .get(&message.peer_id)
        .cloned()
        .ok_or((StatusCode::NOT_FOUND, t!("backend.commands.targetOffline")))?;
    if peer.port == 0 {
        return Err((StatusCode::CONFLICT, t!("common.peerPortPending")));
    }
    message.file_size = Some(size);
    message.status = "sending".to_string();
    message.error_message = None;
    let stored = state.history.upsert(message);
    let _ = ctx.app.emit("chat-message", &stored);
    let _ = ctx.app.emit(
        "transfer",
        TransferEvent {
            id: stored.id.clone(),
            peer_id: stored.peer_id.clone(),
            direction: "out".to_string(),
            file_name: stored.file_name.clone().unwrap_or_default(),
            size,
            transferred: stored.transferred,
            status: "sending".to_string(),
        },
    );
    crate::net::sender::resume_send_file(&ctx.app, &state, &peer, source, stored, size)
        .map_err(|err| (StatusCode::CONFLICT, err))?;
    Ok(Json(json!({ "ok": true })))
}

/// 接收方对整批文件的操作请求（暂停 / 取消）
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct BatchControl {
    pub batch_id: String,
    #[serde(default)]
    pub paused: bool,
    /// 发起方设备 id：发送方取消整批时用来定位本端的入站接收卡片
    #[serde(default)]
    pub from: String,
}

/// 整批暂停 / 继续：接收方发起时作用在本端出站任务（对方是发送方）；
/// 发送方发起时（from 为其设备 id）作用在本端入站卡片，保证两端状态同步
pub(super) async fn pause_batch(State(ctx): State<Ctx>, Json(action): Json<BatchControl>) -> Json<Value> {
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
                } else if !ctx.state.is_upload_paused(id) {
                    // 接收方自己也在暂停的文件保持原状态，不被发送方的继续覆盖
                    session.sender_paused = false;
                    session.interrupted = false;
                    session.message.status = "receiving".to_string();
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
        message.error_message = None;
        changed.push(message);
    }
    let stored = ctx.state.history.upsert_many(changed);
    if !stored.is_empty() {
        crate::net::sender::emit_messages(&ctx.app, &stored);
    }
}

/// 接收方请求：重试整批失败的文件，复用原消息从断点继续上传
pub(super) async fn retry_batch(State(ctx): State<Ctx>, Json(action): Json<BatchControl>) -> Json<Value> {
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
pub(super) struct BatchRetryingControl {
    pub batch_id: String,
    pub retrying: bool,
}

pub(super) async fn batch_retrying(
    State(ctx): State<Ctx>,
    Json(action): Json<BatchRetryingControl>,
) -> Json<Value> {
    ctx.state
        .history
        .set_batch_retrying(&action.batch_id, action.retrying);
    let _ = ctx.app.emit(
        "batch-retrying",
        crate::core::model::BatchRetryingEvent {
            batch_id: action.batch_id,
            retrying: action.retrying,
        },
    );
    Json(json!({ "ok": true }))
}

/// 整批取消：发送方发起时移除本端该批次的接收卡片；
/// 接收方发起时作废本端尚未上传完的文件（尚未上传的文件也一并作废）
pub(super) async fn cancel_batch(State(ctx): State<Ctx>, Json(action): Json<BatchControl>) -> Json<Value> {
    // 批次取消：清理自动重传标记，避免残留“重传中”状态卡住任一端卡片
    crate::commands::messages::clear_batch_retry(&ctx.app, &ctx.state, &action.batch_id);
    // 发送方取消：本端存在该批次的入站消息，直接清理接收卡片
    let inbound: Vec<ChatMessage> = ctx
        .state
        .history
        .all()
        .into_iter()
        .filter(|message| {
            message.direction == "in"
                && message.batch_id.as_deref() == Some(action.batch_id.as_str())
                && (action.from.is_empty() || message.peer_id == action.from)
        })
        .collect();
    if !inbound.is_empty() {
        let ids: Vec<String> = inbound.iter().map(|message| message.id.clone()).collect();
        for id in &ids {
            // 标记取消后，对方仍在途的分片会被直接拒绝
            ctx.state.mark_upload_cancelled(id);
            ctx.state.set_upload_paused(id, false);
            ctx.state.clear_receive_activity(id);
            if let Some(session) = ctx.uploads.lock().await.remove(id) {
                remove_upload_meta(&ctx, id).await;
                let _ = tokio::fs::remove_file(&session.temp_path).await;
            }
        }
        ctx.state.history.remove_many(&ids);
        let _ = ctx.app.emit("messages-removed", &ids);
        let _ = ctx.app.emit("batch-removed", &action.batch_id);
        return Json(json!({ "ok": true }));
    }
    let targets: Vec<ChatMessage> = ctx
        .state
        .history
        .all()
        .into_iter()
        .filter(|message| {
            message.direction == "out"
                && message.batch_id.as_deref() == Some(action.batch_id.as_str())
        })
        .collect();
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
        let _ = ctx.app.emit("chat-message", &stored);
        let _ = ctx.app.emit(
            "transfer",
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

fn notice_id(id: &str) -> String {
    format!("{id}-notice")
}

fn part_path(final_path: &PathBuf) -> PathBuf {
    let mut name = final_path.clone().into_os_string();
    name.push(".part");
    PathBuf::from(name)
}

/// 续传前把临时文件截断到已确认接收的字节数，丢弃上次半写分片留下的多余数据
async fn truncate_temp(path: &PathBuf, len: u64) {
    if let Ok(file) = tokio::fs::OpenOptions::new().write(true).open(path).await {
        let _ = file.set_len(len).await;
    }
}

fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
}

fn decode_header_value(value: &str) -> String {
    urlencoding::decode(value)
        .map(|decoded| decoded.into_owned())
        .unwrap_or_else(|_| value.to_string())
}

/// 解析上传元数据：PC 端使用 x-lan-meta（JSON base64），安卓端只发送明文头。
fn parse_meta(headers: &HeaderMap, remote_ip: &str) -> UploadMeta {
    let from_meta = headers
        .get("x-lan-meta")
        .and_then(|value| value.to_str().ok())
        .and_then(|encoded| base64::engine::general_purpose::STANDARD.decode(encoded).ok())
        .and_then(|bytes| serde_json::from_slice::<UploadMeta>(&bytes).ok());
    let mut meta = from_meta.unwrap_or_else(|| UploadMeta {
        id: header_str(headers, "x-message-id")
            .or_else(|| header_str(headers, "x-file-id"))
            .unwrap_or("")
            .to_string(),
        file_name: header_str(headers, "x-file-name")
            .map(decode_header_value)
            .unwrap_or_else(|| t!("common.unnamedFile")),
        size: header_str(headers, "x-file-size")
            .or_else(|| header_str(headers, "x-total-size"))
            .or_else(|| header_str(headers, "content-length"))
            .and_then(|value| value.parse().ok())
            .unwrap_or(0),
        from: header_str(headers, "x-sender-code")
            .map(decode_header_value)
            .unwrap_or_default(),
        from_name: header_str(headers, "x-sender-name")
            .map(decode_header_value)
            .unwrap_or_else(|| t!("common.unknownDevice")),
        from_ip: header_str(headers, "x-from-ip")
            .unwrap_or(remote_ip)
            .to_string(),
        ts: header_str(headers, "x-timestamp")
            .and_then(|value| value.parse().ok())
            .unwrap_or(0),
        batch_id: header_str(headers, "x-batch-id").map(decode_header_value),
        batch_name: header_str(headers, "x-batch-name").map(decode_header_value),
        batch_total: header_str(headers, "x-batch-total").and_then(|value| value.parse().ok()),
        rel_path: None,
    });
    if meta.from_ip.trim().is_empty() {
        meta.from_ip = remote_ip.to_string();
    }
    meta
}

#[cfg(test)]
mod tests {
    use super::batch_receive_key;
    use crate::core::model::UploadMeta;

    fn meta(peer: &str, ts: i64) -> UploadMeta {
        UploadMeta {
            id: String::new(),
            file_name: "a.txt".to_string(),
            size: 1,
            from: peer.to_string(),
            from_name: "phone".to_string(),
            from_ip: "127.0.0.1".to_string(),
            ts,
            batch_id: None,
            batch_name: None,
            batch_total: None,
            rel_path: None,
        }
    }

    #[test]
    fn batch_id_groups_all_files_of_a_send() {
        let m = meta("peer-1", 1_000);
        assert_eq!(batch_receive_key(&m, "Photos", Some("abc")), "id:abc");
        // 批次 ID 是唯一权威：同批文件即使批名不同也落到同一目录，不同批必须分开
        assert_eq!(
            batch_receive_key(&m, "Photos", Some("abc")),
            batch_receive_key(&m, "Videos", Some("abc"))
        );
        assert_ne!(
            batch_receive_key(&m, "Photos", Some("abc")),
            batch_receive_key(&m, "Photos", Some("xyz"))
        );
    }

    #[test]
    fn batch_name_groups_small_batches_within_one_minute() {
        let first = meta("peer-1", 60_000);
        let same_minute = meta("peer-1", 119_999);
        assert_eq!(
            batch_receive_key(&first, "Photos", None),
            batch_receive_key(&same_minute, "Photos", None)
        );
        let next_minute = meta("peer-1", 120_000);
        assert_ne!(
            batch_receive_key(&first, "Photos", None),
            batch_receive_key(&next_minute, "Photos", None)
        );
        let other_peer = meta("peer-2", 60_000);
        assert_ne!(
            batch_receive_key(&first, "Photos", None),
            batch_receive_key(&other_peer, "Photos", None)
        );
    }

    #[test]
    fn meta_save_throttle_is_per_upload_and_clearable() {
        let id = format!("throttle-{}", uuid::Uuid::new_v4());
        assert!(super::should_save_upload_meta(&id));
        assert!(!super::should_save_upload_meta(&id));
        super::clear_upload_meta_throttle(&id);
        assert!(super::should_save_upload_meta(&id));
        super::clear_upload_meta_throttle(&id);
    }

    #[tokio::test]
    async fn chunk_write_lock_serializes_same_id() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;
        use std::time::Duration;

        let active = Arc::new(AtomicUsize::new(0));
        let peak = Arc::new(AtomicUsize::new(0));
        let id = format!("lock-{}", uuid::Uuid::new_v4());
        let mut handles = Vec::new();
        for _ in 0..3 {
            let id = id.clone();
            let active = active.clone();
            let peak = peak.clone();
            handles.push(tokio::spawn(async move {
                let _guard = super::lock_chunk_write(&id).await;
                let now = active.fetch_add(1, Ordering::SeqCst) + 1;
                peak.fetch_max(now, Ordering::SeqCst);
                tokio::time::sleep(Duration::from_millis(20)).await;
                active.fetch_sub(1, Ordering::SeqCst);
            }));
        }
        for handle in handles {
            handle.await.expect("分片写锁任务不应 panic");
        }
        assert_eq!(peak.load(Ordering::SeqCst), 1);
        assert_eq!(active.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn parallel_expected_index_is_first_missing_chunk() {
        assert_eq!(super::contiguous_expected_index(&[0, 1, 3], 4), 2);
        assert_eq!(super::contiguous_expected_index(&[0, 1, 2, 3], 4), 4);
        assert_eq!(super::contiguous_expected_index(&[2, 3], 4), 0);
    }

    #[test]
    fn negotiation_values_are_clamped_and_default_to_sequential() {
        let mut headers = axum::http::HeaderMap::new();
        assert_eq!(super::negotiated_chunk_size(&headers), super::DEFAULT_CHUNK_SIZE);
        assert_eq!(super::negotiated_window(&headers), 1);
        headers.insert("x-lan-chunk-size", "999999999".parse().unwrap());
        headers.insert("x-lan-window", "99".parse().unwrap());
        assert_eq!(super::negotiated_chunk_size(&headers), super::MAX_CHUNK_SIZE);
        assert_eq!(super::negotiated_window(&headers), super::MAX_CHUNK_WINDOW);
    }
}
