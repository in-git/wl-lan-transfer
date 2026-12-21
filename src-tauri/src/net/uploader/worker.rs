use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, Emitter};

use crate::core::model::{ChatMessage, Peer, TransferEvent};
use crate::core::state::{AppState, SendControl};
use crate::t;

use super::chunked::chunked_upload;
use super::common::{
    auto_retry_delay, clear_progress_throttle, emit_file_update, large_chunk_quantum,
    queue_completion, AUTO_RETRY_ATTEMPTS, RECEIVER_PAUSED_MARKER, SINGLE_UPLOAD_LIMIT,
    UploadOutcome,
};
use super::peer::{pause_outgoing_to_peer, peer_reachable};
use super::scheduler::{UploadFileItem, UploadJob, UploadLane};
use super::WorkerOutcomeKind;
use super::single::single_upload;
use super::small_batch::{
    finish_small_batch_error, finish_small_batch_paused, finish_small_batch_success,
    requeue_small_batch, upload_bulk_group, upload_small_batch, BATCH_UNSUPPORTED,
};

/// 由调度器派发一个上传 worker：同时在途的任务数等于通道槽位数。
pub(crate) fn spawn_upload(
    app: AppHandle,
    state: Arc<AppState>,
    peer: Peer,
    job: UploadJob,
    message: Option<ChatMessage>,
) {
    let lane = job.lane;
    let message_id = job.message_id.clone();
    tauri::async_runtime::spawn(async move {
        // watchguard：即使 run_upload 内部 panic（tokio task panic 会跳过其后的语句），
        // Drop 仍会归还槽位并重新入队，避免单个任务泄漏槽位导致整个队列卡死。
        let guard = SlotGuard {
            app: app.clone(),
            state: state.clone(),
            message_id: message_id.clone(),
            lane,
            done: false,
        };
        let outcome = run_upload(app.clone(), state.clone(), peer, job, message).await;
        guard.finish(outcome);
    });
}

/// 保证上传 worker 无论正常结束还是 panic 都归还槽位
struct SlotGuard {
    app: AppHandle,
    state: Arc<AppState>,
    message_id: String,
    lane: UploadLane,
    done: bool,
}

impl SlotGuard {
    fn finish(mut self, outcome: WorkerOutcomeKind) {
        self.done = true;
        self.release(outcome);
    }

    fn release(&self, outcome: WorkerOutcomeKind) {
        self.state.upload_scheduler.worker_finished(
            &self.app,
            &self.state,
            &self.message_id,
            self.lane,
            outcome,
        );
    }
}

impl Drop for SlotGuard {
    fn drop(&mut self) {
        if !self.done {
            // run_upload panic 或其他提前退出：按终态回收，任务从队列移除、槽位归还
            self.release(WorkerOutcomeKind::Finished);
        }
    }
}


/// bulk 小文件组任务自带的文件列表：不依赖历史明细即可补建暂停 / 失败条目
fn bulk_group_file_records(
    files: &[UploadFileItem],
) -> Vec<(String, u64, String, String, Option<String>)> {
    files
        .iter()
        .map(|file| {
            (
                file.id.clone(),
                file.size,
                file.file_name.clone(),
                file.path.to_string_lossy().to_string(),
                file.rel_path.clone(),
            )
        })
        .collect()
}

