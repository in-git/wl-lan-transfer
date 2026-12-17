use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use base64::Engine;
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncReadExt;

use crate::core::model::{ChatMessage, Peer, TransferEvent, UploadMeta};
use crate::core::state::{AppState, SendControl, SmallBatchFile};
use crate::net::sender::emit_messages;
use crate::t;

mod chunked;
mod single;
pub(crate) mod scheduler;

use chunked::chunked_upload;
use single::single_upload;
pub(crate) use scheduler::{
    new_group_id, UploadJob, UploadLane, UploadQueueSnapshot, WorkerOutcomeKind,
};

/// 进度落盘节流：每 1.5 秒最多写入一次，避免频繁序列化整份历史
const PROGRESS_SAVE_INTERVAL_MS: u64 = 1500;
static PROGRESS_SAVED_AT: Mutex<Option<HashMap<String, u64>>> = Mutex::new(None);

fn clear_progress_throttle(id: &str) {
    if let Ok(mut guard) = PROGRESS_SAVED_AT.lock() {
        if let Some(map) = guard.as_mut() {
            map.remove(id);
        }
    }
}

/// 100MB 以下直接整体上传，超过则分片上传
const SINGLE_UPLOAD_LIMIT: u64 = 100 * 1024 * 1024;
const CHUNK_SIZE: usize = 8 * 1024 * 1024;
/// 大文件每次占槽最少连续发送的分片数，传完即让出槽位给队列里其它任务
const LARGE_CHUNK_QUANTUM_MIN: usize = 3;
/// 超大文件单次让槽前最多发送的分片数：避免每 3 片就重新 open/seek/init，
/// 大批量大文件时 task 创建与调度开销会成倍放大
const LARGE_CHUNK_QUANTUM_MAX: usize = 24;
/// 一次量子至少持续传输的字节数（约 96MB）：低于该值的文件用小量子保证公平
const LARGE_QUANTUM_MIN_BYTES: u64 = 12 * 8 * 1024 * 1024;

/// 按文件大小动态决定量子：小的大文件用最小量子保证公平，
/// 超过一个量子目标字节数的大文件用固定量子（一次多传几片），减少让槽/重开文件的次数。
/// 分片序号仍连续，传输协议不变，接收端无需改动。
fn large_chunk_quantum(size: u64) -> usize {
    if size <= LARGE_QUANTUM_MIN_BYTES {
        LARGE_CHUNK_QUANTUM_MIN
    } else {
        ((LARGE_QUANTUM_MIN_BYTES / CHUNK_SIZE as u64) as usize)
            .clamp(LARGE_CHUNK_QUANTUM_MIN, LARGE_CHUNK_QUANTUM_MAX)
    }
}

/// 单次上传的结果：分片上传可能只推进一个量子就主动让槽
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum UploadOutcome {
    Done,
    Paused,
    Requeue,
}

fn encode_header_value(value: &str) -> String {
    urlencoding::encode(value).into_owned()
}

fn transfer_error(key: &str, err: reqwest::Error) -> String {
    let mut message = format!("{}: {err}", crate::common::i18n::tr(key));
    let mut source = std::error::Error::source(&err);
    while let Some(cause) = source {
        message.push_str(&format!(": {cause}"));
        source = cause.source();
    }
    message
}

/// 上传调试日志：仅转发前端 devtools 控制台。
/// 默认关闭——批量发送上万文件时每次上传会打出约 6 条事件，全部经 IPC 序列化推给 webview，
/// 会把界面事件队列打爆；需要排查时设置 LAN_TRANSFER_UPLOAD_LOG=1 再启用。
pub(crate) fn upload_log(app: &AppHandle, message: String) {
    static ENABLED: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    let enabled = *ENABLED.get_or_init(|| {
        std::env::var("LAN_TRANSFER_UPLOAD_LOG")
            .map(|value| value == "1" || value.eq_ignore_ascii_case("true"))
            .unwrap_or(false)
    });
    if !enabled {
        return;
    }
    let _ = app.emit("upload-log", format!("[upload] {message}"));
}

