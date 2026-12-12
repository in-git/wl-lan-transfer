use std::sync::Arc;

use futures_util::StreamExt;
use tauri::{AppHandle, Emitter, State};
use tokio::io::AsyncWriteExt;

use crate::common::util;
use crate::core::state::{AppState, RemoteDownloadTask};
use crate::net::access::{AccessDownloadCancelPayload, AccessSession, RemoteDownloadEvent};
use crate::net::server;
use crate::t;

use super::common::remote_file_name;

fn emit_remote_download(
    app: &AppHandle,
    task: &RemoteDownloadTask,
    status: &str,
    target: Option<String>,
    error: Option<String>,
) {
    let _ = app.emit(
        "remote-download",
        RemoteDownloadEvent {
            id: task.id.clone(),
            peer_id: task.peer_id.clone(),
            peer_name: task.peer_name.clone(),
            file_name: task.file_name.clone(),
            total: task.total(),
            received: task.received(),
            status: status.to_string(),
            target,
            error,
        },
    );
}

/// 执行任务化下载：读取流期间支持暂停、继续与取消
async fn run_remote_download(
    app: AppHandle,
    inner: Arc<AppState>,
    session: AccessSession,
    task: Arc<RemoteDownloadTask>,
    remote_path: String,
) {
    let id = task.id.clone();
    let url = format!(
        "http://{}:{}/api/access/download",
        session.peer_ip, session.peer_port
    );
    let response = inner
        .client
        .get(url)
        .query(&[
            ("token", session.token.as_str()),
            ("path", remote_path.as_str()),
            ("download_id", task.id.as_str()),
            ("track", "1"),
        ])
        .send()
        .await;
    let response = match response {
        Ok(response) => response,
        Err(_) => {
            emit_remote_download(&app, &task, "failed", None, Some(t!("common.peerUnreachable")));
            inner.remote_downloads.lock().unwrap().remove(&id);
            return;
        }
    };
    let status = response.status();
    if status.as_u16() == 403 {
        // 授权已失效：统一走 revoke 流程清理会话并广播事件
        server::revoke_peer_access(&app, &inner, &task.peer_id, &t!("common.accessRevoked"));
        emit_remote_download(&app, &task, "failed", None, Some(t!("common.accessRevoked")));
        inner.remote_downloads.lock().unwrap().remove(&id);
        return;
    }
    if !status.is_success() {
        emit_remote_download(
            &app,
            &task,
            "failed",
            None,
            Some(t!("backend.commands.downloadFailedHttp", code = status)),
        );
        inner.remote_downloads.lock().unwrap().remove(&id);
        return;
    }

    task.set_total(response.content_length().unwrap_or(0));
    let mut file = match tokio::fs::File::create(&task.target).await {
        Ok(file) => file,
        Err(err) => {
            emit_remote_download(
                &app,
                &task,
                "failed",
                None,
                Some(t!("backend.commands.writeReceiveDirFailed", err = err)),
            );
            inner.remote_downloads.lock().unwrap().remove(&id);
            return;
        }
    };

    emit_remote_download(&app, &task, "downloading", None, None);
    let mut stream = response.bytes_stream();
    let mut last_emit = std::time::Instant::now();
    let mut paused_emitted = false;
    loop {
        if task.is_canceled() {
            drop(file);
            let _ = tokio::fs::remove_file(&task.target).await;
            emit_remote_download(&app, &task, "canceled", None, None);
            inner.remote_downloads.lock().unwrap().remove(&id);
            return;
        }
        if task.is_paused() {
            if !paused_emitted {
                emit_remote_download(&app, &task, "paused", None, None);
                paused_emitted = true;
            }
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
            continue;
        }
        paused_emitted = false;
        let next = tokio::time::timeout(
            std::time::Duration::from_millis(500),
            stream.next(),
        )
        .await;
        let chunk = match next {
            Err(_) => continue,
            Ok(None) => break,
            Ok(Some(Ok(chunk))) => chunk,
            Ok(Some(Err(err))) => {
                drop(file);
                let _ = tokio::fs::remove_file(&task.target).await;
                emit_remote_download(
                    &app,
                    &task,
                    "failed",
                    None,
                    Some(t!("backend.commands.downloadInterrupted", err = err)),
                );
                inner.remote_downloads.lock().unwrap().remove(&id);
                return;
            }
        };
        if let Err(err) = file.write_all(&chunk).await {
            drop(file);
            let _ = tokio::fs::remove_file(&task.target).await;
            emit_remote_download(&app, &task, "failed", None, Some(t!("backend.commands.writeFailed", err = err)));
            inner.remote_downloads.lock().unwrap().remove(&id);
            return;
        }
        task.add_received(chunk.len() as u64);
        if last_emit.elapsed() >= std::time::Duration::from_millis(120) {
            emit_remote_download(&app, &task, "downloading", None, None);
            last_emit = std::time::Instant::now();
        }
    }

    if let Err(err) = file.flush().await {
        let _ = tokio::fs::remove_file(&task.target).await;
        emit_remote_download(&app, &task, "failed", None, Some(t!("backend.commands.writeFailed", err = err)));
        inner.remote_downloads.lock().unwrap().remove(&id);
        return;
    }
    let total = task.total();
    if total > 0 && task.received() < total {
        let _ = tokio::fs::remove_file(&task.target).await;
        emit_remote_download(&app, &task, "failed", None, Some(t!("backend.commands.downloadCancelledByPeer")));
        inner.remote_downloads.lock().unwrap().remove(&id);
        return;
    }
    let target = task.target.to_string_lossy().to_string();
    emit_remote_download(&app, &task, "done", Some(target), None);
    inner.remote_downloads.lock().unwrap().remove(&id);
}

