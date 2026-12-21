use std::sync::Arc;
use std::time::Duration;

use crate::common::util;
use crate::core::model::{BatchRemoveAction, MessageAction};
use crate::core::state::AppState;
use crate::t;

/// 单条撤回通知的超时：对端离线或长时间不回包时不能把 invoke 一直挂住
pub(crate) const RECALL_NOTIFY_TIMEOUT: Duration = Duration::from_secs(3);

/// 后台通知对方删除这些消息
///
/// 本地删除已经完成，对端是否可达不应影响本次操作返回：通知放进异步任务并逐条超时，
/// 避免大批量撤回时前端 invoke 长时间等不到响应。
pub(crate) fn notify_peer_remove(state: Arc<AppState>, peer_id: String, ids: Vec<String>) {
    if ids.is_empty() {
        return;
    }
    tokio::spawn(async move {
        let peer = {
            let peers = state.peers.lock().unwrap();
            peers.get(&peer_id).cloned()
        };
        let Some(peer) = peer else {
            return;
        };
        for id in ids {
            notify_one_removed(&state, &peer, id).await;
        }
    });
}

/// 后台通知对方按批次号整批撤回：一次请求让对方删除整个批次的消息；
/// 对端不支持批量接口（旧版本 404）时回退为逐条通知
pub(crate) fn notify_peer_remove_batch(
    state: Arc<AppState>,
    peer_id: String,
    batch_id: String,
    ids: Vec<String>,
) {
    tokio::spawn(async move {
        let peer = {
            let peers = state.peers.lock().unwrap();
            peers.get(&peer_id).cloned()
        };
        let Some(peer) = peer else {
            return;
        };
        let url = format!("http://{}:{}/api/message/remove-batch", peer.ip, peer.port);
        let action = BatchRemoveAction {
            batch_id,
            from: state.self_id.clone(),
            from_name: state.nickname(),
            from_ip: util::primary_ip(),
            ts: util::now_ms(),
        };
        let request = state.client.post(&url).json(&action).send();
        let ok = matches!(
            tokio::time::timeout(RECALL_NOTIFY_TIMEOUT, request).await,
            Ok(Ok(response)) if response.status().is_success()
        );
        if !ok {
            for id in ids {
                notify_one_removed(&state, &peer, id).await;
            }
        }
    });
}

/// 单条撤回通知：逐条超时，对端离线时不把整个通知任务拖死
async fn notify_one_removed(state: &Arc<AppState>, peer: &crate::core::model::Peer, id: String) {
    let url = format!("http://{}:{}/api/message/remove", peer.ip, peer.port);
    let action = MessageAction {
        id,
        from: state.self_id.clone(),
        from_name: state.nickname(),
        from_ip: util::primary_ip(),
        ts: util::now_ms(),
    };
    let request = state.client.post(&url).json(&action).send();
    let _ = tokio::time::timeout(RECALL_NOTIFY_TIMEOUT, request).await;
}

/// 通知对方整批暂停 / 取消的请求体
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BatchControlPayload {
    pub(crate) batch_id: String,
    pub(crate) paused: bool,
    pub(crate) from: String,
}

/// 把整批控制请求发给对方；失败时返回错误供调用方回滚
pub(crate) async fn send_batch_control<P: serde::Serialize + ?Sized>(
    inner: &Arc<AppState>,
    peer_id: &str,
    path: &str,
    payload: &P,
) -> Result<(), String> {
    let peer = inner.peers.lock().unwrap().get(peer_id).cloned();
    let Some(peer) = peer.filter(|item| item.port > 0) else {
        return Err(t!("backend.commands.notifyPeerFailed"));
    };
    let url = format!("http://{}:{}{path}", peer.ip, peer.port);
    // 批次暂停通知丢失会让接收端一直停在“接收中”：失败后重试一次再放弃
    for _ in 0..2 {
        let request = inner.client.post(&url).json(payload).send();
        if let Ok(Ok(response)) =
            tokio::time::timeout(std::time::Duration::from_secs(3), request).await
        {
            if response.status().is_success() {
                return Ok(());
            }
        }
    }
    Err(t!("backend.commands.notifyPeerFailed"))
}

/// 失败后的反向控制校正：只尝试一次且使用同一超时，避免用户等待时间翻倍
pub(crate) async fn send_batch_control_once<P: serde::Serialize + ?Sized>(
    inner: &Arc<AppState>,
    peer_id: &str,
    path: &str,
    payload: &P,
) -> Result<(), String> {
    let peer = inner.peers.lock().unwrap().get(peer_id).cloned();
    let Some(peer) = peer.filter(|item| item.port > 0) else {
        return Err(t!("backend.commands.notifyPeerFailed"));
    };
    let url = format!("http://{}:{}{path}", peer.ip, peer.port);
    let request = inner.client.post(&url).json(payload).send();
    match tokio::time::timeout(std::time::Duration::from_secs(3), request).await {
        Ok(Ok(response)) if response.status().is_success() => Ok(()),
        _ => Err(t!("backend.commands.notifyPeerFailed")),
    }
}
