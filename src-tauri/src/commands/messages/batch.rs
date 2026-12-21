use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, Emitter, State};

use crate::core::model::{ChatMessage, TransferEvent};
use crate::core::state::AppState;
use crate::net::sender;
use crate::t;

use super::batch_retry::{begin_batch_retry, clear_batch_retry, note_batch_file_settled};
use super::common::{send_batch_control, send_batch_control_once, BatchControlPayload};

/// 同步 bulk 批次级暂停到扫描、调度器与摘要：发送端自暂停与对端发起暂停共用
pub(crate) fn apply_bulk_pause(
    app: &AppHandle,
    state: &Arc<AppState>,
    batch_id: &str,
    paused: bool,
) {
    if !state.history.is_bulk_batch(batch_id) {
        return;
    }
    state.history.set_bulk_user_paused(batch_id, paused);
    if paused {
        state.upload_scheduler.pause_group(app, batch_id);
    } else {
        state.upload_scheduler.resume_group(app, state, batch_id);
    }
    crate::core::events::notify_batch_summary(app, state, batch_id);
}

/// 接收方暂停 / 继续整批接收：本地标记 + 通知对方暂停该批次剩余文件
#[tauri::command]
pub async fn set_receive_batch_paused(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    batch_id: String,
    peer_id: String,
    paused: bool,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let targets: Vec<ChatMessage> = inner
        .history
        .batch_messages(&batch_id, "in")
        .into_iter()
        .filter(|message| matches!(message.status.as_str(), "receiving" | "paused"))
        .collect();
    let ids: Vec<(String, Option<String>)> = targets
        .iter()
        .map(|message| (message.id.clone(), message.pause_reason.clone()))
        .collect();
    // 后到的同批次文件也直接建为暂停态，避免暂停后卡片又被刷成接收中
    let bulk = inner.history.is_bulk_batch(&batch_id)
        || targets
            .first()
            .map(crate::net::sender::is_bulk_message)
            .unwrap_or(false);
    let previous_local = inner.is_batch_upload_paused(&peer_id, Some(&batch_id));
    inner.set_batch_upload_paused(&peer_id, &batch_id, paused);
    // bulk 批次没有逐文件明细：状态落在批次级标记上，本端或发送方仍在暂停时保持暂停
    if bulk {
        let sender_paused = inner.is_batch_sender_paused(&peer_id, Some(&batch_id));
        inner
            .history
            .set_bulk_user_paused(&batch_id, paused || sender_paused);
    }
    for message in targets {
        // 暂停期间接收看门狗不判定为传输中断
        inner.set_upload_paused(&message.id, paused);
        let mut message = message;
        message.status = if paused { "paused" } else { "receiving" }.to_string();
        message.pause_reason = if paused {
            Some("user".to_string())
        } else {
            None
        };
        message.error_message = None;
        let stored = inner.history.upsert(message);
        if !bulk {
            let _ = app.emit("chat-message", &stored);
        }
    }
    if bulk {
        crate::core::events::notify_batch_summary(&app, &inner, &batch_id);
    }
    let payload = BatchControlPayload {
        batch_id: batch_id.clone(),
        paused,
        from: inner.self_id.clone(),
    };
    if let Err(err) = send_batch_control(&inner, &peer_id, "/api/batch/pause", &payload).await {
        // 对方没收到暂停指令就不改本地状态，避免界面显示暂停但文件还在传
        inner.set_batch_upload_paused(&peer_id, &batch_id, previous_local);
        if bulk {
            let sender_paused = inner.is_batch_sender_paused(&peer_id, Some(&batch_id));
            inner
                .history
                .set_bulk_user_paused(&batch_id, previous_local || sender_paused);
        }
        for (id, reason) in ids {
            inner.set_upload_paused(&id, !paused);
            let Some(mut stored) = inner.history.get(&id) else {
                continue;
            };
            // 已取消是终态，回滚不能把它改回暂停 / 接收中
            if stored.status == "canceled" {
                continue;
            }
            stored.status = if paused { "receiving" } else { "paused" }.to_string();
            stored.pause_reason = reason;
            stored.error_message = None;
            let stored = inner.history.upsert(stored);
            if !bulk {
                let _ = app.emit("chat-message", &stored);
            }
        }
        if bulk {
            crate::core::events::notify_batch_summary(&app, &inner, &batch_id);
        }
        // 对端可能已部分生效：补发一次反向控制恢复一致（失败不覆盖原始错误）
        let reverse = BatchControlPayload {
            batch_id: batch_id.clone(),
            paused: !paused,
            from: inner.self_id.clone(),
        };
        let _ = send_batch_control_once(&inner, &peer_id, "/api/batch/pause", &reverse).await;
        return Err(err);
    }
    Ok(())
}

