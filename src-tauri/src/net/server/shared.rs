use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::header::{CONTENT_DISPOSITION, CONTENT_TYPE};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};

use super::ctx::Ctx;

/// 手机扫码后可下载已分享的文件
/// 先从 data_dir/share/ 找，找不到再 fallback 到 exe 所在目录（用于自更新场景）
pub(super) async fn shared_file(State(ctx): State<Ctx>, Path(name): Path<String>) -> Response {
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
