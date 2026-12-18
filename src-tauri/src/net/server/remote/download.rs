use std::sync::Arc;

use axum::body::{Body, Bytes};
use axum::extract::{Query, State};
use axum::http::header::{CONTENT_DISPOSITION, CONTENT_LENGTH, CONTENT_TYPE, RANGE};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncSeekExt};

use crate::core::state::{AppState, SharedDownloadTask};
use crate::net::access::{self, AccessDownloadCancelPayload, SharedDownloadEvent};
use crate::t;

use super::common::{grant_for_token, record_shared_activity, AccessQuery};
use super::super::ctx::Ctx;
use super::super::media::{media_content_type, parse_range};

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
pub(in crate::net::server) async fn access_download(
    State(ctx): State<Ctx>,
    Query(query): Query<AccessQuery>,
    headers: HeaderMap,
) -> Response {
    let Some((peer_id, grant)) = grant_for_token(&ctx, &query.token) else {
        return (StatusCode::FORBIDDEN, t!("backend.server.authExpired")).into_response();
    };
    let Some(target) = access::canonical_inside(&grant.roots, &query.path) else {
        return StatusCode::NOT_FOUND.into_response();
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

/// 双方互相通知取消下载：token 可匹配共享授权或控制方会话
pub(in crate::net::server) async fn access_download_cancel(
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
