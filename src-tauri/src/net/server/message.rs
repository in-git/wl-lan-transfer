use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use serde_json::{json, Value};
use tauri::Emitter;

use crate::common::util::{notify_incoming, now_ms};
use crate::core::model::{
    BatchRemoveAction, ChatMessage, IncomingText, MessageAction, PeerRecallEvent, SendRequest,
};
use crate::net::sender;
use crate::t;

use super::ctx::Ctx;
use super::peer::{ensure_peer, resolve_peer};

pub(super) async fn api_send_text(
    State(ctx): State<Ctx>,
    Json(req): Json<SendRequest>,
) -> Result<Json<Value>, (StatusCode, String)> {
    let peer = resolve_peer(&ctx.state, &req.to)
        .ok_or_else(|| (StatusCode::NOT_FOUND, t!("backend.server.peerNotFound", peer = req.to)))?;
    let text = req.text.unwrap_or_default();
    if text.trim().is_empty() {
        return Err((StatusCode::BAD_REQUEST, t!("backend.server.textRequired")));
    }
    let message = sender::send_text(&ctx.app, &ctx.state, &peer, text, false)
        .await
        .map_err(|err| (StatusCode::BAD_GATEWAY, err))?;
    Ok(Json(
        serde_json::to_value(message).unwrap_or(Value::Null),
    ))
}

pub(super) async fn api_send_file(
    State(ctx): State<Ctx>,
    Json(req): Json<SendRequest>,
) -> Result<Json<Value>, (StatusCode, String)> {
    let peer = resolve_peer(&ctx.state, &req.to)
        .ok_or_else(|| (StatusCode::NOT_FOUND, t!("backend.server.peerNotFound", peer = req.to)))?;
    let path = req
        .path
        .ok_or_else(|| (StatusCode::BAD_REQUEST, t!("backend.server.pathRequired")))?;
    let message = sender::start_send_file(&ctx.app, &ctx.state, &peer, std::path::PathBuf::from(path), None, None)
        .map_err(|err| (StatusCode::BAD_REQUEST, err))?;
    Ok(Json(
        serde_json::to_value(message).unwrap_or(Value::Null),
    ))
}

/// 接收来自其他设备的文本消息
pub(super) async fn receive_text(
    State(ctx): State<Ctx>,
    Json(payload): Json<IncomingText>,
) -> Json<Value> {
    ensure_peer(&ctx, &payload.from, &payload.from_name, &payload.from_ip);

    let ts = now_ms();
    let sender_ts = if payload.ts > 0 { payload.ts } else { ts };
    let message = ChatMessage {
        id: if payload.id.is_empty() {
            uuid::Uuid::new_v4().to_string()
        } else {
            payload.id
        },
        peer_id: payload.from,
        peer_name: payload.from_name,
        direction: "in".to_string(),
        kind: "text".to_string(),
        text: Some(payload.text),
        file_name: None,
        file_size: None,
        file_path: None,
        status: "done".to_string(),
        ts,
        seq: 0,
        sender_ts,
        error_message: None,
        favorited: false,
        rich: payload.rich,
        transferred: 0,
        duration_ms: 0,
        batch_id: None,
        batch_name: None,
        batch_total: None,
        rel_path: None,
        pause_reason: None,
        retry_count: 0,
    };

    let stored = ctx.state.history.upsert(message.clone());
    let _ = ctx.app.emit("chat-message", &stored);
    notify_incoming(&ctx.app);
    Json(json!({ "ok": true }))
}