/// 控制方开始下载远程文件，立即返回任务 ID，进度通过 remote-download 事件推送
#[tauri::command]
pub async fn start_remote_download(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    path: String,
    name: Option<String>,
) -> Result<String, String> {
    let inner = state.inner().clone();
    let session = inner
        .access_sessions
        .lock()
        .unwrap()
        .get(&peer_id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.remoteNotAuthorized"))?;
    let file_name = remote_file_name(&path, name);
    let download_dir = inner.download_dir.read().unwrap().clone();
    let target = util::unique_path(download_dir.as_path(), &file_name);
    let id = uuid::Uuid::new_v4().to_string();
    let task = Arc::new(RemoteDownloadTask::new(
        id.clone(),
        peer_id,
        session.peer_name.clone(),
        file_name,
        target,
    ));
    inner
        .remote_downloads
        .lock()
        .unwrap()
        .insert(id.clone(), task.clone());

    let app_handle = app.clone();
    let state_inner = inner.clone();
    tokio::spawn(async move {
        run_remote_download(app_handle, state_inner, session, task, path).await;
    });
    Ok(id)
}

#[tauri::command]
pub async fn pause_remote_download(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    let task = state
        .inner()
        .remote_downloads
        .lock()
        .unwrap()
        .get(&id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.downloadTaskMissing"))?;
    task.set_paused(true);
    Ok(())
}

#[tauri::command]
pub async fn resume_remote_download(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    let task = state
        .inner()
        .remote_downloads
        .lock()
        .unwrap()
        .get(&id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.downloadTaskMissing"))?;
    task.set_paused(false);
    Ok(())
}

#[tauri::command]
pub async fn cancel_remote_download(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let task = inner
        .remote_downloads
        .lock()
        .unwrap()
        .get(&id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.downloadTaskMissing"))?;
    task.cancel();
    let session = inner
        .access_sessions
        .lock()
        .unwrap()
        .get(&task.peer_id)
        .cloned();
    if let Some(session) = session {
        let url = format!(
            "http://{}:{}/api/access/download/cancel",
            session.peer_ip, session.peer_port
        );
        let payload = AccessDownloadCancelPayload {
            token: session.token,
            download_id: task.id.clone(),
        };
        let _ = inner.client.post(url).json(&payload).send().await;
    }
    Ok(())
}
