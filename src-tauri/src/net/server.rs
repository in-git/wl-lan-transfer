use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use axum::body::{Body, Bytes};
use axum::extract::{ConnectInfo, DefaultBodyLimit, Path, Query, Request, State};
use axum::http::header::{CONTENT_DISPOSITION, CONTENT_LENGTH, CONTENT_TYPE, RANGE};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use base64::Engine;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};
use tower_http::cors::{Any, CorsLayer};

use crate::net::access::{
    self, AccessDownloadCancelPayload, AccessEndedPayload, AccessRequestEvent,
    AccessRequestPayload, AccessRespondPayload, AccessRevokePayload, AccessSession,
    AccessSharedEvent, AccessStateEvent, IncomingAccessRequest, RemoteListing,
    SharedActivityEvent, SharedDownloadEvent,
};
use crate::net::discovery;
use crate::core::model::{
    ChatMessage, IncomingText, MessageAction, Peer, SelfInfo, SendRequest, TransferEvent,
    TrustCancelPayload, TrustRequestEvent, TrustRequestPayload, TrustRespondPayload,
    TrustResultEvent, TrustRevokePayload, TrustRevokedEvent, UploadCheckRequest, UploadMeta,
    APP_TAG,
};
use crate::net::sender;
use crate::core::state::{AppState, SharedDownloadTask};
use crate::t;
use crate::core::trust::IncomingTrustRequest;
use crate::common::util::{app_version, notify_incoming, now_ms, sanitize_file_name, self_info, unique_path};

#[derive(Clone)]
struct Ctx {
    app: AppHandle,
    state: Arc<AppState>,
    uploads: Arc<tokio::sync::Mutex<HashMap<String, UploadSession>>>,
}

/// 分片上传会话；内存状态会同步写到 sidecar，应用重启后可续传
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UploadSession {
    temp_path: PathBuf,
    final_path: PathBuf,
    size: u64,
    received: u64,
    expected_index: u32,
    message: ChatMessage,
    /// 安卓端不调用 /complete，收满后自动落盘
    auto_complete: bool,
    #[serde(default)]
    last_chunk_ts: i64,
    #[serde(default)]
    interrupted: bool,
}

fn upload_meta_path(ctx: &Ctx, id: &str) -> PathBuf {
    ctx.state
        .data_dir
        .join("uploads")
        .join(format!("{}.json", sanitize_file_id(id)))
}

fn sanitize_file_id(id: &str) -> String {
    id.chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
                ch
            } else {
                '_'
            }
        })
        .collect()
}

fn media_content_type(path: &std::path::Path) -> &'static str {
    let ext = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        "heic" => "image/heic",
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "avi" => "video/x-msvideo",
        _ => "application/octet-stream",
    }
}

