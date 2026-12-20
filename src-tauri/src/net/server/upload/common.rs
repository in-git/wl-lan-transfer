use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;

use axum::body::BodyDataStream;
use axum::extract::Request;
use axum::http::HeaderMap;
use base64::Engine;
use futures_util::StreamExt;
use tauri::{AppHandle, Emitter};
use tokio::fs::File;

use crate::common::util::{
    now_ms, peer_subdir_time_dir, reserve_unique_file, reserve_unique_path, sanitize_file_name,
    BULK_BATCH_THRESHOLD, PEER_SUBDIR_CACHE, PEER_SUBDIR_RECEIVED,
};
use crate::core::model::{ChatMessage, TransferEvent, UploadMeta};
use crate::core::state::AppState;
use crate::t;

static RECEIVE_COMPLETION_BUF: StdMutex<Vec<(ChatMessage, TransferEvent)>> =
    StdMutex::new(Vec::new());
static RECEIVE_COMPLETION_SCHEDULED: AtomicBool = AtomicBool::new(false);
const RECEIVE_COMPLETION_FLUSH_MS: u64 = 200;
const RECEIVE_COMPLETION_FLUSH_LIMIT: usize = 1000;

/// 每个 chunk 最多等待的间隔：发送方暂停或失联时及时结束，不卡住响应
const DRAIN_IDLE_TIMEOUT: Duration = Duration::from_secs(5);
/// 持续有数据时的总上限，避免异常连接无限占用任务
const DRAIN_TOTAL_TIMEOUT: Duration = Duration::from_secs(300);

/// 读完剩余请求体再响应：发送方仍在流式上传时直接关闭连接会让对端只看到
/// "connection closed before message completed"，拿不到真实状态码与失败原因。
async fn drain_stream_with_timeouts(mut stream: BodyDataStream, idle: Duration, total: Duration) {
    let deadline = tokio::time::Instant::now() + total;
    loop {
        let now = tokio::time::Instant::now();
        if now >= deadline {
            break;
        }
        let wait = idle.min(deadline - now);
        match tokio::time::timeout(wait, stream.next()).await {
            Ok(Some(Ok(_))) => {}
            _ => break,
        }
    }
}

pub(super) async fn drain_body_stream(stream: BodyDataStream) {
    drain_stream_with_timeouts(stream, DRAIN_IDLE_TIMEOUT, DRAIN_TOTAL_TIMEOUT).await;
}

pub(super) async fn drain_request_body(req: Request) {
    drain_body_stream(req.into_body().into_data_stream()).await;
}

/// 入站批次总数超过阈值即视为 bulk 批次
pub(super) fn is_bulk_total(total: Option<u32>) -> bool {
    total
        .map(|value| value as usize > BULK_BATCH_THRESHOLD)
        .unwrap_or(false)
}

/// 只下发消息状态：bulk 批次不逐条 emit，只刷新批次摘要
pub(super) fn emit_receive_message_update(
    app: &AppHandle,
    state: &Arc<AppState>,
    stored: &ChatMessage,
) {
    if crate::net::sender::is_bulk_message(stored) {
        crate::core::events::notify_batch_summary(
            app,
            state,
            stored.batch_id.as_deref().unwrap_or_default(),
        );
        return;
    }
    let _ = app.emit("chat-message", stored);
}

/// 下发消息状态 + 进度事件：bulk 批次只刷新批次摘要
pub(super) fn emit_receive_update(
    app: &AppHandle,
    state: &Arc<AppState>,
    stored: &ChatMessage,
    event: TransferEvent,
) {
    if crate::net::sender::is_bulk_message(stored) {
        crate::core::events::notify_batch_summary(
            app,
            state,
            stored.batch_id.as_deref().unwrap_or_default(),
        );
        return;
    }
    let _ = app.emit("chat-message", stored);
    let _ = app.emit("transfer", &event);
}

