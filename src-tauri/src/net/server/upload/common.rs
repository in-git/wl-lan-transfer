use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex as StdMutex;

use axum::http::HeaderMap;
use base64::Engine;
use tauri::{AppHandle, Emitter};

use crate::common::util::{
    now_ms, peer_subdir_time_dir, unique_path, PEER_SUBDIR_CACHE, PEER_SUBDIR_RECEIVED,
};
use crate::core::model::{ChatMessage, TransferEvent, UploadMeta};
use crate::t;

static RECEIVE_COMPLETION_BUF: StdMutex<Vec<(ChatMessage, TransferEvent)>> =
    StdMutex::new(Vec::new());
static RECEIVE_COMPLETION_SCHEDULED: AtomicBool = AtomicBool::new(false);
const RECEIVE_COMPLETION_FLUSH_MS: u64 = 200;
const RECEIVE_COMPLETION_FLUSH_LIMIT: usize = 1000;

pub(super) fn queue_receive_completion(app: &AppHandle, stored: ChatMessage, event: TransferEvent) {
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

pub(super) fn upload_meta_path(data_dir: &Path, id: &str) -> PathBuf {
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

/// 接收文件的正式目录：<设备目录>/received/<时间目录>，统一按时间归档，不再按批次名
async fn received_dir(base: &Path, meta: &UploadMeta) -> Result<PathBuf, String> {
    let ts = if meta.ts > 0 { meta.ts } else { now_ms() };
    let dir = peer_subdir_time_dir(base, PEER_SUBDIR_RECEIVED, ts);
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|err| t!("backend.commands.createReceiveDirFailed", err = err))?;
    Ok(dir)
}

/// 断点续传临时文件：<设备目录>/cache/<时间目录>/<文件名>.part
async fn cache_part_path(base: &Path, ts_ms: i64, file_name: &str) -> Result<PathBuf, String> {
    let dir = peer_subdir_time_dir(base, PEER_SUBDIR_CACHE, ts_ms);
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|err| t!("backend.commands.createReceiveDirFailed", err = err))?;
    Ok(unique_path(&dir, &format!("{file_name}.part")))
}

/// 接收文件的 (正式路径, 续传临时路径)：正式文件落 received/<时间目录>，临时文件落 cache/<时间目录>
pub(super) async fn receive_paths(base: &Path, meta: &UploadMeta, file_name: &str) -> Result<(PathBuf, PathBuf), String> {
    let ts = if meta.ts > 0 { meta.ts } else { now_ms() };
    let target = unique_path(&received_dir(base, meta).await?, file_name);
    let temp = cache_part_path(base, ts, file_name).await?;
    Ok((target, temp))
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
