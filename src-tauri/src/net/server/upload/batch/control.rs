use std::path::PathBuf;

use axum::extract::State;
use axum::Json;
use serde_json::{json, Value};
use tauri::Emitter;

use crate::common::util::now_ms;
use crate::core::model::ChatMessage;

use super::super::super::ctx::Ctx;

/// 接收方对整批文件的操作请求（暂停 / 取消）
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::net::server) struct BatchControl {
    pub batch_id: String,
    #[serde(default)]
    pub paused: bool,
    /// 发起方设备 id：发送方取消整批时用来定位本端的入站接收卡片
    #[serde(default)]
    pub from: String,
}

/// 整批暂停 / 继续：接收方发起时作用在本端出站任务（对方是发送方）；
/// 发送方发起时（from 为其设备 id）作用在本端入站卡片，保证两端状态同步
pub(in crate::net::server) async fn pause_batch(
    State(ctx): State<Ctx>,
    Json(action): Json<BatchControl>,
) -> Json<Value> {
    let targets: Vec<ChatMessage> = ctx
        .state
        .history
        .batch_messages(&action.batch_id, "out");
    let bulk = ctx.state.history.is_bulk_batch(&action.batch_id);
    let mut restarted: Vec<(usize, PathBuf, u64)> = Vec::new();
    let mut changed = Vec::new();
    for mut message in targets {
        if !matches!(message.status.as_str(), "sending" | "paused" | "pending") {
            continue;
        }
        let was_network = message.pause_reason.as_deref() == Some("network");
        match ctx.state.send_control(&message.id) {
            Some(control) => {
                let _ = control.set_paused(action.paused);
                // 从断线暂停恢复的在途任务连接可能已失效，失败时回到暂停而不是判失败
                if !action.paused && was_network {
                    ctx.state.mark_resumed_wakeup(&message.id);
                }
            }
            // 断线暂停后任务已结束：继续时按文件重新拉起
            None if !action.paused => {
                if let Some(path) = message.file_path.clone().map(PathBuf::from) {
                    if let Ok(meta) = std::fs::metadata(&path) {
                        if meta.is_file() {
                            message.file_size = Some(meta.len());
                            restarted.push((changed.len(), path, meta.len()));
                        }
                    }
                }
            }
            None => {}
        }
        message.status = if action.paused { "paused" } else { "sending" }.to_string();
        message.pause_reason = if action.paused {
            Some("user".to_string())
        } else {
            None
        };
        message.error_message = None;
        changed.push(message);
    }
    // bulk 批次里只存在计数中的小文件也要随整批暂停 / 继续展示
    if bulk {
        ctx.state
            .history
            .set_bulk_user_paused(&action.batch_id, action.paused);
    }
    let stored = ctx.state.history.upsert_many(changed);
    if !stored.is_empty() {
        crate::net::sender::emit_messages(&ctx.app, &stored);
    }
    if bulk || !stored.is_empty() {
        crate::core::events::notify_batch_summary(&ctx.app, &ctx.state, &action.batch_id);
    }
    // 用写回结果的下标直接取消息，避免逐个 id 全量扫描历史（上万文件时是 O(n²)）
    for (index, path, size) in restarted {
        let Some(message) = stored.get(index).cloned() else {
            continue;
        };
        let peer = ctx.state.peers.lock().unwrap().get(&message.peer_id).cloned();
        if let Some(peer) = peer.filter(|item| item.port > 0) {
            let _ = crate::net::sender::resume_send_file(
                &ctx.app,
                &ctx.state,
                &peer,
                path,
                message,
                size,
            );
        }
    }
    if !action.from.is_empty() {
        pause_incoming_batch(&ctx, &action).await;
    }
    Json(json!({ "ok": true }))
}

