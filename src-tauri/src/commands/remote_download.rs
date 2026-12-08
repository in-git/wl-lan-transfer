use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use futures_util::StreamExt;
use tauri::{AppHandle, Emitter, State};
use tokio::io::AsyncWriteExt;

use crate::net::access::{
    AccessDownloadCancelPayload, AccessSession, RemoteDownloadEvent, RemoteEntry, RemoteListing,
};
use crate::core::state::{AppState, RemoteDownloadTask};
use crate::common::util;
use crate::net::server;use crate::t;

/// 远程文件的本机保存名：优先使用对方给出的显示名（兼容安卓 content URI）
fn remote_file_name(path: &str, name: Option<String>) -> String {
    let raw = name
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .or_else(|| {
            Path::new(path)
                .file_name()
                .map(|value| value.to_string_lossy().to_string())
        })
        .unwrap_or_else(|| "remote-file".to_string());
    let cleaned: String = raw
        .chars()
        .map(|ch| {
            if matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
                || ch.is_control()
            {
                '_'
            } else {
                ch
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').trim();
    if trimmed.is_empty() {
        "remote-file".to_string()
    } else {
        trimmed.to_string()
    }
}

/// 控制方下载授权目录内的文件到本机接收目录
#[tauri::command]
pub async fn download_remote_access_file(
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

    let url = format!(
        "http://{}:{}/api/access/download",
        session.peer_ip, session.peer_port
    );
    let response = inner
        .client
        .get(url)
        .query(&[("token", session.token.as_str()), ("path", path.as_str())])
        .send()
        .await
        .map_err(|_| t!("common.peerUnreachable"))?;
    let status = response.status();
    if status.as_u16() == 403 {
        inner.access_sessions.lock().unwrap().remove(&peer_id);
        return Err(t!("common.accessRevoked"));
    }
    if !status.is_success() {
        return Err(t!("backend.commands.downloadFailedHttp", code = status));
    }

    let mut file = tokio::fs::File::create(&target)
        .await
        .map_err(|err| t!("backend.commands.writeReceiveDirFailed", err = err))?;
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|err| t!("backend.commands.downloadInterrupted", err = err))?;
        file.write_all(&chunk)
            .await
            .map_err(|err| t!("backend.commands.writeFailed", err = err))?;
    }
    file.flush()
        .await
        .map_err(|err| t!("backend.commands.writeFailed", err = err))?;
    Ok(target.to_string_lossy().to_string())
}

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
        inner.access_sessions.lock().unwrap().remove(&task.peer_id);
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

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteSelectionItem {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
}

struct RemoteZipFile {
    remote_path: String,
    zip_name: String,
}

fn sanitize_zip_segment(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|ch| match ch {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            ch if ch.is_control() => '_',
            ch => ch,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').trim();
    if trimmed.is_empty() {
        t!("common.unnamed")
    } else {
        trimmed.to_string()
    }
}

async fn fetch_remote_entries(
    inner: &Arc<AppState>,
    session: &AccessSession,
    peer_id: &str,
    path: &str,
) -> Result<Vec<RemoteEntry>, String> {
    let url = format!(
        "http://{}:{}/api/access/list",
        session.peer_ip, session.peer_port
    );
    let response = inner
        .client
        .get(url)
        .query(&[("token", session.token.as_str()), ("path", path)])
        .send()
        .await
        .map_err(|_| t!("common.peerUnreachable"))?;
    if response.status().as_u16() == 403 {
        inner.access_sessions.lock().unwrap().remove(peer_id);
        return Err(t!("common.accessRevoked"));
    }
    if !response.status().is_success() {
        return Err(t!("backend.commands.readDirFailedHttp", code = response.status()));
    }
    let body = response
        .text()
        .await
        .map_err(|_| t!("backend.commands.readPeerDirFailed"))?;
    if let Ok(listing) = serde_json::from_str::<RemoteListing>(&body) {
        return Ok(listing.entries);
    }
    if let Ok(entries) = serde_json::from_str::<Vec<RemoteEntry>>(&body) {
        return Ok(entries);
    }
    Err(t!("backend.commands.parsePeerDirFailed"))
}

async fn fetch_remote_file(
    inner: &Arc<AppState>,
    session: &AccessSession,
    peer_id: &str,
    remote_path: &str,
    target: &Path,
) -> Result<(), String> {
    let url = format!(
        "http://{}:{}/api/access/download",
        session.peer_ip, session.peer_port
    );
    let response = inner
        .client
        .get(url)
        .query(&[
            ("token", session.token.as_str()),
            ("path", remote_path),
        ])
        .send()
        .await
        .map_err(|_| t!("common.peerUnreachable"))?;
    if response.status().as_u16() == 403 {
        inner.access_sessions.lock().unwrap().remove(peer_id);
        return Err(t!("common.accessRevoked"));
    }
    if !response.status().is_success() {
        return Err(t!("backend.commands.downloadFailedHttp", code = response.status()));
    }

    let mut file = tokio::fs::File::create(target)
        .await
        .map_err(|err| t!("backend.commands.writeTempFailed", err = err))?;
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|err| t!("backend.commands.downloadInterrupted", err = err))?;
        file.write_all(&chunk)
            .await
            .map_err(|err| t!("backend.commands.writeFailed", err = err))?;
    }
    file.flush()
        .await
        .map_err(|err| t!("backend.commands.writeFailed", err = err))?;
    Ok(())
}

