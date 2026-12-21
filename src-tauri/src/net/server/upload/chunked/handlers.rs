use std::net::SocketAddr;
use std::path::Path;

use axum::body::Bytes;
use axum::extract::{ConnectInfo, State};
use axum::http::{HeaderMap, StatusCode};
use axum::Json;
use serde_json::{json, Value};
use tauri::Emitter;
use tokio::io::{AsyncSeekExt, AsyncWriteExt};

use crate::common::util::now_ms;
use crate::core::model::{TransferEvent, UploadMeta};
use crate::t;

use super::super::common::{
    commit_received_file, emit_receive_message_update, emit_receive_update, header_str,
    is_bulk_total, parse_meta,
};
use super::super::super::ctx::Ctx;
use super::lock::lock_chunk_write;
use super::meta::{clear_upload_meta_throttle, maybe_save_upload_meta, remove_upload_meta, save_upload_meta_now};
use super::negotiate::{
    chunk_count, contiguous_expected_index, negotiated_chunk_size, negotiated_window,
    MAX_CHUNK_WINDOW,
};
use super::session::begin_upload;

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
    if is_bulk_total(meta.batch_total) {
        if let Some(batch_id) = meta.batch_id.as_deref().filter(|id| !id.is_empty()) {
            if ctx.state.is_receive_batch_cancelled(batch_id)
                || ctx.state.history.is_bulk_canceled(batch_id)
            {
                return Err((StatusCode::GONE, t!("common.senderCancelled")));
            }
        }
        if ctx
            .state
            .is_incoming_bulk_paused(&meta.from, meta.batch_id.as_deref())
        {
            return Err((StatusCode::LOCKED, "batch paused".to_string()));
        }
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
        if is_bulk_total(meta.batch_total) {
            if let Some(batch_id) = meta.batch_id.as_deref().filter(|item| !item.is_empty()) {
                if ctx.state.is_receive_batch_cancelled(batch_id)
                    || ctx.state.history.is_bulk_canceled(batch_id)
                {
                    return Err((StatusCode::GONE, t!("common.senderCancelled")));
                }
            }
            if ctx
                .state
                .is_incoming_bulk_paused(&meta.from, meta.batch_id.as_deref())
            {
                return Err((StatusCode::LOCKED, "batch paused".to_string()));
            }
        }
        begin_upload(&ctx, &meta, true).await?;
        uploads = ctx.uploads.lock().await;
    }
    let session = uploads
        .get(&id)
        .ok_or((StatusCode::NOT_FOUND, t!("backend.server.uploadSessionMissing")))?;
    // 批次暂停：拒绝新分片落盘与推进断点，让发送端识别为暂停而非失败
    if is_bulk_total(session.message.batch_total)
        && ctx.state.is_incoming_bulk_paused(
            &session.message.peer_id,
            session.message.batch_id.as_deref(),
        )
    {
        return Err((StatusCode::LOCKED, "batch paused".to_string()));
    }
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
    // bulk 批次暂停期间不结算完成、不触发提交：保留会话与断点，恢复后再落盘；取消则终止
    {
        let snapshot = ctx.uploads.lock().await.get(id).cloned();
        if let Some(session) = snapshot {
            if is_bulk_total(session.message.batch_total) {
                let batch_id = session
                    .message
                    .batch_id
                    .as_deref()
                    .filter(|item| !item.is_empty());
                loop {
                    let batch_cancelled = batch_id
                        .map(|batch| ctx.state.is_receive_batch_cancelled(batch))
                        .unwrap_or(false);
                    if ctx.state.is_upload_cancelled(id) || batch_cancelled {
                        return Err((StatusCode::CONFLICT, t!("common.senderCancelled")));
                    }
                    if !ctx
                        .state
                        .is_incoming_bulk_paused(&session.message.peer_id, batch_id)
                    {
                        break;
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(80)).await;
                }
            }
        }
    }
    let _write_guard = lock_chunk_write(id).await;
    let session = ctx
        .uploads
        .lock()
        .await
        .get(id)
        .cloned()
        .ok_or((StatusCode::NOT_FOUND, t!("backend.server.uploadSessionMissing")))?;
    // 等待期间批次可能重新进入暂停或已取消：不在暂停中落盘结算
    if is_bulk_total(session.message.batch_total) {
        let batch_id = session
            .message
            .batch_id
            .as_deref()
            .filter(|item| !item.is_empty());
        let batch_cancelled = batch_id
            .map(|batch| ctx.state.is_receive_batch_cancelled(batch))
            .unwrap_or(false);
        if ctx.state.is_upload_cancelled(id) || batch_cancelled {
            return Err((StatusCode::CONFLICT, t!("common.senderCancelled")));
        }
        if ctx
            .state
            .is_incoming_bulk_paused(&session.message.peer_id, batch_id)
        {
            return Err((StatusCode::LOCKED, "batch paused".to_string()));
        }
    }
    ctx.state.set_upload_paused(id, false);
    ctx.state.set_sender_paused(id, false);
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
pub(in crate::net::server) async fn upload_abort(
    State(ctx): State<Ctx>,
    headers: HeaderMap,
) -> Json<Value> {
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