/// 接收方取消整批接收：删除本批次的接收卡片，并让对方停止剩余文件
#[tauri::command]
pub async fn cancel_receive_batch(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    batch_id: String,
    peer_id: String,
) -> Result<(), String> {
    let inner = state.inner().clone();
    inner.clear_batch_pauses(&peer_id, &batch_id);
    let is_bulk = inner.history.is_bulk_batch(&batch_id);
    let ids: Vec<String> = if is_bulk {
        inner.history.bulk_entry_ids(&batch_id)
    } else {
        inner
            .history
            .batch_messages(&batch_id, "in")
            .into_iter()
            .map(|message| message.id)
            .collect()
    };
    for id in &ids {
        // 标记取消后，对方对已完成分片之外的上传会被直接拒绝
        inner.mark_upload_cancelled(id);
        inner.set_upload_paused(id, false);
        // 删除断点续传的临时文件与会话
        crate::net::server::discard_upload_session(&inner, id).await;
    }
    if is_bulk {
        inner.mark_receive_batch_cancelled(&batch_id);
        inner.history.remove_bulk_batch(&batch_id);
    } else {
        inner.history.remove_many(&ids);
    }
    if !ids.is_empty() {
        let _ = app.emit("messages-removed", &ids);
    }
    let _ = app.emit("batch-removed", &batch_id);
    let payload = BatchControlPayload {
        batch_id,
        paused: false,
        from: inner.self_id.clone(),
    };
    if let Err(err) = send_batch_control(&inner, &peer_id, "/api/batch/cancel", &payload).await {
        // 本地已清理完成，对方没收到只是提醒一下，避免剩余文件继续白传
        let _ = app.emit("notice", err);
    }
    Ok(())
}

/// 发送方暂停 / 继续整批发送：只影响仍在传输或排队（对方离线）的文件，
/// 已完成 / 失败 / 已取消的不动
#[tauri::command]
pub async fn set_send_batch_paused(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    batch_id: String,
    paused: bool,
) -> Result<(), String> {
    let inner = state.inner().clone();
    // 上万条消息状态写回 / 摘要刷新放阻塞线程，避免点击暂停 / 继续时界面卡住
    let local_app = app.clone();
    let local_inner = inner.clone();
    let local_batch = batch_id.clone();
    let (peer_id, previous_local) = tauri::async_runtime::spawn_blocking(move || {
        apply_send_batch_pause_local(&local_app, &local_inner, &local_batch, paused)
    })
    .await
    .map_err(|err| err.to_string())??;
    let Some(peer_id) = peer_id else {
        return Ok(());
    };
    let online = inner
        .peers
        .lock()
        .unwrap()
        .get(&peer_id)
        .map(|peer| peer.port > 0)
        .unwrap_or(false);
    // 对端离线时控制指令无法确认：按操作失败回滚本地状态，避免界面显示暂停 / 继续但实际未同步
    if !online {
        let rollback_app = app.clone();
        let rollback_inner = inner.clone();
        let rollback_batch = batch_id.clone();
        let rollback_prev = previous_local;
        let _ = tauri::async_runtime::spawn_blocking(move || {
            apply_send_batch_pause_local(
                &rollback_app,
                &rollback_inner,
                &rollback_batch,
                rollback_prev,
            )
        })
        .await;
        return Err(t!("backend.commands.notifyPeerFailed"));
    }
    let payload = BatchControlPayload {
        batch_id: batch_id.clone(),
        paused,
        from: inner.self_id.clone(),
    };
    if let Err(err) = send_batch_control(&inner, &peer_id, "/api/batch/pause", &payload).await {
        // 对端未确认：回滚本地暂停 / 继续，避免界面显示已生效但实际仍在传输
        let rollback_app = app.clone();
        let rollback_inner = inner.clone();
        let rollback_batch = batch_id.clone();
        let rollback_prev = previous_local;
        let _ = tauri::async_runtime::spawn_blocking(move || {
            apply_send_batch_pause_local(
                &rollback_app,
                &rollback_inner,
                &rollback_batch,
                rollback_prev,
            )
        })
        .await;
        // 对端可能已部分生效：补发一次反向控制收敛（失败不再覆盖原始错误）
        let reverse = BatchControlPayload {
            batch_id,
            paused: !paused,
            from: inner.self_id.clone(),
        };
        let _ = send_batch_control_once(&inner, &peer_id, "/api/batch/pause", &reverse).await;
        return Err(err);
    }
    Ok(())
}

