use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use serde_json::{json, Value};
use tauri::Emitter;

use crate::common::util::{notify_incoming, now_ms};
use crate::core::model::{
    ChatMessage, IncomingText, MessageAction, PeerRecallEvent, SendRequest,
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
        super_batch_id: None,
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
    let removed = ctx
        .state
        .history
        .all()
        .into_iter()
        .find(|message| message.id == payload.id);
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
        let remaining = ctx.state.history.all().iter().any(|message| {
            message.batch_id.as_deref() == Some(batch_id.as_str())
        });
        if !remaining {
            let _ = ctx.app.emit("batch-removed", &batch_id);
        }
    }
    Json(json!({ "ok": true }))
}
