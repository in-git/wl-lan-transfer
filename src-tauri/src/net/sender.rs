use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, Emitter};

use super::uploader::{emit_transfer, spawn_upload};
use crate::core::model::{ChatMessage, IncomingText, Peer};
use crate::core::state::AppState;
use crate::t;
use crate::common::util::{
    batch_name_and_rels, now_ms, primary_ip, BATCH_FILE_SIZE_LIMIT,
};

/// 发送文本消息
pub async fn send_text(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    text: String,
    rich: bool,
) -> Result<ChatMessage, String> {
    if peer.port == 0 {
        return Err(t!("common.peerPortPending"));
    }

    let ts = now_ms();
    let message = ChatMessage {
        id: uuid::Uuid::new_v4().to_string(),
        peer_id: peer.id.clone(),
        peer_name: peer.nickname.clone(),
        direction: "out".to_string(),
        kind: "text".to_string(),
        text: Some(text.clone()),
        file_name: None,
        file_size: None,
        file_path: None,
        status: "done".to_string(),
        ts,
        seq: 0,
        sender_ts: ts,
        error_message: None,
        favorited: false,
        rich,
        transferred: 0,
        duration_ms: 0,
        batch_id: None,
        batch_name: None,
        batch_total: None,
        rel_path: None,
    };

    deliver_text(app, state, peer, message, text, false).await
}

/// 对方离线时把文本消息写入待发队列，等其上线后自动补发
pub fn queue_text(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer_id: &str,
    text: String,
    rich: bool,
) -> Result<ChatMessage, String> {
    let ts = now_ms();
    let message = ChatMessage {
        id: uuid::Uuid::new_v4().to_string(),
        peer_id: peer_id.to_string(),
        peer_name: state
            .history
            .peer_name(peer_id)
            .unwrap_or_else(|| peer_id.to_string()),
        direction: "out".to_string(),
        kind: "text".to_string(),
        text: Some(text),
        file_name: None,
        file_size: None,
        file_path: None,
        status: "pending".to_string(),
        ts,
        seq: 0,
        sender_ts: ts,
        error_message: None,
        favorited: false,
        rich,
        transferred: 0,
        duration_ms: 0,
        batch_id: None,
        batch_name: None,
        batch_total: None,
        rel_path: None,
    };

    let stored = state.history.upsert(message);
    let _ = app.emit("chat-message", &stored);
    Ok(stored)
}

/// 一次遍历完成有效性过滤并读取大小，避免逐文件重复 stat
/// （此前 is_file / is_batch_small_file / metadata 每文件最多 4 次，上万文件时是数万次阻塞系统调用）
fn valid_sources_with_sizes(
    sources: Vec<(PathBuf, Option<String>)>,
) -> Vec<(PathBuf, Option<String>, u64)> {
    sources
        .into_iter()
        .filter_map(|(path, rel)| {
            let Ok(meta) = std::fs::metadata(&path) else {
                return None;
            };
            if !meta.is_file() {
                return None;
            }
            Some((path, rel, meta.len()))
        })
        .collect()
}

