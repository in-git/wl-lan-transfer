use std::net::SocketAddr;

use axum::body::Body;
use axum::extract::{ConnectInfo, Query, State};
use axum::http::header::{CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_LENGTH, CONTENT_TYPE, RANGE};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use serde::Deserialize;

use super::super::ctx::Ctx;
use super::super::media::media_content_type;

#[derive(Deserialize)]
pub(in crate::net::server) struct RemotePreviewQuery {
    peer: String,
    path: String,
}

/// 控制方本机预览代理：从对方拉取图片/视频并以 inline 方式返回，避免把 token 暴露给前端
pub(in crate::net::server) async fn remote_preview(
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
        .header(CACHE_CONTROL, "no-store")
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