fn parse_range(value: Option<&HeaderValue>, size: u64) -> Option<(u64, u64)> {
    if size == 0 {
        return None;
    }
    let raw = value?.to_str().ok()?;
    let raw = raw.strip_prefix("bytes=")?;
    let (start, end) = raw.split_once('-')?;
    if start.is_empty() {
        let suffix: u64 = end.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        return Some((size.saturating_sub(suffix), size - 1));
    }
    let start: u64 = start.parse().ok()?;
    if start >= size {
        return None;
    }
    let end = if end.is_empty() {
        size - 1
    } else {
        end.parse::<u64>().ok()?.min(size - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

async fn save_upload_meta(ctx: &Ctx, id: &str, session: &UploadSession) {
    let path = upload_meta_path(ctx, id);
    if let Some(parent) = path.parent() {
        let _ = tokio::fs::create_dir_all(parent).await;
    }
    if let Ok(raw) = serde_json::to_vec_pretty(session) {
        let _ = tokio::fs::write(path, raw).await;
    }
}

async fn remove_upload_meta(ctx: &Ctx, id: &str) {
    let _ = tokio::fs::remove_file(upload_meta_path(ctx, id)).await;
}

async fn restore_uploads(ctx: &Ctx) {
    let dir = ctx.state.data_dir.join("uploads");
    let Ok(mut entries) = tokio::fs::read_dir(dir).await else {
        return;
    };
    let mut uploads = ctx.uploads.lock().await;
    while let Ok(Some(entry)) = entries.next_entry().await {
        let path = entry.path();
        if path.extension().and_then(|value| value.to_str()) != Some("json") {
            continue;
        }
        let Ok(raw) = tokio::fs::read_to_string(&path).await else {
            continue;
        };
        let Ok(mut session) = serde_json::from_str::<UploadSession>(&raw) else {
            continue;
        };
        if !session.temp_path.exists() || session.received >= session.size {
            let _ = tokio::fs::remove_file(&path).await;
            continue;
        }
        session.interrupted = true;
        session.message.status = "paused".to_string();
        session.message.error_message = Some(t!("common.transferInterrupted"));
        let stored = ctx.state.history.upsert(session.message.clone());
        session.message = stored.clone();
        let _ = ctx.app.emit("chat-message", &stored);
        let _ = ctx.app.emit(
            "transfer",
            TransferEvent {
                id: stored.id.clone(),
                peer_id: stored.peer_id.clone(),
                direction: "in".to_string(),
                file_name: stored.file_name.clone().unwrap_or_default(),
                size: session.size,
                transferred: session.received,
                status: "paused".to_string(),
            },
        );
        uploads.insert(session.message.id.clone(), session);
    }
}

fn spawn_upload_watchdog(ctx: Ctx) {
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(std::time::Duration::from_secs(5));
        loop {
            ticker.tick().await;
            let now = now_ms();
            let mut interrupted = Vec::new();
            {
                let mut uploads = ctx.uploads.lock().await;
                for (id, session) in uploads.iter_mut() {
                    if session.interrupted || session.received >= session.size {
                        continue;
                    }
                    if now - session.last_chunk_ts > 15_000 {
                        session.interrupted = true;
                        session.message.status = "paused".to_string();
                        session.message.error_message = Some(t!("common.transferInterrupted"));
                        interrupted.push((id.clone(), session.clone()));
                    }
                }
            }
            for (id, session) in interrupted {
                let stored = ctx.state.history.upsert(session.message.clone());
                let _ = ctx.app.emit("chat-message", &stored);
                let _ = ctx.app.emit(
                    "transfer",
                    TransferEvent {
                        id: stored.id.clone(),
                        peer_id: stored.peer_id.clone(),
                        direction: "in".to_string(),
                        file_name: stored.file_name.clone().unwrap_or_default(),
                        size: session.size,
                        transferred: session.received,
                        status: "paused".to_string(),
                    },
                );
                let _ = ctx.app.emit("notice", t!("common.transferInterrupted"));
                save_upload_meta(&ctx, &id, &session).await;
            }
        }
    });
}

/// 启动内置 HTTP 服务（文件传输 + 对外接口），返回实际监听端口
pub async fn start(app: AppHandle, state: Arc<AppState>) -> Result<u16, String> {
    let mut bound = None;
    for port in crate::core::model::HTTP_PORT_BASE..(crate::core::model::HTTP_PORT_BASE + 30) {
        if let Ok(listener) = tokio::net::TcpListener::bind(("0.0.0.0", port)).await {
            bound = Some((listener, port));
            break;
        }
    }
    let Some((listener, port)) = bound else {
        return Err(t!("backend.server.noHttpPort"));
    };

    state.http_port.store(port, Ordering::SeqCst);

    let uploads = Arc::new(tokio::sync::Mutex::new(HashMap::new()));
    let ctx = Ctx {
        app,
        state,
        uploads,
    };
    restore_uploads(&ctx).await;
    spawn_upload_watchdog(ctx.clone());
    spawn_grant_watchdog(ctx.clone());
    let router = build_router(ctx);
    tokio::spawn(async move {
        if let Err(err) = axum::serve(
            listener,
            router.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await
        {
            eprintln!("[lanlink] HTTP 服务异常: {err}");
        }
    });

    Ok(port)
}

fn build_router(ctx: Ctx) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    Router::new()
        .route("/", get(index))
        .route("/api/health", get(health))
        .route("/api/info", get(info))
        .route("/api/devices", get(devices))
        .route("/api/send/text", post(api_send_text))
        .route("/api/send/file", post(api_send_file))
        .route("/api/message", post(receive_text))
        .route("/api/message/remove", post(remove_message))
        .route("/api/upload", post(receive_file))
        .route("/api/upload/check", post(upload_check))
        .route("/api/upload/init", post(upload_init))
        .route("/api/upload/chunk", post(upload_chunk))
        .route("/api/upload/complete", post(upload_complete))
        .route("/api/upload/abort", post(upload_abort))
        .route("/api/upload/cancel", post(cancel_upload))
        .route("/api/trust/request", post(trust_request))
        .route("/api/trust/respond", post(trust_respond))
        .route("/api/trust/cancel", post(trust_cancel))
        .route("/api/trust/revoke", post(trust_revoke))
        .route("/api/access/request", post(access_request))
        .route("/api/access/respond", post(access_respond))
        .route("/api/access/revoke", post(access_revoke))
        .route("/api/access/ended", post(access_ended))
        .route("/api/access/list", get(access_list))
        .route("/api/access/download", get(access_download))
        .route("/api/remote-preview", get(remote_preview))
        .route("/api/access/download/cancel", post(access_download_cancel))
        .route("/api/share/{name}", get(shared_file))
        .layer(DefaultBodyLimit::max(64 * 1024 * 1024))
        .layer(cors)
        .with_state(ctx)
}

/// 手机扫码后可下载已分享的文件
/// 先从 data_dir/share/ 找，找不到再 fallback 到 exe 所在目录（用于自更新场景）
async fn shared_file(State(ctx): State<Ctx>, Path(name): Path<String>) -> Response {
    if name.is_empty() || name.contains('/') || name.contains('\\') || name == "." || name == ".." {
        return StatusCode::BAD_REQUEST.into_response();
    }

    let mut candidates = vec![ctx.state.data_dir.join("share").join(&name)];

    // fallback：exe 所在目录（pc-update.json + 更新包 exe 经常放在这里）
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(&name));
        }
    }

    for path in candidates {
        if let Ok(bytes) = tokio::fs::read(&path).await {
            let safe_name: String = name
                .chars()
                .map(|ch| {
                    if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_') {
                        ch
                    } else {
                        '_'
                    }
                })
                .collect();
            // pc-update.json 返回正确的 MIME type，方便调试
            let mime = if name.ends_with(".json") {
                "application/json"
            } else {
                "application/octet-stream"
            };
            return Response::builder()
                .header(CONTENT_TYPE, mime)
                .header(CONTENT_DISPOSITION, format!("attachment; filename=\"{safe_name}\""))
                .body(Body::from(bytes))
                .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
        }
    }

    StatusCode::NOT_FOUND.into_response()
}

