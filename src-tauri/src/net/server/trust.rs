use axum::extract::State;
use axum::Json;
use serde_json::{json, Value};
use tauri::Emitter;

use crate::common::util::{notify_incoming, now_ms};
use crate::core::model::{
    TrustCancelPayload, TrustRequestEvent, TrustRequestPayload, TrustRespondPayload,
    TrustResultEvent, TrustRevokePayload, TrustRevokedEvent,
};
use crate::core::trust::IncomingTrustRequest;
use crate::net::discovery;
use crate::t;

use super::ctx::Ctx;
use super::peer::ensure_peer;
use super::remote::revoke_peer_access;

/// 收到绝对信任配对请求：暂存并交给本机用户输入验证码
pub(super) async fn trust_request(
    State(ctx): State<Ctx>,
    Json(payload): Json<TrustRequestPayload>,
) -> Json<Value> {
    if payload.from.trim().is_empty()
        || payload.request_id.trim().is_empty()
        || payload.code.trim().is_empty()
    {
        return Json(json!({ "ok": false, "message": t!("backend.server.paramsIncomplete") }));
    }

    ensure_peer(&ctx, &payload.from, &payload.from_name, &payload.from_ip);
    if payload.from_port > 0 {
        let changed = {
            let mut peers = ctx.state.peers.lock().unwrap();
            match peers.get_mut(&payload.from) {
                Some(peer) if peer.port != payload.from_port => {
                    peer.port = payload.from_port;
                    peer.last_seen = now_ms();
                    true
                }
                Some(peer) => {
                    peer.last_seen = now_ms();
                    false
                }
                None => false,
            }
        };
        if changed {
            discovery::emit_peers(&ctx.app, &ctx.state);
        }
    }

    let now = now_ms();
    {
        let mut incoming = ctx.state.trust_incoming.lock().unwrap();
        incoming.retain(|_, item| now - item.received_at < 300_000);
        incoming.retain(|_, item| item.from != payload.from);
        incoming.insert(
            payload.request_id.clone(),
            IncomingTrustRequest {
                request_id: payload.request_id.clone(),
                code: payload.code.clone(),
                from: payload.from.clone(),
                from_name: payload.from_name.clone(),
                from_ip: payload.from_ip.clone(),
                from_port: payload.from_port,
                received_at: now,
            },
        );
    }

    let _ = ctx.app.emit(
        "trust-request",
        TrustRequestEvent {
            request_id: payload.request_id,
            code: payload.code,
            from: payload.from,
            from_name: payload.from_name,
            from_ip: payload.from_ip,
        },
    );
    notify_incoming(&ctx.app);
    Json(json!({ "ok": true }))
}

/// 收到被请求方的配对结果
pub(super) async fn trust_respond(
    State(ctx): State<Ctx>,
    Json(payload): Json<TrustRespondPayload>,
) -> Json<Value> {
    let pending = {
        let mut outgoing = ctx.state.trust_outgoing.lock().unwrap();
        let matches = outgoing
            .as_ref()
            .map(|item| item.request_id == payload.request_id && item.peer_id == payload.from)
            .unwrap_or(false);
        if matches {
            outgoing.take()
        } else {
            None
        }
    };
    let Some(pending) = pending else {
        return Json(json!({ "ok": false, "message": t!("backend.commands.pairExpired") }));
    };

    if payload.approved {
        ctx.state
            .trust
            .set_level(&payload.from, &payload.from_name, 2);
    }
    let _ = ctx.app.emit(
        "trust-result",
        TrustResultEvent {
            request_id: payload.request_id,
            peer_id: pending.peer_id,
            peer_name: pending.peer_name,
            approved: payload.approved,
        },
    );
    Json(json!({ "ok": true }))
}

/// 发起方取消配对：关闭本机的验证码输入弹窗
pub(super) async fn trust_cancel(
    State(ctx): State<Ctx>,
    Json(payload): Json<TrustCancelPayload>,
) -> Json<Value> {
    let removed = {
        let mut incoming = ctx.state.trust_incoming.lock().unwrap();
        match incoming.get(&payload.request_id) {
            Some(item) if item.from == payload.from => {
                incoming.remove(&payload.request_id);
                true
            }
            _ => false,
        }
    };
    if removed {
        let _ = ctx.app.emit("trust-cancel", &payload.request_id);
    }
    Json(json!({ "ok": true }))
}

/// 对方取消信任：直接移除，无需本机确认
pub(super) async fn trust_revoke(
    State(ctx): State<Ctx>,
    Json(payload): Json<TrustRevokePayload>,
) -> Json<Value> {
    let peer_id = payload.from.trim().to_string();
    if peer_id.is_empty() {
        return Json(json!({ "ok": false }));
    }
    let peer_name = if payload.from_name.trim().is_empty() {
        peer_id.clone()
    } else {
        payload.from_name.trim().to_string()
    };
    ctx.state.trust.set_level(&peer_id, "", 0);
    ctx.state.clear_pending_trust_removal(&peer_id);
    revoke_peer_access(&ctx.app, &ctx.state, &peer_id, &t!("backend.server.peerTrustCancelled"));
    let _ = ctx.app.emit(
        "trust-revoked",
        TrustRevokedEvent {
            peer_id,
            peer_name,
        },
    );
    Json(json!({ "ok": true }))
}