/// 收到对方撤回/删除的消息后，同步删除本地记录
pub(super) async fn remove_message(
    State(ctx): State<Ctx>,
    Json(payload): Json<MessageAction>,
) -> Json<Value> {
    ensure_peer(&ctx, &payload.from, &payload.from_name, &payload.from_ip);
    let removed = ctx.state.history.get(&payload.id);
    let batch_id = removed.as_ref().and_then(|message| message.batch_id.clone());
    ctx.state.history.remove(&payload.id);
    let _ = ctx.app.emit("message-removed", &payload.id);
    // 对方撤回：在聊天流中给出居中提示，批量撤回由前端按批次去重
    if let Some(message) = removed {
        let _ = ctx.app.emit(
            "peer-recall",
            PeerRecallEvent {
                peer_id: message.peer_id,
                peer_name: message.peer_name,
                kind: message.kind,
                file_name: message.file_name,
                batch_id: message.batch_id,
                batch_name: message.batch_name,
            },
        );
    }
    if let Some(batch_id) = batch_id {
        let remaining = ctx.state.history.is_bulk_batch(&batch_id)
            || ctx.state.history.all().iter().any(|message| {
                message.batch_id.as_deref() == Some(batch_id.as_str())
            });
        if !remaining {
            let _ = ctx.app.emit("batch-removed", &batch_id);
        }
    }
    Json(json!({ "ok": true }))
}

/// 收到对方整批撤回：按批次号一次性删除本批次全部消息，UI 立即整批消失
/// 只清消息记录，不动已接收的文件；落盘由 history 的后台合并写入负责
pub(super) async fn remove_batch_messages(
    State(ctx): State<Ctx>,
    Json(payload): Json<BatchRemoveAction>,
) -> Json<Value> {
    ensure_peer(&ctx, &payload.from, &payload.from_name, &payload.from_ip);
    let is_bulk = ctx.state.history.is_bulk_batch(&payload.batch_id);
    if is_bulk {
        let summary = ctx
            .state
            .history
            .batch_summaries(&[payload.batch_id.clone()])
            .into_iter()
            .next();
        let ids = ctx.state.history.bulk_entry_ids(&payload.batch_id);
        for id in &ids {
            ctx.state.mark_upload_cancelled(id);
            ctx.state.set_upload_paused(id, false);
        }
        ctx.state.history.remove_bulk_batch(&payload.batch_id);
        if !ids.is_empty() {
            let _ = ctx.app.emit("messages-removed", &ids);
        }
        if let Some(summary) = summary {
            let _ = ctx.app.emit(
                "peer-recall",
                PeerRecallEvent {
                    peer_id: summary.peer_id,
                    peer_name: summary.peer_name,
                    kind: "file".to_string(),
                    file_name: None,
                    batch_id: Some(payload.batch_id.clone()),
                    batch_name: summary.batch_name,
                },
            );
        }
        let _ = ctx.app.emit("batch-removed", &payload.batch_id);
        return Json(json!({ "ok": true }));
    }
    let targets: Vec<ChatMessage> = ctx
        .state
        .history
        .all()
        .into_iter()
        .filter(|message| message.batch_id.as_deref() == Some(payload.batch_id.as_str()))
        .collect();
    if targets.is_empty() {
        return Json(json!({ "ok": true }));
    }
    let ids: Vec<String> = targets.iter().map(|message| message.id.clone()).collect();
    // 仍在接收中的文件标记取消：后续分片会被拒绝，不会把消息重新写回历史
    for message in &targets {
        if message.status != "done" && message.status != "failed" {
            ctx.state.mark_upload_cancelled(&message.id);
            ctx.state.set_upload_paused(&message.id, false);
        }
    }
    ctx.state.history.remove_many(&ids);
    let _ = ctx.app.emit("messages-removed", &ids);
    // 对方撤回：整批只发一条提示，前端按 batchId 去重展示
    let first = &targets[0];
    let _ = ctx.app.emit(
        "peer-recall",
        PeerRecallEvent {
            peer_id: first.peer_id.clone(),
            peer_name: first.peer_name.clone(),
            kind: first.kind.clone(),
            file_name: None,
            batch_id: Some(payload.batch_id.clone()),
            batch_name: first.batch_name.clone(),
        },
    );
    let _ = ctx.app.emit("batch-removed", &payload.batch_id);
    Json(json!({ "ok": true }))
}