/// 本地应用发送方暂停 / 继续：写消息状态、批次暂停标记、扫描与调度器，并返回对端 id 与操作前的本地暂停标记
fn apply_send_batch_pause_local(
    app: &AppHandle,
    inner: &Arc<AppState>,
    batch_id: &str,
    local_paused: bool,
) -> Result<(Option<String>, bool), String> {
    let bulk = inner.history.is_bulk_batch(batch_id);
    let targets: Vec<ChatMessage> = inner
        .history
        .batch_messages(batch_id, "out")
        .into_iter()
        .filter(|message| matches!(message.status.as_str(), "sending" | "paused" | "pending"))
        .collect();
    // bulk 纯小文件批次没有明细消息：对端从批次记录定位
    let peer_id = inner
        .history
        .bulk_peer_id(batch_id)
        .or_else(|| targets.first().map(|message| message.peer_id.clone()));
    let peer_key = peer_id.clone().unwrap_or_default();
    let previous_local = if bulk && !peer_key.is_empty() {
        inner.is_batch_upload_paused(&peer_key, Some(batch_id))
    } else {
        !local_paused
    };
    if bulk && !peer_key.is_empty() {
        inner.set_batch_upload_paused(&peer_key, batch_id, local_paused);
    }
    // 本地暂停优先：对端仍要求暂停时“继续”不生效
    let paused = if bulk && !peer_key.is_empty() {
        local_paused || inner.is_batch_sender_paused(&peer_key, Some(batch_id))
    } else {
        local_paused
    };
    let peer = peer_id
        .as_deref()
        .and_then(|id| inner.peers.lock().unwrap().get(id).cloned());
    // 对端不在线时“继续”不能把文件置为 sending：没有上传任务会一直悬着，
    // 应回到 pending 待发队列，等上线广播后自动补发
    let online = peer.as_ref().map(|item| item.port > 0).unwrap_or(false);
    // 所有已拿到上传句柄的文件都要通知对方，不能用 transferred > 0 过滤：
    // 小文件不产生中间进度，暂停时 transferred 仍为 0，漏发会让接收端一直显示接收中
    let active_ids: Vec<String> = targets
        .iter()
        .filter(|message| inner.send_control(&message.id).is_some())
        .map(|message| message.id.clone())
        .collect();
    // 断线暂停后原上传任务已结束：继续时按文件重新拉起断点续传
    let mut restarted: Vec<(usize, PathBuf, u64)> = Vec::new();
    let mut changed = Vec::new();
    if !paused && bulk {
        inner.history.bulk_resume_untracked_network(batch_id);
    }
    for mut message in targets {
        let was_network = message.pause_reason.as_deref() == Some("network");
        match inner.send_control(&message.id) {
            Some(control) => {
                if control.set_paused(paused).is_err() {
                    continue;
                }
                // 从断线暂停恢复的在途任务连接可能已失效，失败时回到暂停而不是判失败
                if !paused && was_network {
                    inner.mark_resumed_wakeup(&message.id);
                }
                message.status = if paused { "paused" } else { "sending" }.to_string();
            }
            None if !paused => {
                if !online {
                    // 离线队列里的文件：恢复成待发，等对端上线后自动补发
                    if message.status == "pending" && message.pause_reason.is_none() {
                        continue;
                    }
                    message.status = "pending".to_string();
                } else {
                    let Some(path) = message.file_path.clone().map(PathBuf::from) else {
                        continue;
                    };
                    let size = match std::fs::metadata(&path) {
                        Ok(meta) if meta.is_file() => meta.len(),
                        _ => continue,
                    };
                    restarted.push((changed.len(), path, size));
                    message.file_size = Some(size);
                    message.status = "sending".to_string();
                }
            }
            None => {
                // 离线排队中、尚未开始上传的文件：暂停后不再随对端上线自动补发
                message.status = "paused".to_string();
            }
        }
        message.pause_reason = if paused {
            Some("user".to_string())
        } else {
            None
        };
        message.error_message = None;
        changed.push(message);
    }
    if bulk {
        inner.history.set_bulk_user_paused(batch_id, paused);
    }
    let stored = inner.history.upsert_many(changed);
    if !stored.is_empty() {
        sender::emit_messages(app, &stored);
    }
    if bulk || !stored.is_empty() {
        crate::core::events::notify_batch_summary(app, inner, batch_id);
    }
    // 调度器同步：暂停的批次不再派发任务；继续时把仍暂停的项插回队首
    if paused {
        inner.upload_scheduler.pause_group(app, batch_id);
    } else {
        inner.upload_scheduler.resume_group(app, inner, batch_id);
        // 暂停期间挂起的自动重试轮次在继续后重新进入收尾检查
        crate::commands::messages::note_batch_file_settled(app, inner, batch_id);
    }
    // 用写回结果的下标直接取消息，避免逐个 id 全量扫描历史（上万文件时是 O(n²)）
    for (index, path, size) in restarted {
        let Some(message) = stored.get(index).cloned() else {
            continue;
        };
        let peer = inner.peers.lock().unwrap().get(&message.peer_id).cloned();
        if let Some(peer) = peer.filter(|item| item.port > 0) {
            let _ = sender::resume_send_file(app, inner, &peer, path, message, size);
        }
    }
    if let Some(peer) = peer {
        // 在途文件的逐条推送：接收端立即冻结分片会话，避免看门狗把暂停误判为中断
        for id in active_ids {
            crate::net::socket::spawn_transfer_control(
                inner,
                &peer,
                if paused { "pause" } else { "resume" },
                &id,
            );
        }
    }
    Ok((peer_id, previous_local))
}