/// 完成事件聚合：每个文件完成不再单独发 chat-message + transfer 两条事件，
/// 而是攒进缓冲按 200ms 批量下发，避免上万文件产生数万条 IPC。
static COMPLETION_BUF: Mutex<Vec<(ChatMessage, TransferEvent)>> = Mutex::new(Vec::new());
static COMPLETION_FLUSH_SCHEDULED: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);
const COMPLETION_FLUSH_MS: u64 = 200;
/// 缓冲达到该数量立即下发，不等待定时器
const COMPLETION_FLUSH_LIMIT: usize = 500;

/// 把一条完成消息与对应的进度事件放入聚合缓冲；缓冲满时立即批量下发
fn queue_completion(app: &AppHandle, stored: ChatMessage, event: TransferEvent) {
    use std::sync::atomic::Ordering;

    let flush_now = {
        let Ok(mut buf) = COMPLETION_BUF.lock() else {
            return;
        };
        buf.push((stored, event));
        buf.len() >= COMPLETION_FLUSH_LIMIT
    };
    if flush_now {
        flush_completions(app);
        return;
    }
    // 未排定刷新时排一个延时刷新，保证最后一批也会被发出
    if !COMPLETION_FLUSH_SCHEDULED.swap(true, Ordering::AcqRel) {
        let handle = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(COMPLETION_FLUSH_MS)).await;
            COMPLETION_FLUSH_SCHEDULED.store(false, Ordering::Release);
            flush_completions(&handle);
        });
    }
}

/// 一次性把缓冲里的完成消息与进度事件批量下发
fn flush_completions(app: &AppHandle) {
    let items = match COMPLETION_BUF.lock() {
        Ok(mut buf) if !buf.is_empty() => std::mem::take(&mut *buf),
        _ => return,
    };
    let (messages, events): (Vec<ChatMessage>, Vec<TransferEvent>) =
        items.into_iter().unzip();
    let _ = app.emit("chat-messages", &messages);
    let _ = app.emit("transfers", &events);
}