/// 对方离线时把文件写入待发队列，等其上线后自动上传
pub fn queue_files(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer_id: &str,
    sources: Vec<(PathBuf, Option<String>)>,
) -> Result<Vec<ChatMessage>, String> {
    // 同一批离线排队文件共享批次 ID，上线补发时接收端只提醒一次
    let sources = valid_sources_with_sizes(sources);
    // 大文件单独成条，不参与批量合并；批量标题只统计小文件
    let share_batch = sources
        .iter()
        .filter(|(_, _, size)| *size < BATCH_FILE_SIZE_LIMIT)
        .count()
        > 1;
    let batch_id = share_batch.then(|| uuid::Uuid::new_v4().to_string());
    let (batch_name, rels) = batch_name_and_rels(&sources);
    let mut queued = Vec::new();
    for (index, (source, _, size)) in sources.iter().enumerate() {
        // 只有小文件共享批次 ID；大文件单独成条，但仍携带批次名落到同一接收目录
        let shared = share_batch && *size < BATCH_FILE_SIZE_LIMIT;
        let file_name = source
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or(&t!("common.unnamedFile"))
            .to_string();
        let ts = now_ms();
        queued.push(ChatMessage {
            id: uuid::Uuid::new_v4().to_string(),
            peer_id: peer_id.to_string(),
            peer_name: state
                .history
                .peer_name(peer_id)
                .unwrap_or_else(|| peer_id.to_string()),
            direction: "out".to_string(),
            kind: "file".to_string(),
            text: None,
            file_name: Some(file_name),
            file_size: Some(*size),
            file_path: Some(source.to_string_lossy().to_string()),
            status: "pending".to_string(),
            ts,
            seq: 0,
            sender_ts: ts,
            error_message: None,
            favorited: false,
            rich: false,
            transferred: 0,
            duration_ms: 0,
            batch_id: if shared { batch_id.clone() } else { None },
            // 文件夹整体拖入时，大文件也带上批次名，保证与同文件夹的小文件落到同一接收目录
            batch_name: batch_name.clone(),
            batch_total: None,
            rel_path: rels.get(index).cloned().flatten(),
        });
    }
    // 批次总数随文件一起下发，接收端据此在收齐前显示批次占位卡片
    let batch_total = queued.iter().filter(|message| message.batch_id.is_some()).count() as u32;
    if batch_total > 0 {
        for message in queued.iter_mut() {
            if message.batch_id.is_some() {
                message.batch_total = Some(batch_total);
            }
        }
    }
    // 一次性写入内存并标脏，避免逐条重写整份历史；只发一条批次事件，避免上万条逐条 IPC
    let messages = state.history.upsert_many(queued);
    if !messages.is_empty() {
        let _ = app.emit("chat-messages", &messages);
    }
    Ok(messages)
}

/// 对方重新上线后，按写入顺序补发待发消息与离线排队的文件
pub async fn flush_pending(app: &AppHandle, state: &Arc<AppState>, peer: &Peer) {
    if !state.history.has_pending(&peer.id) || !state.try_begin_flush(&peer.id) {
        return;
    }
    for mut message in state.history.pending_texts(&peer.id) {
        let text = message.text.clone().unwrap_or_default();
        message.status = "sending".to_string();
        let stored = state.history.upsert(message.clone());
        let _ = app.emit("chat-message", &stored);
        if deliver_text(app, state, peer, message, text, true).await.is_err() {
            // 网络原因失败时恢复为待发，等下一次上线广播再试
            break;
        }
    }
    flush_pending_files(app, state, peer).await;
    state.end_flush(&peer.id);
}

/// 补发离线期间排队的文件：逐个恢复上传
async fn flush_pending_files(app: &AppHandle, state: &Arc<AppState>, peer: &Peer) {
    if peer.port == 0 {
        // HTTP 端口未就绪，保持待发，等下一次上线广播再试
        return;
    }
    for mut message in state.history.pending_files(&peer.id) {
        let Some(path) = message.file_path.clone().map(PathBuf::from) else {
            continue;
        };
        let size = match std::fs::metadata(&path) {
            Ok(meta) if meta.is_file() => meta.len(),
            _ => {
                // 排队期间源文件被移动或删除：置为失败并提示
                message.status = "failed".to_string();
                message.error_message = Some(t!("backend.commands.fileGone"));
                let stored = state.history.upsert(message);
                let _ = app.emit("chat-message", &stored);
                continue;
            }
        };
        message.file_size = Some(size);
        message.status = "sending".to_string();
        let stored = state.history.upsert(message);
        let _ = app.emit("chat-message", &stored);
        let _ = resume_send_file(app, state, peer, path, stored, size);
    }
}

