use std::net::SocketAddr;
use std::path::PathBuf;

use axum::extract::{ConnectInfo, Request, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use futures_util::StreamExt;
use serde_json::{json, Value};
use tauri::Emitter;
use tokio::io::{AsyncSeekExt, AsyncWriteExt};

use crate::common::util::{
    device_download_dir, ensure_peer_subdirs, find_device_download_dir, now_ms, notify_incoming,
};
use crate::core::model::{
    ChatMessage, MessageAction, PeerCancelReceiveEvent, TransferEvent, TransferPause,
};
use crate::t;

use super::chunked::{discard_upload_session, lock_chunk_write};
use super::common::{
    commit_received_file, drain_body_stream, drain_request_body, emit_receive_message_update,
    emit_receive_update, header_str, is_bulk_total, parse_meta, prepare_resumable_paths,
    queue_receive_completion, resumable_temp_path,
};
use super::super::ctx::Ctx;
use super::super::peer::ensure_peer;

/// 查询单文件已持久化字节数，供发送端断线后从断点续传（不新增持久字段）
pub(in crate::net::server) async fn upload_offset(
    State(ctx): State<Ctx>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    let meta = parse_meta(&headers, &addr.ip().to_string());
    let id = if !meta.id.is_empty() {
        meta.id.clone()
    } else {
        header_str(&headers, "x-lan-upload-id")
            .or_else(|| header_str(&headers, "x-file-id"))
            .unwrap_or_default()
            .to_string()
    };
    if id.is_empty() {
        return Json(json!({ "ok": true, "complete": false, "received": 0 })).into_response();
    }
    let _write_guard = lock_chunk_write(&id).await;
    if ctx.state.is_upload_cancelled(&id) {
        return (
            StatusCode::CONFLICT,
            Json(json!({ "ok": false, "error": t!("common.receiverCancelled") })),
        )
            .into_response();
    }
    if let Some(existing) = ctx.state.history.get(&id) {
        if existing.direction == "in" && existing.status == "done" {
            return Json(json!({
                "ok": true,
                "complete": true,
                "received": existing.file_size.unwrap_or(meta.size),
            }))
            .into_response();
        }
    }
    let root = ctx.state.download_dir.read().unwrap().clone();
    let device_dir = find_device_download_dir(&root, &meta.from)
        .unwrap_or_else(|| device_download_dir(&root, &meta.from_name, &meta.from));
    let len = tokio::fs::metadata(resumable_temp_path(&device_dir, &id))
        .await
        .map(|item| item.len())
        .unwrap_or(0);
    let received = if meta.size > 0 && len > meta.size { 0 } else { len };
    Json(json!({ "ok": true, "complete": false, "received": received })).into_response()
}

/// 接收来自其他设备的文件流
pub(in crate::net::server) async fn receive_file(
    State(ctx): State<Ctx>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    req: Request,
) -> Response {
    let meta = parse_meta(req.headers(), &addr.ip().to_string());
    let resume_offset = header_str(req.headers(), "x-lan-offset")
        .and_then(|value| value.parse::<u64>().ok())
        .unwrap_or(0);
    // 接收端已完成但发送端没拿到确认（ACK 丢失）时会重发同一 id：直接告知成功，避免重复落盘
    if !meta.id.is_empty() {
        if let Some(existing) = ctx.state.history.get(&meta.id) {
            if existing.direction == "in" && existing.status == "done" {
                let existing_path = existing.file_path.unwrap_or_default();
                // 必须读掉在途请求体再响应，否则对端会因连接被关闭而再次判失败
                drain_request_body(req).await;
                return (
                    StatusCode::OK,
                    Json(json!({ "ok": true, "path": existing_path })),
                )
                    .into_response();
            }
        }
    }
    ensure_peer(&ctx, &meta.from, &meta.from_name, &meta.from_ip);
    let bulk = is_bulk_total(meta.batch_total);

    let file_name = meta.file_name.clone();
    let message_id = if meta.id.is_empty() {
        uuid::Uuid::new_v4().to_string()
    } else {
        meta.id.clone()
    };
    // bulk 批次暂停中：先不建卡、不落盘，等恢复后再接收；取消则直接结束
    if bulk {
        while ctx
            .state
            .is_incoming_bulk_paused(&meta.from, meta.batch_id.as_deref())
        {
            let batch_cancelled = meta
                .batch_id
                .as_deref()
                .filter(|id| !id.is_empty())
                .map(|id| ctx.state.is_receive_batch_cancelled(id))
                .unwrap_or(false);
            if ctx.state.is_upload_cancelled(&message_id) || batch_cancelled {
                return (
                    StatusCode::CONFLICT,
                    Json(json!({ "ok": false, "error": t!("common.senderCancelled") })),
                )
                    .into_response();
            }
            tokio::time::sleep(std::time::Duration::from_millis(80)).await;
        }
    }
    let download_root = ctx.state.download_dir.read().unwrap().clone();
    let device_dir = match ensure_peer_subdirs(&download_root, &meta.from_name, &meta.from) {
        Ok(dir) => dir,
        Err(err) => {
            let error = t!("backend.commands.createReceiveDirFailed", err = err);
            drain_request_body(req).await;
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "ok": false, "error": error })),
            )
                .into_response();
        }
    };
    let (target_dir, temp_path) = match prepare_resumable_paths(&device_dir, &meta, &message_id).await
    {
        Ok(paths) => paths,
        Err(error) => {
            drain_request_body(req).await;
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "ok": false, "error": error })),
            )
                .into_response();
        }
    };
    let ts = now_ms();
    let sender_ts = if meta.ts > 0 { meta.ts } else { ts };
    // 暂停通知可能早于本次请求到达，建卡时就用暂停态，避免一直显示接收中
    let paused_at_start = ctx.state.is_sender_paused(&message_id)
        || ctx.state.is_upload_paused(&message_id)
        || ctx.state.is_batch_sender_paused(&meta.from, meta.batch_id.as_deref())
        || ctx.state.is_batch_upload_paused(&meta.from, meta.batch_id.as_deref());
    // 先写 cache/uploads/<id>.part，收全后再改名落到 received/<时间目录>
    let mut message = ChatMessage {
        id: message_id.clone(),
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
        transferred: resume_offset,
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

    // bulk 批次只在首条文件到达时下发占位消息，其余明细靠 batch-summary 驱动
    let first_bulk = bulk
        && meta
            .batch_id
            .as_deref()
            .map(|batch_id| !ctx.state.history.batch_exists(batch_id))
            .unwrap_or(true);
    let stored = ctx.state.history.upsert(message.clone());
    if bulk && paused_at_start {
        if let Some(batch_id) = meta.batch_id.as_deref() {
            ctx.state.history.set_bulk_user_paused(batch_id, true);
        }
    }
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
            transferred: resume_offset,
            status: if paused_at_start { "paused" } else { "receiving" }.to_string(),
        },
    );

    let body = req.into_body();
    let mut stream = body.into_data_stream();
    let mut written: u64 = resume_offset;
    let mut last_emit: u64 = resume_offset;

    let mut target = target_dir.join(&file_name);
    let result: Result<(), String> = async {
        let _write_guard = lock_chunk_write(&message_id).await;
        if resume_offset > meta.size {
            return Err(format!(
                "resume offset {} exceeds file size {}",
                resume_offset, meta.size
            ));
        }
        let existing_len = tokio::fs::metadata(&temp_path)
            .await
            .map(|item| item.len())
            .unwrap_or(0);
        if resume_offset > existing_len {
            return Err(format!(
                "resume offset {} exceeds received {}",
                resume_offset, existing_len
            ));
        }
        let mut file = tokio::fs::OpenOptions::new()
            .create(true)
            .write(true)
            .open(&temp_path)
            .await
            .map_err(|err| t!("backend.server.createFileFailed", err = err))?;
        file.set_len(resume_offset)
            .await
            .map_err(|err| t!("backend.server.writeFileFailed", err = err))?;
        file.seek(std::io::SeekFrom::Start(resume_offset))
            .await
            .map_err(|err| t!("backend.server.writeFileFailed", err = err))?;
        let mut paused_reported = paused_at_start;
        loop {
            let next =
                tokio::time::timeout(std::time::Duration::from_secs(15), stream.next()).await;
            let chunk = match next {
                Ok(Some(chunk)) => chunk,
                Ok(None) => break,
                Err(_) => {
                    // 发送方暂停时连接会保持打开但不再有数据：保留连接并把状态固定为暂停
                    let paused = ctx.state.is_sender_paused(&message.id)
                        || ctx.state.is_upload_paused(&message.id)
                        || ctx.state.is_batch_sender_paused(&meta.from, meta.batch_id.as_deref())
                        || ctx.state.is_batch_upload_paused(&meta.from, meta.batch_id.as_deref());
                    if !paused {
                        return Err(t!("common.transferInterrupted"));
                    }
                    ctx.state.mark_receive_activity(&message.id);
                    if !paused_reported {
                        let stored = ctx
                            .state
                            .history
                            .set_status(&message.id, "paused")
                            .unwrap_or_else(|| {
                                let mut paused_message = message.clone();
                                paused_message.status = "paused".to_string();
                                paused_message.transferred = written;
                                ctx.state.history.upsert(paused_message)
                            });
                        emit_receive_update(
                            &ctx.app,
                            &ctx.state,
                            &stored,
                            TransferEvent {
                                id: stored.id.clone(),
                                peer_id: stored.peer_id.clone(),
                                direction: "in".to_string(),
                                file_name: stored.file_name.clone().unwrap_or_default(),
                                size: meta.size.max(written),
                                transferred: written,
                                status: "paused".to_string(),
                            },
                        );
                        paused_reported = true;
                    }
                    continue;
                }
            };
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
            if !bulk
                && (written - last_emit >= 1024 * 1024 || (meta.size > 0 && written >= meta.size))
            {
                last_emit = written;
                // 发送方或接收方暂停期间到达的在途数据不覆盖暂停状态
                let paused = ctx.state.is_upload_paused(&message.id)
                    || ctx.state.is_sender_paused(&message.id)
                    || ctx.state.is_batch_sender_paused(&meta.from, meta.batch_id.as_deref())
                    || ctx.state.is_batch_upload_paused(&meta.from, meta.batch_id.as_deref());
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
        if meta.size > 0 && written != meta.size {
            return Err(format!("incomplete upload {}/{}", written, meta.size));
        }
        // bulk 暂停期间不结算完成：保留临时文件，恢复后再提交；取消则终止
        if bulk {
            while ctx
                .state
                .is_incoming_bulk_paused(&meta.from, meta.batch_id.as_deref())
            {
                let batch_cancelled = meta
                    .batch_id
                    .as_deref()
                    .filter(|id| !id.is_empty())
                    .map(|id| ctx.state.is_receive_batch_cancelled(id))
                    .unwrap_or(false);
                if ctx.state.is_upload_cancelled(&message.id) || batch_cancelled {
                    return Err(t!("common.senderCancelled"));
                }
                tokio::time::sleep(std::time::Duration::from_millis(80)).await;
            }
            let batch_cancelled = meta
                .batch_id
                .as_deref()
                .filter(|id| !id.is_empty())
                .map(|id| ctx.state.is_receive_batch_cancelled(id))
                .unwrap_or(false);
            if ctx.state.is_upload_cancelled(&message.id) || batch_cancelled {
                return Err(t!("common.senderCancelled"));
            }
        }
        target = commit_received_file(&target_dir, &temp_path, &file_name).await?;
        Ok(())
    }
    .await;

    if let Err(err) = result {
        let batch_cancelled = bulk
            && meta
                .batch_id
                .as_deref()
                .filter(|id| !id.is_empty())
                .map(|id| ctx.state.is_receive_batch_cancelled(id))
                .unwrap_or(false);
        // 发送方或接收方已取消：卡片已标记为已取消，清理半截临时文件后不再写回中断状态
        if ctx.state.is_upload_cancelled(&message.id) || batch_cancelled {
            let _write_guard = lock_chunk_write(&message_id).await;
            let _ = tokio::fs::remove_file(&temp_path).await;
            ctx.state.clear_receive_activity(&message.id);
            ctx.state.set_sender_paused(&message.id, false);
            ctx.state.set_upload_paused(&message.id, false);
            drain_body_stream(stream).await;
            return (
                StatusCode::CONFLICT,
                Json(json!({ "ok": false, "error": t!("common.senderCancelled") })),
            )
                .into_response();
        }
        // 保留半截 .part，发送端重试时按已落盘偏移继续写，而不是从头重传
        message.status = "paused".to_string();
        message.pause_reason = Some("network".to_string());
        message.error_message = Some(t!("common.transferInterrupted"));
        message.file_size = Some(written.max(message.file_size.unwrap_or_default()));
        message.transferred = written;
        ctx.state.clear_receive_activity(&message.id);
        ctx.state.set_sender_paused(&message.id, false);
        let stored = ctx.state.history.upsert(message.clone());
        emit_receive_update(
            &ctx.app,
            &ctx.state,
            &stored,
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
        // 尽量读完剩余请求体，让发送端收到带原因的 500 而不是连接被断开
        drain_body_stream(stream).await;
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": err })),
        )
            .into_response();
    }

    message.status = "done".to_string();
    message.file_path = Some(target.to_string_lossy().to_string());
    message.file_size = Some(written);
    message.transferred = written;
    ctx.state.clear_receive_activity(&message.id);
    ctx.state.set_sender_paused(&message.id, false);
    let stored = ctx.state.history.upsert(message.clone());
    queue_receive_completion(
        &ctx.app,
        &ctx.state,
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

/// 发送方通知：传输取消。接收方取消接收时把发送方卡片标记为失败；
/// 发送方取消发送时终止接收、保留接收卡片并标记为已取消
pub(in crate::net::server) async fn cancel_upload(
    State(ctx): State<Ctx>,
    Json(action): Json<MessageAction>,
) -> Json<Value> {
    ctx.state.mark_upload_cancelled(&action.id);
    ctx.state.set_upload_paused(&action.id, false);
    ctx.state.set_sender_paused(&action.id, false);
    if let Some(control) = ctx.state.send_control(&action.id) {
        control.wake();
    }
    if let Some(mut message) = ctx.state.history.get(&action.id) {
        // 仅当本地是发送方（direction=out）时，才是“对方取消了接收”
        if message.direction == "out" {
            if message.status != "done" && message.status != "failed" {
                message.status = "failed".to_string();
                message.error_message = Some(t!("common.receiverCancelled"));
                let stored = ctx.state.history.upsert(message.clone());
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
            emit_receive_update(
                &ctx.app,
                &ctx.state,
                &stored,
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
pub(in crate::net::server) async fn pause_upload(
    State(ctx): State<Ctx>,
    Json(action): Json<TransferPause>,
) -> Json<Value> {
    let found = ctx.state.history.get(&action.id);
    if let Some(mut message) = found {
        let from_receiver = action.from.is_empty() || message.peer_id == action.from;
        let active = message.status == "sending" || message.status == "paused";
        if from_receiver && message.direction == "out" && active {
            // 大文件在暂停后被 worker 收尾并销毁控制句柄，继续时必须从断点重新拉起
            let mut restarted = None;
            if let Some(control) = ctx.state.send_control(&action.id) {
                let _ = control.set_paused(action.paused);
            } else if !action.paused {
                if let Some(path) = message.file_path.clone().map(PathBuf::from) {
                    if let Ok(meta) = std::fs::metadata(&path) {
                        if meta.is_file() {
                            message.file_size = Some(meta.len());
                            restarted = Some((path, meta.len()));
                        }
                    }
                }
            }
            message.status = if action.paused { "paused" } else { "sending" }.to_string();
            message.pause_reason = if action.paused {
                Some("user".to_string())
            } else {
                None
            };
            message.error_message = None;
            let stored = ctx.state.history.upsert(message);
            emit_receive_message_update(&ctx.app, &ctx.state, &stored);
            if let Some((path, size)) = restarted {
                let peer = ctx
                    .state
                    .peers
                    .lock()
                    .unwrap()
                    .get(&stored.peer_id)
                    .cloned();
                if let Some(peer) = peer.filter(|item| item.port > 0) {
                    let _ = crate::net::sender::resume_send_file(
                        &ctx.app,
                        &ctx.state,
                        &peer,
                        path,
                        stored.clone(),
                        size,
                    );
                }
            }
        }
    }
    Json(json!({ "ok": true }))
}

/// 接收方请求重传失败的文件：复用原消息，从已传断点继续
pub(in crate::net::server) async fn retry_upload(
    State(ctx): State<Ctx>,
    Json(action): Json<MessageAction>,
) -> Result<Json<Value>, (StatusCode, String)> {
    let state = ctx.state.clone();
    let mut message = state
        .history
        .get(&action.id)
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
    emit_receive_update(
        &ctx.app,
        &state,
        &stored,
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