pub(super) fn queue_receive_completion(
    app: &AppHandle,
    state: &Arc<AppState>,
    stored: ChatMessage,
    event: TransferEvent,
) {
    if crate::net::sender::is_bulk_message(&stored) {
        crate::core::events::notify_batch_summary(
            app,
            state,
            stored.batch_id.as_deref().unwrap_or_default(),
        );
        return;
    }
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

/// 断点续传元数据目录：<设备专属目录>/cache/uploads
pub(super) fn upload_meta_dir(root: &Path, peer_id: &str, peer_name: &str) -> PathBuf {
    let device_dir = crate::common::util::find_device_download_dir(root, peer_id)
        .unwrap_or_else(|| crate::common::util::device_download_dir(root, peer_name, peer_id));
    device_dir.join(PEER_SUBDIR_CACHE).join("uploads")
}

/// 续传元数据路径：<设备专属目录>/cache/uploads/<id>.json
pub(super) fn upload_meta_path(
    root: &Path,
    peer_id: &str,
    peer_name: &str,
    id: &str,
) -> PathBuf {
    upload_meta_dir(root, peer_id, peer_name).join(format!("{}.json", sanitize_file_id(id)))
}

/// 旧版本续传元数据位置：AppData/uploads/<id>.json，仅用于升级兼容读取与清理
pub(super) fn legacy_upload_meta_path(data_dir: &Path, id: &str) -> PathBuf {
    data_dir
        .join("uploads")
        .join(format!("{}.json", sanitize_file_id(id)))
}

pub(super) fn sanitize_file_id(id: &str) -> String {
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

const MAX_REL_DEPTH: usize = 16;
const MAX_REL_COMPONENT_LEN: usize = 80;

/// 把发送方相对路径的父目录转成接收子目录：只保留普通目录段，
/// 丢弃绝对路径、盘符、`.` / `..` 等越界组件，并限制层数与单段长度。
fn rel_subdir(rel_path: Option<&str>) -> Option<String> {
    let trimmed = rel_path?.trim_end_matches(|c| c == '/' || c == '\\');
    let cut = trimmed.rfind(|c| c == '/' || c == '\\')?;
    let mut parts: Vec<String> = Vec::new();
    for raw in trimmed[..cut].split(|c| c == '/' || c == '\\') {
        if raw.is_empty() || raw == "." || raw == ".." {
            continue;
        }
        // Windows 盘符段，例如 "C:"
        if raw.len() == 2 && raw.as_bytes()[1] == b':' && raw.as_bytes()[0].is_ascii_alphabetic() {
            continue;
        }
        let safe: String = sanitize_file_name(raw).chars().take(MAX_REL_COMPONENT_LEN).collect();
        if safe.is_empty() {
            continue;
        }
        parts.push(safe);
        if parts.len() >= MAX_REL_DEPTH {
            break;
        }
    }
    if parts.is_empty() { None } else { Some(parts.join("/")) }
}

/// 接收文件的正式目录：<设备目录>/received/<时间目录>/<相对路径父目录>
fn received_dir_path(base: &Path, meta: &UploadMeta) -> PathBuf {
    let ts = if meta.ts > 0 { meta.ts } else { now_ms() };
    let mut dir = peer_subdir_time_dir(base, PEER_SUBDIR_RECEIVED, ts);
    if let Some(sub) = rel_subdir(meta.rel_path.as_deref()) {
        dir = dir.join(sub);
    }
    dir
}

fn temp_dir_path(base: &Path, ts_ms: i64) -> PathBuf {
    peer_subdir_time_dir(base, PEER_SUBDIR_CACHE, ts_ms)
}

async fn ensure_dir_cached(created: &mut HashSet<PathBuf>, dir: &Path) -> Result<(), String> {
    if !created.insert(dir.to_path_buf()) {
        return Ok(());
    }
    tokio::fs::create_dir_all(dir)
        .await
        .map_err(|err| t!("backend.commands.createReceiveDirFailed", err = err))
}

pub(super) async fn received_dir(base: &Path, meta: &UploadMeta) -> Result<PathBuf, String> {
    let dir = received_dir_path(base, meta);
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|err| t!("backend.commands.createReceiveDirFailed", err = err))?;
    Ok(dir)
}

/// 单文件断点临时文件：按文件 id 固定路径，不额外落盘元数据字段，查询偏移即可续传
pub(super) fn resumable_temp_path(device_dir: &Path, id: &str) -> PathBuf {
    device_dir
        .join(PEER_SUBDIR_CACHE)
        .join("uploads")
        .join(format!("{}.part", sanitize_file_id(id)))
}

/// 单文件接收的正式目录与固定断点路径；重启后或重试时沿用同一个 `.part`
pub(super) async fn prepare_resumable_paths(
    device_dir: &Path,
    meta: &UploadMeta,
    id: &str,
) -> Result<(PathBuf, PathBuf), String> {
    let target_dir = received_dir(device_dir, meta).await?;
    let temp_path = resumable_temp_path(device_dir, id);
    if let Some(parent) = temp_path.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|err| t!("backend.commands.createReceiveDirFailed", err = err))?;
    }
    Ok((target_dir, temp_path))
}