async fn index(State(ctx): State<Ctx>) -> Json<Value> {
    let info = self_info(&ctx.state);
    Json(json!({
        "app": APP_TAG,
        "name": t!("app.name"),
        "version": app_version(),
        "nickname": info.nickname,
        "id": info.id,
        "httpPort": info.http_port,
        "api": {
            "info": "GET /api/info",
            "devices": "GET /api/devices",
            "health": "GET /api/health",
            "sendText": "POST /api/send/text  body: { to, text }",
            "sendFile": "POST /api/send/file  body: { to, path }"
        }
    }))
}

async fn health() -> Json<Value> {
    Json(json!({ "ok": true }))
}

async fn info(State(ctx): State<Ctx>) -> Json<SelfInfo> {
    Json(self_info(&ctx.state))
}

async fn devices(State(ctx): State<Ctx>) -> Json<Value> {
    let mut list: Vec<Peer> = ctx.state.peers.lock().unwrap().values().cloned().collect();
    list.sort_by(|a, b| a.nickname.cmp(&b.nickname));
    Json(json!(list))
}

async fn api_send_text(
    State(ctx): State<Ctx>,
    Json(req): Json<SendRequest>,
) -> Result<Json<Value>, (StatusCode, String)> {
    let peer = resolve_peer(&ctx.state, &req.to)
        .ok_or_else(|| (StatusCode::NOT_FOUND, t!("backend.server.peerNotFound", peer = req.to)))?;
    let text = req.text.unwrap_or_default();
    if text.trim().is_empty() {
        return Err((StatusCode::BAD_REQUEST, t!("backend.server.textRequired")));
    }
    let message = sender::send_text(&ctx.app, &ctx.state, &peer, text, false)
        .await
        .map_err(|err| (StatusCode::BAD_GATEWAY, err))?;
    Ok(Json(
        serde_json::to_value(message).unwrap_or(Value::Null),
    ))
}

async fn api_send_file(
    State(ctx): State<Ctx>,
    Json(req): Json<SendRequest>,
) -> Result<Json<Value>, (StatusCode, String)> {
    let peer = resolve_peer(&ctx.state, &req.to)
        .ok_or_else(|| (StatusCode::NOT_FOUND, t!("backend.server.peerNotFound", peer = req.to)))?;
    let path = req
        .path
        .ok_or_else(|| (StatusCode::BAD_REQUEST, t!("backend.server.pathRequired")))?;
    let message = sender::start_send_file(&ctx.app, &ctx.state, &peer, std::path::PathBuf::from(path))
        .map_err(|err| (StatusCode::BAD_REQUEST, err))?;
    Ok(Json(
        serde_json::to_value(message).unwrap_or(Value::Null),
    ))
}

/// 接收来自其他设备的文本消息
async fn receive_text(State(ctx): State<Ctx>, Json(payload): Json<IncomingText>) -> Json<Value> {
    ensure_peer(&ctx, &payload.from, &payload.from_name, &payload.from_ip);

    let ts = now_ms();
    let sender_ts = if payload.ts > 0 { payload.ts } else { ts };
    let message = ChatMessage {
        id: if payload.id.is_empty() {
            uuid::Uuid::new_v4().to_string()
        } else {
            payload.id
        },
        peer_id: payload.from,
        peer_name: payload.from_name,
        direction: "in".to_string(),
        kind: "text".to_string(),
        text: Some(payload.text),
        file_name: None,
        file_size: None,
        file_path: None,
        status: "done".to_string(),
        ts,
        seq: 0,
        sender_ts,
        error_message: None,
        favorited: false,
        rich: payload.rich,
    };

    let stored = ctx.state.history.upsert(message.clone());
    let _ = ctx.app.emit("chat-message", &stored);
    notify_incoming(&ctx.app);
    Json(json!({ "ok": true }))
}