/// 发送方发起的整批暂停 / 继续：把本端该批次的入站卡片与会话同步到相同状态。
/// 接收方本地已自行暂停的文件以本地为准，不被发送方的“继续”覆盖。
async fn pause_incoming_batch(ctx: &Ctx, action: &BatchControl) {
    // 暂停指令可能早于文件请求到达：先记住批次状态，后到的文件直接以暂停态建卡
    ctx.state
        .set_batch_sender_paused(&action.from, &action.batch_id, action.paused);
    // bulk 批次没有逐文件明细，状态落在批次级标记上；本端自身也在暂停时不被对方继续覆盖
    if ctx.state.history.bulk_direction(&action.batch_id).as_deref() == Some("in") {
        let local_paused = ctx
            .state
            .is_batch_upload_paused(&action.from, Some(&action.batch_id));
        ctx.state
            .history
            .set_bulk_user_paused(&action.batch_id, action.paused || local_paused);
    }
    let inbound: Vec<ChatMessage> = ctx
        .state
        .history
        .batch_messages(&action.batch_id, "in")
        .into_iter()
        .filter(|message| {
            message.peer_id == action.from
                && matches!(message.status.as_str(), "receiving" | "paused" | "pending")
        })
        .collect();
    if inbound.is_empty() {
        crate::core::events::notify_batch_summary(&ctx.app, &ctx.state, &action.batch_id);
        return;
    }
    let ids: Vec<String> = inbound.iter().map(|message| message.id.clone()).collect();
    {
        let mut uploads = ctx.uploads.lock().await;
        for id in &ids {
            if let Some(session) = uploads.get_mut(id) {
                if action.paused {
                    // 与断线中断分开标记：暂停期间看门狗不判中断，在途分片也不会翻回接收中
                    session.sender_paused = true;
                    session.sender_paused_at = now_ms();
                    session.message.status = "paused".to_string();
                    session.message.pause_reason = Some("user".to_string());
                } else if !ctx.state.is_upload_paused(id) {
                    // 接收方自己也在暂停的文件保持原状态，不被发送方的继续覆盖
                    session.sender_paused = false;
                    session.interrupted = false;
                    session.message.status = "receiving".to_string();
                    session.message.pause_reason = None;
                }
                session.message.error_message = None;
            }
        }
    }
    let mut changed = Vec::new();
    for mut message in inbound {
        if !action.paused && ctx.state.is_upload_paused(&message.id) {
            continue;
        }
        ctx.state.set_sender_paused(&message.id, action.paused);
        message.status = if action.paused { "paused" } else { "receiving" }.to_string();
        message.pause_reason = if action.paused {
            Some("user".to_string())
        } else {
            None
        };
        message.error_message = None;
        changed.push(message);
    }
    let stored = ctx.state.history.upsert_many(changed);
    if !stored.is_empty() {
        crate::net::sender::emit_messages(&ctx.app, &stored);
    }
    // 本地暂停的文件不改变状态，但批次卡片仍需刷新为暂停
    crate::core::events::notify_batch_summary(&ctx.app, &ctx.state, &action.batch_id);
}

/// 接收方请求：重试整批失败的文件，复用原消息从断点继续上传
pub(in crate::net::server) async fn retry_batch(
    State(ctx): State<Ctx>,
    Json(action): Json<BatchControl>,
) -> Json<Value> {
    let state = ctx.state.clone();
    let app = ctx.app.clone();
    // 接收方请求重传：两端批次卡片保持到本轮重传结束
    crate::commands::messages::begin_batch_retry(&ctx.app, &ctx.state, &action.batch_id);
    // 每个文件都要 stat 一次源文件，放到阻塞线程池避免卡住 HTTP 运行时
    let _ = tokio::task::spawn_blocking(move || {
        crate::net::sender::retry_failed_batch(&app, &state, &action.batch_id);
    })
    .await;
    Json(json!({ "ok": true }))
}

/// 对端通知：批次正在自动重传失败文件。
/// 接收端据此把批次继续标记为传输态，等重传结束才落九宫格
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::net::server) struct BatchRetryingControl {
    pub batch_id: String,
    pub retrying: bool,
}

pub(in crate::net::server) async fn batch_retrying(
    State(ctx): State<Ctx>,
    Json(action): Json<BatchRetryingControl>,
) -> Json<Value> {
    ctx.state
        .history
        .set_batch_retrying(&action.batch_id, action.retrying);
    let _ = ctx.app.emit(
        "batch-retrying",
        crate::core::model::BatchRetryingEvent {
            batch_id: action.batch_id.clone(),
            retrying: action.retrying,
        },
    );
    crate::core::events::notify_batch_summary(&ctx.app, &ctx.state, &action.batch_id);
    Json(json!({ "ok": true }))
}