/// 实际投递一条文本消息，requeue_on_error 为 true 时网络失败会退回待发队列
async fn deliver_text(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    mut message: ChatMessage,
    text: String,
    requeue_on_error: bool,
) -> Result<ChatMessage, String> {
    let payload = IncomingText {
        id: message.id.clone(),
        from: state.self_id.clone(),
        from_name: state.nickname(),
        from_ip: primary_ip(),
        text,
        ts: message.ts,
        rich: message.rich,
    };

    let url = format!("http://{}:{}/api/message", peer.ip, peer.port);
    match state.client.post(url).json(&payload).send().await {
        Ok(resp) if resp.status().is_success() => {
            message.status = "done".to_string();
            message.error_message = None;
            let stored = state.history.upsert(message);
            let _ = app.emit("chat-message", &stored);
            Ok(stored)
        }
        Ok(resp) => {
            let failed = mark_failed(&message);
            let stored = state.history.upsert(failed);
            let _ = app.emit("chat-message", &stored);
            Err(t!("backend.sender.sendFailedStatus", status = resp.status()))
        }
        Err(err) => {
            let error = t!("backend.commands.peerUnreachableDetail", err = err);
            let next = if requeue_on_error {
                let mut pending = message.clone();
                pending.status = "pending".to_string();
                pending.error_message = Some(error.clone());
                pending
            } else {
                mark_failed(&message)
            };
            let stored = state.history.upsert(next);
            let _ = app.emit("chat-message", &stored);
            Err(error)
        }
    }
}

/// 创建一条发送中的文件消息，并在后台开始上传
pub fn start_send_file(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    path: PathBuf,
    batch_id: Option<String>,
    batch_name: Option<String>,
) -> Result<ChatMessage, String> {
    if peer.port == 0 {
        return Err(t!("common.peerPortPending"));
    }
    let meta = std::fs::metadata(&path)
        .map_err(|err| t!("backend.sender.readFileFailed", err = err))?;
    if !meta.is_file() {
        return Err(t!("backend.sender.filesOnly"));
    }
    let size = meta.len();
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or(&t!("common.unnamedFile"))
        .to_string();
    let status = "sending";

    let ts = now_ms();
    let message = ChatMessage {
        id: uuid::Uuid::new_v4().to_string(),
        peer_id: peer.id.clone(),
        peer_name: peer.nickname.clone(),
        direction: "out".to_string(),
        kind: "file".to_string(),
        text: None,
        file_name: Some(file_name),
        file_size: Some(size),
        file_path: Some(path.to_string_lossy().to_string()),
        status: status.to_string(),
        ts,
        seq: 0,
        sender_ts: ts,
        error_message: None,
        favorited: false,
        rich: false,
        transferred: 0,
        duration_ms: 0,
        batch_id,
        batch_name,
        batch_total: None,
        rel_path: None,
    };

    state.clear_upload_cancel(&message.id);
    let stored = state.history.upsert(message.clone());
    let _ = app.emit("chat-message", &stored);
    emit_transfer(app, &stored, size, 0, status);

    let control = state.register_send_control(&stored.id);
    spawn_upload(
        app.clone(),
        state.clone(),
        peer.clone(),
        path,
        stored.clone(),
        size,
        control,
    );

    Ok(stored)
}

