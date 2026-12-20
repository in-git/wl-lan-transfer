pub(crate) mod ctx;
mod media;
mod message;
mod meta;
mod peer;
mod remote;
mod shared;
mod socket;
mod trust;
mod upload;

use std::net::SocketAddr;
use std::sync::atomic::Ordering;
use std::sync::Arc;

use axum::extract::DefaultBodyLimit;
use axum::serve::ListenerExt;
use axum::routing::{get, post};
use axum::Router;
use tauri::AppHandle;
use tower_http::cors::{Any, CorsLayer};

use crate::core::state::AppState;
use crate::t;

use self::ctx::Ctx;
use self::message::{
    api_send_file, api_send_text, receive_text, remove_batch_messages, remove_message,
};
use self::meta::{devices, health, index, info};
use self::remote::{
    access_download, access_download_cancel, access_ended, access_list, access_request,
    access_request_cancel, access_respond, access_revoke, access_upload, remote_preview,
    spawn_grant_watchdog,
};
use self::shared::shared_file;
use self::socket::transfer_socket;
use self::trust::{trust_cancel, trust_request, trust_respond, trust_revoke};
use self::upload::{
    batch_retrying, cancel_batch, cancel_upload, pause_batch, pause_upload, receive_batch_file,
    receive_file, restore_uploads, retry_batch, retry_upload, spawn_upload_watchdog, upload_abort,
    upload_chunk, upload_complete, upload_init, upload_offset,
};

pub(crate) use self::remote::{finish_remote_import_session, record_shared_activity, revoke_peer_access};
pub(crate) use self::upload::discard_upload_session;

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

    let uploads = state.uploads.clone();
    let ctx = Ctx {
        app,
        state,
        uploads,
    };
    restore_uploads(&ctx).await;
    spawn_upload_watchdog(ctx.clone());
    spawn_grant_watchdog(ctx.clone());
    let router = build_router(ctx);
    // axum::serve 默认不设置 TCP_NODELAY；流式小包（分片 ACK / 进度）会被 Nagle 拖慢。
    let listener = listener.tap_io(|stream| {
        let _ = stream.set_nodelay(true);
    });
    tokio::spawn(async move {
        let _ = axum::serve(
            listener,
            router.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await;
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
        .route("/api/message/remove-batch", post(remove_batch_messages))
        .route("/api/upload", post(receive_file))
        .route("/api/upload/offset", post(upload_offset))
        .route("/api/upload/batch", post(receive_batch_file))
        .route("/api/upload/init", post(upload_init))
        .route("/api/upload/chunk", post(upload_chunk))
        .route("/api/upload/complete", post(upload_complete))
        .route("/api/upload/abort", post(upload_abort))
        .route("/api/upload/cancel", post(cancel_upload))
        .route("/api/upload/pause", post(pause_upload))
        .route("/api/batch/pause", post(pause_batch))
        .route("/api/batch/cancel", post(cancel_batch))
        .route("/api/batch/retry", post(retry_batch))
        .route("/api/batch/retrying", post(batch_retrying))
        .route("/api/upload/retry", post(retry_upload))
        .route("/api/trust/request", post(trust_request))
        .route("/api/trust/respond", post(trust_respond))
        .route("/api/trust/cancel", post(trust_cancel))
        .route("/api/trust/revoke", post(trust_revoke))
        .route("/api/access/request", post(access_request))
        .route("/api/access/request-cancel", post(access_request_cancel))
        .route("/api/access/respond", post(access_respond))
        .route("/api/access/revoke", post(access_revoke))
        .route("/api/access/ended", post(access_ended))
        .route("/api/access/list", get(access_list))
        .route("/api/access/download", get(access_download))
        .route(
            "/api/access/upload",
            post(access_upload).layer(DefaultBodyLimit::max(4 * 1024 * 1024 * 1024)),
        )
        .route("/api/remote-preview", get(remote_preview))
        .route("/api/access/download/cancel", post(access_download_cancel))
        .route("/api/share/{name}", get(shared_file))
        .route("/api/socket", get(transfer_socket))
        .layer(DefaultBodyLimit::max(64 * 1024 * 1024))
        .layer(cors)
        .with_state(ctx)
}