/// 控制方打包下载多个远程文件/文件夹
#[tauri::command]
pub async fn download_remote_access_selection(
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    items: Vec<RemoteSelectionItem>,
) -> Result<String, String> {
    if items.is_empty() {
        return Err(t!("backend.commands.selectDownloadFile"));
    }
    let inner = state.inner().clone();
    let session = inner
        .access_sessions
        .lock()
        .unwrap()
        .get(&peer_id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.remoteNotAuthorized"))?;

    let mut files: Vec<RemoteZipFile> = Vec::new();
    let mut pending: Vec<(String, String, usize)> = Vec::new();
    for item in &items {
        let name = sanitize_zip_segment(&item.name);
        if item.is_dir {
            pending.push((item.path.clone(), format!("{name}/"), 0));
        } else {
            files.push(RemoteZipFile {
                remote_path: item.path.clone(),
                zip_name: name,
            });
        }
    }

    let mut visited: HashSet<String> = HashSet::new();
    while let Some((dir, prefix, depth)) = pending.pop() {
        if depth > 32 {
            return Err(t!("backend.commands.folderTooDeep"));
        }
        if !visited.insert(dir.clone()) {
            continue;
        }
        let entries = fetch_remote_entries(&inner, &session, &peer_id, &dir).await?;
        for entry in entries {
            let name = sanitize_zip_segment(&entry.name);
            if entry.is_dir {
                pending.push((entry.path, format!("{prefix}{name}/"), depth + 1));
            } else {
                files.push(RemoteZipFile {
                    remote_path: entry.path,
                    zip_name: format!("{prefix}{name}"),
                });
            }
        }
    }

    if files.is_empty() {
        return Err(t!("backend.commands.selectedFolderEmpty"));
    }

    let download_dir = inner.download_dir.read().unwrap().clone();
    let temp_dir = download_dir.join(format!(".lanlink-remote-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&temp_dir)
        .await
        .map_err(|err| t!("backend.commands.createTempDirFailed", err = err))?;

    let mut local_files: Vec<(String, PathBuf)> = Vec::new();
    for (index, file) in files.iter().enumerate() {
        let local = temp_dir.join(format!("{index}.part"));
        if let Err(err) =
            fetch_remote_file(&inner, &session, &peer_id, &file.remote_path, &local).await
        {
            let _ = tokio::fs::remove_dir_all(&temp_dir).await;
            return Err(err);
        }
        local_files.push((file.zip_name.clone(), local));
    }

    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let zip_name = format!(
        "{}-{}.zip",
        sanitize_zip_segment(&session.peer_name),
        stamp
    );
    let zip_path = util::unique_path(&download_dir, &zip_name);
    let zip_target = zip_path.clone();
    let zip_result = tokio::task::spawn_blocking(move || {
        let mut zip = crate::core::zip_store::StoreZip::create(&zip_target)?;
        for (name, path) in local_files {
            zip.add_file(&name, &path)?;
        }
        zip.finish()
    })
    .await
    .map_err(|err| t!("backend.commands.packageFailed", err = err))?;

    let _ = tokio::fs::remove_dir_all(&temp_dir).await;
    if let Err(err) = zip_result {
        let _ = tokio::fs::remove_file(&zip_path).await;
        return Err(err);
    }
    Ok(zip_path.to_string_lossy().to_string())
}

/// 拖出远程文件/文件夹到系统前，先准备到临时目录，拖放时由系统复制到目标位置。
/// 多选时逐个下载文件、逐个打包文件夹，返回全部本地路径。
#[tauri::command]
pub async fn prepare_remote_drag(
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    items: Vec<RemoteSelectionItem>,
) -> Result<Vec<String>, String> {
    if items.is_empty() {
        return Err(t!("backend.commands.noExportFiles"));
    }
    let inner = state.inner().clone();
    let session = inner
        .access_sessions
        .lock()
        .unwrap()
        .get(&peer_id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.remoteNotAuthorized"))?;

    let drag_dir = inner.data_dir.join("drag-export");
    tokio::fs::create_dir_all(&drag_dir)
        .await
        .map_err(|err| t!("backend.commands.createTempDirFailed", err = err))?;

    let mut results: Vec<String> = Vec::new();
    for item in &items {
        // 普通文件：直接下载到临时目录
        if !item.is_dir {
            let name = remote_file_name(&item.path, Some(item.name.clone()));
            let target = util::unique_path(&drag_dir, &name);
            fetch_remote_file(&inner, &session, &peer_id, &item.path, &target).await?;
            results.push(target.to_string_lossy().to_string());
            continue;
        }

        // 文件夹：单独打包为 zip
        let base = sanitize_zip_segment(&item.name);
        let mut files: Vec<RemoteZipFile> = Vec::new();
        let mut pending: Vec<(String, String, usize)> =
            vec![(item.path.clone(), format!("{base}/"), 0)];
        let mut visited: HashSet<String> = HashSet::new();
        while let Some((dir, prefix, depth)) = pending.pop() {
            if depth > 32 {
                return Err(t!("backend.commands.folderTooDeep"));
            }
            if !visited.insert(dir.clone()) {
                continue;
            }
            let entries = fetch_remote_entries(&inner, &session, &peer_id, &dir).await?;
            for entry in entries {
                let name = sanitize_zip_segment(&entry.name);
                if entry.is_dir {
                    pending.push((entry.path, format!("{prefix}{name}/"), depth + 1));
                } else {
                    files.push(RemoteZipFile {
                        remote_path: entry.path,
                        zip_name: format!("{prefix}{name}"),
                    });
                }
            }
        }
        // 空文件夹跳过
        if files.is_empty() {
            continue;
        }

        let parts_dir = drag_dir.join(format!(".parts-{}", uuid::Uuid::new_v4()));
        tokio::fs::create_dir_all(&parts_dir)
            .await
            .map_err(|err| t!("backend.commands.createTempDirFailed", err = err))?;

        let mut local_files: Vec<(String, PathBuf)> = Vec::new();
        for (index, file) in files.iter().enumerate() {
            let local = parts_dir.join(format!("{index}.part"));
            if let Err(err) =
                fetch_remote_file(&inner, &session, &peer_id, &file.remote_path, &local).await
            {
                let _ = tokio::fs::remove_dir_all(&parts_dir).await;
                return Err(err);
            }
            local_files.push((file.zip_name.clone(), local));
        }

        let zip_path = util::unique_path(&drag_dir, &format!("{base}.zip"));
        let zip_target = zip_path.clone();
        let zip_result = tokio::task::spawn_blocking(move || {
            let mut zip = crate::core::zip_store::StoreZip::create(&zip_target)?;
            for (name, path) in local_files {
                zip.add_file(&name, &path)?;
            }
            zip.finish()
        })
        .await
        .map_err(|err| t!("backend.commands.packageFailed", err = err))?;

        let _ = tokio::fs::remove_dir_all(&parts_dir).await;
        if let Err(err) = zip_result {
            let _ = tokio::fs::remove_file(&zip_path).await;
            return Err(err);
        }
        results.push(zip_path.to_string_lossy().to_string());
    }

    if results.is_empty() {
        return Err(t!("backend.commands.selectedFolderEmpty"));
    }
    Ok(results)
}
