use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, Emitter};

use crate::core::model::{ChatMessage, Peer, TransferEvent};
use crate::core::state::{AppState, SendControl};
use crate::net::sender::emit_messages;
use crate::t;

use super::chunked::chunked_upload;
use super::common::{
    clear_progress_throttle, emit_file_update, emit_transfer, large_chunk_quantum, queue_completion, upload_log,
    SINGLE_UPLOAD_LIMIT, UploadOutcome,
};
use super::peer::{pause_outgoing_to_peer, peer_reachable};
use super::scheduler::{UploadJob, UploadLane};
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
    let size = job.size;
    let display_name = job
        .group_files
        .as_ref()
        .and_then(|files| files.first())
        .map(|file| file.file_name.clone())
        .or_else(|| message.as_ref().and_then(|item| item.file_name.clone()))
        .unwrap_or_default();
    upload_log(
        &app,
        format!(
            "dispatch id={} lane={:?} file={} size={}",
            message_id, lane, display_name, size
        ),
    );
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

/// 兜底结算某个主任务遗留的小批量 siblings。
/// siblings 没有独立调度任务，只有主任务的 run_upload 会结算它们；
/// 主任务被取消或 panic 时这条链会断，siblings 带着 sending 状态和
/// 已注册的 SendControl 永久滞留，既不被看门狗回收，也让整批卡在"传输中"。
/// 这里主动取出并结算，正常结算路径调用时 map 已空、不会重复处理。
pub(crate) fn settle_orphan_small_batch(app: &AppHandle, state: &Arc<AppState>, primary_id: &str) {
    let siblings = state.take_small_batch(primary_id);
    if siblings.is_empty() {
        return;
    }
    let mut changed = Vec::new();
    for file in siblings {
        let id = file.id.clone();
        if state.is_upload_cancelled(&id) {
            state.clear_upload_cancel(&id);
            clear_progress_throttle(&id);
            continue;
        }
        let paused = file.control.is_paused()
            || state
                .history
                .get(&id)
                .map(|item| item.pause_reason.is_some())
                .unwrap_or(false);
        file.control.finish();
        state.remove_send_control_if(&id, &file.control);
        clear_progress_throttle(&id);
        let Some(mut message) = state.history.get(&id) else {
            continue;
        };
        if message.status == "canceled" {
            continue;
        }
        let status = if paused { "paused" } else { "failed" };
        message.status = status.to_string();
        if paused {
            message.pause_reason = Some(
                message
                    .pause_reason
                    .clone()
                    .unwrap_or_else(|| "user".to_string()),
            );
        } else {
            message.error_message = Some(t!("chat.chat.sendFailed"));
        }
        changed.push(state.history.upsert(message));
    }
    if changed.is_empty() {
        return;
    }
    emit_messages(app, &changed);
    let mut summary_batches: Vec<String> = Vec::new();
    for message in &changed {
        let status = message.status.as_str();
        if crate::net::sender::is_bulk_message(message) {
            if let Some(batch_id) = message.batch_id.as_deref() {
                if !summary_batches.iter().any(|item| item == batch_id) {
                    summary_batches.push(batch_id.to_string());
                }
            }
        } else {
            emit_transfer(
                app,
                message,
                message.file_size.unwrap_or(0),
                message.transferred,
                status,
            );
        }
        if status == "failed" {
            crate::commands::messages::note_batch_file_failed(app, state, message);
        }
    }
    for batch_id in summary_batches {
        crate::core::events::notify_batch_summary(app, state, &batch_id);
    }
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
        return WorkerOutcomeKind::Finished;
    }
    if state.history.is_bulk_canceled(&batch_id) {
        control.finish();
        return WorkerOutcomeKind::Finished;
    }
    let ids: Vec<String> = files.iter().map(|file| file.id.clone()).collect();
    state.history.bulk_group_started(&batch_id, &ids);
    let pairs: Vec<(String, u64)> = files
        .iter()
        .map(|file| (file.id.clone(), file.size))
        .collect();
    let result = upload_bulk_group(&state, &peer, &batch_id, files).await;
    control.finish();
    if state.history.is_bulk_canceled(&batch_id) {
        return WorkerOutcomeKind::Finished;
    }
    match result {
        Ok(()) => state.history.bulk_group_settled(&batch_id, &pairs, "done"),
        Err(err) => {
            upload_log(
                &app,
                format!(
                    "bulk group failed batch={} files={} err={}",
                    batch_id,
                    files.len(),
                    err
                ),
            );
            state.history.bulk_group_settled(&batch_id, &pairs, "failed");
        }
    }
    crate::core::events::notify_batch_summary(&app, &state, &batch_id);
    WorkerOutcomeKind::Finished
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
        )
        .await
    } else {
        match upload_small_batch(&app, &state, &peer, &message, &path, size, &siblings).await {
            Ok(()) => Ok(UploadOutcome::Done),
            Err(err) if err == BATCH_UNSUPPORTED => {
                batch_unsupported = true;
                upload(
                    app.clone(),
                    &state,
                    &peer,
                    &path,
                    &message,
                    size,
                    control.clone(),
                )
                .await
            }
            Err(err) => Err(err),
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
            upload_log(
                &app,
                format!(
                    "done id={} file={} size={}",
                    message.id,
                    message.file_name.clone().unwrap_or_default(),
                    size
                ),
            );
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
            // 分片大文件在暂停时于分片边界退出：保持暂停态，槽位已由调度器释放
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
            upload_log(
                &app,
                format!(
                    "failed id={} file={} cancelled={} paused={} err={}",
                    message.id,
                    message.file_name.clone().unwrap_or_default(),
                    state.is_upload_cancelled(&message.id),
                    paused,
                    err
                ),
            );
            // 用户主动取消：卡片已删除，不再写回状态
            if state.is_upload_cancelled(&message.id) {
                state.take_resumed_wakeup(&message.id);
                state.clear_upload_cancel(&message.id);
                if !siblings.is_empty() {
                    finish_small_batch_error(&app, &state, siblings);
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
                t!("chat.chat.sendFailed")
            } else {
                format!("{}: {}", t!("chat.chat.sendFailed"), err)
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
) -> Result<UploadOutcome, String> {
    if state.is_upload_cancelled(&message.id) {
        upload_log(&app, format!("id={} cancelled before start", message.id));
        return Err(t!("common.receiverCancelled"));
    }
    let chunked = size >= SINGLE_UPLOAD_LIMIT;
    upload_log(
        &app,
        format!(
            "id={} start mode={} size={}",
            message.id,
            if chunked { "chunked" } else { "single" },
            size
        ),
    );
    if chunked {
        chunked_upload(
            app,
            state,
            peer,
            path,
            message,
            size,
            control,
            large_chunk_quantum(size),
        )
        .await
    } else {
        single_upload(app, state, peer, path, message, size, control)
            .await
            .map(|_| UploadOutcome::Done)
    }
}
