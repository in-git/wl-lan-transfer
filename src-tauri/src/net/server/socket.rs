use axum::extract::State;
use axum::extract::ws::{Message as WsMessage, WebSocket, WebSocketUpgrade};
use axum::response::Response;
use serde_json::Value;
use tauri::Emitter;

use crate::common::util::now_ms;
use crate::core::model::TransferEvent;

use super::ctx::Ctx;
use super::upload::{lock_chunk_write, remove_upload_meta, save_upload_meta_now};

/// 传输控制 WebSocket：发送方实时推送暂停 / 继续 / 取消，接收方立即更新状态
pub(super) async fn transfer_socket(
    State(ctx): State<Ctx>,
    upgrade: WebSocketUpgrade,
) -> Response {
    upgrade.on_upgrade(move |socket| handle_socket(ctx, socket))
}

async fn handle_socket(ctx: Ctx, mut socket: WebSocket) {
    while let Some(result) = socket.recv().await {
        let Ok(message) = result else { break };
        match message {
            WsMessage::Text(text) => {
                if let Ok(value) = serde_json::from_str::<Value>(&text) {
                    handle_control(&ctx, &value).await;
                }
            }
            WsMessage::Ping(payload) => {
                let _ = socket.send(WsMessage::Pong(payload)).await;
            }
            WsMessage::Close(_) => break,
            _ => {}
        }
    }
}

async fn handle_control(ctx: &Ctx, value: &Value) {
    if value.get("type").and_then(Value::as_str) != Some("transfer-control") {
        return;
    }
    let action = value.get("action").and_then(Value::as_str).unwrap_or("");
    let id = value.get("id").and_then(Value::as_str).unwrap_or("");
    if id.is_empty() {
        return;
    }
    match action {
        "pause" => pause_incoming(ctx, id).await,
        "resume" => resume_incoming(ctx, id).await,
        "cancel" => cancel_incoming(ctx, id).await,
        _ => {}
    }
}

/// 发送方暂停：优先更新分片会话；sender_paused 与断线中断(interrupted)分开标记，
/// 在途分片到达时不会把暂停状态误翻成接收中，看门狗也不会误报中断
async fn pause_incoming(ctx: &Ctx, id: &str) {
    let _write_guard = lock_chunk_write(id).await;
    let mut uploads = ctx.uploads.lock().await;
    let Some(session) = uploads.get_mut(id) else {
        drop(uploads);
        ctx.state.set_sender_paused(id, true);
        update_history_status(ctx, id, "paused").await;
        return;
    };
    if session.received >= session.size || session.message.status == "done" {
        return;
    }
    session.sender_paused = true;
    session.sender_paused_at = now_ms();
    session.message.status = "paused".to_string();
    session.message.pause_reason = Some("user".to_string());
    session.message.error_message = None;
    let snapshot = session.clone();
    drop(uploads);

    let stored = ctx.state.history.upsert(snapshot.message.clone());
    let _ = ctx.app.emit("chat-message", &stored);
    let _ = ctx.app.emit(
        "transfer",
        TransferEvent {
            id: stored.id.clone(),
            peer_id: stored.peer_id.clone(),
            direction: "in".to_string(),
            file_name: stored.file_name.clone().unwrap_or_default(),
            size: snapshot.size,
            transferred: snapshot.received,
            status: "paused".to_string(),
        },
    );
    save_upload_meta_now(ctx, id, &snapshot).await;
}

/// 发送方继续：立即恢复接收状态；后续分片到达时接收循环会自动衔接
async fn resume_incoming(ctx: &Ctx, id: &str) {
    let _write_guard = lock_chunk_write(id).await;
    let mut uploads = ctx.uploads.lock().await;
    let Some(session) = uploads.get_mut(id) else {
        drop(uploads);
        ctx.state.set_sender_paused(id, false);
        update_history_status(ctx, id, "receiving").await;
        return;
    };
    if ctx.state.is_upload_paused(id) {
        // 接收方本地也在暂停中，保持不变
        return;
    }
    if !session.sender_paused && session.message.status != "paused" && !session.interrupted {
        return;
    }
    session.sender_paused = false;
    session.interrupted = false;
    session.message.status = "receiving".to_string();
    session.message.pause_reason = None;
    session.message.error_message = None;
    let snapshot = session.clone();
    drop(uploads);

    let stored = ctx.state.history.upsert(snapshot.message.clone());
    let _ = ctx.app.emit("chat-message", &stored);
    let _ = ctx.app.emit(
        "transfer",
        TransferEvent {
            id: stored.id.clone(),
            peer_id: stored.peer_id.clone(),
            direction: "in".to_string(),
            file_name: stored.file_name.clone().unwrap_or_default(),
            size: snapshot.size,
            transferred: snapshot.received,
            status: "receiving".to_string(),
        },
    );
    save_upload_meta_now(ctx, id, &snapshot).await;
}

/// 发送方取消：清理分片会话与临时文件，移除接收卡片
async fn cancel_incoming(ctx: &Ctx, id: &str) {
    let _write_guard = lock_chunk_write(id).await;
    ctx.state.set_upload_paused(id, false);
    ctx.state.set_sender_paused(id, false);
    let session = ctx.uploads.lock().await.remove(id);
    if let Some(session) = session {
        ctx.state.clear_receive_activity(id);
        remove_upload_meta(ctx, id, &session).await;
        let _ = tokio::fs::remove_file(&session.temp_path).await;
    }
    let Some(message) = ctx
        .state
        .history
        .all()
        .into_iter()
        .find(|item| item.id == id)
    else {
        return;
    };
    if message.direction != "in" {
        return;
    }
    ctx.state.history.remove(&message.id);
    let _ = ctx.app.emit("message-removed", &message.id);
}

/// 无分片会话时（整体流式接收）按历史记录更新状态
async fn update_history_status(ctx: &Ctx, id: &str, status: &str) {
    let Some(mut message) = ctx
        .state
        .history
        .all()
        .into_iter()
        .find(|item| item.id == id)
    else {
        return;
    };
    if message.direction != "in" {
        return;
    }
    if message.status != "receiving" && message.status != "paused" {
        return;
    }
    if status == "receiving" && ctx.state.is_upload_paused(id) {
        return;
    }
    message.status = status.to_string();
    message.pause_reason = if status == "paused" {
        Some("user".to_string())
    } else {
        None
    };
    message.error_message = None;
    let stored = ctx.state.history.upsert(message.clone());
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
            status: status.to_string(),
        },
    );
}