/// bulk 小文件组上传：按组上传并一次性结算历史计数，不逐文件写进度/事件
async fn run_bulk_group(
    app: AppHandle,
    state: Arc<AppState>,
    peer: Peer,
    job: &UploadJob,
) -> WorkerOutcomeKind {
    let Some(files) = job.group_files.as_ref() else {
        return WorkerOutcomeKind::Finished;
    };
    let batch_id = job.batch_id.clone().unwrap_or_default();
    let control = job.control.clone();
    if batch_id.is_empty() || files.is_empty() {
        control.finish();
        state.remove_send_control_if(&job.message_id, &control);
        return WorkerOutcomeKind::Finished;
    }
    if state.history.is_bulk_canceled(&batch_id) {
        control.finish();
        state.remove_send_control_if(&job.message_id, &control);
        return WorkerOutcomeKind::Finished;
    }
    let ids: Vec<String> = files.iter().map(|file| file.id.clone()).collect();
    let pairs: Vec<(String, u64)> = files
        .iter()
        .map(|file| (file.id.clone(), file.size))
        .collect();
    let bulk_paused = |state: &Arc<AppState>, control: &Arc<SendControl>| {
        control.is_paused() || state.is_bulk_pause_effective(&batch_id, &peer.id)
    };
    let mut started = false;
    let mut attempt = 0u32;
    loop {
        if state.history.is_bulk_canceled(&batch_id) {
            control.finish();
            state.remove_send_control_if(&job.message_id, &control);
            return WorkerOutcomeKind::Finished;
        }
        // 暂停时留在当前任务内等待恢复 / 取消：不重复入队，也不在暂停期间结算计数
        if bulk_paused(&state, &control) {
            if state.is_peer_unreachable(&peer.id) {
                // 暂停期间对端掉线：任务即将收尾，先补建暂停明细，避免继续时找不到文件
                if !state.history.is_bulk_canceled(&batch_id) {
                    state.history.bulk_group_paused_network(
                        &batch_id,
                        &bulk_group_file_records(files),
                        &t!("common.transferInterrupted"),
                    );
                }
                control.finish();
                state.remove_send_control_if(&job.message_id, &control);
                crate::core::events::notify_batch_summary(&app, &state, &batch_id);
                return WorkerOutcomeKind::Finished;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            continue;
        }
        if !started {
            state.history.bulk_group_started(&batch_id, &ids);
            started = true;
        }
        match upload_bulk_group(&state, &peer, &batch_id, files).await {
            Ok(()) => {
                // 请求已成功但期间进入暂停：等恢复后再结算，保证暂停期间 done 不增长
                while bulk_paused(&state, &control) && !state.history.is_bulk_canceled(&batch_id)
                {
                    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
                }
                if state.history.is_bulk_canceled(&batch_id) {
                    control.finish();
                    state.remove_send_control_if(&job.message_id, &control);
                    return WorkerOutcomeKind::Finished;
                }
                control.finish();
                state.remove_send_control_if(&job.message_id, &control);
                state.history.bulk_group_settled(&batch_id, &pairs, "done");
                crate::core::events::notify_batch_summary(&app, &state, &batch_id);
                return WorkerOutcomeKind::Finished;
            }
            Err(err) => {
                if state.history.is_bulk_canceled(&batch_id) {
                    control.finish();
                    state.remove_send_control_if(&job.message_id, &control);
                    return WorkerOutcomeKind::Finished;
                }
                if err == RECEIVER_PAUSED_MARKER {
                    // 接收端已暂停：同步本端批次暂停并等待恢复
                    state.set_batch_sender_paused(&peer.id, &batch_id, true);
                    crate::commands::messages::batch::apply_bulk_pause(
                        &app, &state, &batch_id, true,
                    );
                    continue;
                }
                // 用户暂停期间请求失败：保留任务与断点，不消耗失败次数也不判失败
                if bulk_paused(&state, &control) {
                    continue;
                }
                if !state.is_peer_unreachable(&peer.id) && !peer_reachable(&state, &peer).await {
                    state.mark_peer_unreachable(&peer.id);
                    pause_outgoing_to_peer(&app, &state, &peer.id);
                    // 在途组任务结束后调度器会移除 payload：先补建暂停明细，避免继续发送时找不到文件
                    state.history.bulk_group_paused_network(
                        &batch_id,
                        &bulk_group_file_records(files),
                        &t!("common.transferInterrupted"),
                    );
                    control.finish();
                    state.remove_send_control_if(&job.message_id, &control);
                    crate::core::events::notify_batch_summary(&app, &state, &batch_id);
                    return WorkerOutcomeKind::Finished;
                }
                if state.is_peer_unreachable(&peer.id) {
                    state.history.bulk_group_paused_network(
                        &batch_id,
                        &bulk_group_file_records(files),
                        &t!("common.transferInterrupted"),
                    );
                    control.finish();
                    state.remove_send_control_if(&job.message_id, &control);
                    crate::core::events::notify_batch_summary(&app, &state, &batch_id);
                    return WorkerOutcomeKind::Finished;
                }
                if err == BATCH_UNSUPPORTED {
                    // 对端不支持合批：按最终失败结算（旧版本兼容路径）
                    control.finish();
                    state.remove_send_control_if(&job.message_id, &control);
                    let failed_files = bulk_group_file_records(files);
                    state
                        .history
                        .bulk_group_failed(&batch_id, &failed_files, &t!("chat.sendFailed"));
                    crate::core::events::notify_batch_summary(&app, &state, &batch_id);
                    return WorkerOutcomeKind::Finished;
                }
                attempt = attempt.saturating_add(1);
                if attempt >= AUTO_RETRY_ATTEMPTS {
                    control.finish();
                    state.remove_send_control_if(&job.message_id, &control);
                    let detail = if err.trim().is_empty() {
                        t!("chat.sendFailed").to_string()
                    } else {
                        err
                    };
                    let failed_files = bulk_group_file_records(files);
                    state
                        .history
                        .bulk_group_failed(&batch_id, &failed_files, &detail);
                    crate::core::events::notify_batch_summary(&app, &state, &batch_id);
                    return WorkerOutcomeKind::Finished;
                }
                tokio::time::sleep(auto_retry_delay(attempt - 1)).await;
            }
        }
    }
}

async fn run_upload(
    app: AppHandle,
    state: Arc<AppState>,
    peer: Peer,
    job: UploadJob,
    message: Option<ChatMessage>,
) -> WorkerOutcomeKind {
    if job.group_files.is_some() {
        return run_bulk_group(app, state, peer, &job).await;
    }
    let path = job.path.clone();
    let size = job.size;
    let control = job.control.clone();
    let try_resume = job.resume_offset;
    let mut message = message.expect("single upload job is missing history message");
    let siblings = state.take_small_batch(&message.id);
    let mut batch_unsupported = false;
    let result = if siblings.is_empty() {
        upload(
            app.clone(),
            &state,
            &peer,
            &path,
            &message,
            size,
            control.clone(),
            try_resume,
        )
        .await
    } else {
        let mut small_result: Result<(), String> = Ok(());
        let mut unsupported = false;
        for attempt in 0..AUTO_RETRY_ATTEMPTS {
            match upload_small_batch(&app, &state, &peer, &message, &path, size, &siblings).await {
                Ok(()) => {
                    small_result = Ok(());
                    break;
                }
                Err(err) if err == BATCH_UNSUPPORTED => {
                    unsupported = true;
                    break;
                }
                Err(err) => {
                    small_result = Err(err);
                    if attempt + 1 >= AUTO_RETRY_ATTEMPTS
                        || state.is_upload_cancelled(&message.id)
                        || control.is_paused()
                    {
                        break;
                    }
                    tokio::time::sleep(auto_retry_delay(attempt)).await;
                    if state.is_upload_cancelled(&message.id) || control.is_paused() {
                        break;
                    }
                }
            }
        }
        if unsupported {
            batch_unsupported = true;
            upload(
                app.clone(),
                &state,
                &peer,
                &path,
                &message,
                size,
                control.clone(),
                try_resume,
            )
            .await
        } else {
            small_result.map(|_| UploadOutcome::Done)
        }
    };
    // 端点不支持合批时 siblings 独立重排，最终结果由各自的 worker 决定；
    // 否则必须等主文件的失败判定完成后，才能按同一终态结算 siblings。
    let siblings = if batch_unsupported {
        requeue_small_batch(&app, &state, siblings);
        Vec::new()
    } else {
        siblings
    };
    // 大文件只推进了一个分片量子：不写终态、不结束控制句柄，让出槽位后由调度器放回队尾
    if result == Ok(UploadOutcome::Requeue) {
        return WorkerOutcomeKind::Requeue;
    }
    // 暂停状态需在 finish 前读取：掉线暂停时上传请求可能中断，
    // 此时保留暂停状态而不是标记失败，等待用户继续
    let paused = control.is_paused();
    control.finish();
    state.remove_send_control_if(&message.id, &control);
    match result {
        Ok(UploadOutcome::Requeue) => unreachable!("已提前返回"),
        Ok(UploadOutcome::Done) => {
            state.take_resumed_wakeup(&message.id);
            let root = state.download_dir.read().unwrap().clone();
            crate::commands::files::cleanup_temp_clipboard_path(&root, &path);
            let stored = state
                .history
                .update_transfer(&message.id, size, "done")
                .unwrap_or_else(|| {
                    message.status = "done".to_string();
                    message.transferred = size;
                    state.history.upsert(message.clone())
                });
            // 批量完成事件走聚合缓冲，避免上万文件逐条 emit 打爆 IPC；bulk 只刷新摘要
            queue_completion(
                &app,
                &state,
                stored.clone(),
                TransferEvent {
                    id: stored.id.clone(),
                    peer_id: stored.peer_id.clone(),
                    direction: stored.direction.clone(),
                    file_name: stored.file_name.clone().unwrap_or_default(),
                    size,
                    transferred: size,
                    status: "done".to_string(),
                },
            );
            // 处于重试轮次时，继续推进收尾检查
            if let Some(batch_id) = stored.batch_id.as_deref() {
                crate::commands::messages::note_batch_file_settled(&app, &state, batch_id);
            }
            if !siblings.is_empty() {
                finish_small_batch_success(&app, &state, siblings);
            }
        }
        Ok(UploadOutcome::Paused) => {
            // 接收端返回 423：同步本端批次暂停，保留断点与暂停态等恢复后重新入队续传
            let bulk_batch = message.batch_id.clone().filter(|id| !id.is_empty());
            if let Some(batch_id) = bulk_batch.as_deref() {
                if state.history.is_bulk_batch(batch_id)
                    && !state.history.is_bulk_canceled(batch_id)
                {
                    state.set_batch_sender_paused(&peer.id, batch_id, true);
                    crate::commands::messages::batch::apply_bulk_pause(
                        &app, &state, batch_id, true,
                    );
                }
            }
            let mut next = state.history.get(&message.id).unwrap_or_else(|| message.clone());
            let reason = next
                .pause_reason
                .clone()
                .unwrap_or_else(|| "user".to_string());
            next.status = "paused".to_string();
            next.pause_reason = Some(reason.clone());
            next.error_message = if reason == "network" {
                Some(t!("common.transferInterrupted"))
            } else {
                None
            };
            next.file_size.get_or_insert(size);
            let stored = state.history.upsert(next);
            emit_file_update(&app, &state, &stored, size, stored.transferred, "paused");
            if !siblings.is_empty() {
                finish_small_batch_paused(&app, &state, siblings, &reason);
            }
            clear_progress_throttle(&message.id);
        }
        Err(err) => {
            // 用户主动取消：卡片已删除，不再写回状态
            if state.is_upload_cancelled(&message.id) {
                state.take_resumed_wakeup(&message.id);
                state.clear_upload_cancel(&message.id);
                let root = state.download_dir.read().unwrap().clone();
                crate::commands::files::cleanup_temp_clipboard_path(&root, &path);
                if !siblings.is_empty() {
                    finish_small_batch_error(&app, &state, siblings);
                }
                clear_progress_throttle(&message.id);
                return WorkerOutcomeKind::Finished;
            }
            // 接收端处于批次暂停：同步本端批次暂停，保留断点与任务状态，等恢复后重新入队续传
            if err == RECEIVER_PAUSED_MARKER {
                let bulk_batch = message.batch_id.clone().filter(|id| !id.is_empty());
                if let Some(batch_id) = bulk_batch.as_deref() {
                    if state.history.is_bulk_batch(batch_id)
                        && !state.history.is_bulk_canceled(batch_id)
                    {
                        state.set_batch_sender_paused(&peer.id, batch_id, true);
                        crate::commands::messages::batch::apply_bulk_pause(
                            &app, &state, batch_id, true,
                        );
                    }
                }
                let mut next = state.history.get(&message.id).unwrap_or_else(|| message.clone());
                next.status = "paused".to_string();
                next.pause_reason = Some("user".to_string());
                next.error_message = None;
                next.file_size.get_or_insert(size);
                let stored = state.history.upsert(next);
                emit_file_update(&app, &state, &stored, size, stored.transferred, "paused");
                if !siblings.is_empty() {
                    finish_small_batch_paused(&app, &state, siblings, "user");
                }
                clear_progress_throttle(&message.id);
                return WorkerOutcomeKind::Finished;
            }
            let resumed_wakeup = state.take_resumed_wakeup(&message.id);
            let current = state.history.get(&message.id);
            let user_paused = current
                .as_ref()
                .map(|item| item.pause_reason.as_deref() == Some("user"))
                .unwrap_or(false);
            // 用户手动暂停期间请求中断：保持暂停，不降级为失败
            if paused || user_paused {
                let stored = state
                    .history
                    .set_status(&message.id, "paused")
                    .unwrap_or_else(|| {
                        message.status = "paused".to_string();
                        state.history.upsert(message.clone())
                    });
                emit_file_update(&app, &state, &stored, size, stored.transferred, "paused");
                if !siblings.is_empty() {
                    finish_small_batch_paused(&app, &state, siblings, "user");
                }
                clear_progress_throttle(&message.id);
                return WorkerOutcomeKind::Finished;
            }
            // 断线恢复唤醒的旧连接已失效：只让本条回到暂停，下一次上线广播自动重建任务，
            // 不能因为一条旧连接失败就把整批刚恢复的传输再次暂停
            if resumed_wakeup {
                let mut next = current.unwrap_or_else(|| message.clone());
                next.status = "paused".to_string();
                next.pause_reason = Some("network".to_string());
                next.error_message = Some(t!("common.transferInterrupted"));
                next.file_size.get_or_insert(size);
                let stored = state.history.upsert(next);
                emit_file_update(&app, &state, &stored, size, stored.transferred, "paused");
                if !siblings.is_empty() {
                    finish_small_batch_paused(&app, &state, siblings, "network");
                }
                clear_progress_throttle(&message.id);
                return WorkerOutcomeKind::Finished;
            }
            // 对端不可达：整条链路上所有该设备的传输都进入断线暂停，等待上线自动续传
            if !peer_reachable(&state, &peer).await {
                state.mark_peer_unreachable(&peer.id);
                if !siblings.is_empty() {
                    finish_small_batch_paused(&app, &state, siblings, "network");
                }
                pause_outgoing_to_peer(&app, &state, &peer.id);
                let mut next = current.unwrap_or_else(|| message.clone());
                next.status = "paused".to_string();
                next.pause_reason = Some("network".to_string());
                next.error_message = Some(t!("common.transferInterrupted"));
                next.file_size.get_or_insert(size);
                let stored = state.history.upsert(next);
                emit_file_update(&app, &state, &stored, size, stored.transferred, "paused");
                clear_progress_throttle(&message.id);
                return WorkerOutcomeKind::Finished;
            }
            // 失败时保留已落盘的传输进度，重试可从断点继续；带上真实原因便于定位
            let reason = if err.trim().is_empty() {
                t!("chat.sendFailed")
            } else {
                format!("{}: {}", t!("chat.sendFailed"), err)
            };
            let stored = state
                .history
                .set_status_with_error(&message.id, "failed", Some(reason.clone()))
                .unwrap_or_else(|| {
                    message.status = "failed".to_string();
                    message.error_message = Some(reason);
                    state.history.upsert(message.clone())
                });
            // 先标记“重传中”再下发失败状态：两端卡片不会先闪一下九宫格
            if stored.batch_id.is_some() {
                crate::commands::messages::note_batch_file_failed(&app, &state, &stored);
            }
            emit_file_update(&app, &state, &stored, size, stored.transferred, "failed");
            if !siblings.is_empty() {
                finish_small_batch_error(&app, &state, siblings);
            }
            // 批量文件不逐条弹失败提示，批次卡片与进度弹窗已汇总
            if stored.batch_id.as_deref().unwrap_or_default().is_empty() {
                let _ = app.emit(
                    "notice",
                    t!("backend.sender.sendFailedNamed", name = stored.file_name.clone().unwrap_or_default(), err = err),
                );
            }
        }
    }
    clear_progress_throttle(&message.id);
    WorkerOutcomeKind::Finished
}

async fn upload(
    app: AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    path: &PathBuf,
    message: &ChatMessage,
    size: u64,
    control: Arc<SendControl>,
    try_resume: bool,
) -> Result<UploadOutcome, String> {
    if state.is_upload_cancelled(&message.id) {
        return Err(t!("common.receiverCancelled"));
    }
    let chunked = size >= SINGLE_UPLOAD_LIMIT;
    if chunked {
        let mut last_err = String::new();
        for attempt in 0..AUTO_RETRY_ATTEMPTS {
            match chunked_upload(
                app.clone(),
                state,
                peer,
                path,
                message,
                size,
                control.clone(),
                large_chunk_quantum(size),
            )
            .await
            {
                Ok(outcome) => return Ok(outcome),
                Err(err) => {
                    last_err = err;
                    if attempt + 1 >= AUTO_RETRY_ATTEMPTS
                        || state.is_upload_cancelled(&message.id)
                        || control.is_paused()
                    {
                        return Err(last_err);
                    }
                    tokio::time::sleep(auto_retry_delay(attempt)).await;
                    if state.is_upload_cancelled(&message.id) || control.is_paused() {
                        return Err(last_err);
                    }
                }
            }
        }
        Err(last_err)
    } else {
        single_upload(
            app,
            state,
            peer,
            path,
            message,
            size,
            control,
            try_resume,
        )
        .await
        .map(|_| UploadOutcome::Done)
    }
}