/// 发送方取消整批发送：剩余文件标记为已取消，并让接收方移除该批次的接收卡片
#[tauri::command]
pub async fn cancel_send_batch(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    batch_id: String,
    peer_id: String,
) -> Result<(), String> {
    let inner = state.inner().clone();
    if inner.history.is_bulk_batch(&batch_id) {
        // bulk 批次：停止后台扫描与队列，把未完成计数统一归为 canceled
        inner.upload_scheduler.cancel_group(&app, &batch_id);
        let entry_ids = inner.history.bulk_entry_ids(&batch_id);
        for id in &entry_ids {
            inner.mark_upload_cancelled(id);
            if let Some(control) = inner.send_control(id) {
                let _ = control.set_paused(false);
                control.wake();
            }
        }
        inner.history.bulk_cancel(&batch_id);
        inner.history.persist_now();
        crate::core::events::emit_batch_summary_now(&app, &inner, &batch_id);
        clear_batch_retry(&app, &inner, &batch_id);
        let payload = BatchControlPayload {
            batch_id: batch_id.clone(),
            paused: false,
            from: inner.self_id.clone(),
        };
        if let Err(err) = send_batch_control(&inner, &peer_id, "/api/batch/cancel", &payload).await
        {
            let _ = app.emit("notice", err);
        }
        return Ok(());
    }
    let out_msgs = inner.history.batch_messages(&batch_id, "out");
    let ids: Vec<String> = out_msgs.iter().map(|message| message.id.clone()).collect();
    // 排队项一次摘除，避免上万文件逐个抢槽后才检查取消标记
    inner.upload_scheduler.cancel_group(&app, &batch_id);
    for id in &ids {
        inner.mark_upload_cancelled(id);
        // 唤醒可能处于暂停等待的上传任务，让其立即观察到取消标记
        if let Some(control) = inner.send_control(id) {
            let _ = control.set_paused(false);
        }
    }
    let updated = inner.history.set_transfer_status_many(&ids, "canceled");
    if !updated.is_empty() {
        // 取消是终态：立即落盘，确保本命令返回成功时状态已持久化。
        // 否则只标脏等 400ms 合并写，期间强杀进程会残留 sending/pending，重启后复活。
        inner.history.persist_now();
        // 按批分片下发：取消上万文件时单次数 MB 事件会卡住 WebView
        sender::emit_messages(&app, &updated);
        let events: Vec<TransferEvent> = updated
            .iter()
            .filter(|message| !crate::net::sender::is_bulk_message(message))
            .map(|message| TransferEvent {
                id: message.id.clone(),
                peer_id: message.peer_id.clone(),
                direction: "out".to_string(),
                file_name: message.file_name.clone().unwrap_or_default(),
                size: message.file_size.unwrap_or(0),
                transferred: message.transferred,
                status: "canceled".to_string(),
            })
            .collect();
        for chunk in events.chunks(500) {
            let _ = app.emit("transfers", chunk);
        }
        let root = inner.download_dir.read().unwrap().clone();
        for message in &updated {
            if let Some(path) = message.file_path.as_deref() {
                crate::commands::files::cleanup_temp_clipboard_path(
                    &root,
                    std::path::Path::new(path),
                );
            }
        }
        if updated
            .iter()
            .any(crate::net::sender::is_bulk_message)
        {
            crate::core::events::notify_batch_summary(&app, &inner, &batch_id);
        }
        // 取消可能让本批最后几个在途文件归零：推进自动重传的收尾检查
        let batches: HashSet<String> = updated
            .iter()
            .filter_map(|message| message.batch_id.clone())
            .collect();
        for batch_id in batches {
            note_batch_file_settled(&app, &inner, &batch_id);
        }
    }
    // 接收方移除这批未完成的接收卡片；通知失败只提示，不影响本地取消结果
    clear_batch_retry(&app, &inner, &batch_id);
    let payload = BatchControlPayload {
        batch_id,
        paused: false,
        from: inner.self_id.clone(),
    };
    if let Err(err) = send_batch_control(&inner, &peer_id, "/api/batch/cancel", &payload).await {
        let _ = app.emit("notice", err);
    }
    Ok(())
}

