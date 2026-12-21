use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use tauri::{AppHandle, Emitter};

use crate::common::util::now_ms;
use crate::core::model::{ChatMessage, Peer};
use crate::core::state::{AppState, SendControl};
use crate::net::uploader::{UploadFileItem, UploadJob, UploadLane};
use crate::t;

use super::emit::{
    supports_small_batch, SMALL_BATCH_FILE_LIMIT, SMALL_BATCH_MAX_BYTES, SMALL_BATCH_MAX_FILES,
};

/// bulk 后台扫描窗口：更大窗口减少轮询与事件次数，仍保持边扫边传。
const BULK_SCAN_CHUNK: usize = 1024;
const BULK_CANCEL_CHECK_INTERVAL: usize = 256;
/// 扫描过程中检查用户暂停 / 取消的粒度：暂停后不再继续 stat 或入队
const BULK_PAUSE_CHECK_INTERVAL: usize = 64;
/// 暂停期间扫描线程的等待间隔：取消或继续后能及时响应
const BULK_PAUSE_POLL_MS: u64 = 50;

/// bulk 后台扫描请求：路径所有权已从待发送缓存取出
pub(crate) struct BulkScanRequest {
    pub batch_id: String,
    pub peer_id: String,
    pub peer: Option<Peer>,
    pub peer_name: String,
    pub batch_name: Option<String>,
    pub paths: Vec<String>,
    pub rels: Vec<String>,
    pub token: String,
    pub declared_total: u32,
}

fn bulk_scan_cancelled(state: &AppState, batch_id: &str, token: &str) -> bool {
    state.is_drop_cancelled(token) || state.history.is_bulk_canceled(batch_id)
}

/// 扫描取消 / 离线丢弃尚未入队的任务：清理已注册的控制句柄，避免残留在状态表中
fn discard_pending_jobs(state: &AppState, jobs: &mut Vec<UploadJob>) {
    for job in jobs.drain(..) {
        job.control.finish();
        state.remove_send_control_if(&job.message_id, &job.control);
    }
}

fn push_bulk_group_job(
    peer_id: &str,
    batch_id: &str,
    files: &mut Vec<UploadFileItem>,
    bytes: &mut u64,
    jobs: &mut Vec<UploadJob>,
) {
    if files.is_empty() {
        return;
    }
    let items = std::mem::take(files);
    *bytes = 0;
    jobs.push(UploadJob::new_group(
        peer_id.to_string(),
        batch_id.to_string(),
        items,
        Arc::new(SendControl::new()),
    ));
}

