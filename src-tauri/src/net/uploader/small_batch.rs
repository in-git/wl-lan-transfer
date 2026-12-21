use std::path::PathBuf;
use std::sync::Arc;

use base64::Engine;
use tauri::AppHandle;
use tokio::io::AsyncReadExt;

use crate::core::model::{ChatMessage, Peer, TransferEvent, UploadMeta};
use crate::core::state::{AppState, SmallBatchFile};
use crate::t;

use super::common::{
    clear_progress_throttle, emit_file_update, queue_completion, response_error_suffix,
    transfer_error, RECEIVER_PAUSED_MARKER,
};
use super::scheduler::{UploadJob, UploadLane};

pub(super) const BATCH_UNSUPPORTED: &str = "batch-endpoint-unsupported";

fn build_upload_meta(state: &AppState, message: &ChatMessage, size: u64) -> UploadMeta {
    UploadMeta {
        id: message.id.clone(),
        file_name: message.file_name.clone().unwrap_or_default(),
        size,
        from: state.self_id.clone(),
        from_name: state.nickname(),
        from_ip: crate::common::util::primary_ip(),
        ts: message.ts,
        batch_id: message.batch_id.clone(),
        batch_name: message.batch_name.clone(),
        batch_total: message.batch_total,
        rel_path: message.rel_path.clone(),
    }
}

/// bulk 小文件组：直接用组内文件元数据构造请求，不依赖历史明细
pub(super) async fn upload_bulk_group(
    state: &Arc<AppState>,
    peer: &Peer,
    batch_id: &str,
    files: &[super::scheduler::UploadFileItem],
) -> Result<(), String> {
    let Some((_peer_name, batch_name, batch_total, ts)) = state.history.bulk_batch_meta(batch_id)
    else {
        return Err(t!("common.transferEnded"));
    };
    let from_name = state.nickname();
    let from_ip = crate::common::util::primary_ip();
    let mut metas = Vec::with_capacity(files.len());
    let mut paths = Vec::with_capacity(files.len());
    for file in files {
        metas.push(UploadMeta {
            id: file.id.clone(),
            file_name: file.file_name.clone(),
            size: file.size,
            from: state.self_id.clone(),
            from_name: from_name.clone(),
            from_ip: from_ip.clone(),
            ts,
            batch_id: Some(batch_id.to_string()),
            batch_name: batch_name.clone(),
            batch_total,
            rel_path: file.rel_path.clone(),
        });
        paths.push(file.path.clone());
    }
    post_batch_files(state, peer, metas, paths).await
}

/// 把已构造好的元数据与文件按序拼接成一个批量请求发送
async fn post_batch_files(
    state: &Arc<AppState>,
    peer: &Peer,
    metas: Vec<UploadMeta>,
    files: Vec<PathBuf>,
) -> Result<(), String> {
    let raw = serde_json::to_vec(&metas).map_err(|err| err.to_string())?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(raw);
    let total: u64 = metas.iter().map(|meta| meta.size).sum();

    let stream = async_stream::stream! {
        for path in files {
            let mut reader = match tokio::fs::File::open(&path).await {
                Ok(reader) => reader,
                Err(err) => {
                    // 静默 return 会让已声明的 content-length 与实际 body 不符，
                    // 接收端整批 500，已收到的文件也会被误判失败
                    yield Err(std::io::Error::new(
                        std::io::ErrorKind::Other,
                        format!("open {} failed: {}", path.display(), err),
                    ));
                    return;
                }
            };
            let mut buf = vec![0u8; 64 * 1024];
            loop {
                match reader.read(&mut buf).await {
                    Ok(0) => break,
                    Ok(n) => yield Ok::<bytes::Bytes, std::io::Error>(
                        bytes::Bytes::copy_from_slice(&buf[..n]),
                    ),
                    Err(err) => {
                        yield Err(err);
                        return;
                    }
                }
            }
        }
    };
    let url = format!("http://{}:{}/api/upload/batch", peer.ip, peer.port);
    let resp = state
        .transfer_client
        .post(url)
        .header("content-length", total.to_string())
        .header("x-lan-batch-meta", encoded)
        .header("x-sender-platform", "windows")
        .body(reqwest::Body::wrap_stream(stream))
        .send()
        .await
        .map_err(|err| transfer_error("backend.sender.uploadInterrupted", err))?;
    if matches!(
        resp.status(),
        reqwest::StatusCode::NOT_FOUND
            | reqwest::StatusCode::METHOD_NOT_ALLOWED
            | reqwest::StatusCode::NOT_IMPLEMENTED
    ) {
        return Err(BATCH_UNSUPPORTED.to_string());
    }
    let status = resp.status();
    if status == reqwest::StatusCode::LOCKED {
        // 接收端处于暂停：整组不落盘不计数，发送端保留任务等恢复后重发
        return Err(RECEIVER_PAUSED_MARKER.to_string());
    }
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "{}{}",
            t!("backend.sender.receiverFailedStatus", status = status),
            response_error_suffix(&body)
        ));
    }
    Ok(())
}