/// 收到绝对信任配对请求：暂存并交给本机用户输入验证码
async fn trust_request(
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
async fn trust_respond(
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
async fn trust_cancel(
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
async fn trust_revoke(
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
struct AccessQuery {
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
}

fn grant_for_token(ctx: &Ctx, token: &str) -> Option<(String, access::AccessGrant)> {
    if token.trim().is_empty() {
        return None;
    }
    ctx.state
        .access_grants
        .lock()
        .unwrap()
        .iter()
        .find(|(_, grant)| grant.token == token)
        .map(|(peer_id, grant)| (peer_id.clone(), grant.clone()))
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
async fn access_request(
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

/// 共享方返回授权结果：记录 token 与目录范围，通知控制方
async fn access_respond(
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
async fn access_revoke(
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
async fn access_ended(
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
async fn access_list(State(ctx): State<Ctx>, Query(query): Query<AccessQuery>) -> Response {
    let Some((peer_id, grant)) = grant_for_token(&ctx, &query.token) else {
        return (StatusCode::FORBIDDEN, t!("backend.server.authExpired")).into_response();
    };

    if query.path.trim().is_empty() {
        if query.silent.unwrap_or(0) != 1 {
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
    record_shared_activity(
        &ctx.app,
        &ctx.state,
        &peer_id,
        &grant.peer_name,
        "browse",
        t!("backend.server.browsePath", display = display),
    );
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
async fn access_download(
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
struct RemotePreviewQuery {
    peer: String,
    path: String,
}

/// 控制方本机预览代理：从对方拉取图片/视频并以 inline 方式返回，避免把 token 暴露给前端
async fn remote_preview(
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

/// 共享方看门狗：仅在控制方真正离线（已从局域网发现中消失）时收回授权，
/// 短暂心跳丢失或网络波动不结束共享会话
fn spawn_grant_watchdog(ctx: Ctx) {
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(3)).await;
            let online: Vec<String> = {
                ctx.state.peers.lock().unwrap().keys().cloned().collect()
            };
            let expired: Vec<(String, String)> = {
                let grants = ctx.state.access_grants.lock().unwrap();
                grants
                    .iter()
                    .filter(|(peer_id, _)| !online.contains(*peer_id))
                    .map(|(peer_id, grant)| (peer_id.clone(), grant.peer_name.clone()))
                    .collect()
            };
            for (peer_id, peer_name) in expired {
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
                .get(url)
                .query(&[
                    ("token", session.token.as_str()),
                    ("path", ""),
                    ("silent", "1"),
                ])
                .timeout(Duration::from_secs(5))
                .send()
                .await;
            match request {
                Ok(response) => {
                    if response.status().as_u16() == 403 {
                        ctx.state.access_sessions.lock().unwrap().remove(&peer_id);
                        let _ = ctx.app.emit(
                            "access-state",
                            AccessStateEvent {
                                peer_id: peer_id.clone(),
                                peer_name: session.peer_name.clone(),
                                status: "revoked".to_string(),
                                roots: Vec::new(),
                                message: Some(t!("backend.server.peerRevokedAccess")),
                            },
                        );
                        break;
                    }
                }
                Err(_) => {
                    // 请求失败且对方已从局域网发现中消失时，判定共享方掉线并结束会话
                    let online = ctx.state.peers.lock().unwrap().contains_key(&peer_id);
                    if !online {
                        ctx.state.access_sessions.lock().unwrap().remove(&peer_id);
                        let _ = ctx.app.emit(
                            "access-state",
                            AccessStateEvent {
                                peer_id: peer_id.clone(),
                                peer_name: session.peer_name.clone(),
                                status: "revoked".to_string(),
                                roots: Vec::new(),
                                message: Some(t!("backend.server.peerWentOffline")),
                            },
                        );
                        break;
                    }
                }
            }
        }
    });
}

/// 双方互相通知取消下载：token 可匹配共享授权或控制方会话
async fn access_download_cancel(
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

/// 收到对方撤回/删除的消息后，同步删除本地记录
async fn remove_message(
    State(ctx): State<Ctx>,
    Json(payload): Json<MessageAction>,
) -> Json<Value> {
    ensure_peer(&ctx, &payload.from, &payload.from_name, &payload.from_ip);
    ctx.state.history.remove(&payload.id);
    let _ = ctx.app.emit("message-removed", &payload.id);
    Json(json!({ "ok": true }))
}

/// 接收来自其他设备的文件流
async fn receive_file(
    State(ctx): State<Ctx>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    req: Request,
) -> Response {
    let meta = parse_meta(req.headers(), &addr.ip().to_string());
    ensure_peer(&ctx, &meta.from, &meta.from_name, &meta.from_ip);

    let file_name = meta.file_name.clone();
    let target = unique_path(ctx.state.download_dir.read().unwrap().as_path(), &file_name);
    let ts = now_ms();
    let sender_ts = if meta.ts > 0 { meta.ts } else { ts };

    let mut message = ChatMessage {
        id: if meta.id.is_empty() {
            uuid::Uuid::new_v4().to_string()
        } else {
            meta.id.clone()
        },
        peer_id: meta.from.clone(),
        peer_name: meta.from_name.clone(),
        direction: "in".to_string(),
        kind: "file".to_string(),
        text: None,
        file_name: Some(file_name.clone()),
        file_size: Some(meta.size),
        file_path: None,
        status: "receiving".to_string(),
        ts,
        seq: 0,
        sender_ts,
        error_message: None,
        favorited: false,
        rich: false,
    };

    let stored = ctx.state.history.upsert(message.clone());
    let _ = ctx.app.emit("chat-message", &stored);
    notify_incoming(&ctx.app);
    let _ = ctx.app.emit(
        "transfer",
        TransferEvent {
            id: message.id.clone(),
            peer_id: message.peer_id.clone(),
            direction: "in".to_string(),
            file_name: file_name.clone(),
            size: meta.size,
            transferred: 0,
            status: "receiving".to_string(),
        },
    );

    let body = req.into_body();
    let mut stream = body.into_data_stream();
    let mut written: u64 = 0;
    let mut last_emit: u64 = 0;

    let result: Result<(), String> = async {
        let mut file = tokio::fs::File::create(&target)
            .await
            .map_err(|err| t!("backend.server.createFileFailed", err = err))?;
        while let Some(chunk) = stream.next().await {
            let bytes = chunk.map_err(|err| t!("backend.server.receiveDataFailed", err = err))?;
            file.write_all(&bytes)
                .await
                .map_err(|err| t!("backend.server.writeFileFailed", err = err))?;
            written += bytes.len() as u64;
            if written - last_emit >= 1024 * 1024 || (meta.size > 0 && written >= meta.size) {
                last_emit = written;
                let _ = ctx.app.emit(
                    "transfer",
                    TransferEvent {
                        id: message.id.clone(),
                        peer_id: message.peer_id.clone(),
                        direction: "in".to_string(),
                        file_name: file_name.clone(),
                        size: meta.size.max(written),
                        transferred: written,
                        status: "receiving".to_string(),
                    },
                );
            }
        }
        file.flush()
            .await
            .map_err(|err| t!("backend.server.writeFileFailed", err = err))?;
        Ok(())
    }
    .await;

        if let Err(err) = result {
            // 传输中断时保留已写字节，消息置为暂停并提示，绝不把进度清零。
            message.status = "paused".to_string();
            message.error_message = Some(t!("common.transferInterrupted"));
            message.file_size = Some(written.max(message.file_size.unwrap_or_default()));
            let stored = ctx.state.history.upsert(message.clone());
            let _ = ctx.app.emit("chat-message", &stored);
            let _ = ctx.app.emit(
                "transfer",
                TransferEvent {
                    id: message.id.clone(),
                    peer_id: message.peer_id.clone(),
                    direction: "in".to_string(),
                    file_name: file_name.clone(),
                    size: meta.size.max(written),
                    transferred: written,
                    status: "paused".to_string(),
                },
            );
            let _ = ctx.app.emit("notice", t!("common.transferInterrupted"));
            eprintln!("[lanlink] 接收中断，已保留进度：{err}");
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "ok": false, "error": err })),
            )
                .into_response();
        }

    message.status = "done".to_string();
    message.file_path = Some(target.to_string_lossy().to_string());
    message.file_size = Some(written);
    let stored = ctx.state.history.upsert(message.clone());
    let _ = ctx.app.emit("chat-message", &stored);
    let _ = ctx.app.emit(
        "transfer",
        TransferEvent {
            id: message.id.clone(),
            peer_id: message.peer_id.clone(),
            direction: "in".to_string(),
            file_name: file_name.clone(),
            size: written.max(meta.size),
            transferred: written,
            status: "done".to_string(),
        },
    );
    let _ = ctx.app.emit(
        "notice",
        t!(
            "backend.server.fileReceivedFrom",
            name = message.peer_name,
            file = file_name
        ),
    );

    (
        StatusCode::OK,
        Json(json!({ "ok": true, "path": target.to_string_lossy() })),
    )
        .into_response()
}

/// 创建分片上传会话；安卓端不调用 /init，收到首片时按明文头自动创建
async fn begin_upload(
    ctx: &Ctx,
    meta: &UploadMeta,
    auto_complete: bool,
) -> Result<String, (StatusCode, String)> {
    if meta.size == 0 {
        return Err((StatusCode::BAD_REQUEST, t!("backend.server.invalidFileSize")));
    }
    ensure_peer(ctx, &meta.from, &meta.from_name, &meta.from_ip);

    let file_name = if meta.file_name.trim().is_empty() {
        t!("common.unnamedFile")
    } else {
        meta.file_name.clone()
    };
    let id = if meta.id.is_empty() {
        uuid::Uuid::new_v4().to_string()
    } else {
        meta.id.clone()
    };

    if let Some(existing) = ctx.uploads.lock().await.get(&id).cloned() {
        if existing.temp_path.exists() && existing.received < existing.size {
            truncate_temp(&existing.temp_path, existing.received).await;
            return Ok(id);
        }
    }
    if let Ok(raw) = tokio::fs::read_to_string(upload_meta_path(ctx, &id)).await {
        if let Ok(session) = serde_json::from_str::<UploadSession>(&raw) {
            if session.temp_path.exists() && session.received < session.size {
                let mut session = session;
                truncate_temp(&session.temp_path, session.received).await;
                session.message.status = "paused".to_string();
                session.message.error_message = Some(t!("common.transferInterrupted"));
                session.interrupted = true;
                let stored = ctx.state.history.upsert(session.message.clone());
                session.message = stored;
                ctx.uploads.lock().await.insert(id.clone(), session);
                return Ok(id);
            }
        }
    }

    let final_path = unique_path(ctx.state.download_dir.read().unwrap().as_path(), &file_name);
    let temp_path = part_path(&final_path);
    tokio::fs::File::create(&temp_path)
        .await
        .map_err(|err| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                t!("backend.server.createTempFileFailed", err = err),
            )
        })?;
    let ts = now_ms();
    let sender_ts = if meta.ts > 0 { meta.ts } else { ts };
    let message = ChatMessage {
        id: id.clone(),
        peer_id: meta.from.clone(),
        peer_name: meta.from_name.clone(),
        direction: "in".to_string(),
        kind: "file".to_string(),
        text: None,
        file_name: Some(file_name.clone()),
        file_size: Some(meta.size),
        file_path: None,
        status: "receiving".to_string(),
        ts,
        seq: 0,
        sender_ts,
        error_message: None,
        favorited: false,
        rich: false,
    };

    let stored = ctx.state.history.upsert(message.clone());
    let _ = ctx.app.emit("chat-message", &stored);
    notify_incoming(&ctx.app);
    let _ = ctx.app.emit(
        "transfer",
        TransferEvent {
            id: message.id.clone(),
            peer_id: message.peer_id.clone(),
            direction: "in".to_string(),
            file_name: file_name.clone(),
            size: meta.size,
            transferred: 0,
            status: "receiving".to_string(),
        },
    );

    let session = UploadSession {
        temp_path,
        final_path,
        size: meta.size,
        received: 0,
        expected_index: 0,
        message,
        auto_complete,
        last_chunk_ts: now_ms(),
        interrupted: false,
    };
    {
        let mut uploads = ctx.uploads.lock().await;
        if let Some(old) = uploads.remove(&id) {
            let _ = tokio::fs::remove_file(&old.temp_path).await;
        }
        uploads.insert(id.clone(), session.clone());
    }
    save_upload_meta(ctx, &id, &session).await;

    Ok(id)
}

/// 发送前检测：接收目录是否已存在同名文件
async fn upload_check(
    State(ctx): State<Ctx>,
    Json(payload): Json<UploadCheckRequest>,
) -> Json<Value> {
    let name = payload.file_name.trim();
    let exists = if name.is_empty() {
        false
    } else {
        let dir = ctx.state.download_dir.read().unwrap().clone();
        dir.join(sanitize_file_name(name)).exists()
    };
    Json(json!({ "ok": true, "exists": exists }))
}

/// 大文件分片上传：初始化会话（PC 端协议）
async fn upload_init(
    State(ctx): State<Ctx>,
    Json(meta): Json<UploadMeta>,
) -> Result<Json<Value>, (StatusCode, String)> {
    let id = begin_upload(&ctx, &meta, false).await?;
    let (received, expected_index) = {
        let uploads = ctx.uploads.lock().await;
        match uploads.get(&id) {
            Some(session) => (session.received, session.expected_index),
            None => (0, 0),
        }
    };
    Ok(Json(json!({
        "ok": true,
        "uploadId": id,
        "received": received,
        "expectedIndex": expected_index,
    })))
}

/// 大文件分片上传：接收单个分片
async fn upload_chunk(
    State(ctx): State<Ctx>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Json<Value>, (StatusCode, String)> {
    let id = header_str(&headers, "x-lan-upload-id")
        .or_else(|| header_str(&headers, "x-file-id"))
        .ok_or((StatusCode::BAD_REQUEST, t!("backend.server.missingUploadId")))?
        .to_string();
    let index: u32 = header_str(&headers, "x-lan-chunk-index")
        .or_else(|| header_str(&headers, "x-chunk-index"))
        .and_then(|value| value.parse().ok())
        .unwrap_or(0);
    if body.is_empty() {
        return Err((StatusCode::BAD_REQUEST, t!("backend.server.chunkEmpty")));
    }
    if ctx.state.is_upload_cancelled(&id) {
        return Err((StatusCode::CONFLICT, t!("common.receiverCancelled")));
    }

    let mut uploads = ctx.uploads.lock().await;
    if !uploads.contains_key(&id) {
        // 安卓端直接发送分片，不调用 /init；按明文头补建会话。
        let meta = parse_meta(&headers, &addr.ip().to_string());
        drop(uploads);
        begin_upload(&ctx, &meta, true).await?;
        uploads = ctx.uploads.lock().await;
    }
    let session = uploads
        .get_mut(&id)
        .ok_or((StatusCode::NOT_FOUND, t!("backend.server.uploadSessionMissing")))?;

    if index < session.expected_index {
        let transferred = session.received;
        let size = session.size;
        return Ok(Json(json!({
            "ok": true,
            "duplicate": true,
            "received": transferred,
            "size": size,
        })));
    }
    if index > session.expected_index {
        return Err((
            StatusCode::CONFLICT,
            t!(
                "backend.server.chunkOrderError",
                expected = session.expected_index,
                actual = index
            ),
        ));
    }
    if session.received + body.len() as u64 > session.size {
        return Err((StatusCode::BAD_REQUEST, t!("backend.server.chunkExceedsFile")));
    }

    let mut file = tokio::fs::OpenOptions::new()
        .append(true)
        .open(&session.temp_path)
        .await
        .map_err(|err| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                t!("backend.server.writeTempFileFailed", err = err),
            )
        })?;
    file.write_all(&body).await.map_err(|err| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            t!("backend.server.writeTempFileFailed", err = err),
        )
    })?;
    file.flush().await.map_err(|err| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            t!("backend.server.writeTempFileFailed", err = err),
        )
    })?;

    session.received += body.len() as u64;
    session.expected_index += 1;
    session.last_chunk_ts = now_ms();
    if session.interrupted {
        session.interrupted = false;
        session.message.status = "receiving".to_string();
        session.message.error_message = None;
        let resumed = ctx.state.history.upsert(session.message.clone());
        session.message = resumed.clone();
        let _ = ctx.app.emit("chat-message", &resumed);
    }
    let transferred = session.received;
    let size = session.size;
    let message = session.message.clone();
    let auto_complete = session.auto_complete;
    let session_for_meta = session.clone();
    drop(uploads);
    save_upload_meta(&ctx, &id, &session_for_meta).await;

    let _ = ctx.app.emit(
        "transfer",
        TransferEvent {
            id: message.id,
            peer_id: message.peer_id,
            direction: "in".to_string(),
            file_name: message.file_name.unwrap_or_default(),
            size,
            transferred,
            status: "receiving".to_string(),
        },
    );

    if auto_complete && transferred >= size {
        finalize_upload(&ctx, &id).await?;
    }

    Ok(Json(json!({ "ok": true, "received": transferred, "size": size })))
}

/// 分片会话落盘为正式文件并完成历史记录
async fn finalize_upload(ctx: &Ctx, id: &str) -> Result<String, (StatusCode, String)> {
    let session = ctx
        .uploads
        .lock()
        .await
        .get(id)
        .cloned()
        .ok_or((StatusCode::NOT_FOUND, t!("backend.server.uploadSessionMissing")))?;
    // 未收满的会话不允许落盘，避免把截断文件标记为完成
    if session.received < session.size {
        return Err((StatusCode::CONFLICT, t!("common.transferInterrupted")));
    }
    ctx.uploads.lock().await.remove(id);
    remove_upload_meta(ctx, id).await;

    // Windows 下 rename 不会覆盖同名文件；落盘前重新生成不重名路径，保留对方已有文件。
    let file_name = session.message.file_name.clone().unwrap_or_default();
    let final_path = if session.final_path.exists() {
        unique_path(
            ctx.state.download_dir.read().unwrap().as_path(),
            &file_name,
        )
    } else {
        session.final_path.clone()
    };

    tokio::fs::rename(&session.temp_path, &final_path)
        .await
        .map_err(|err| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                t!("backend.commands.saveFileFailed", err = err),
            )
        })?;

    let mut message = session.message.clone();
    message.status = "done".to_string();
    message.file_path = Some(final_path.to_string_lossy().to_string());
    message.file_size = Some(session.received);
    let stored = ctx.state.history.upsert(message.clone());
    let _ = ctx.app.emit("chat-message", &stored);

    let _ = ctx.app.emit(
        "transfer",
        TransferEvent {
            id: message.id.clone(),
            peer_id: message.peer_id.clone(),
            direction: "in".to_string(),
            file_name: message.file_name.clone().unwrap_or_default(),
            size: session.size,
            transferred: session.received,
            status: "done".to_string(),
        },
    );
    let _ = ctx.app.emit(
        "notice",
        t!(
            "backend.server.fileReceivedFrom",
            name = message.peer_name,
            file = message.file_name.clone().unwrap_or_default()
        ),
    );

    Ok(message.file_path.unwrap_or_default())
}

