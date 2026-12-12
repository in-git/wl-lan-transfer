use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, State};

use crate::common::util;
use crate::core::state::AppState;
use crate::t;

use super::common::{
    fetch_remote_entries, fetch_remote_file, remote_file_name, sanitize_zip_segment,
    zip_local_files, RemoteSelectionItem, RemoteZipFile,
};

/// 控制方打包下载多个远程文件/文件夹
#[tauri::command]
pub async fn download_remote_access_selection(
    app: AppHandle,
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
        let entries = fetch_remote_entries(&app, &inner, &session, &peer_id, &dir).await?;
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
            fetch_remote_file(&app, &inner, &session, &peer_id, &file.remote_path, &local, true).await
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
    let zip_result = zip_local_files(local_files, &zip_path).await;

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
    app: AppHandle,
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

    // 拖拽暂存放在接收目录下的 tmp，随目录初始化与清理策略统一管理
    let drag_dir = inner.download_dir.read().unwrap().join("tmp");
    tokio::fs::create_dir_all(&drag_dir)
        .await
        .map_err(|err| t!("backend.commands.createTempDirFailed", err = err))?;

    let mut results: Vec<String> = Vec::new();
    for item in &items {
        // 普通文件：直接下载到临时目录
        if !item.is_dir {
            let name = remote_file_name(&item.path, Some(item.name.clone()));
            let target = util::unique_path(&drag_dir, &name);
            fetch_remote_file(&app, &inner, &session, &peer_id, &item.path, &target, false).await?;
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
            let entries = fetch_remote_entries(&app, &inner, &session, &peer_id, &dir).await?;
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
                fetch_remote_file(&app, &inner, &session, &peer_id, &file.remote_path, &local, false)
                    .await
            {
                let _ = tokio::fs::remove_dir_all(&parts_dir).await;
                return Err(err);
            }
            local_files.push((file.zip_name.clone(), local));
        }

        let zip_path = util::unique_path(&drag_dir, &format!("{base}.zip"));
        let zip_result = zip_local_files(local_files, &zip_path).await;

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
