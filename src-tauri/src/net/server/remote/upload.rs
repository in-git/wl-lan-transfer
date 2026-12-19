use axum::body::Body;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use futures_util::StreamExt;
use serde::Deserialize;
use tokio::io::AsyncWriteExt;

use crate::common::util::{reserve_unique_path, sanitize_file_name};
use crate::net::access;
use crate::t;

use super::common::{grant_for_token, record_shared_activity};
use super::super::ctx::Ctx;

#[derive(Deserialize)]
pub(in crate::net::server) struct AccessUploadQuery {
    pub(in crate::net::server) token: String,
    #[serde(default)]
    pub(in crate::net::server) path: String,
}

/// 把控制方拖入的本地文件直接写入其正在浏览的授权目录，不产生聊天消息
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