/// bulk 后台扫描：分块 stat、建预览/大文件明细、组织小文件组并边扫描边入队
pub(crate) fn run_bulk_scan(app: &AppHandle, state: &Arc<AppState>, req: BulkScanRequest) {
    let BulkScanRequest {
        batch_id,
        peer_id,
        peer,
        peer_name,
        batch_name,
        paths,
        rels,
        token,
        declared_total,
    } = req;
    let ts = now_ms();
    let batch_enabled = peer
        .as_ref()
        .map(|item| supports_small_batch(&item.platform))
        .unwrap_or(true);
    let online = peer.as_ref().map(|item| item.port > 0).unwrap_or(false);
    let mut iter = paths.into_iter().zip(rels.into_iter());
    let mut valid_seq: u32 = 0;
    let mut cancelled = false;
    let mut finished = false;
    let mut group_items: Vec<UploadFileItem> = Vec::new();
    let mut group_bytes = 0u64;
    let mut deferred_jobs: Vec<UploadJob> = Vec::new();

    loop {
        if cancelled {
            break;
        }
        if finished && deferred_jobs.is_empty() {
            break;
        }
        // 取消优先于暂停：暂停等待中取消也能立即结束
        if bulk_scan_cancelled(state, &batch_id, &token) {
            cancelled = true;
            break;
        }
        // 用户暂停：停止 stat / 产出 / 入队，保留当前扫描游标等待继续或取消
        if state.history.is_bulk_user_paused(&batch_id) {
            std::thread::sleep(Duration::from_millis(BULK_PAUSE_POLL_MS));
            continue;
        }
        // 继续后先补入暂停前已构建但未入队的任务
        if !deferred_jobs.is_empty() && online {
            let jobs = std::mem::take(&mut deferred_jobs);
            state
                .upload_scheduler
                .enqueue(app, state, batch_id.clone(), jobs, false);
        } else if !online {
            discard_pending_jobs(state, &mut deferred_jobs);
        }
        if finished {
            break;
        }
        let mut messages: Vec<ChatMessage> = Vec::new();
        let mut jobs: Vec<UploadJob> = Vec::new();
        let mut untracked_count: u32 = 0;
        let mut untracked_bytes: u64 = 0;
        let mut untracked_files: Vec<(u32, String, Option<String>)> = Vec::new();
        let mut processed = 0usize;
        let mut paused_mid = false;
        while processed < BULK_SCAN_CHUNK {
            if processed > 0 && processed % BULK_PAUSE_CHECK_INTERVAL == 0 {
                if bulk_scan_cancelled(state, &batch_id, &token) {
                    cancelled = true;
                    break;
                }
                if state.history.is_bulk_user_paused(&batch_id) {
                    paused_mid = true;
                    break;
                }
            }
            if processed > 0
                && processed % BULK_CANCEL_CHECK_INTERVAL == 0
                && bulk_scan_cancelled(state, &batch_id, &token)
            {
                cancelled = true;
                break;
            }
            let Some((path_str, rel_str)) = iter.next() else {
                finished = true;
                break;
            };
            processed += 1;
            let path = PathBuf::from(path_str);
            let Ok(meta) = std::fs::metadata(&path) else {
                continue;
            };
            if !meta.is_file() {
                continue;
            }
            let size = meta.len();
            let seq = valid_seq;
            valid_seq = valid_seq.saturating_add(1);
            let id = format!("{batch_id}-{seq}");
            let file_name = path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_else(|| t!("common.unnamedFile"));
            let rel = if rel_str.trim().is_empty() {
                None
            } else {
                Some(rel_str)
            };
            // bulk 批次不生成预览文件：只为需要独立上传 / 重试的大文件建明细
            let small_eligible = batch_enabled && size > 0 && size <= SMALL_BATCH_FILE_LIMIT;
            if !small_eligible {
                messages.push(ChatMessage {
                    id: id.clone(),
                    peer_id: peer_id.clone(),
                    peer_name: peer_name.clone(),
                    direction: "out".to_string(),
                    kind: "file".to_string(),
                    text: None,
                    file_name: Some(file_name.clone()),
                    file_size: Some(size),
                    file_path: Some(path.to_string_lossy().to_string()),
                    status: "pending".to_string(),
                    ts,
                    seq: 0,
                    sender_ts: ts,
                    error_message: None,
                    favorited: false,
                    rich: false,
                    transferred: 0,
                    duration_ms: 0,
                    batch_id: Some(batch_id.clone()),
                    batch_name: batch_name.clone(),
                    batch_total: Some(declared_total),
                    rel_path: rel.clone(),
                    pause_reason: None,
                    retry_count: 0,
                });
            }
            if small_eligible {
                untracked_count = untracked_count.saturating_add(1);
                untracked_bytes = untracked_bytes.saturating_add(size);
                untracked_files.push((
                    seq,
                    path.to_string_lossy().into_owned(),
                    rel.clone(),
                ));
                group_items.push(UploadFileItem {
                    id: id.clone(),
                    path: path.clone(),
                    size,
                    file_name,
                    rel_path: rel,
                });
                group_bytes = group_bytes.saturating_add(size);
                if group_items.len() >= SMALL_BATCH_MAX_FILES
                    || group_bytes >= SMALL_BATCH_MAX_BYTES
                {
                    push_bulk_group_job(
                        &peer_id,
                        &batch_id,
                        &mut group_items,
                        &mut group_bytes,
                        &mut jobs,
                    );
                }
            } else if online {
                // 中/大文件任务注册控制句柄，暂停 / 继续命令与调度器操作同一句柄
                let control = state.register_send_control(&id);
                jobs.push(UploadJob::new(
                    id,
                    peer_id.clone(),
                    Some(batch_id.clone()),
                    path,
                    size,
                    control,
                    UploadLane::for_size(size),
                ));
            }
        }
        if cancelled {
            discard_pending_jobs(state, &mut jobs);
            break;
        }
        if finished && !group_items.is_empty() && !paused_mid {
            push_bulk_group_job(
                &peer_id,
                &batch_id,
                &mut group_items,
                &mut group_bytes,
                &mut jobs,
            );
        }
        if bulk_scan_cancelled(state, &batch_id, &token) {
            cancelled = true;
            discard_pending_jobs(state, &mut jobs);
            break;
        }
        if !messages.is_empty() {
            state.history.upsert_many_owned(messages);
        }
        if untracked_count > 0 || untracked_bytes > 0 {
            state
                .history
                .bulk_add_scan_progress(&batch_id, untracked_count, untracked_bytes, untracked_files);
        }
        // 取消可能发生在上一检查之后：入队前再确认一次，避免 cancel_group 之后又有分组被排队
        if bulk_scan_cancelled(state, &batch_id, &token) {
            cancelled = true;
            discard_pending_jobs(state, &mut jobs);
            break;
        }
        let bulk_paused = paused_mid || state.history.is_bulk_user_paused(&batch_id);
        if online && !jobs.is_empty() {
            if bulk_paused {
                deferred_jobs.extend(jobs);
            } else {
                state
                    .upload_scheduler
                    .enqueue(app, state, batch_id.clone(), jobs, false);
            }
        }
        crate::core::events::notify_batch_summary(app, state, &batch_id);
    }

    state.clear_drop_cancel(&token);
    if cancelled {
        discard_pending_jobs(state, &mut deferred_jobs);
        if !state.history.is_bulk_canceled(&batch_id) {
            state.history.bulk_cancel(&batch_id);
        }
        state.history.persist_now();
        crate::core::events::emit_batch_summary_now(app, state, &batch_id);
        return;
    }
    if valid_seq == 0 {
        state.history.remove_bulk_batch(&batch_id);
        let _ = app.emit("batch-removed", &batch_id);
        let _ = app.emit("notice", t!("backend.sender.filesOnly"));
        return;
    }
    state.history.bulk_finish_scan(&batch_id);
    crate::core::events::emit_batch_summary_now(app, state, &batch_id);
}
