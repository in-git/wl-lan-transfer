use std::sync::Arc;

use tauri::{AppHandle, Emitter};

use crate::common::util::{now_ms, primary_ip};
use crate::core::model::{ChatMessage, IncomingText, Peer};
use crate::core::state::AppState;
use crate::t;

/// 发送文本消息
pub async fn send_text(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    text: String,
    rich: bool,
) -> Result<ChatMessage, String> {
    if peer.port == 0 {
        return Err(t!("common.peerPortPending"));
    }

    let ts = now_ms();
    let message = ChatMessage {
        id: uuid::Uuid::new_v4().to_string(),
        peer_id: peer.id.clone(),
        peer_name: peer.nickname.clone(),
        direction: "out".to_string(),
        kind: "text".to_string(),
        text: Some(text.clone()),
        file_name: None,
        file_size: None,
        file_path: None,
        status: "done".to_string(),
        ts,
        seq: 0,
        sender_ts: ts,
        error_message: None,
        favorited: false,
        rich,
        transferred: 0,
        duration_ms: 0,
        batch_id: None,
        batch_name: None,
        batch_total: None,
        rel_path: None,
        pause_reason: None,
        retry_count: 0,
    };

    // 入口即写入 history 分配 seq，与文件发送保持一致；seq 不再依赖网络返回时序。
    // 此处不 emit：成功/失败由 deliver_text 用同一 id 回写状态并推送（upsert 保留 seq）。
    let stored = state.history.upsert(message);
    deliver_text(app, state, peer, stored, text, false).await
}

/// 对方离线时把文本消息写入待发队列，等其上线后自动补发
pub fn queue_text(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer_id: &str,
    text: String,
    rich: bool,
) -> Result<ChatMessage, String> {
    let ts = now_ms();
    let message = ChatMessage {
        id: uuid::Uuid::new_v4().to_string(),
        peer_id: peer_id.to_string(),
        peer_name: state
            .history
            .peer_name(peer_id)
            .unwrap_or_else(|| peer_id.to_string()),
        direction: "out".to_string(),
        kind: "text".to_string(),
        text: Some(text),
        file_name: None,
        file_size: None,
        file_path: None,
        status: "pending".to_string(),
        ts,
        seq: 0,
        sender_ts: ts,
        error_message: None,
        favorited: false,
        rich,
        transferred: 0,
        duration_ms: 0,
        batch_id: None,
        batch_name: None,
        batch_total: None,
        rel_path: None,
        pause_reason: None,
        retry_count: 0,
    };

    let stored = state.history.upsert(message);
    let _ = app.emit("chat-message", &stored);
    Ok(stored)
}

/// 实际投递一条文本消息，requeue_on_error 为 true 时网络失败会退回待发队列
pub(super) async fn deliver_text(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    mut message: ChatMessage,
    text: String,
    requeue_on_error: bool,
) -> Result<ChatMessage, String> {
    let payload = IncomingText {
        id: message.id.clone(),
        from: state.self_id.clone(),
        from_name: state.nickname(),
        from_ip: primary_ip(),
        text,
        ts: message.ts,
        rich: message.rich,
    };

    let url = format!("http://{}:{}/api/message", peer.ip, peer.port);
    match state.client.post(url).json(&payload).send().await {
        Ok(resp) if resp.status().is_success() => {
            message.status = "done".to_string();
            message.error_message = None;
            let stored = state.history.upsert(message);
            let _ = app.emit("chat-message", &stored);
            Ok(stored)
        }
        Ok(resp) => {
            let failed = mark_failed(&message);
            let stored = state.history.upsert(failed);
            let _ = app.emit("chat-message", &stored);
            Err(t!("backend.sender.sendFailedStatus", status = resp.status()))
        }
        Err(err) => {
            let error = t!("backend.commands.peerUnreachableDetail", err = err);
            let next = if requeue_on_error {
                let mut pending = message.clone();
                pending.status = "pending".to_string();
                pending.error_message = Some(error.clone());
                pending
            } else {
                mark_failed(&message)
            };
            let stored = state.history.upsert(next);
            let _ = app.emit("chat-message", &stored);
            Err(error)
        }
    }
}

fn mark_failed(message: &ChatMessage) -> ChatMessage {
    let mut failed = message.clone();
    failed.status = "failed".to_string();
    failed
}