/// 发送方重试整批失败的文件：复用原消息，从已传断点继续上传
#[tauri::command]
pub async fn retry_send_batch(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    batch_id: String,
) -> Result<(), String> {
    let inner = state.inner().clone();
    if inner.history.is_bulk_user_paused(&batch_id) {
        return Err(t!("chat.transferPaused"));
    }
    // 手动重试也让两端保持批次卡片，等本轮重传结束再落九宫格
    begin_batch_retry(&app, &inner, &batch_id);
    // 每个文件都要 stat 一次源文件，放到阻塞线程池避免卡住 async worker
    let task_app = app.clone();
    let task_inner = inner.clone();
    let task_batch = batch_id.clone();
    let restarted = tauri::async_runtime::spawn_blocking(move || {
        sender::retry_failed_batch(&task_app, &task_inner, &task_batch)
    })
    .await
    .map_err(|err| err.to_string())?;
    if restarted.is_empty() {
        clear_batch_retry(&app, &inner, &batch_id);
        return Err(t!("chat.batchRetryFailed"));
    }
    Ok(())
}

/// 发送方重试批次内单个失败文件：保留断点进度，立即回到发送中并更新批次摘要
#[tauri::command]
pub async fn retry_send_batch_file(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    batch_id: String,
    id: String,
) -> Result<(), String> {
    let inner = state.inner().clone();
    if inner.history.is_bulk_user_paused(&batch_id) {
        return Err(t!("chat.transferPaused"));
    }
    let mut message = inner
        .history
        .get(&id)
        .ok_or_else(|| t!("backend.commands.sendTaskMissing"))?;
    if message.direction != "out"
        || message.kind == "text"
        || message.batch_id.as_deref() != Some(batch_id.as_str())
    {
        return Err(t!("backend.commands.notFileTask"));
    }
    if !matches!(message.status.as_str(), "failed" | "abandoned") {
        return Ok(());
    }
    let path = message
        .file_path
        .clone()
        .ok_or_else(|| t!("backend.commands.fileGone"))?;
    let source = PathBuf::from(&path);
    let size = std::fs::metadata(&source)
        .map_err(|_| t!("backend.commands.fileGone"))?
        .len();
    let peer = inner
        .peers
        .lock()
        .unwrap()
        .get(&message.peer_id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.targetOffline"))?;
    if peer.port == 0 {
        return Err(t!("common.peerPortPending"));
    }
    message.file_size = Some(size);
    message.status = "sending".to_string();
    message.retry_count = 0;
    message.pause_reason = None;
    message.error_message = None;
    let stored = inner.history.upsert(message);
    let _ = app.emit("chat-message", &stored);
    crate::core::events::emit_batch_summary_now(&app, &inner, &batch_id);
    sender::resume_send_file(&app, &inner, &peer, source, stored.clone(), size)?;
    crate::net::socket::spawn_transfer_control(&inner, &peer, "resume", &stored.id);
    Ok(())
}

/// 接收方重试整批失败的文件：请求对方重新发送该批次
#[tauri::command]
pub async fn retry_receive_batch(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    batch_id: String,
    peer_id: String,
) -> Result<(), String> {
    let inner = state.inner().clone();
    if inner.is_batch_upload_paused(&peer_id, Some(&batch_id))
        || inner.history.is_bulk_user_paused(&batch_id)
    {
        return Err(t!("chat.transferPaused"));
    }
    let payload = BatchControlPayload {
        batch_id: batch_id.clone(),
        paused: false,
        from: inner.self_id.clone(),
    };
    send_batch_control(&inner, &peer_id, "/api/batch/retry", &payload).await?;
    // 对方已重新开始上传：本地失败文件回到接收中，避免扫描再次判失败
    // 必须清掉此前暂停留下的标记，否则新会话仍以暂停态建卡，重试等于没做
    inner.clear_batch_pauses(&peer_id, &batch_id);
    inner.history.set_bulk_user_paused(&batch_id, false);
    let mut changed = Vec::new();
    // bulk 批次只有前 40 条进预览，用 batch_messages 覆盖全部轻量明细
    let targets = inner.history.batch_messages(&batch_id, "in");
    for mut message in targets {
        if !matches!(message.status.as_str(), "failed" | "paused") {
            continue;
        }
        inner.clear_upload_cancel(&message.id);
        inner.set_upload_paused(&message.id, false);
        inner.set_sender_paused(&message.id, false);
        inner.mark_receive_activity(&message.id);
        message.status = "receiving".to_string();
        message.pause_reason = None;
        message.error_message = None;
        changed.push(message);
    }
    let stored = inner.history.upsert_many(changed);
    if !stored.is_empty() {
        sender::emit_messages(&app, &stored);
        crate::core::events::notify_batch_summary(&app, &inner, &batch_id);
    }
    Ok(())
}