/// 由调度器派发一个上传 worker：同时在途的任务数等于通道槽位数。
pub(crate) fn spawn_upload(
    app: AppHandle,
    state: Arc<AppState>,
    peer: Peer,
    path: PathBuf,
    message: ChatMessage,
    size: u64,
    control: Arc<SendControl>,
) {
    let lane = UploadLane::for_size(size);
    let message_id = message.id.clone();
    upload_log(
        &app,
        format!(
            "dispatch id={} lane={:?} file={} size={}",
            message_id,
            lane,
            message.file_name.clone().unwrap_or_default(),
            size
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
        let outcome =
            run_upload(app.clone(), state.clone(), peer, path, message, size, control).await;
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
/// 这里主动取出并写入 failed，正常结算路径调用时 map 已空、不会重复处理。
pub(crate) fn settle_orphan_small_batch(app: &AppHandle, state: &Arc<AppState>, primary_id: &str) {
    let siblings = state.take_small_batch(primary_id);
    if siblings.is_empty() {
        return;
    }
    let mut changed = Vec::new();
    for file in siblings {
        let id = file.message.id.clone();
        if state.is_upload_cancelled(&id) {
            state.clear_upload_cancel(&id);
            clear_progress_throttle(&id);
            continue;
        }
        file.control.finish();
        state.remove_send_control_if(&id, &file.control);
        clear_progress_throttle(&id);
        let mut message = file.message.clone();
        let stored = state
            .history
            .set_status(&id, "failed")
            .unwrap_or_else(|| {
                message.status = "failed".to_string();
                state.history.upsert(message)
            });
        changed.push(stored);
    }
    if changed.is_empty() {
        return;
    }
    emit_messages(app, &changed);
    for message in &changed {
        emit_transfer(
            app,
            message,
            message.file_size.unwrap_or(0),
            message.transferred,
            "failed",
        );
        crate::commands::messages::note_batch_file_failed(app, state, message);
    }
}

async fn run_upload(
    app: AppHandle,
    state: Arc<AppState>,
    peer: Peer,
    path: PathBuf,
    mut message: ChatMessage,
    size: u64,
    control: Arc<SendControl>,
) -> WorkerOutcomeKind {
    let siblings = state.take_small_batch(&message.id);
    let primary_job = if siblings.is_empty() {
        None
    } else {
        Some(UploadJob::new(
            message.clone(),
            path.clone(),
            size,
            control.clone(),
            UploadLane::Small,
        ))
    };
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
        let primary_job = primary_job.expect("small batch primary job");
        match upload_small_batch(&app, &state, &peer, &primary_job, &siblings).await {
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
    if !siblings.is_empty() {
        if batch_unsupported {
            requeue_small_batch(&app, &state, siblings);
        } else if result == Ok(UploadOutcome::Done) {
            finish_small_batch_success(&app, &state, siblings);
        } else {
            finish_small_batch_error(&app, &state, siblings);
        }
    }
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
            // 批量完成事件走聚合缓冲，避免上万文件逐条 emit 打爆 IPC
            queue_completion(
                &app,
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
            // 该批出现过失败时，继续推进自动重传的收尾检查
            if let Some(batch_id) = stored.batch_id.as_deref() {
                crate::commands::messages::note_batch_file_settled(&app, &state, batch_id);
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
            let _ = app.emit("chat-message", &stored);
            emit_transfer(&app, &stored, size, stored.transferred, "paused");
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
                let _ = app.emit("chat-message", &stored);
                emit_transfer(&app, &stored, size, stored.transferred, "paused");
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
                let _ = app.emit("chat-message", &stored);
                emit_transfer(&app, &stored, size, stored.transferred, "paused");
                clear_progress_throttle(&message.id);
                return WorkerOutcomeKind::Finished;
            }
            // 对端不可达：整条链路上所有该设备的传输都进入断线暂停，等待上线自动续传
            if !peer_reachable(&state, &peer).await {
                state.mark_peer_unreachable(&peer.id);
                pause_outgoing_to_peer(&app, &state, &peer.id);
                let mut next = current.unwrap_or_else(|| message.clone());
                next.status = "paused".to_string();
                next.pause_reason = Some("network".to_string());
                next.error_message = Some(t!("common.transferInterrupted"));
                next.file_size.get_or_insert(size);
                let stored = state.history.upsert(next);
                let _ = app.emit("chat-message", &stored);
                emit_transfer(&app, &stored, size, stored.transferred, "paused");
                clear_progress_throttle(&message.id);
                return WorkerOutcomeKind::Finished;
            }
            // 失败时保留已落盘的传输进度，重试可从断点继续
            let stored = state
                .history
                .set_status(&message.id, "failed")
                .unwrap_or_else(|| {
                    message.status = "failed".to_string();
                    state.history.upsert(message.clone())
                });
            // 先标记“重传中”再下发失败状态：两端卡片不会先闪一下九宫格
            if stored.batch_id.is_some() {
                crate::commands::messages::note_batch_file_failed(&app, &state, &stored);
            }
            let _ = app.emit("chat-message", &stored);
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

/// 探测对端是否仍可连接：掉线时上传会中断，此时应保留暂停状态而非直接失败
async fn peer_reachable(state: &AppState, peer: &Peer) -> bool {
    if peer.port == 0 {
        return false;
    }
    state
        .transfer_client
        .get(format!("http://{}:{}/api/info", peer.ip, peer.port))
        .timeout(std::time::Duration::from_secs(2))
        .send()
        .await
        .is_ok()
}

/// 对端离线时立即暂停发往该设备的全部传输任务（不限文件大小）
pub(crate) fn pause_outgoing_to_peer(app: &AppHandle, state: &Arc<AppState>, peer_id: &str) {
    // 整组冻结：后续排队任务不再取槽、不再逐文件发起注定失败的请求
    state.upload_scheduler.peer_blocked(app, peer_id);
    let pending: Vec<ChatMessage> = state
        .history
        .all()
        .into_iter()
        .filter(|message| {
            message.direction == "out"
                && message.kind == "file"
                && message.status == "sending"
                && message.peer_id == peer_id
        })
        .collect();
    let mut changed = Vec::new();
    for mut message in pending {
        let Some(control) = state.send_control(&message.id) else {
            continue;
        };
        if control.set_paused(true).is_err() {
            continue;
        }
        message.status = "paused".to_string();
        message.pause_reason = Some("network".to_string());
        message.error_message = Some(t!("common.transferInterrupted"));
        changed.push(message);
    }
    if changed.is_empty() {
        return;
    }
    // 批量文件一次写回，事件分片下发，避免断线瞬间上万条一次性打给前端
    let stored = state.history.upsert_many(changed);
    emit_messages(app, &stored);
    let events: Vec<TransferEvent> = stored
        .iter()
        .map(|message| TransferEvent {
            id: message.id.clone(),
            peer_id: message.peer_id.clone(),
            direction: message.direction.clone(),
            file_name: message.file_name.clone().unwrap_or_default(),
            size: message.file_size.unwrap_or(0),
            transferred: message.transferred,
            status: "paused".to_string(),
        })
        .collect();
    let _ = app.emit("transfers", &events);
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

const BATCH_UNSUPPORTED: &str = "batch-endpoint-unsupported";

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

/// PC→PC 小文件批量请求：元数据随请求头发送，body 按顺序拼接各文件内容
async fn upload_small_batch(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    primary: &UploadJob,
    siblings: &[SmallBatchFile],
) -> Result<(), String> {
    let mut metas = Vec::with_capacity(siblings.len() + 1);
    metas.push(build_upload_meta(state, &primary.message, primary.size));
    for file in siblings {
        metas.push(build_upload_meta(state, &file.message, file.size));
    }
    let raw = serde_json::to_vec(&metas).map_err(|err| err.to_string())?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(raw);
    let total: u64 = metas.iter().map(|meta| meta.size).sum();
    let files: Vec<PathBuf> = std::iter::once(primary.path.clone())
        .chain(siblings.iter().map(|file| file.path.clone()))
        .collect();

    let stream = async_stream::stream! {
        for path in files {
            let Ok(mut reader) = tokio::fs::File::open(&path).await else { return };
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
    if !resp.status().is_success() {
        return Err(t!("backend.sender.receiverFailedStatus", status = resp.status()));
    }
    let _ = app;
    Ok(())
}

fn finish_small_batch_success(app: &AppHandle, state: &Arc<AppState>, siblings: Vec<SmallBatchFile>) {
    for file in siblings {
        let id = file.message.id.clone();
        if state.is_upload_cancelled(&id) {
            state.clear_upload_cancel(&id);
            clear_progress_throttle(&id);
            continue;
        }
        file.control.finish();
        state.remove_send_control_if(&id, &file.control);
        state.take_resumed_wakeup(&id);
        clear_progress_throttle(&id);
        let mut message = file.message.clone();
        let stored = state
            .history
            .update_transfer(&id, file.size, "done")
            .unwrap_or_else(|| {
                message.status = "done".to_string();
                message.transferred = file.size;
                state.history.upsert(message)
            });
        queue_completion(
            app,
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

fn finish_small_batch_error(
    app: &AppHandle,
    state: &Arc<AppState>,
    siblings: Vec<SmallBatchFile>,
) {
    for file in siblings {
        let id = file.message.id.clone();
        let paused = file.control.is_paused();
        file.control.finish();
        state.remove_send_control_if(&id, &file.control);
        if state.is_upload_cancelled(&id) {
            state.clear_upload_cancel(&id);
            clear_progress_throttle(&id);
            continue;
        }
        let status = if paused { "paused" } else { "failed" };
        let mut message = file.message.clone();
        let stored = state.history.set_status(&id, status).unwrap_or_else(|| {
            message.status = status.to_string();
            state.history.upsert(message)
        });
        let _ = app.emit("chat-message", &stored);
        emit_transfer(app, &stored, file.size, stored.transferred, status);
        clear_progress_throttle(&id);
        // 与单文件失败路径对齐：失败结算后推进重试轮次的收尾检查，
        // 否则本批最后一条事件是 sibling 失败时 retrying 会一直挂着，卡片停在"传输中"
        if stored.batch_id.is_some() {
            crate::commands::messages::note_batch_file_failed(app, state, &stored);
        }
    }
}

fn requeue_small_batch(
    app: &AppHandle,
    state: &Arc<AppState>,
    siblings: Vec<SmallBatchFile>,
) {
    let jobs: Vec<UploadJob> = siblings
        .into_iter()
        .map(|file| {
            UploadJob::new(
                file.message,
                file.path,
                file.size,
                file.control,
                UploadLane::Small,
            )
        })
        .collect();
    if jobs.is_empty() {
        return;
    }
    let group_id = jobs[0].group_id.clone();
    state.upload_scheduler.enqueue(app, state, group_id, jobs, true);
}

/// 上报发送进度，并按节流把进度写入历史，应用退出后可恢复
pub(crate) fn emit_progress(app: &AppHandle, state: &AppState, event: TransferEvent) {
    // 已取消的文件不再上报进度：在途分片的迟到回写会把落盘的 canceled 覆盖回去，
    // 同时给前端发出错误的 sending 事件，导致刷新后卡片又显示为传输中。
    if state.is_upload_cancelled(&event.id) {
        return;
    }
    // 主窗口隐藏到托盘时跳过高频进度事件：WebView 会积压，重新显示时一次性处理会卡顿。
    // 进度仍会落盘，重新显示后由批次摘要轮询与后续事件追平。
    let progress = event.status == "sending" || event.status == "receiving";
    if !progress || crate::platform::window::main_visible() {
        let _ = app.emit("transfer", &event);
    }
    let now = crate::common::util::now_ms().max(0) as u64;
    let should_save = {
        let Ok(mut guard) = PROGRESS_SAVED_AT.lock() else {
            return;
        };
        let map = guard.get_or_insert_with(HashMap::new);
        match map.get(&event.id) {
            Some(last) if now.saturating_sub(*last) < PROGRESS_SAVE_INTERVAL_MS => false,
            _ => {
                map.insert(event.id.clone(), now);
                true
            }
        }
    };
    if should_save {
        state
            .history
            .update_transfer(&event.id, event.transferred, &event.status);
    }
}

pub(crate) fn emit_transfer(
    app: &AppHandle,
    message: &ChatMessage,
    size: u64,
    transferred: u64,
    status: &str,
) {
    let _ = app.emit(
        "transfer",
        TransferEvent {
            id: message.id.clone(),
            peer_id: message.peer_id.clone(),
            direction: message.direction.clone(),
            file_name: message.file_name.clone().unwrap_or_default(),
            size,
            transferred,
            status: status.to_string(),
        },
    );
}

#[cfg(test)]
mod tests {
    use super::encode_header_value;
    use reqwest::header::HeaderValue;

    #[test]
    fn header_values_support_android_and_unicode_names() {
        let values = [
            "output-metadata.json",
            "中文 文件+%.json",
            "手机 昵称",
            "PC+%",
        ];

        for value in values {
            let encoded = encode_header_value(value);
            HeaderValue::from_bytes(encoded.as_bytes()).expect("编码后的 Header 必须合法");
            assert_eq!(urlencoding::decode(&encoded).expect("UTF-8 解码"), value);
        }
        assert_eq!(encode_header_value("a b+%"), "a%20b%2B%25");
    }
}