/// 大文件分片上传：全部完成，落盘为正式文件（PC 端协议）
async fn upload_complete(
    State(ctx): State<Ctx>,
    headers: HeaderMap,
) -> Result<Json<Value>, (StatusCode, String)> {
    let id = header_str(&headers, "x-lan-upload-id")
        .ok_or((StatusCode::BAD_REQUEST, t!("backend.server.missingUploadId")))?
        .to_string();
    if ctx.state.is_upload_cancelled(&id) {
        return Err((StatusCode::CONFLICT, t!("common.receiverCancelled")));
    }
    match finalize_upload(&ctx, &id).await {
        Ok(path) => Ok(Json(json!({ "ok": true, "path": path }))),
        // 安卓端没有 complete 步骤，重复收到 complete 时视为已成功
        Err((StatusCode::NOT_FOUND, _)) => Ok(Json(json!({ "ok": true }))),
        Err(err) => Err(err),
    }
}

/// 大文件分片上传：中止并清理临时文件
async fn upload_abort(State(ctx): State<Ctx>, headers: HeaderMap) -> Json<Value> {
    if let Some(id) = header_str(&headers, "x-lan-upload-id") {
        let interrupted = header_str(&headers, "x-lan-reason") == Some("interrupted");
        let session = if interrupted {
            ctx.uploads.lock().await.get(id).cloned()
        } else {
            ctx.uploads.lock().await.remove(id)
        };
        if let Some(session) = session {
            let mut message = session.message.clone();
            if interrupted {
                message.status = "paused".to_string();
                message.error_message = Some(t!("common.transferInterrupted"));
                let stored = ctx.state.history.upsert(message.clone());
                let _ = ctx.app.emit("chat-message", &stored);
                let _ = ctx.app.emit(
                    "transfer",
                    TransferEvent {
                        id: message.id.clone(),
                        peer_id: message.peer_id.clone(),
                        direction: "in".to_string(),
                        file_name: message.file_name.clone().unwrap_or_default(),
                        size: session.size,
                        transferred: session.received,
                        status: "paused".to_string(),
                    },
                );
                let _ = ctx.app.emit("notice", t!("common.transferInterrupted"));
                save_upload_meta(&ctx, id, &session).await;
            } else {
                remove_upload_meta(&ctx, id).await;
                let _ = tokio::fs::remove_file(&session.temp_path).await;
                message.status = "failed".to_string();
                let stored = ctx.state.history.upsert(message.clone());
                let _ = ctx.app.emit("chat-message", &stored);
                let notice_id = notice_id(&message.id);
                ctx.state.history.remove(&notice_id);
                let _ = ctx.app.emit("message-removed", &notice_id);
            }
        }
    }
    Json(json!({ "ok": true }))
}

