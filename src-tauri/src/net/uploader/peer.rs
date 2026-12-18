use std::sync::Arc;

use tauri::{AppHandle, Emitter};

use crate::core::model::{ChatMessage, Peer, TransferEvent};
use crate::core::state::AppState;
use crate::net::sender::emit_messages;
use crate::t;

/// 探测对端是否仍可连接：掉线时上传会中断，此时应保留暂停状态而非直接失败。
/// 并发上传时接收端写盘/锁竞争会让单次 /api/info 排队超时，因此重试一次，
/// 只要有一次成功（且返回 2xx）就认为设备在线，避免把在线设备误判为掉线。
pub(super) async fn peer_reachable(state: &AppState, peer: &Peer) -> bool {
    if peer.port == 0 {
        return false;
    }
    let url = format!("http://{}:{}/api/info", peer.ip, peer.port);
    for _ in 0..2 {
        let reachable = state
            .transfer_client
            .get(&url)
            .timeout(std::time::Duration::from_secs(3))
            .send()
            .await
            .map(|response| response.status().is_success())
            .unwrap_or(false);
        if reachable {
            return true;
        }
    }
    false
}

/// 对端离线时立即暂停发往该设备的全部传输任务（不限文件大小）
pub(crate) fn pause_outgoing_to_peer(app: &AppHandle, state: &Arc<AppState>, peer_id: &str) {
    // 整组冻结：后续排队任务不再取槽、不再逐文件发起注定失败的请求
    state.upload_scheduler.peer_blocked(app, peer_id);
    let pending: Vec<ChatMessage> = state
        .history
        .all()
        .into_iter()
        .filter(|message| {
            message.direction == "out"
                && message.kind == "file"
                && message.status == "sending"
                && message.peer_id == peer_id
        })
        .collect();
    let mut changed = Vec::new();
    for mut message in pending {
        let Some(control) = state.send_control(&message.id) else {
            continue;
        };
        if control.set_paused(true).is_err() {
            continue;
        }
        message.status = "paused".to_string();
        message.pause_reason = Some("network".to_string());
        message.error_message = Some(t!("common.transferInterrupted"));
        changed.push(message);
    }
    if changed.is_empty() {
        return;
    }
    // 批量文件一次写回，事件分片下发，避免断线瞬间上万条一次性打给前端
    let stored = state.history.upsert_many(changed);
    emit_messages(app, &stored);
    // bulk 批次不逐条下发：压缩为摘要事件
    let mut summary_batches: Vec<String> = Vec::new();
    let events: Vec<TransferEvent> = stored
        .iter()
        .filter(|message| !crate::net::sender::is_bulk_message(message))
        .map(|message| TransferEvent {
            id: message.id.clone(),
            peer_id: message.peer_id.clone(),
            direction: message.direction.clone(),
            file_name: message.file_name.clone().unwrap_or_default(),
            size: message.file_size.unwrap_or(0),
            transferred: message.transferred,
            status: "paused".to_string(),
        })
        .collect();
    if !events.is_empty() {
        let _ = app.emit("transfers", &events);
    }
    for message in &stored {
        if crate::net::sender::is_bulk_message(message) {
            if let Some(batch_id) = message.batch_id.as_deref() {
                if !summary_batches.iter().any(|item| item == batch_id) {
                    summary_batches.push(batch_id.to_string());
                }
            }
        }
    }
    for batch_id in summary_batches {
        crate::core::events::notify_batch_summary(app, state, &batch_id);
    }
}
