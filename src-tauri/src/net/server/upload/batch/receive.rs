use std::collections::HashSet;
use std::net::SocketAddr;
use std::path::PathBuf;

use axum::body::Bytes;
use axum::extract::{ConnectInfo, Request, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use base64::Engine;
use futures_util::StreamExt;
use serde_json::json;
use tauri::Emitter;
use tokio::io::AsyncWriteExt;

use crate::common::util::{ensure_peer_subdirs, now_ms};
use crate::core::model::{ChatMessage, TransferEvent, UploadMeta};

use super::super::common::{
    commit_received_file, drain_body_stream, drain_request_body, is_bulk_total, queue_receive_completion,
    receive_paths_with_file_cached,
};
use super::super::super::ctx::Ctx;
use super::super::super::peer::ensure_peer;
use super::state::{batch_file_done, mark_batch_files_done};
use super::stream::consume_body_bytes;

type PendingFile = (usize, PathBuf, PathBuf);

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