/// 批量消息准备：过滤无效路径、构建消息卡片并填好批次信息（立即发送 / 延迟发送共用）
fn prepare_batch_messages(
    peer: &Peer,
    sources: Vec<(PathBuf, Option<String>)>,
    batch_id: Option<String>,
    status: &str,
) -> Result<Vec<ChatMessage>, String> {
    if peer.port == 0 {
        return Err(t!("common.peerPortPending"));
    }
    // 一次遍历完成有效性过滤并读取大小，避免每文件多次重复 stat
    let sources = valid_sources_with_sizes(sources);
    if sources.is_empty() {
        return Err(t!("backend.sender.filesOnly"));
    }
    // 大文件单独成条，不参与批量合并；批量标题只统计小文件
    let share_batch = sources
        .iter()
        .filter(|(_, _, size)| *size < BATCH_FILE_SIZE_LIMIT)
        .count()
        > 1;
    let batch_id = if share_batch { batch_id } else { None };
    // 拖入单个文件夹时批次名取文件夹名、相对路径去掉首段，接收端在批次目录下镜像子目录
    let (batch_name, rels) = batch_name_and_rels(&sources);
    let mut prepared = Vec::with_capacity(sources.len());
    for (index, (path, _, size)) in sources.iter().enumerate() {
        // 只有小文件共享批次 ID；大文件单独成条，但仍携带批次名落到同一接收目录
        let shared = share_batch && *size < BATCH_FILE_SIZE_LIMIT;
        let file_name = path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or(&t!("common.unnamedFile"))
            .to_string();
        let ts = now_ms();
        prepared.push(ChatMessage {
            id: uuid::Uuid::new_v4().to_string(),
            peer_id: peer.id.clone(),
            peer_name: peer.nickname.clone(),
            direction: "out".to_string(),
            kind: "file".to_string(),
            text: None,
            file_name: Some(file_name),
            file_size: Some(*size),
            file_path: Some(path.to_string_lossy().to_string()),
            status: status.to_string(),
            ts,
            seq: 0,
            sender_ts: ts,
            error_message: None,
            favorited: false,
            rich: false,
            transferred: 0,
            duration_ms: 0,
            batch_id: if shared { batch_id.clone() } else { None },
            // 文件夹整体拖入时，大文件也带上批次名，保证与同文件夹的小文件落到同一接收目录
            batch_name: batch_name.clone(),
            batch_total: None,
            rel_path: rels.get(index).cloned().flatten(),
        });
    }
    if prepared.is_empty() {
        return Err(t!("backend.sender.filesOnly"));
    }
    // 批次总数随文件一起下发，接收端据此在收齐前显示批次占位卡片
    let batch_total = prepared
        .iter()
        .filter(|message| message.batch_id.is_some())
        .count() as u32;
    if batch_total > 0 {
        for message in prepared.iter_mut() {
            if message.batch_id.is_some() {
                message.batch_total = Some(batch_total);
            }
        }
    }
    Ok(prepared)
}

/// 批量发送文件：一次性写入历史、只发一条批次事件，避免上万文件逐条事件把界面打爆。
/// 无效文件会被跳过，全部无效时返回错误。
pub fn start_send_files(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    sources: Vec<(PathBuf, Option<String>)>,
    batch_id: Option<String>,
) -> Result<Vec<ChatMessage>, String> {
    let prepared = prepare_batch_messages(peer, sources, batch_id, "sending")?;
    let stored = state.history.upsert_many(prepared);
    // 只发一条批次事件，前端一次 setState 合并整批
    let _ = app.emit("chat-messages", &stored);
    for message in &stored {
        let Some(path) = message.file_path.clone().map(PathBuf::from) else {
            continue;
        };
        state.clear_upload_cancel(&message.id);
        let control = state.register_send_control(&message.id);
        spawn_upload(
            app.clone(),
            state.clone(),
            peer.clone(),
            path,
            message.clone(),
            message.file_size.unwrap_or(0),
            control,
        );
    }
    Ok(stored)
}

/// 为已落库的离线排队文件启动上传（上线补发时使用）
pub fn resume_send_file(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    path: PathBuf,
    message: ChatMessage,
    size: u64,
) -> Result<(), String> {
    if peer.port == 0 {
        return Err(t!("common.peerPortPending"));
    }
    state.clear_upload_cancel(&message.id);
    let control = state.register_send_control(&message.id);
    spawn_upload(app.clone(), state.clone(), peer.clone(), path, message, size, control);
    Ok(())
}

fn mark_failed(message: &ChatMessage) -> ChatMessage {
    let mut failed = message.clone();
    failed.status = "failed".to_string();
    failed
}