/// 发送方通知：接收方主动取消了本次传输
async fn cancel_upload(
    State(ctx): State<Ctx>,
    Json(action): Json<MessageAction>,
) -> Json<Value> {
    ctx.state.mark_upload_cancelled(&action.id);
    if let Some(control) = ctx.state.send_control(&action.id) {
        control.wake();
    }
    Json(json!({ "ok": true }))
}

fn notice_id(id: &str) -> String {
    format!("{id}-notice")
}

fn part_path(final_path: &PathBuf) -> PathBuf {
    let mut name = final_path.clone().into_os_string();
    name.push(".part");
    PathBuf::from(name)
}

/// 续传前把临时文件截断到已确认接收的字节数，丢弃上次半写分片留下的多余数据
async fn truncate_temp(path: &PathBuf, len: u64) {
    if let Ok(file) = tokio::fs::OpenOptions::new().write(true).open(path).await {
        let _ = file.set_len(len).await;
    }
}

fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
}

fn resolve_peer(state: &AppState, to: &str) -> Option<Peer> {
    let to = to.trim();
    if to.is_empty() {
        return None;
    }
    let peers = state.peers.lock().unwrap();
    if let Some(peer) = peers.get(to) {
        return Some(peer.clone());
    }
    peers
        .values()
        .find(|peer| peer.nickname == to || peer.ip == to)
        .cloned()
}

