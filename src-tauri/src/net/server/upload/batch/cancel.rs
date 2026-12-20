use axum::extract::State;
use axum::Json;
use serde_json::{json, Value};
use tauri::Emitter;

use crate::core::model::{ChatMessage, PeerCancelReceiveEvent, TransferEvent};
use crate::t;

use super::super::chunked::remove_upload_meta;
use super::super::common::emit_receive_update;
use super::super::super::ctx::Ctx;
use super::control::BatchControl;
use super::state::clear_batch_files_done;

/// 整批取消：发送方发起时移除本端该批次的接收卡片；
/// 接收方发起时作废本端尚未上传完的文件（尚未上传的文件也一并作废）
pub(in crate::net::server) async fn cancel_batch(
    State(ctx): State<Ctx>,
    Json(action): Json<BatchControl>,
) -> Json<Value> {
    // 批次取消：清理自动重传标记，避免残留“重传中”状态卡住任一端卡片
    crate::commands::messages::clear_batch_retry(&ctx.app, &ctx.state, &action.batch_id);
    clear_batch_files_done(&action.batch_id);
    ctx.state.clear_batch_pauses(&action.from, &action.batch_id);
    // 标记已取消的批次号：后续在途 bulk 批量请求不得再重建接收卡片
    if !action.batch_id.is_empty() {
        ctx.state.mark_receive_batch_cancelled(&action.batch_id);
    }
    let is_bulk = ctx.state.history.is_bulk_batch(&action.batch_id);
    if is_bulk {
        let direction = ctx.state.history.bulk_direction(&action.batch_id);
        let summary = ctx
            .state
            .history
            .batch_summaries(&[action.batch_id.clone()])
            .into_iter()
            .next();
        if direction.as_deref() == Some("in") {
            // 发送方取消：本端作废该 bulk 批次尚未完成的接收会话并移除批次卡片
            let ids = ctx.state.history.bulk_entry_ids(&action.batch_id);
            for id in &ids {
                ctx.state.mark_upload_cancelled(id);
                ctx.state.set_upload_paused(id, false);
                ctx.state.clear_receive_activity(id);
                if let Some(session) = ctx.uploads.lock().await.remove(id) {
                    remove_upload_meta(&ctx, id, &session).await;
                    let _ = tokio::fs::remove_file(&session.temp_path).await;
                }
            }
            ctx.state.mark_receive_batch_cancelled(&action.batch_id);
            ctx.state.history.remove_bulk_batch(&action.batch_id);
            if !ids.is_empty() {
                let _ = ctx.app.emit("messages-removed", &ids);
            }
            let _ = ctx.app.emit("batch-removed", &action.batch_id);
            return Json(json!({ "ok": true }));
        }
        // 接收方取消：停止发送端本批次剩余上传任务，整批计数归为已取消
        ctx.state.upload_scheduler.cancel_group(&ctx.app, &action.batch_id);
        let entry_ids = ctx.state.history.bulk_entry_ids(&action.batch_id);
        for id in &entry_ids {
            ctx.state.mark_upload_cancelled(id);
            if let Some(control) = ctx.state.send_control(id) {
                let _ = control.set_paused(false);
                control.wake();
            }
        }
        ctx.state.history.bulk_cancel(&action.batch_id);
        ctx.state.history.persist_now();
        crate::core::events::emit_batch_summary_now(&ctx.app, &ctx.state, &action.batch_id);
        if let Some(summary) = summary {
            if summary.total > 0 {
                let _ = ctx.app.emit(
                    "peer-cancel-receive",
                    PeerCancelReceiveEvent {
                        peer_id: summary.peer_id,
                        peer_name: summary.peer_name,
                        file_name: None,
                        batch_id: Some(action.batch_id.clone()),
                        batch_name: summary.batch_name,
                        count: summary.total as u32,
                    },
                );
            }
        }
        return Json(json!({ "ok": true }));
    }
    // 非 bulk 批次：本端存在该批次的入站消息，直接清理接收卡片
    let inbound: Vec<ChatMessage> = ctx
        .state
        .history
        .batch_messages(&action.batch_id, "in")
        .into_iter()
        .filter(|message| action.from.is_empty() || message.peer_id == action.from)
        .collect();
    if !inbound.is_empty() {
        let ids: Vec<String> = inbound.iter().map(|message| message.id.clone()).collect();
        for id in &ids {
            // 标记取消后，对方仍在途的分片会被直接拒绝
            ctx.state.mark_upload_cancelled(id);
            ctx.state.set_upload_paused(id, false);
            ctx.state.clear_receive_activity(id);
            if let Some(session) = ctx.uploads.lock().await.remove(id) {
                remove_upload_meta(&ctx, id, &session).await;
                let _ = tokio::fs::remove_file(&session.temp_path).await;
            }
        }
        ctx.state.history.remove_many(&ids);
        let _ = ctx.app.emit("messages-removed", &ids);
        let _ = ctx.app.emit("batch-removed", &action.batch_id);
        return Json(json!({ "ok": true }));
    }
    let targets: Vec<ChatMessage> = ctx
        .state
        .history
        .batch_messages(&action.batch_id, "out");
    let total = targets.len() as u32;
    let peer_id = targets
        .first()
        .map(|message| message.peer_id.clone())
        .unwrap_or_default();
    let peer_name = targets
        .first()
        .map(|message| message.peer_name.clone())
        .unwrap_or_default();
    let batch_name = targets
        .first()
        .and_then(|message| message.batch_name.clone());
    for mut message in targets {
        ctx.state.mark_upload_cancelled(&message.id);
        if let Some(control) = ctx.state.send_control(&message.id) {
            let _ = control.set_paused(false);
            control.wake();
        }
        if message.status == "done" || message.status == "failed" {
            continue;
        }
        message.status = "failed".to_string();
        message.error_message = Some(t!("common.receiverCancelled"));
        let stored = ctx.state.history.upsert(message);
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
    if total > 0 {
        let _ = ctx.app.emit(
            "peer-cancel-receive",
            PeerCancelReceiveEvent {
                peer_id,
                peer_name,
                file_name: None,
                batch_id: Some(action.batch_id),
                batch_name,
                count: total,
            },
        );
    }
    Json(json!({ "ok": true }))
}
