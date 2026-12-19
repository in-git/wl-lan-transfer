use axum::extract::State;
use axum::Json;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};

use crate::common::util::{notify_incoming, now_ms};
use crate::core::state::AppState;
use crate::net::access::{
    self, AccessEndedPayload, AccessRequestCancelPayload, AccessRequestCancelledEvent,
    AccessRequestEvent, AccessRequestPayload, AccessRespondPayload, AccessRevokePayload,
    AccessSession, AccessSharedEvent, AccessStateEvent, IncomingAccessRequest,
};
use crate::net::discovery;
use crate::t;

use super::super::ctx::Ctx;
use super::super::peer::ensure_peer;
use super::common::{finish_remote_import_session, record_shared_activity};
use super::watchdog::spawn_session_keepalive;

/// 取消信任后立即终止双方的远程访问关系
pub(crate) fn revoke_peer_access(
    app: &AppHandle,
    state: &AppState,
    peer_id: &str,
    reason: &str,
) {
    let grant = state.access_grants.lock().unwrap().remove(peer_id);
    if let Some(grant) = grant {
        finish_remote_import_session(state, &grant.token);
        let roots = grant
            .roots
            .iter()
            .map(|root| access::display_path(root))
            .collect();
        let _ = app.emit(
            "access-shared",
            AccessSharedEvent {
                peer_id: peer_id.to_string(),
                peer_name: grant.peer_name,
                status: "ended".to_string(),
                roots,
            },
        );
    }
    let session = state.access_sessions.lock().unwrap().remove(peer_id);
    if let Some(session) = session {
        let _ = app.emit(
            "access-state",
            AccessStateEvent {
                peer_id: peer_id.to_string(),
                peer_name: session.peer_name,
                status: "revoked".to_string(),
                roots: Vec::new(),
                message: Some(reason.to_string()),
            },
        );
    }
    for task in state.remote_downloads.lock().unwrap().values() {
        if task.peer_id == peer_id {
            task.cancel();
        }
    }
    for task in state.shared_downloads.lock().unwrap().values() {
        if task.peer_id == peer_id {
            task.cancel();
        }
    }
}