/// 原子占用断点续传临时文件：<设备目录>/cache/<时间目录>/<文件名>.part。
/// create_new 保证并发同名文件不会拿到同一个临时路径互相截断。
async fn reserve_temp_path(base: &Path, ts_ms: i64, file_name: &str) -> Result<PathBuf, String> {
    let dir = temp_dir_path(base, ts_ms);
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|err| t!("backend.commands.createReceiveDirFailed", err = err))?;
    reserve_unique_path(&dir, &format!("{file_name}.part"))
        .map_err(|err| t!("backend.server.createTempFileFailed", err = err))
}

/// 接收文件的 (正式目录, 原子占用的续传临时路径)：临时文件落 cache/<时间目录>，
/// 正式路径在收齐时由 commit_received_file 原子占用，避免落盘瞬间同名互相覆盖。
pub(super) async fn receive_paths(base: &Path, meta: &UploadMeta, file_name: &str) -> Result<(PathBuf, PathBuf), String> {
    let ts = if meta.ts > 0 { meta.ts } else { now_ms() };
    let dir = received_dir(base, meta).await?;
    let temp = reserve_temp_path(base, ts, file_name).await?;
    Ok((dir, temp))
}

/// 批量接收专用：同批内目录只创建一次，并直接返回 create_new 得到的句柄，避免重复打开临时文件。
pub(super) async fn receive_paths_with_file_cached(
    base: &Path,
    meta: &UploadMeta,
    file_name: &str,
    created: &mut HashSet<PathBuf>,
) -> Result<(PathBuf, PathBuf, File), String> {
    let target_dir = received_dir_path(base, meta);
    ensure_dir_cached(created, &target_dir).await?;
    let ts = if meta.ts > 0 { meta.ts } else { now_ms() };
    let temp_dir = temp_dir_path(base, ts);
    ensure_dir_cached(created, &temp_dir).await?;
    let (temp_path, std_file) = reserve_unique_file(&temp_dir, &format!("{file_name}.part"))
        .map_err(|err| t!("backend.server.createTempFileFailed", err = err))?;
    let file = File::from_std(std_file);
    Ok((target_dir, temp_path, file))
}

/// 原子占用正式路径并把临时文件改名落盘，返回最终路径。
/// 占用产生的空占位文件在改名前删除；若这一瞬间被并发请求占用了同名路径，
/// 重新选取不重名路径再试，保证同名文件不会互相覆盖或判失败。
pub(super) async fn commit_received_file(
    target_dir: &Path,
    temp: &Path,
    file_name: &str,
) -> Result<PathBuf, String> {
    let mut target = reserve_unique_path(target_dir, file_name)
        .map_err(|err| t!("backend.server.createTempFileFailed", err = err))?;
    for _ in 0..8 {
        // Windows 下 rename 不覆盖已存在文件，先删掉自己的空占位文件
        let _ = tokio::fs::remove_file(&target).await;
        match tokio::fs::rename(temp, &target).await {
            Ok(()) => return Ok(target),
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => {
                target = reserve_unique_path(target_dir, file_name)
                    .map_err(|err| t!("backend.server.createTempFileFailed", err = err))?;
            }
            Err(err) => return Err(t!("backend.server.saveFileFailed", err = err)),
        }
    }
    Err(t!("backend.server.saveFileFailed", err = "too many duplicate file names"))
}


pub(super) fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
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
pub(super) fn parse_meta(headers: &HeaderMap, remote_ip: &str) -> UploadMeta {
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
    use super::*;
    use axum::body::Bytes;

    #[tokio::test]
    async fn drain_consumes_stream_until_end() {
        let stream = futures_util::stream::iter(vec![
            Ok::<Bytes, std::io::Error>(Bytes::from_static(b"a")),
            Ok(Bytes::from_static(b"b")),
        ]);
        let body = axum::body::Body::from_stream(stream);
        drain_stream_with_timeouts(
            body.into_data_stream(),
            Duration::from_secs(1),
            Duration::from_secs(5),
        )
        .await;
    }

    #[tokio::test]
    async fn drain_gives_up_when_body_idles() {
        let body = axum::body::Body::from_stream(futures_util::stream::pending::<
            Result<Bytes, std::io::Error>,
        >());
        let started = tokio::time::Instant::now();
        drain_stream_with_timeouts(
            body.into_data_stream(),
            Duration::from_millis(30),
            Duration::from_secs(5),
        )
        .await;
        assert!(started.elapsed() < Duration::from_secs(1));
    }
}
