use std::sync::atomic::Ordering;
use std::sync::Arc;

use tauri::{AppHandle, State};

use crate::core::model::{
    TrustCancelPayload, TrustPairingInfo, TrustRequestPayload, TrustRespondPayload, TrustedPeer,
};
use crate::core::state::AppState;
use crate::core::trust::OutgoingTrustRequest;
use crate::common::util;
use crate::net::server;use crate::t;

/// 获取信任设备列表
#[tauri::command]
pub fn get_trusted_peers(state: State<'_, Arc<AppState>>) -> Vec<TrustedPeer> {
    state.trust.all()
}

/// 设置设备信任级别：0 取消信任，1 普通信任（暂不支持绝对信任）
#[tauri::command]
pub async fn set_trust_level(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    nickname: String,
    level: u8,
) -> Result<Vec<TrustedPeer>, String> {
    if peer_id.trim().is_empty() {
        return Err(t!("backend.commands.invalidDeviceInfo"));
    }
    if level > 1 {
        return Err(t!("backend.commands.trustLevelUnsupported"));
    }
    let inner = state.inner().clone();
    let id = peer_id.trim().to_string();
    let list = inner.trust.set_level(&id, nickname.trim(), level);
    if level == 0 {
        let peer = inner.peers.lock().unwrap().get(&id).cloned();
        match peer {
            Some(peer) => {
                let state_inner = inner.clone();
                tauri::async_runtime::spawn(async move {
                    if !crate::core::trust::send_trust_removal(&state_inner, &peer).await {
                        state_inner.mark_trust_removal_pending(&peer.id);
                    }
                });
            }
            None => inner.mark_trust_removal_pending(&id),
        }
        server::revoke_peer_access(&app, &inner, &id, &t!("backend.commands.trustRevoked"));
    }
    Ok(list)
}

/// 发起绝对信任配对：生成 4 位验证码并通知对方设备确认
#[tauri::command]
pub async fn start_trust_pairing(
    state: State<'_, Arc<AppState>>,
    peer_id: String,
) -> Result<TrustPairingInfo, String> {
    let inner = state.inner().clone();
    let peer = inner
        .peers
        .lock()
        .unwrap()
        .get(&peer_id)
        .cloned()
        .ok_or_else(|| t!("common.peerOffline"))?;
    if peer.port == 0 {
        return Err(t!("common.peerPortPending"));
    }

    let request_id = uuid::Uuid::new_v4().to_string();
    let code = format!("{:04}", (uuid::Uuid::new_v4().as_u128() % 10_000) as u32);
    let payload = TrustRequestPayload {
        request_id: request_id.clone(),
        code: code.clone(),
        from: inner.self_id.clone(),
        from_name: inner.nickname(),
        from_ip: util::primary_ip(),
        from_port: inner.http_port.load(Ordering::SeqCst),
        ts: util::now_ms(),
    };

    *inner.trust_outgoing.lock().unwrap() = Some(OutgoingTrustRequest {
        request_id: request_id.clone(),
        peer_id: peer.id.clone(),
        peer_name: peer.nickname.clone(),
        peer_ip: peer.ip.clone(),
        peer_port: peer.port,
    });

    let url = format!("http://{}:{}/api/trust/request", peer.ip, peer.port);
    let response = inner.client.post(url).json(&payload).send().await;
    match response {
        Ok(resp) if resp.status().is_success() => Ok(TrustPairingInfo {
            request_id,
            code,
            peer_id: peer.id,
            peer_name: peer.nickname,
            peer_port: peer.port,
        }),
        Ok(resp) => {
            let mut outgoing = inner.trust_outgoing.lock().unwrap();
            if outgoing.as_ref().map(|item| item.request_id.as_str()) == Some(request_id.as_str()) {
                *outgoing = None;
            }
            Err(t!("backend.commands.peerNoResponse", code = resp.status()))
        }
        Err(_) => {
            let mut outgoing = inner.trust_outgoing.lock().unwrap();
            if outgoing.as_ref().map(|item| item.request_id.as_str()) == Some(request_id.as_str()) {
                *outgoing = None;
            }
            Err(t!("common.peerUnreachable"))
        }
    }
}

/// 取消本机发起的绝对信任配对
#[tauri::command]
pub async fn cancel_trust_pairing(
    state: State<'_, Arc<AppState>>,
    request_id: String,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let pending = {
        let mut outgoing = inner.trust_outgoing.lock().unwrap();
        let matches = outgoing
            .as_ref()
            .map(|item| item.request_id == request_id)
            .unwrap_or(false);
        if matches {
            outgoing.take()
        } else {
            None
        }
    };
    if let Some(pending) = pending {
        let payload = TrustCancelPayload {
            request_id: pending.request_id,
            from: inner.self_id.clone(),
        };
        let url = format!(
            "http://{}:{}/api/trust/cancel",
            pending.peer_ip, pending.peer_port
        );
        let _ = inner.client.post(url).json(&payload).send().await;
    }
    Ok(())
}

/// 被请求方输入验证码：匹配后建立双向绝对信任
#[tauri::command]
pub async fn respond_trust_request(
    state: State<'_, Arc<AppState>>,
    request_id: String,
    code: String,
    accept: bool,
) -> Result<Vec<TrustedPeer>, String> {
    let inner = state.inner().clone();
    let pending = inner
        .trust_incoming
        .lock()
        .unwrap()
        .get(&request_id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.pairExpired"))?;

    if accept && pending.code != code.trim() {
        return Err(t!("backend.commands.codeMismatch"));
    }

    let payload = TrustRespondPayload {
        request_id: pending.request_id.clone(),
        approved: accept,
        from: inner.self_id.clone(),
        from_name: inner.nickname(),
        from_ip: util::primary_ip(),
        ts: util::now_ms(),
    };

    if accept {
        if pending.from_port == 0 {
            return Err(t!("backend.commands.peerAddressUnknownTrust"));
        }
        let url = format!(
            "http://{}:{}/api/trust/respond",
            pending.from_ip, pending.from_port
        );
        let ok = inner
            .client
            .post(url)
            .json(&payload)
            .send()
            .await
            .map(|resp| resp.status().is_success())
            .unwrap_or(false);
        if !ok {
            return Err(t!("backend.commands.notifyPeerFailed"));
        }
    } else if pending.from_port > 0 {
        let url = format!(
            "http://{}:{}/api/trust/respond",
            pending.from_ip, pending.from_port
        );
        let _ = inner.client.post(url).json(&payload).send().await;
    }

    inner.trust_incoming.lock().unwrap().remove(&request_id);
    if accept {
        Ok(inner.trust.set_level(&pending.from, &pending.from_name, 2))
    } else {
        Ok(inner.trust.all())
    }
}
