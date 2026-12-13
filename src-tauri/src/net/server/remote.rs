use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use axum::body::{Body, Bytes};
use axum::extract::{ConnectInfo, Query, State};
use axum::http::header::{CONTENT_DISPOSITION, CONTENT_LENGTH, CONTENT_TYPE, RANGE};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncSeekExt};

use crate::common::util::{notify_incoming, now_ms};
use crate::core::state::{AppState, SharedDownloadTask};
use crate::net::access::{
    self, AccessDownloadCancelPayload, AccessEndedPayload, AccessRequestCancelledEvent,
    AccessRequestCancelPayload, AccessRequestEvent, AccessRequestPayload, AccessRespondPayload,
    AccessRevokePayload, AccessSession, AccessSharedEvent, AccessStateEvent,
    IncomingAccessRequest, RemoteListing, SharedActivityEvent, SharedDownloadEvent,
};
use crate::net::discovery;
use crate::t;

use super::ctx::Ctx;
use super::media::{media_content_type, parse_range};
use super::peer::ensure_peer;

/// 取消信任后立即终止双方的远程访问关系
pub(crate) fn revoke_peer_access(
    app: &AppHandle,
    state: &AppState,
    peer_id: &str,
    reason: &str,
) {
    let grant = state.access_grants.lock().unwrap().remove(peer_id);
    if let Some(grant) = grant {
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

/// 远程文件访问的查询参数
#[derive(Deserialize)]
pub(super) struct AccessQuery {
    token: String,
    #[serde(default)]
    path: String,
    /// 控制方生成的下载任务 ID，双方共用以便互相取消
    #[serde(default)]
    download_id: String,
    /// 预览请求：不记录下载任务与活动轨迹
    #[serde(default)]
    preview: Option<u8>,
    /// 静默请求：不记录浏览活动
    #[serde(default)]
    silent: Option<u8>,
    /// 主动下载：进入下载队列并记录操作轨迹
    #[serde(default)]
    track: Option<u8>,
    /// 打开文件：仅记录操作轨迹，不进入下载队列
    #[serde(default)]
    open: Option<u8>,
    /// 双击进入文件夹：仅该操作记录浏览轨迹
    #[serde(default)]
    enter: Option<u8>,
}

fn grant_for_token(ctx: &Ctx, token: &str) -> Option<(String, access::AccessGrant)> {
    if token.trim().is_empty() {
        return None;
    }
    let now = now_ms();
    ctx.state
        .access_grants
        .lock()
        .unwrap()
        .iter_mut()
        .find(|(_, grant)| grant.token == token)
        .map(|(peer_id, grant)| {
            // 任何携带有效 token 的请求都视为控制方在线，孤儿授权靠它维持
            grant.last_seen = now;
            (peer_id.clone(), grant.clone())
        })
}

/// 记录共享方操作轨迹并推送给前端
pub(crate) fn record_shared_activity(
    app: &AppHandle,
    state: &AppState,
    peer_id: &str,
    peer_name: &str,
    kind: &str,
    detail: String,
) {
    let entry = SharedActivityEvent {
        id: uuid::Uuid::new_v4().to_string(),
        peer_id: peer_id.to_string(),
        peer_name: peer_name.to_string(),
        kind: kind.to_string(),
        detail,
        ts: now_ms(),
    };
    {
        let mut list = state.shared_activity.lock().unwrap();
        if let Some(last) = list.back() {
            if last.peer_id == entry.peer_id
                && last.kind == entry.kind
                && last.detail == entry.detail
                && entry.ts - last.ts < 1500
            {
                return;
            }
        }
        list.push_back(entry.clone());
        while list.len() > 300 {
            list.pop_front();
        }
    }
    let _ = app.emit("shared-activity", entry);
}

fn emit_shared_download(app: &AppHandle, task: &SharedDownloadTask, status: &str) {
    let _ = app.emit(
        "shared-download",
        SharedDownloadEvent {
            id: task.id.clone(),
            peer_id: task.peer_id.clone(),
            peer_name: task.peer_name.clone(),
            file_name: task.file_name.clone(),
            total: task.total,
            received: task.received(),
            status: status.to_string(),
        },
    );
}

/// 收到远程访问申请：暂存并交给本机用户选择共享目录
pub(super) async fn access_request(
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
pub(super) async fn access_request_cancel(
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
pub(super) async fn access_respond(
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
pub(super) async fn access_revoke(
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
pub(super) async fn access_ended(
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

/// 控制方浏览授权目录；path 为空时返回授权根目录
pub(super) async fn access_list(State(ctx): State<Ctx>, Query(query): Query<AccessQuery>) -> Response {
    let Some((peer_id, grant)) = grant_for_token(&ctx, &query.token) else {
        return (StatusCode::FORBIDDEN, t!("backend.server.authExpired")).into_response();
    };

    let entered = query.enter.unwrap_or(0) == 1 && query.silent.unwrap_or(0) != 1;
    if query.path.trim().is_empty() {
        if entered {
            record_shared_activity(
                &ctx.app,
                &ctx.state,
                &peer_id,
                &grant.peer_name,
                "browse",
                t!("backend.server.browseSharedDir"),
            );
        }
        let entries = grant
            .roots
            .iter()
            .filter_map(|root| access::root_entry(root))
            .collect();
        return Json(RemoteListing {
            path: String::new(),
            entries,
        })
        .into_response();
    }

    let Some(target) = access::canonical_inside(&grant.roots, &query.path) else {
        return (StatusCode::FORBIDDEN, t!("backend.server.outOfScope")).into_response();
    };
    if !target.is_dir() {
        return StatusCode::NOT_FOUND.into_response();
    }
    let display = access::display_path(&target);
    if entered {
        record_shared_activity(
            &ctx.app,
            &ctx.state,
            &peer_id,
            &grant.peer_name,
            "browse",
            t!("backend.server.browsePath", display = display),
        );
    }
    Json(RemoteListing {
        path: display,
        entries: access::list_dir(&target),
    })
    .into_response()
}

/// 共享下载任务守卫：客户端中断时清理任务并推送状态
struct SharedDownloadGuard {
    app: AppHandle,
    state: Arc<AppState>,
    task: Arc<SharedDownloadTask>,
    finished: bool,
}

impl SharedDownloadGuard {
    fn finish(&mut self) {
        self.finished = true;
    }
}

impl Drop for SharedDownloadGuard {
    fn drop(&mut self) {
        if self.finished {
            return;
        }
        self.state
            .shared_downloads
            .lock()
            .unwrap()
            .remove(&self.task.id);
        if self.task.is_canceled() {
            emit_shared_download(&self.app, &self.task, "canceled");
            return;
        }
        // 客户端收满 content-length 后会主动断开，流来不及被再次轮询到 EOF；
        // 以已发送字节数判定完成，避免正常下载被误报为中断。
        let total = self.task.total;
        if self.task.received() >= total {
            emit_shared_download(&self.app, &self.task, "done");
            record_shared_activity(
                &self.app,
                &self.state,
                &self.task.peer_id,
                &self.task.peer_name,
                "download-done",
                t!("backend.server.downloadCompletedNamed", name = self.task.file_name),
            );
        } else {
            emit_shared_download(&self.app, &self.task, "failed");
        }
    }
}

/// 控制方下载授权目录内的文件
pub(super) async fn access_download(
    State(ctx): State<Ctx>,
    Query(query): Query<AccessQuery>,
    headers: HeaderMap,
) -> Response {
    let Some((peer_id, grant)) = grant_for_token(&ctx, &query.token) else {
        return (StatusCode::FORBIDDEN, t!("backend.server.authExpired")).into_response();
    };
    let Some(target) = access::canonical_inside(&grant.roots, &query.path) else {
        return (StatusCode::FORBIDDEN, t!("backend.server.outOfScope")).into_response();
    };
    let Ok(meta) = tokio::fs::metadata(&target).await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !meta.is_file() {
        return StatusCode::NOT_FOUND.into_response();
    }
    let Ok(mut file) = tokio::fs::File::open(&target).await else {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    };

    let name = target
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| "file".to_string());
    let safe_name: String = name
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_' | ' ' | '(' | ')') {
                ch
            } else {
                '_'
            }
        })
        .collect();
    let size = meta.len();
    if query.preview.unwrap_or(0) == 1 {
        let content_type = media_content_type(&target);
        if let Some((start, end)) = parse_range(headers.get(RANGE), size) {
            if file.seek(std::io::SeekFrom::Start(start)).await.is_err() {
                return StatusCode::INTERNAL_SERVER_ERROR.into_response();
            }
            let length = end - start + 1;
            let stream = async_stream::stream! {
                let mut buffer = vec![0u8; 64 * 1024];
                let mut remaining = length;
                while remaining > 0 {
                    let limit = remaining.min(buffer.len() as u64) as usize;
                    match file.read(&mut buffer[..limit]).await {
                        Ok(0) => break,
                        Ok(read) => {
                            remaining -= read as u64;
                            yield Ok::<Bytes, std::io::Error>(Bytes::copy_from_slice(&buffer[..read]));
                        }
                        Err(err) => {
                            yield Err(err);
                            break;
                        }
                    }
                }
            };
            return Response::builder()
                .status(StatusCode::PARTIAL_CONTENT)
                .header(CONTENT_TYPE, content_type)
                .header(CONTENT_DISPOSITION, "inline")
                .header(CONTENT_LENGTH, length)
                .header(
                    "content-range",
                    format!("bytes {}-{}/{}", start, end, size),
                )
                .header("accept-ranges", "bytes")
                .body(Body::from_stream(stream))
                .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
        }
        let stream = async_stream::stream! {
            let mut buffer = vec![0u8; 64 * 1024];
            loop {
                match file.read(&mut buffer).await {
                    Ok(0) => break,
                    Ok(read) => {
                        yield Ok::<Bytes, std::io::Error>(Bytes::copy_from_slice(&buffer[..read]));
                    }
                    Err(err) => {
                        yield Err(err);
                        break;
                    }
                }
            }
        };
        return Response::builder()
            .header(CONTENT_TYPE, content_type)
            .header(CONTENT_DISPOSITION, "inline")
            .header(CONTENT_LENGTH, size)
            .header("accept-ranges", "bytes")
            .body(Body::from_stream(stream))
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
    }
    // 非队列下载（打开文件、拖出、二维码等）：不创建下载任务；
    // 仅当控制方明确为「打开」时记录操作轨迹
    if query.track.unwrap_or(0) != 1 {
        if query.open.unwrap_or(0) == 1 {
            record_shared_activity(
                &ctx.app,
                &ctx.state,
                &peer_id,
                &grant.peer_name,
                "open",
                t!("backend.server.openedNamed", name = name),
            );
        }
        let stream = async_stream::stream! {
            let mut buffer = vec![0u8; 64 * 1024];
            loop {
                match file.read(&mut buffer).await {
                    Ok(0) => break,
                    Ok(read) => {
                        yield Ok::<Bytes, std::io::Error>(Bytes::copy_from_slice(&buffer[..read]));
                    }
                    Err(err) => {
                        yield Err(err);
                        break;
                    }
                }
            }
        };
        return Response::builder()
            .header(CONTENT_TYPE, "application/octet-stream")
            .header(
                CONTENT_DISPOSITION,
                format!("attachment; filename=\"{safe_name}\""),
            )
            .header(CONTENT_LENGTH, size)
            .body(Body::from_stream(stream))
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
    }
    let task_id = if query.download_id.trim().is_empty() {
        uuid::Uuid::new_v4().to_string()
    } else {
        query.download_id.clone()
    };
    let task = Arc::new(SharedDownloadTask::new(
        task_id.clone(),
        peer_id.clone(),
        grant.peer_name.clone(),
        name.clone(),
        size,
    ));
    ctx.state
        .shared_downloads
        .lock()
        .unwrap()
        .insert(task_id.clone(), task.clone());
    emit_shared_download(&ctx.app, &task, "downloading");
    record_shared_activity(
        &ctx.app,
        &ctx.state,
        &peer_id,
        &grant.peer_name,
        "download",
        t!("backend.server.downloadedNamed", name = name),
    );

    let stream_ctx = ctx.clone();
    let mut guard = SharedDownloadGuard {
        app: stream_ctx.app.clone(),
        state: stream_ctx.state.clone(),
        task: task.clone(),
        finished: false,
    };
    let stream = async_stream::stream! {
        let mut buffer = vec![0u8; 64 * 1024];
        let mut last_emit = std::time::Instant::now();
        let mut paused_emitted = false;
        loop {
            if task.is_canceled() {
                guard.finish();
                guard.state.shared_downloads.lock().unwrap().remove(&task.id);
                emit_shared_download(&guard.app, &task, "canceled");
                record_shared_activity(
                    &guard.app,
                    &guard.state,
                    &peer_id,
                    &grant.peer_name,
                    "ended",
                    t!("backend.commands.downloadCancelledTrace", name = name),
                );
                break;
            }
            if task.is_paused() {
                if !paused_emitted {
                    emit_shared_download(&guard.app, &task, "paused");
                    paused_emitted = true;
                }
                tokio::time::sleep(std::time::Duration::from_millis(200)).await;
                continue;
            }
            paused_emitted = false;
            match file.read(&mut buffer).await {
                Ok(0) => {
                    guard.finish();
                    guard.state.shared_downloads.lock().unwrap().remove(&task.id);
                    emit_shared_download(&guard.app, &task, "done");
                    record_shared_activity(
                        &guard.app,
                        &guard.state,
                        &peer_id,
                        &grant.peer_name,
                        "download-done",
                        t!("backend.server.downloadCompletedNamed", name = name),
                    );
                    break;
                }
                Ok(read) => {
                    task.add_received(read as u64);
                    if last_emit.elapsed() >= std::time::Duration::from_millis(120) {
                        emit_shared_download(&guard.app, &task, "downloading");
                        last_emit = std::time::Instant::now();
                    }
                    yield Ok::<Bytes, std::io::Error>(Bytes::copy_from_slice(&buffer[..read]));
                }
                Err(err) => {
                    guard.finish();
                    guard.state.shared_downloads.lock().unwrap().remove(&task.id);
                    emit_shared_download(&guard.app, &task, "failed");
                    record_shared_activity(
                        &guard.app,
                        &guard.state,
                        &peer_id,
                        &grant.peer_name,
                        "download-done",
                        t!("backend.server.downloadInterruptedNamed", name = name),
                    );
                    yield Err(err);
                    break;
                }
            }
        }
    };

    Response::builder()
        .header(CONTENT_TYPE, "application/octet-stream")
        .header(
            CONTENT_DISPOSITION,
            format!("attachment; filename=\"{safe_name}\""),
        )
        .header("content-length", size)
        .body(Body::from_stream(stream))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

#[derive(Deserialize)]
pub(super) struct RemotePreviewQuery {
    peer: String,
    path: String,
}

/// 控制方本机预览代理：从对方拉取图片/视频并以 inline 方式返回，避免把 token 暴露给前端
pub(super) async fn remote_preview(
    State(ctx): State<Ctx>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Query(query): Query<RemotePreviewQuery>,
    headers: HeaderMap,
) -> Response {
    if !addr.ip().is_loopback() {
        return StatusCode::FORBIDDEN.into_response();
    }
    let session = ctx
        .state
        .access_sessions
        .lock()
        .unwrap()
        .get(&query.peer)
        .cloned();
    let Some(session) = session else {
        return StatusCode::FORBIDDEN.into_response();
    };
    let Ok(mut url) = reqwest::Url::parse(&format!(
        "http://{}:{}/api/access/download",
        session.peer_ip, session.peer_port
    )) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    url.query_pairs_mut()
        .append_pair("token", &session.token)
        .append_pair("path", &query.path)
        .append_pair("preview", "1");

    let mut request = ctx.state.client.get(url);
    if let Some(range) = headers.get(RANGE).and_then(|value| value.to_str().ok()) {
        request = request.header("range", range);
    }
    let response = match request.send().await {
        Ok(response) => response,
        Err(_) => return StatusCode::BAD_GATEWAY.into_response(),
    };
    if !response.status().is_success() {
        return StatusCode::NOT_FOUND.into_response();
    }

    let status = if response.status() == reqwest::StatusCode::PARTIAL_CONTENT {
        StatusCode::PARTIAL_CONTENT
    } else {
        StatusCode::OK
    };
    let mut builder = Response::builder()
        .status(status)
        .header(
            CONTENT_TYPE,
            media_content_type(std::path::Path::new(&query.path)),
        )
        .header(CONTENT_DISPOSITION, "inline")
        .header("accept-ranges", "bytes");
    if let Some(value) = response.headers().get(reqwest::header::CONTENT_LENGTH) {
        builder = builder.header(CONTENT_LENGTH, value);
    }
    if let Some(value) = response.headers().get("content-range") {
        builder = builder.header("content-range", value);
    }
    builder
        .body(Body::from_stream(response.bytes_stream()))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

/// 控制方会话统一结束：删本地会话、取消在途下载、通知前端，并尽力通知共享方回收授权。
/// 非用户主动断开的结束路径都必须走这里，否则共享方会留下永不失效的孤儿授权。
fn end_controller_session(ctx: &Ctx, peer_id: &str, session: &AccessSession, message: String) {
    ctx.state.access_sessions.lock().unwrap().remove(peer_id);
    for task in ctx.state.remote_downloads.lock().unwrap().values() {
        if task.peer_id == peer_id {
            task.cancel();
        }
    }
    let _ = ctx.app.emit(
        "access-state",
        AccessStateEvent {
            peer_id: peer_id.to_string(),
            peer_name: session.peer_name.clone(),
            status: "revoked".to_string(),
            roots: Vec::new(),
            message: Some(message),
        },
    );
    // 对方可能已不可达：撤销通知只做一次短超时尝试，不阻塞探测循环
    let payload = AccessRevokePayload {
        from: ctx.state.self_id.clone(),
        token: session.token.clone(),
    };
    let url = format!(
        "http://{}:{}/api/access/revoke",
        session.peer_ip, session.peer_port
    );
    let client = ctx.state.client.clone();
    tauri::async_runtime::spawn(async move {
        let _ = client
            .post(url)
            .json(&payload)
            .timeout(Duration::from_secs(3))
            .send()
            .await;
    });
}

/// 共享方看门狗：仅在控制方真正离线（连续多个周期都从局域网发现中消失，
/// 或长期不再携带 token 访问）时收回授权，短暂心跳丢失或网络波动不结束共享会话
pub(super) fn spawn_grant_watchdog(ctx: Ctx) {
    tokio::spawn(async move {
        /// 连续多少个检测周期不在发现列表才判定离线
        const OFFLINE_STRIKES: u32 = 3;
        /// 多久没有携带 token 的请求就判定控制方已静默退出
        const GRANT_IDLE_MS: i64 = 60_000;
        /// 心跳新鲜窗口：控制方每 4 秒心跳一次，窗口内到达过即视为在线
        const GRANT_HEARTBEAT_FRESH_MS: i64 = 15_000;
        let mut misses: HashMap<String, u32> = HashMap::new();
        loop {
            tokio::time::sleep(Duration::from_secs(3)).await;
            let online: Vec<String> = {
                ctx.state.peers.lock().unwrap().keys().cloned().collect()
            };
            let grants: Vec<(String, String, i64)> = {
                ctx.state.access_grants.lock().unwrap().iter().map(|(peer_id, grant)| {
                    (peer_id.clone(), grant.peer_name.clone(), grant.last_seen)
                }).collect()
            };
            let now = now_ms();
            let mut expired: Vec<(String, String)> = Vec::new();
            for (peer_id, peer_name, last_seen) in grants {
                // 控制方心跳会持续刷新 last_seen，长期静默说明会话已断开
                if now - last_seen > GRANT_IDLE_MS {
                    misses.remove(&peer_id);
                    expired.push((peer_id, peer_name));
                    continue;
                }
                // 带 token 的请求仍在到达就证明控制方在线：发现表只靠 UDP 广播维护，
                // 短暂丢包不能推翻心跳，否则会话会被误判离线而收回
                if now - last_seen <= GRANT_HEARTBEAT_FRESH_MS {
                    misses.remove(&peer_id);
                    continue;
                }
                if online.contains(&peer_id) {
                    misses.remove(&peer_id);
                    continue;
                }
                let strikes = misses.entry(peer_id.clone()).or_insert(0);
                *strikes += 1;
                if *strikes >= OFFLINE_STRIKES {
                    expired.push((peer_id, peer_name));
                }
            }
            // 只保留仍存在的授权对应的计数，避免残留
            let grant_ids: Vec<String> = {
                ctx.state.access_grants.lock().unwrap().keys().cloned().collect()
            };
            misses.retain(|peer_id, _| grant_ids.contains(peer_id));
            for (peer_id, peer_name) in expired {
                misses.remove(&peer_id);
                record_shared_activity(
                    &ctx.app,
                    &ctx.state,
                    &peer_id,
                    &peer_name,
                    "revoke",
                    t!("backend.server.peerOfflineSessionEnded"),
                );
                revoke_peer_access(&ctx.app, &ctx.state, &peer_id, &t!("backend.server.peerWentOffline"));
            }
        }
    });
}

/// 控制方后台心跳：会话存续期间持续通知共享方，进程掉线后共享方自动收回授权
fn spawn_session_keepalive(ctx: Ctx, peer_id: String) {
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(4)).await;
            // 等待重新授权期间也要持续心跳：旧 token 仍然有效，
            // 长时间不发心跳会让共享方按空闲规则收回授权
            let session = ctx
                .state
                .access_sessions
                .lock()
                .unwrap()
                .get(&peer_id)
                .cloned();
            let Some(session) = session else {
                break;
            };
            let url = format!(
                "http://{}:{}/api/access/list",
                session.peer_ip, session.peer_port
            );
            let request = ctx
                .state
                .client
                .get(url.clone())
                .query(&[
                    ("token", session.token.as_str()),
                    ("path", ""),
                    ("silent", "1"),
                ])
                .timeout(Duration::from_secs(5))
                .send()
                .await;
            match request {
                Ok(response) if response.status().as_u16() == 403 => {
                    // 首次 403 不立即收权：短暂等待后复查一次，确认授权确实被撤销，
                    // 避免瞬时抖动导致会话被误判
                    tokio::time::sleep(Duration::from_secs(3)).await;
                    // 等待期间会话可能已被重新授权换发新 token，换成最新会话再复查，
                    // 否则旧 token 的 403 会把等待重新授权的会话提前结束
                    let latest = ctx
                        .state
                        .access_sessions
                        .lock()
                        .unwrap()
                        .get(&peer_id)
                        .cloned();
                    let Some(latest) = latest else {
                        break;
                    };
                    if latest.token != session.token {
                        continue;
                    }
                    let confirm = ctx
                        .state
                        .client
                        .get(format!(
                            "http://{}:{}/api/access/list",
                            latest.peer_ip, latest.peer_port
                        ))
                        .query(&[
                            ("token", latest.token.as_str()),
                            ("path", ""),
                            ("silent", "1"),
                        ])
                        .timeout(Duration::from_secs(5))
                        .send()
                        .await;
                    if !matches!(confirm, Ok(resp) if resp.status().as_u16() == 403) {
                        continue;
                    }
                    end_controller_session(
                        &ctx,
                        &peer_id,
                        &latest,
                        t!("backend.server.peerRevokedAccess"),
                    );
                    break;
                }
                Ok(_) => {}
                Err(_) => {
                    // 单次探测失败可能只是对端繁忙：再等一个周期复查，
                    // 两次都失败且对端已从发现列表消失才结束会话
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    let retry = ctx
                        .state
                        .client
                        .get(format!(
                            "http://{}:{}/api/access/list",
                            session.peer_ip, session.peer_port
                        ))
                        .query(&[
                            ("token", session.token.as_str()),
                            ("path", ""),
                            ("silent", "1"),
                        ])
                        .timeout(Duration::from_secs(5))
                        .send()
                        .await;
                    if retry.is_ok() {
                        continue;
                    }
                    let online = ctx.state.peers.lock().unwrap().contains_key(&peer_id);
                    if !online {
                        end_controller_session(
                            &ctx,
                            &peer_id,
                            &session,
                            t!("backend.server.peerWentOffline"),
                        );
                        break;
                    }
                }
            }
        }
    });
}

/// 双方互相通知取消下载：token 可匹配共享授权或控制方会话
pub(super) async fn access_download_cancel(
    State(ctx): State<Ctx>,
    Json(payload): Json<AccessDownloadCancelPayload>,
) -> Json<Value> {
    if payload.download_id.trim().is_empty() {
        return Json(json!({ "ok": false }));
    }
    if grant_for_token(&ctx, &payload.token).is_some() {
        if let Some(task) = ctx
            .state
            .shared_downloads
            .lock()
            .unwrap()
            .get(&payload.download_id)
            .cloned()
        {
            task.cancel();
        }
    }
    let session_matches = ctx
        .state
        .access_sessions
        .lock()
        .unwrap()
        .values()
        .any(|session| session.token == payload.token);
    if session_matches {
        if let Some(task) = ctx
            .state
            .remote_downloads
            .lock()
            .unwrap()
            .get(&payload.download_id)
            .cloned()
        {
            task.cancel();
        }
    }
    Json(json!({ "ok": true }))
}