/// PC→PC 小文件批量请求：元数据随请求头发送，body 按顺序拼接各文件内容
pub(super) async fn upload_small_batch(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    primary_message: &ChatMessage,
    primary_path: &PathBuf,
    primary_size: u64,
    siblings: &[SmallBatchFile],
) -> Result<(), String> {
    let mut metas = Vec::with_capacity(siblings.len() + 1);
    metas.push(build_upload_meta(state, primary_message, primary_size));
    for file in siblings {
        let Some(message) = state.history.get(&file.id) else {
            return Err(t!("common.transferEnded"));
        };
        metas.push(build_upload_meta(state, &message, file.size));
    }
    let files: Vec<PathBuf> = std::iter::once(primary_path.clone())
        .chain(siblings.iter().map(|file| file.path.clone()))
        .collect();
    let _ = app;
    post_batch_files(state, peer, metas, files).await
}

pub(super) fn finish_small_batch_success(app: &AppHandle, state: &Arc<AppState>, siblings: Vec<SmallBatchFile>) {
    for file in siblings {
        let id = file.id.clone();
        if state.is_upload_cancelled(&id) {
            state.clear_upload_cancel(&id);
            clear_progress_throttle(&id);
            let root = state.download_dir.read().unwrap().clone();
            crate::commands::files::cleanup_temp_clipboard_path(&root, &file.path);
            continue;
        }
        file.control.finish();
        state.remove_send_control_if(&id, &file.control);
        state.take_resumed_wakeup(&id);
        clear_progress_throttle(&id);
        let stored = state
            .history
            .update_transfer(&id, file.size, "done")
            .or_else(|| {
                let mut message = state.history.get(&id)?;
                message.status = "done".to_string();
                message.transferred = file.size;
                Some(state.history.upsert(message))
            });
        let Some(stored) = stored else {
            continue;
        };
        let root = state.download_dir.read().unwrap().clone();
        crate::commands::files::cleanup_temp_clipboard_path(&root, &file.path);
        queue_completion(
            app,
            state,
            stored.clone(),
            TransferEvent {
                id: stored.id.clone(),
                peer_id: stored.peer_id.clone(),
                direction: stored.direction.clone(),
                file_name: stored.file_name.clone().unwrap_or_default(),
                size: file.size,
                transferred: file.size,
                status: "done".to_string(),
            },
        );
        if let Some(batch_id) = stored.batch_id.as_deref() {
            crate::commands::messages::note_batch_file_settled(app, state, batch_id);
        }
    }
}

fn settle_small_batch_file(
    app: &AppHandle,
    state: &Arc<AppState>,
    file: SmallBatchFile,
    status: &str,
    apply: impl FnOnce(&mut ChatMessage),
) -> Option<ChatMessage> {
    let id = file.id.clone();
    file.control.finish();
    state.remove_send_control_if(&id, &file.control);
    state.take_resumed_wakeup(&id);
    if state.is_upload_cancelled(&id) {
        state.clear_upload_cancel(&id);
        clear_progress_throttle(&id);
        let root = state.download_dir.read().unwrap().clone();
        crate::commands::files::cleanup_temp_clipboard_path(&root, &file.path);
        return None;
    }
    clear_progress_throttle(&id);
    let mut message = state.history.get(&id)?;
    if message.status == "canceled" {
        return None;
    }
    message.status = status.to_string();
    apply(&mut message);
    let stored = state.history.upsert(message);
    emit_file_update(app, state, &stored, file.size, stored.transferred, status);
    Some(stored)
}

/// 主文件被暂停（用户暂停 / 断线恢复 / 对端不可达）时同步结算同组文件，
/// 避免同一个小批量里主文件是 paused、sibling 却是 failed。
pub(super) fn finish_small_batch_paused(
    app: &AppHandle,
    state: &Arc<AppState>,
    siblings: Vec<SmallBatchFile>,
    reason: &str,
) {
    for file in siblings {
        settle_small_batch_file(app, state, file, "paused", |message| {
            message.pause_reason = Some(reason.to_string());
            message.error_message = if reason == "network" {
                Some(t!("common.transferInterrupted"))
            } else {
                None
            };
        });
    }
}

pub(super) fn finish_small_batch_error(
    app: &AppHandle,
    state: &Arc<AppState>,
    siblings: Vec<SmallBatchFile>,
) {
    for file in siblings {
        let paused = file.control.is_paused();
        let status = if paused { "paused" } else { "failed" };
        let stored = settle_small_batch_file(app, state, file, status, |message| {
            if !paused {
                message.error_message = Some(t!("chat.sendFailed"));
            }
        });
        // 与单文件失败路径对齐：失败结算后推进重试轮次的收尾检查，
        // 否则本批最后一条事件是 sibling 失败时 retrying 会一直挂着，卡片停在"传输中"
        if let Some(stored) = stored {
            if status == "failed" && stored.batch_id.is_some() {
                crate::commands::messages::note_batch_file_failed(app, state, &stored);
            }
        }
    }
}

pub(super) fn requeue_small_batch(
    app: &AppHandle,
    state: &Arc<AppState>,
    siblings: Vec<SmallBatchFile>,
) {
    let jobs: Vec<UploadJob> = siblings
        .into_iter()
        .filter_map(|file| {
            let message = state.history.get(&file.id)?;
            Some(UploadJob::new(
                file.id,
                message.peer_id,
                message.batch_id,
                file.path,
                file.size,
                file.control,
                UploadLane::Small,
            ))
        })
        .collect();
    if jobs.is_empty() {
        return;
    }
    let group_id = jobs[0].group_id.clone();
    state.upload_scheduler.enqueue(app, state, group_id, jobs, true);
}
