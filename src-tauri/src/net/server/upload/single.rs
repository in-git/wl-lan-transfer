use std::net::SocketAddr;
use std::path::PathBuf;

use axum::extract::{ConnectInfo, Request, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use futures_util::StreamExt;
use serde_json::{json, Value};
use tauri::Emitter;
use tokio::io::AsyncWriteExt;

use crate::common::util::{ensure_peer_subdirs, now_ms, notify_incoming};
use crate::core::model::{
    ChatMessage, MessageAction, PeerCancelReceiveEvent, TransferEvent, TransferPause,
};
use crate::t;

use super::chunked::discard_upload_session;
use super::common::{
    commit_received_file, emit_receive_message_update, emit_receive_update, is_bulk_total,
    parse_meta, queue_receive_completion, receive_paths,
};
use super::super::ctx::Ctx;
use super::super::peer::ensure_peer;

/// 接收来自其他设备的文件流
pub(in crate::net::server) async fn receive_file(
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
    let device_dir = match ensure_peer_subdirs(&download_root, &meta.from_name, &meta.from) {
        Ok(dir) => dir,
        Err(err) => {
            let error = t!("backend.commands.createReceiveDirFailed", err = err);
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "ok": false, "error": error })),
            )
                .into_response();
        }
    };
    let (target_dir, temp_path) = match receive_paths(&device_dir, &meta, &file_name).await {
        Ok(paths) => paths,
        Err(error) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "ok": false, "error": error })),
            )
                .into_response();
        }
    };
    let ts = now_ms();
    let sender_ts = if meta.ts > 0 { meta.ts } else { ts };
    let message_id = if meta.id.is_empty() {
        uuid::Uuid::new_v4().to_string()
    } else {
        meta.id.clone()
    };
    // 暂停通知可能早于本次请求到达，建卡时就用暂停态，避免一直显示接收中
    let paused_at_start = ctx.state.is_sender_paused(&message_id)
        || ctx.state.is_upload_paused(&message_id)
        || ctx.state.is_batch_sender_paused(&meta.from, meta.batch_id.as_deref())
        || ctx.state.is_batch_upload_paused(&meta.from, meta.batch_id.as_deref());
    // 先写 .part 到 cache/<时间目录>，收全后再改名落到 received/<时间目录>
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
    // bulk 批次只在首条文件到达时下发占位消息，其余明细靠 batch-summary 驱动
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

    let body = req.into_body();
    let mut stream = body.into_data_stream();
    let mut written: u64 = 0;
    let mut last_emit: u64 = 0;

    let mut target = target_dir.join(&file_name);
    let result: Result<(), String> = async {
        let mut file = tokio::fs::File::create(&temp_path)
            .await
            .map_err(|err| t!("backend.server.createFileFailed", err = err))?;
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
        target = commit_received_file(&target_dir, &temp_path, &file_name).await?;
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
        message.pause_reason = Some("network".to_string());
        message.error_message = Some(t!("common.transferInterrupted"));
        message.file_size = Some(written.max(message.file_size.unwrap_or_default()));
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