/// 收到远程访问申请：暂存并交给本机用户选择共享目录
pub(in crate::net::server) async fn access_request(
    State(ctx): State<Ctx>,
    Json(payload): Json<AccessRequestPayload>,
) -> Json<Value> {
    if payload.from.trim().is_empty() || payload.request_id.trim().is_empty() {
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

    // 兼容旧版本未携带 fromIp/fromPort 的申请：回退到发现记录
    let (from_ip, from_port) = {
        let peers = ctx.state.peers.lock().unwrap();
        let known = peers.get(&payload.from);
        (
            if payload.from_ip.trim().is_empty() {
                known.map(|peer| peer.ip.clone()).unwrap_or_default()
            } else {
                payload.from_ip.clone()
            },
            if payload.from_port == 0 {
                known.map(|peer| peer.port).unwrap_or(0)
            } else {
                payload.from_port
            },
        )
    };

    let now = now_ms();
    {
        let mut requests = ctx.state.access_requests.lock().unwrap();
        requests.retain(|_, item| now - item.received_at < 300_000);
        requests.retain(|_, item| item.from != payload.from);
        requests.insert(
            payload.request_id.clone(),
            IncomingAccessRequest {
                from: payload.from.clone(),
                from_name: payload.from_name.clone(),
                from_ip: from_ip.clone(),
                from_port,
                received_at: now,
                reselect: payload.reselect,
            },
        );
    }

    record_shared_activity(
        &ctx.app,
        &ctx.state,
        &payload.from,
        &payload.from_name,
        "request",
        t!("backend.server.accessRequestBody"),
    );
    let _ = ctx.app.emit(
        "access-request",
        AccessRequestEvent {
            request_id: payload.request_id,
            from: payload.from,
            from_name: payload.from_name,
            from_ip,
            reselect: payload.reselect,
        },
    );
    notify_incoming(&ctx.app);
    Json(json!({ "ok": true }))
}

/// 控制方取消了申请：移除待处理项并通知前端关闭授权弹窗
pub(in crate::net::server) async fn access_request_cancel(
    State(ctx): State<Ctx>,
    Json(payload): Json<AccessRequestCancelPayload>,
) -> Json<Value> {
    let removed = ctx
        .state
        .access_requests
        .lock()
        .unwrap()
        .remove(&payload.request_id);
    // 即使本地已无该申请（如已被响应流程清理），也要广播取消事件，
    // 否则共享方前端的授权弹窗会因收不到通知而悬挂
    let (from, from_name) = match removed {
        Some(request) => (request.from, request.from_name),
        None => (payload.from.clone(), String::new()),
    };
    let _ = ctx.app.emit(
        "access-request-cancelled",
        AccessRequestCancelledEvent {
            request_id: payload.request_id,
            from,
            from_name,
        },
    );
    Json(json!({ "ok": true }))
}

/// 共享方返回授权结果：记录 token 与目录范围，通知控制方
pub(in crate::net::server) async fn access_respond(
    State(ctx): State<Ctx>,
    Json(payload): Json<AccessRespondPayload>,
) -> Json<Value> {
    let pending = {
        let mut outgoing = ctx.state.access_outgoing.lock().unwrap();
        let matches = outgoing
            .get(&payload.request_id)
            .map(|item| item.peer_id == payload.from)
            .unwrap_or(false);
        if matches {
            outgoing.remove(&payload.request_id)
        } else {
            None
        }
    };
    let Some(pending) = pending else {
        return Json(json!({ "ok": false, "message": t!("backend.commands.accessRequestExpired") }));
    };

    if payload.approved {
        if payload.token.trim().is_empty() || payload.roots.is_empty() {
            let _ = ctx.app.emit(
                "access-state",
                AccessStateEvent {
                    peer_id: pending.peer_id,
                    peer_name: pending.peer_name,
                    status: "denied".to_string(),
                    roots: Vec::new(),
                    message: Some(t!("backend.server.authIncomplete")),
                },
            );
            return Json(json!({ "ok": false, "message": t!("backend.server.authIncomplete") }));
        }
        let peer_name = if pending.peer_name.trim().is_empty() {
            payload.from_name.clone()
        } else {
            pending.peer_name.clone()
        };
        ctx.state.access_sessions.lock().unwrap().insert(
            pending.peer_id.clone(),
            AccessSession {
                peer_name: peer_name.clone(),
                peer_ip: pending.peer_ip,
                peer_port: pending.peer_port,
                token: payload.token,
                roots: payload.roots.clone(),
            },
        );
        spawn_session_keepalive(ctx.clone(), pending.peer_id.clone());
        let _ = ctx.app.emit(
            "access-state",
            AccessStateEvent {
                peer_id: pending.peer_id,
                peer_name,
                status: "granted".to_string(),
                roots: payload.roots,
                message: None,
            },
        );
    } else {
        // 重新选择目录被拒绝时，清理原有的远程会话
        ctx.state
            .access_sessions
            .lock()
            .unwrap()
            .remove(&pending.peer_id);
        let _ = ctx.app.emit(
            "access-state",
            AccessStateEvent {
                peer_id: pending.peer_id,
                peer_name: pending.peer_name,
                status: "denied".to_string(),
                roots: Vec::new(),
                message: Some(t!("backend.server.remoteRequestRejected")),
            },
        );
    }
    Json(json!({ "ok": true }))
}

/// 控制方结束会话：共享方立即删除授权
pub(in crate::net::server) async fn access_revoke(
    State(ctx): State<Ctx>,
    Json(payload): Json<AccessRevokePayload>,
) -> Json<Value> {
    let removed = {
        let mut grants = ctx.state.access_grants.lock().unwrap();
        if grants.contains_key(&payload.from) {
            grants.remove(&payload.from)
        } else {
            None
        }
    };
    if let Some(grant) = removed {
        finish_remote_import_session(&ctx.state, &grant.token);
        record_shared_activity(
            &ctx.app,
            &ctx.state,
            &payload.from,
            &grant.peer_name,
            "revoke",
            t!("backend.server.remoteSessionEnded"),
        );
        let roots = grant
            .roots
            .iter()
            .map(|root| access::display_path(root))
            .collect();
        let _ = ctx.app.emit(
            "access-shared",
            AccessSharedEvent {
                peer_id: payload.from,
                peer_name: grant.peer_name,
                status: "ended".to_string(),
                roots,
            },
        );
    }
    Json(json!({ "ok": true }))
}

/// 共享方主动断开：控制方关闭浏览会话
pub(in crate::net::server) async fn access_ended(
    State(ctx): State<Ctx>,
    Json(payload): Json<AccessEndedPayload>,
) -> Json<Value> {
    let removed = {
        let mut sessions = ctx.state.access_sessions.lock().unwrap();
        if sessions.contains_key(&payload.from) {
            sessions.remove(&payload.from)
        } else {
            None
        }
    };
    if let Some(session) = removed {
        let _ = ctx.app.emit(
            "access-state",
            AccessStateEvent {
                peer_id: payload.from,
                peer_name: session.peer_name,
                status: "revoked".to_string(),
                roots: Vec::new(),
                message: Some(t!("backend.server.remoteDisconnectedByPeer")),
            },
        );
    }
    Json(json!({ "ok": true }))
}
