use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use futures_util::stream::{self, StreamExt};
use tauri::{AppHandle, State};

use crate::common::util;
use crate::core::state::AppState;
use crate::net::access::RemoteEntry;
use crate::t;

use super::common::{
    fetch_remote_entries, fetch_remote_file, remote_file_name, sanitize_zip_segment,
    zip_local_files, RemoteSelectionItem, RemoteZipFile,
};

const VIRTUAL_ALL_IMAGES_PATH: &str = "media://images/all";

fn default_is_dir() -> bool {
    true
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteMigrationGroup {
    pub key: String,
    pub name: String,
    pub path: String,
    #[serde(default = "default_is_dir")]
    pub is_dir: bool,
    #[serde(default)]
    pub size: u64,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteMigrationFile {
    pub path: String,
    pub name: String,
    pub rel_dir: String,
    pub size: u64,
    pub group_key: String,
    pub group_name: String,
}

#[derive(Clone)]
struct PendingDir {
    path: String,
    prefix: String,
    group_key: String,
    group_name: String,
    depth: usize,
}

fn migration_segment(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|ch| {
            if matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
                '_'
            } else {
                ch
            }
        })
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        "file".to_string()
    } else {
        trimmed.to_string()
    }
}

/// 一次列出待迁移目录下的全部文件，递归在 Rust 内完成
#[tauri::command]
pub async fn list_remote_migration_files(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    groups: Vec<RemoteMigrationGroup>,
) -> Result<Vec<RemoteMigrationFile>, String> {
    let inner = state.inner().clone();
    let session = inner
        .access_sessions
        .lock()
        .unwrap()
        .get(&peer_id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.remoteNotAuthorized"))?;

    let mut pending: Vec<PendingDir> = Vec::new();
    let mut files = Vec::new();
    for group in groups {
        if group.path.is_empty() || group.path == VIRTUAL_ALL_IMAGES_PATH {
            continue;
        }
        if group.is_dir {
            pending.push(PendingDir {
                path: group.path,
                prefix: format!("{}/", migration_segment(&group.name)),
                group_key: group.key,
                group_name: group.name,
                depth: 0,
            });
        } else {
            files.push(RemoteMigrationFile {
                path: group.path,
                name: group.name.clone(),
                rel_dir: String::new(),
                size: group.size,
                group_key: group.key,
                group_name: group.name,
            });
        }
    }
    let mut visited = HashSet::new();

    while !pending.is_empty() {
        let mut batch = Vec::with_capacity(pending.len());
        for item in pending.drain(..) {
            if item.depth > 32 {
                return Err(t!("backend.commands.folderTooDeep"));
            }
            if visited.insert(item.path.clone()) {
                batch.push(item);
            }
        }
        if batch.is_empty() {
            break;
        }

        let results: Vec<Result<(PendingDir, Vec<RemoteEntry>), String>> = stream::iter(batch)
            .map(|item| {
                let app = &app;
                let inner = &inner;
                let session = &session;
                let peer_id = peer_id.as_str();
                async move {
                    let entries =
                        fetch_remote_entries(app, inner, session, peer_id, &item.path).await?;
                    Ok((item, entries))
                }
            })
            .buffer_unordered(6)
            .collect()
            .await;

        for result in results {
            let (item, entries) = result?;
            for entry in entries {
                if entry.is_dir {
                    if entry.path == VIRTUAL_ALL_IMAGES_PATH {
                        continue;
                    }
                    pending.push(PendingDir {
                        path: entry.path,
                        prefix: format!("{}{}/", item.prefix, migration_segment(&entry.name)),
                        group_key: item.group_key.clone(),
                        group_name: item.group_name.clone(),
                        depth: item.depth + 1,
                    });
                } else {
                    files.push(RemoteMigrationFile {
                        path: entry.path,
                        name: entry.name,
                        rel_dir: item.prefix.clone(),
                        size: entry.size,
                        group_key: item.group_key.clone(),
                        group_name: item.group_name.clone(),
                    });
                }
            }
        }
    }

    Ok(files)
}

fn collect_local_migration_files(
    dir: &Path,
    prefix: &str,
    group_key: &str,
    group_name: &str,
    depth: usize,
    files: &mut Vec<RemoteMigrationFile>,
) -> Result<(), String> {
    if depth > 32 {
        return Err(t!("backend.commands.folderTooDeep"));
    }
    let read = std::fs::read_dir(dir).map_err(|err| err.to_string())?;
    for entry in read.flatten() {
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_symlink() {
            continue;
        }
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if kind.is_dir() {
            let next_prefix = format!("{}{}/", prefix, migration_segment(&name));
            collect_local_migration_files(
                &path,
                &next_prefix,
                group_key,
                group_name,
                depth + 1,
                files,
            )?;
        } else if kind.is_file() {
            let size = entry.metadata().map(|meta| meta.len()).unwrap_or(0);
            files.push(RemoteMigrationFile {
                path: path.to_string_lossy().to_string(),
                name,
                rel_dir: prefix.to_string(),
                size,
                group_key: group_key.to_string(),
                group_name: group_name.to_string(),
            });
        }
    }
    Ok(())
}

/// 列出本机待迁移目录/文件下的全部文件，供反向迁移上传使用
#[tauri::command]
pub fn list_local_migration_files(
    groups: Vec<RemoteMigrationGroup>,
) -> Result<Vec<RemoteMigrationFile>, String> {
    let mut files = Vec::new();
    for group in groups {
        if group.path.trim().is_empty() {
            continue;
        }
        let path = PathBuf::from(&group.path);
        if group.is_dir {
            let prefix = format!("{}/", migration_segment(&group.name));
            collect_local_migration_files(
                &path,
                &prefix,
                &group.key,
                &group.name,
                0,
                &mut files,
            )?;
        } else {
            let size = std::fs::metadata(&path)
                .map(|meta| meta.len())
                .unwrap_or(group.size);
            files.push(RemoteMigrationFile {
                path: group.path,
                name: group.name.clone(),
                rel_dir: String::new(),
                size,
                group_key: group.key,
                group_name: group.name,
            });
        }
    }
    Ok(files)
}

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
    let ts = util::now_ms();
    let cache_dir = util::ensure_peer_subdir_time_dir(
        &download_dir,
        &session.peer_name,
        &peer_id,
        util::PEER_SUBDIR_CACHE,
        ts,
    )
    .map_err(|err| t!("backend.commands.createTempDirFailed", err = err))?;
    let temp_dir = cache_dir.join(format!(".lanlink-remote-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&temp_dir)
        .await
        .map_err(|err| t!("backend.commands.createTempDirFailed", err = err))?;
    let receive_dir = util::ensure_peer_subdir_time_dir(
        &download_dir,
        &session.peer_name,
        &peer_id,
        util::PEER_SUBDIR_RECEIVED,
        ts,
    )
    .map_err(|err| t!("backend.commands.writeReceiveDirFailed", err = err))?;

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
    let zip_path = util::unique_path(&receive_dir, &zip_name);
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

    // 拖出 / 复制暂存下载到设备专属 received/<时间目录>，打包中间文件放 cache/<时间目录>
    let download_root = inner.download_dir.read().unwrap().clone();
    let ts = util::now_ms();
    let drag_dir = util::ensure_peer_subdir_time_dir(
        &download_root,
        &session.peer_name,
        &peer_id,
        util::PEER_SUBDIR_RECEIVED,
        ts,
    )
    .map_err(|err| t!("backend.commands.createTempDirFailed", err = err))?;
    let parts_root = util::ensure_peer_subdir_time_dir(
        &download_root,
        &session.peer_name,
        &peer_id,
        util::PEER_SUBDIR_CACHE,
        ts,
    )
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

        let parts_dir = parts_root.join(format!(".parts-{}", uuid::Uuid::new_v4()));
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
