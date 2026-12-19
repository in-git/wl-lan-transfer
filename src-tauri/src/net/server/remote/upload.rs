use axum::body::Body;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use futures_util::StreamExt;
use serde::Deserialize;
use tauri::Emitter;
use tokio::io::AsyncWriteExt;

use crate::common::util::{notify_incoming, now_ms, reserve_unique_path, sanitize_file_name};
use crate::core::model::ChatMessage;
use crate::core::state::AppState;
use crate::net::access::{self, RemoteImportCounts, RemoteImportKind, RemoteImportSession};
use crate::t;

use super::common::{grant_for_token, record_shared_activity};
use super::super::ctx::Ctx;

#[derive(Deserialize)]
pub(in crate::net::server) struct AccessUploadQuery {
    pub(in crate::net::server) token: String,
    #[serde(default)]
    pub(in crate::net::server) path: String,
}

/// 把控制方拖入的本地文件直接写入其正在浏览的授权目录，共享方按授权聚合迁入消息
pub(in crate::net::server) async fn access_upload(
    State(ctx): State<Ctx>,
    Query(query): Query<AccessUploadQuery>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    let Some((peer_id, grant)) = grant_for_token(&ctx, &query.token) else {
        return (StatusCode::FORBIDDEN, t!("backend.server.authExpired")).into_response();
    };
    let target_dir = if query.path.trim().is_empty() {
        grant.roots.first().cloned()
    } else {
        access::canonical_inside(&grant.roots, &query.path)
    };
    let Some(target_dir) = target_dir else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !target_dir.is_dir() {
        return StatusCode::NOT_FOUND.into_response();
    }

    let decode_header = |key: &str| -> Option<String> {
        headers
            .get(key)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| urlencoding::decode(value).ok())
            .map(|value| value.into_owned())
    };
    let raw_path = decode_header("x-file-rel-path")
        .filter(|value| !value.trim().is_empty())
        .or_else(|| decode_header("x-file-name"))
        .unwrap_or_else(|| format!("file_{}", crate::common::util::now_ms()));
    let mut segments: Vec<String> = Vec::new();
    for segment in raw_path.split(['/', '\\']) {
        let segment = segment.trim();
        if segment.is_empty() || segment == "." || segment == ".." {
            continue;
        }
        let safe = sanitize_file_name(segment);
        if !safe.is_empty() && safe != "." && safe != ".." {
            segments.push(safe);
        }
    }
    let Some(file_name) = segments.pop() else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let mut parent_dir = target_dir.clone();
    for segment in segments {
        parent_dir.push(segment);
    }
    if parent_dir != target_dir && tokio::fs::create_dir_all(&parent_dir).await.is_err() {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    }

    let Ok(target) = reserve_unique_path(&parent_dir, &file_name) else {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    };
    let Ok(mut file) = tokio::fs::File::create(&target).await else {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    };

    let mut stream = body.into_data_stream();
    while let Some(chunk) = stream.next().await {
        let Ok(bytes) = chunk else {
            let _ = tokio::fs::remove_file(&target).await;
            return StatusCode::BAD_REQUEST.into_response();
        };
        if file.write_all(&bytes).await.is_err() {
            let _ = tokio::fs::remove_file(&target).await;
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        }
    }
    if file.flush().await.is_err() {
        let _ = tokio::fs::remove_file(&target).await;
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    }

    let display = access::display_path(&target);
    let mime = decode_header("x-mime-type").unwrap_or_default();
    record_access_upload_completed(
        &ctx.app,
        &ctx.state,
        &query.token,
        &peer_id,
        &grant.peer_name,
        &mime,
        &file_name,
    );
    record_shared_activity(
        &ctx.app,
        &ctx.state,
        &peer_id,
        &grant.peer_name,
        "import",
        display.clone(),
    );
    Json(serde_json::json!({ "ok": true, "path": display })).into_response()
}