fn ensure_peer(ctx: &Ctx, id: &str, nickname: &str, ip: &str) {
    if id.is_empty() {
        return;
    }
    let changed = {
        let mut peers = ctx.state.peers.lock().unwrap();
        match peers.get_mut(id) {
            Some(peer) => {
                let mut changed = false;
                if peer.nickname != nickname {
                    peer.nickname = nickname.to_string();
                    changed = true;
                }
                peer.last_seen = now_ms();
                changed
            }
            None => {
                peers.insert(
                    id.to_string(),
                    Peer {
                        id: id.to_string(),
                        nickname: nickname.to_string(),
                        ip: ip.to_string(),
                        port: 0,
                        last_seen: now_ms(),
                        platform: "windows".to_string(),
                    },
                );
                true
            }
        }
    };
    if changed {
        discovery::emit_peers(&ctx.app, &ctx.state);
    }
}

fn decode_header_value(value: &str) -> String {
    urlencoding::decode(value)
        .map(|decoded| decoded.into_owned())
        .unwrap_or_else(|_| value.to_string())
}

/// 解析上传元数据：PC 端使用 x-lan-meta（JSON base64），安卓端只发送明文头。
fn parse_meta(headers: &HeaderMap, remote_ip: &str) -> UploadMeta {
    let from_meta = headers
        .get("x-lan-meta")
        .and_then(|value| value.to_str().ok())
        .and_then(|encoded| base64::engine::general_purpose::STANDARD.decode(encoded).ok())
        .and_then(|bytes| serde_json::from_slice::<UploadMeta>(&bytes).ok());
    let mut meta = from_meta.unwrap_or_else(|| UploadMeta {
        id: header_str(headers, "x-message-id")
            .or_else(|| header_str(headers, "x-file-id"))
            .unwrap_or("")
            .to_string(),
        file_name: header_str(headers, "x-file-name")
            .map(decode_header_value)
            .unwrap_or_else(|| t!("common.unnamedFile")),
        size: header_str(headers, "x-file-size")
            .or_else(|| header_str(headers, "x-total-size"))
            .or_else(|| header_str(headers, "content-length"))
            .and_then(|value| value.parse().ok())
            .unwrap_or(0),
        from: header_str(headers, "x-sender-code")
            .map(decode_header_value)
            .unwrap_or_default(),
        from_name: header_str(headers, "x-sender-name")
            .map(decode_header_value)
            .unwrap_or_else(|| t!("common.unknownDevice")),
        from_ip: header_str(headers, "x-from-ip")
            .unwrap_or(remote_ip)
            .to_string(),
        ts: header_str(headers, "x-timestamp")
            .and_then(|value| value.parse().ok())
            .unwrap_or(0),
    });
    if meta.from_ip.trim().is_empty() {
        meta.from_ip = remote_ip.to_string();
    }
    meta
}
