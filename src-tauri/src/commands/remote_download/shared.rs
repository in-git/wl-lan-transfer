use std::sync::Arc;

use tauri::{AppHandle, State};

use crate::core::state::AppState;
use crate::net::access::AccessDownloadCancelPayload;
use crate::net::server;
use crate::t;

#[tauri::command]
pub async fn pause_shared_download(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    let task = state
        .inner()
        .shared_downloads
        .lock()
        .unwrap()
        .get(&id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.downloadTaskMissing"))?;
    task.set_paused(true);
    Ok(())
}

#[tauri::command]
pub async fn resume_shared_download(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    let task = state
        .inner()
        .shared_downloads
        .lock()
        .unwrap()
        .get(&id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.downloadTaskMissing"))?;
    task.set_paused(false);
    Ok(())
}

/// 共享方取消对方正在下载的任务，并通知控制方
#[tauri::command]
pub async fn cancel_shared_download(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let task = inner
        .shared_downloads
        .lock()
        .unwrap()
        .get(&id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.downloadTaskMissing"))?;
    task.cancel();
    server::record_shared_activity(
        &app,
        &inner,
        &task.peer_id,
        &task.peer_name,
        "ended",
        t!("backend.commands.downloadCancelledTrace", name = task.file_name),
    );
    let grant = inner
        .access_grants
        .lock()
        .unwrap()
        .get(&task.peer_id)
        .cloned();
    if let Some(grant) = grant {
        let url = format!(
            "http://{}:{}/api/access/download/cancel",
            grant.peer_ip, grant.peer_port
        );
        let payload = AccessDownloadCancelPayload {
            token: grant.token,
            download_id: task.id.clone(),
        };
        let _ = inner.client.post(url).json(&payload).send().await;
    }
    Ok(())
}