fn classify_import_kind(mime: &str, file_name: &str) -> RemoteImportKind {
    let mime = mime.trim().to_lowercase();
    let ext = file_name
        .rsplit_once('.')
        .map(|(_, ext)| ext.to_lowercase())
        .unwrap_or_default();
    if mime.starts_with("image/")
        || matches!(
            ext.as_str(),
            "jpg" | "jpeg" | "png" | "webp" | "gif" | "bmp" | "heic" | "heif" | "svg"
        )
    {
        return RemoteImportKind::Image;
    }
    if mime.starts_with("video/")
        || matches!(
            ext.as_str(),
            "mp4" | "mkv" | "avi" | "mov" | "webm" | "m4v" | "3gp" | "mpeg" | "mpg" | "ts"
        )
    {
        return RemoteImportKind::Video;
    }
    if mime.starts_with("audio/")
        || matches!(
            ext.as_str(),
            "mp3" | "wav" | "flac" | "aac" | "ogg" | "m4a" | "wma" | "amr" | "opus"
        )
    {
        return RemoteImportKind::Audio;
    }
    if mime.starts_with("text/")
        || mime == "application/pdf"
        || matches!(
            ext.as_str(),
            "pdf"
                | "doc"
                | "docx"
                | "xls"
                | "xlsx"
                | "ppt"
                | "pptx"
                | "txt"
                | "md"
                | "csv"
                | "rtf"
                | "epub"
                | "pages"
                | "numbers"
                | "key"
        )
    {
        return RemoteImportKind::Document;
    }
    RemoteImportKind::File
}

fn format_import_parts(counts: &RemoteImportCounts) -> String {
    let mut parts: Vec<String> = Vec::new();
    if counts.files > 0 {
        parts.push(t!("chat.remoteImportFile", count = counts.files));
    }
    if counts.images > 0 {
        parts.push(t!("chat.remoteImportImage", count = counts.images));
    }
    if counts.videos > 0 {
        parts.push(t!("chat.remoteImportVideo", count = counts.videos));
    }
    if counts.audios > 0 {
        parts.push(t!("chat.remoteImportAudio", count = counts.audios));
    }
    if counts.documents > 0 {
        parts.push(t!("chat.remoteImportDocument", count = counts.documents));
    }
    parts.join(&t!("chat.remoteImportSeparator"))
}

fn format_remote_import_summary(counts: &RemoteImportCounts) -> String {
    t!("chat.remoteImportSummary", parts = format_import_parts(counts))
}

/// 共享方收到迁入文件：同一授权 token 内创建一次消息，后续仅更新统计文案
fn record_access_upload_completed(
    app: &tauri::AppHandle,
    state: &AppState,
    token: &str,
    peer_id: &str,
    peer_name: &str,
    mime: &str,
    file_name: &str,
) {
    let kind = classify_import_kind(mime, file_name);
    let now = now_ms();
    // 持有会话锁直到消息写入，避免并发迁入时旧摘要覆盖新摘要
    let mut sessions = state.remote_import_sessions.lock().unwrap();
    let (message_id, created_at, counts, is_new) = match sessions.get_mut(token) {
        Some(session) => {
            session.counts.add(kind);
            (
                session.message_id.clone(),
                session.created_at,
                session.counts.clone(),
                false,
            )
        }
        None => {
            let mut counts = RemoteImportCounts::default();
            counts.add(kind);
            let message_id = uuid::Uuid::new_v4().to_string();
            sessions.insert(
                token.to_string(),
                RemoteImportSession {
                    message_id: message_id.clone(),
                    created_at: now,
                    counts: counts.clone(),
                },
            );
            (message_id, now, counts, true)
        }
    };
    let summary = format_remote_import_summary(&counts);
    let message = match state.history.get(&message_id) {
        Some(mut existing) => {
            existing.text = Some(summary);
            existing.status = "done".to_string();
            existing
        }
        None => ChatMessage {
            id: message_id,
            peer_id: peer_id.to_string(),
            peer_name: peer_name.to_string(),
            direction: "in".to_string(),
            kind: "remote_import".to_string(),
            text: Some(summary),
            file_name: None,
            file_size: None,
            file_path: None,
            status: "done".to_string(),
            ts: created_at,
            seq: 0,
            sender_ts: created_at,
            error_message: None,
            favorited: false,
            rich: false,
            transferred: 0,
            duration_ms: 0,
            batch_id: None,
            batch_name: None,
            batch_total: None,
            rel_path: None,
            pause_reason: None,
            retry_count: 0,
        },
    };
    let stored = state.history.upsert(message);
    let _ = app.emit("chat-message", &stored);
    if is_new {
        notify_incoming(app);
    }
}
