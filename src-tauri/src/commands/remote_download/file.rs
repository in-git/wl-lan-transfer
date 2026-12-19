use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use tokio::io::AsyncWriteExt;

use crate::common::util;
use crate::core::state::AppState;
use crate::net::access::AccessSession;
use crate::net::server;
use crate::t;

use super::common::remote_file_name;

/// 打开缓存索引条目：记录本地文件名与下载时的 size/modified
#[derive(Serialize, Deserialize)]
struct CachedRemoteFile {
    file: String,
    size: u64,
    modified: i64,
}

/// 从共享方拉取文件内容写入目标路径；open 为真时对方记录「查看」轨迹
async fn fetch_remote_file_content(
    app: &AppHandle,
    inner: &Arc<AppState>,
    session: &AccessSession,
    peer_id: &str,
    path: &str,
    target: &Path,
    open: bool,
    name: Option<&str>,
    size: Option<u64>,
) -> Result<(), String> {
    let url = format!(
        "http://{}:{}/api/access/download",
        session.peer_ip, session.peer_port
    );
    let mut query: Vec<(&str, String)> = vec![
        ("token", session.token.clone()),
        ("path", path.to_string()),
        ("open", if open { "1" } else { "0" }.to_string()),
    ];
    if let Some(name) = name {
        query.push(("name", name.to_string()));
    }
    if let Some(size) = size {
        query.push(("size", size.to_string()));
    }
    let response = inner
        .client
        .get(url)
        .query(&query)
        .send()
        .await
        .map_err(|_| t!("common.peerUnreachable"))?;
    let status = response.status();
    if status.as_u16() == 403 {
        // 授权已失效：统一走 revoke 流程清理会话并广播事件
        server::revoke_peer_access(app, inner, peer_id, &t!("common.accessRevoked"));
        return Err(t!("common.accessRevoked"));
    }
    if !status.is_success() {
        return Err(t!("backend.commands.downloadFailedHttp", code = status));
    }

    let mut file = tokio::fs::File::create(target)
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
    Ok(())
}

/// 控制方下载授权目录内的文件到本机接收目录；open 为真时对方仅记录「查看」轨迹
#[tauri::command]
pub async fn download_remote_access_file(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    path: String,
    name: Option<String>,
    open: Option<bool>,
) -> Result<String, String> {
    let inner = state.inner().clone();
    let session = inner
        .access_sessions
        .lock()
        .unwrap()
        .get(&peer_id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.remoteNotAuthorized"))?;

    let file_name = remote_file_name(&path, name.clone());
    let download_root = inner.download_dir.read().unwrap().clone();
    let receive_dir = util::ensure_peer_subdir_time_dir(
        &download_root,
        &session.peer_name,
        &peer_id,
        util::PEER_SUBDIR_RECEIVED,
        util::now_ms(),
    )
    .map_err(|err| t!("backend.commands.writeReceiveDirFailed", err = err))?;
    let target = util::unique_path(&receive_dir, &file_name);
    fetch_remote_file_content(
        &app,
        &inner,
        &session,
        &peer_id,
        &path,
        &target,
        open.unwrap_or(false),
        name.as_deref(),
        None,
    )
    .await?;
    Ok(target.to_string_lossy().to_string())
}

/// 一键迁移专用：把授权目录内的文件流式写到指定目标路径，避免临时文件和二次复制
#[tauri::command]
pub async fn download_remote_access_file_to(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    path: String,
    target: String,
    name: Option<String>,
    size: Option<u64>,
) -> Result<String, String> {
    let inner = state.inner().clone();
    let session = inner
        .access_sessions
        .lock()
        .unwrap()
        .get(&peer_id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.remoteNotAuthorized"))?;

    let target = PathBuf::from(target);
    if let Some(parent) = target.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|err| t!("backend.commands.createDirFailed", err = err))?;
    }
    fetch_remote_file_content(
        &app,
        &inner,
        &session,
        &peer_id,
        &path,
        &target,
        false,
        name.as_deref(),
        size,
    )
    .await?;
    Ok(target.to_string_lossy().to_string())
}

/// 双击打开远程文件：size+modified 与缓存记录一致且本地文件存在 → 直接打开缓存；
/// 否则重新下载到设备专属 received/<时间目录> 下并更新索引
#[tauri::command]
pub async fn open_remote_access_file(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    path: String,
    name: Option<String>,
    open: Option<bool>,
    size: Option<u64>,
    modified: Option<i64>,
) -> Result<String, String> {
    let inner = state.inner().clone();
    let session = inner
        .access_sessions
        .lock()
        .unwrap()
        .get(&peer_id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.remoteNotAuthorized"))?;

    let file_name = remote_file_name(&path, name.clone());
    let root = inner.download_dir.read().unwrap().clone();
    let device_dir = util::ensure_peer_subdirs(&root, &session.peer_name, &peer_id)
        .map_err(|err| t!("backend.commands.writeReceiveDirFailed", err = err))?;
    let shared_root = device_dir.join(util::PEER_SUBDIR_SHARED);
    let receive_dir = util::peer_subdir_time_dir(&device_dir, util::PEER_SUBDIR_RECEIVED, util::now_ms());
    tokio::fs::create_dir_all(&receive_dir)
        .await
        .map_err(|err| t!("backend.commands.writeReceiveDirFailed", err = err))?;

    // 索引放在设备专属 shared 目录根部，避免不同设备的同名远程路径互相干扰；
    // 条目记录相对设备目录的路径，跨时间目录仍能命中缓存
    let index_path = shared_root.join(".cache-index.json");
    let mut index: HashMap<String, CachedRemoteFile> = tokio::fs::read_to_string(&index_path)
        .await
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default();

    // 缓存命中判定：记录的 size+modified 与本次一致，且本地文件仍存在
    let want_size = size.unwrap_or(0);
    let want_modified = modified.unwrap_or(0);
    if let Some(cached) = index.get(&path) {
        let local = device_dir.join(&cached.file);
        if cached.size == want_size
            && cached.modified == want_modified
            && tokio::fs::metadata(&local).await.is_ok()
        {
            return Ok(local.to_string_lossy().to_string());
        }
    }

    // 未命中：重新下载并替换旧版本缓存
    let target = util::unique_path(receive_dir.as_path(), &file_name);
    fetch_remote_file_content(
        &app,
        &inner,
        &session,
        &peer_id,
        &path,
        &target,
        open.unwrap_or(false),
        name.as_deref(),
        size,
    )
    .await?;
    let relative = target
        .strip_prefix(&device_dir)
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|_| {
            target
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default()
        });
    if let Some(old) = index.insert(
        path.clone(),
        CachedRemoteFile {
            file: relative,
            size: want_size,
            modified: want_modified,
        },
    ) {
        let old_path = device_dir.join(old.file);
        if old_path != target {
            let _ = tokio::fs::remove_file(&old_path).await;
        }
    }
    let payload = serde_json::to_string(&index).map_err(|err| err.to_string())?;
    let _ = tokio::fs::write(&index_path, payload).await;
    Ok(target.to_string_lossy().to_string())
}
