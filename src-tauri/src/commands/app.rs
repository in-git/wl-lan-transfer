use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;

use tauri::{AppHandle, State};

use crate::core::model::{Peer, SelfInfo};
use crate::core::state::AppState;
use crate::common::util::{self, ConfigOut};
use crate::net::{discovery, server};use crate::t;

#[tauri::command]
pub fn get_config(state: State<'_, Arc<AppState>>) -> ConfigOut {
    ConfigOut {
        self_id: state.self_id.clone(),
        nickname: state.nickname(),
        download_dir: state.download_dir.read().unwrap().to_string_lossy().to_string(),
        context_menu_enabled: state.context_menu.load(Ordering::SeqCst),
        screenshot_hotkey: state.screenshot_hotkey.read().unwrap().clone(),
        screenshot_enabled: state.screenshot_enabled.load(Ordering::SeqCst),
        drag_panel_enabled: state.drag_panel_enabled.load(Ordering::SeqCst),
    }
}

/// 开启/关闭文件右键菜单中的「分享到其他设备」
#[tauri::command]
pub fn set_context_menu(
    state: State<'_, Arc<AppState>>,
    enabled: bool,
) -> Result<(), String> {
    let inner = state.inner().clone();
    inner.context_menu.store(enabled, Ordering::SeqCst);
    util::save_config(&inner, &inner.nickname());
    if enabled {
        crate::platform::shell_menu::sync(&inner, true);
    } else {
        crate::platform::shell_menu::disable();
    }
    Ok(())
}

/// 开关桌面拖拽放置面板，关闭后拖拽文件时不再显示
#[tauri::command]
pub fn set_drag_panel_enabled(app: AppHandle, state: State<'_, Arc<AppState>>, enabled: bool) {
    let inner = state.inner().clone();
    inner.drag_panel_enabled.store(enabled, Ordering::SeqCst);
    util::save_config(&inner, &inner.nickname());
    #[cfg(target_os = "windows")]
    if !enabled {
        crate::platform::drop_target::panel::hide_panel(&app);
    }
    #[cfg(not(target_os = "windows"))]
    let _ = app;
}

/// 取出右键菜单「选择设备」发起的待处理分享，交给前端弹出设备选择器
#[tauri::command]
pub fn take_pending_share(
    state: State<'_, Arc<AppState>>,
) -> Option<crate::platform::shell_menu::ShareRequest> {
    crate::platform::shell_menu::take_pending(state.inner())
}

/// 修改接收目录，新传输立即生效并写入配置；位置变化时重启，让应用数据与临时文件目录生效
#[tauri::command]
pub fn set_download_dir(
    app: AppHandle,
    path: String,
    state: State<'_, Arc<AppState>>,
) -> Result<SelfInfo, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err(t!("backend.commands.receiveDirRequired"));
    }
    let target = PathBuf::from(trimmed);
    if target.exists() && !target.is_dir() {
        return Err(t!("backend.commands.notFolder"));
    }
    std::fs::create_dir_all(&target)
        .map_err(|err| t!("backend.commands.createFolderFailed", err = err))?;
    let canonical = util::clean_windows_path(target.canonicalize().unwrap_or(target));

    let inner = state.inner().clone();
    let nickname = inner.nickname();
    let changed = inner.download_dir.read().unwrap().as_path() != canonical.as_path();
    *inner.download_dir.write().unwrap() = canonical.clone();
    util::save_config(&inner, &nickname);
    if changed && crate::common::storage::relocate_download_dir(&inner, &nickname, &canonical)? {
        restart_soon(app);
    }
    Ok(util::self_info(&inner))
}

fn restart_soon(app: AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(600));
        app.restart();
    });
}

/// 首次进入远程文件页时调用：创建接收目录下的截图子目录，并清理旧版 tmp 暂存残留
#[tauri::command]
pub fn ensure_receive_workspace(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let inner = state.inner().clone();
    let root = inner.download_dir.read().unwrap().clone();
    std::fs::create_dir_all(root.join("tmp"))
        .map_err(|err| t!("backend.commands.createFolderFailed", err = err))?;
    std::fs::create_dir_all(root.join("screenshots"))
        .map_err(|err| t!("backend.commands.createFolderFailed", err = err))?;
    // 旧版双击打开远程文件的缓存目录（内置英文名），保留创建以兼容已有文件
    std::fs::create_dir_all(root.join("SharedFolder"))
        .map_err(|err| t!("backend.commands.createFolderFailed", err = err))?;
    // 清理旧版拖拽暂存目录中超过 24 小时的残留（分片目录与最终文件）
    let tmp = root.join("tmp");
    if let Ok(entries) = std::fs::read_dir(&tmp) {
        for entry in entries.flatten() {
            let Ok(meta) = entry.metadata() else { continue };
            let Ok(modified) = meta.modified() else { continue };
            if modified
                .elapsed()
                .map(|age| age.as_secs() < 24 * 3600)
                .unwrap_or(true)
            {
                continue;
            }
            let path = entry.path();
            let _ = if meta.is_dir() {
                std::fs::remove_dir_all(&path)
            } else {
                std::fs::remove_file(&path)
            };
        }
    }
    Ok(())
}

/// 系统拖拽结束后清理暂存文件；仅允许删除接收目录 tmp 与设备 received / cache 目录下的路径
#[tauri::command]
pub fn cleanup_drag_staging(
    paths: Vec<String>,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let Ok(root) = inner.download_dir.read().unwrap().canonicalize() else {
        return Ok(());
    };
    let tmp = root.join("tmp");
    for raw in paths {
        let Ok(path) = PathBuf::from(raw).canonicalize() else {
            continue;
        };
        let in_tmp = path.starts_with(&tmp);
        let in_device_subdir = path
            .strip_prefix(&root)
            .ok()
            .map(|rel| {
                let mut parts = rel.components();
                let Some(_device) = parts.next() else { return false };
                let Some(sub) = parts.next() else { return false };
                let sub = sub.as_os_str();
                sub == std::ffi::OsStr::new(util::PEER_SUBDIR_RECEIVED)
                    || sub == std::ffi::OsStr::new(util::PEER_SUBDIR_CACHE)
            })
            .unwrap_or(false);
        if !in_tmp && !in_device_subdir {
            continue;
        }
        let _ = if path.is_dir() {
            std::fs::remove_dir_all(&path)
        } else {
            std::fs::remove_file(&path)
        };
    }
    Ok(())
}

/// 清空接收目录 tmp 中的拖拽/复制暂存内容（目录本身保留）
#[tauri::command]
pub fn clear_receive_tmp(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let inner = state.inner().clone();
    let tmp = inner.download_dir.read().unwrap().join("tmp");
    if !tmp.exists() {
        std::fs::create_dir_all(&tmp).map_err(|err| err.to_string())?;
        return Ok(());
    }
    for entry in std::fs::read_dir(&tmp)
        .map_err(|err| err.to_string())?
        .flatten()
    {
        let path = entry.path();
        let _ = if path.is_dir() {
            std::fs::remove_dir_all(&path)
        } else {
            std::fs::remove_file(&path)
        };
    }
    Ok(())
}

/// 将文件复制到可分享目录，返回手机可访问的局域网 URL
#[tauri::command]
pub fn prepare_file_share(
    path: String,
    state: State<'_, Arc<AppState>>,
) -> Result<String, String> {
    let source = PathBuf::from(&path);
    if !source.is_file() {
        return Err(t!("backend.commands.fileGone"));
    }
    let inner = state.inner().clone();
    let share_dir = inner.data_dir.join("share");
    std::fs::create_dir_all(&share_dir)
        .map_err(|err| t!("backend.commands.createShareDirFailed", err = err))?;

    let original = source
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| "file".to_string());
    let safe: String = original
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_') {
                ch
            } else {
                '_'
            }
        })
        .collect();
    let token = format!("{}-{}", uuid::Uuid::new_v4().simple(), safe);
    let target = share_dir.join(&token);
    std::fs::copy(&source, &target)
        .map_err(|err| t!("backend.commands.prepareShareFailed", err = err))?;

    let port = inner.http_port.load(Ordering::SeqCst);
    Ok(format!(
        "http://{}:{}/api/share/{}",
        util::primary_ip(),
        port,
        urlencoding::encode(&token)
    ))
}

/// 重置应用：清除全部模块的数据文件并重启；delete_files 为 true 时同时删除接收到的所有文件
#[tauri::command]
pub fn reset_app(app: AppHandle, state: State<'_, Arc<AppState>>, delete_files: Option<bool>) {
    let delete_files = delete_files.unwrap_or(false);
    let inner = state.inner().clone();
    let data_dir = inner.data_dir.clone();
    let download_dir = inner.download_dir.read().unwrap().clone();
    let _ = crate::backup::import::create_backup(
        &data_dir,
        &download_dir,
        &std::collections::BTreeMap::new(),
        &[],
    );

    // 勾选删除文件时先收集已接收文件路径：聊天记录与回收站里的接收文件
    let mut received_files: Vec<std::path::PathBuf> = Vec::new();
    if delete_files {
        for message in inner.history.all() {
            if message.direction == "in" && message.kind == "file" {
                if let Some(path) = message.file_path.as_deref() {
                    let path = std::path::PathBuf::from(path);
                    // 只删接收目录内本应用收到的文件，避免误删用户另存到别处的副本
                    if path.starts_with(&download_dir) {
                        received_files.push(path);
                    }
                }
            }
        }
        for path in inner.trash.received_files() {
            if path.starts_with(&download_dir) {
                received_files.push(path);
            }
        }
    }

    // 停掉历史 / 回收站后台合并写并锁住数据表：删除数据文件期间不允许重建 json
    let history_guard = inner.history.lock_for_reset();
    let trash_guard = inner.trash.lock_for_reset();

    for name in [
        "config.json",
        "history.json",
        "trust.json",
        "notes.json",
        "trash.json",
        // 批次收藏与待撤销信任队列此前未清理，导致重置后收藏夹残留
        "batch_favorites.json",
        "pending_trust_revocations.json",
    ] {
        let _ = std::fs::remove_file(data_dir.join(name));
    }
    // 清理各存储写盘时遗留的 *.json.tmp 临时文件
    if let Ok(entries) = std::fs::read_dir(&data_dir) {
        for entry in entries.flatten() {
            if entry.file_name().to_string_lossy().ends_with(".json.tmp") {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
    let _ = std::fs::remove_dir_all(data_dir.join("share"));
    let _ = std::fs::remove_dir_all(data_dir.join("long-text"));
    let _ = std::fs::remove_dir_all(data_dir.join("rich"));
    let _ = std::fs::remove_dir_all(data_dir.join("uploads"));
    let _ = std::fs::remove_dir_all(data_dir.join("history"));
    // 清理设备专属目录下的聊天记录与临时缓存（cache 为临时产物，received/shared 保留给 delete_files 控制）
    if let Ok(entries) = std::fs::read_dir(&download_dir) {
        for entry in entries.flatten() {
            let dir = entry.path();
            if !dir.is_dir() {
                continue;
            }
            let message_dir = dir.join("message");
            let has_chat_data = message_dir.join("data.json").is_file();
            let is_device_dir = has_chat_data
                || [
                    util::PEER_SUBDIR_RECEIVED,
                    util::PEER_SUBDIR_SHARED,
                    util::PEER_SUBDIR_CACHE,
                ]
                .iter()
                .all(|sub| dir.join(sub).is_dir());
            if !is_device_dir {
                continue;
            }
            if has_chat_data {
                let _ = std::fs::remove_file(message_dir.join("data.json"));
                let _ = std::fs::remove_dir(&message_dir);
            }
            let cache_dir = dir.join(util::PEER_SUBDIR_CACHE);
            if let Ok(items) = std::fs::read_dir(&cache_dir) {
                for item in items.flatten() {
                    let path = item.path();
                    let _ = if path.is_dir() {
                        std::fs::remove_dir_all(&path)
                    } else {
                        std::fs::remove_file(&path)
                    };
                }
            }
        }
    }
    if delete_files {
        for path in received_files {
            let _ = std::fs::remove_file(path);
        }
    }
    drop(trash_guard);
    drop(history_guard);
    app.restart();
}

/// 修改昵称并立即广播给局域网内的其他设备
#[tauri::command]
pub async fn set_nickname(
    nickname: String,
    state: State<'_, Arc<AppState>>,
) -> Result<SelfInfo, String> {
    let nickname = nickname.trim().to_string();
    if nickname.is_empty() {
        return Err(t!("backend.commands.nicknameRequired"));
    }
    if nickname.chars().count() > 16 {
        return Err(t!("backend.commands.nicknameTooLong"));
    }

    let inner = state.inner().clone();
    *inner.nickname.write().unwrap() = nickname.clone();
    util::save_config(&inner, &nickname);
    discovery::announce_now(&inner).await;
    Ok(util::self_info(&inner))
}

/// 是否运行在 Microsoft Store 的 MSIX 包内
#[tauri::command]
pub fn is_store_build() -> bool {
    crate::common::updater::is_store_packaged()
}

/// 填写昵称后进入主界面，并启动设备发现与 HTTP 服务
#[tauri::command]
pub async fn start_app(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    nickname: String,
    download_dir: Option<String>,
) -> Result<SelfInfo, String> {
    let nickname = nickname.trim().to_string();
    if nickname.is_empty() {
        return Err(t!("backend.commands.nicknameRequired"));
    }
    if nickname.chars().count() > 16 {
        return Err(t!("backend.commands.nicknameTooLong"));
    }

    let inner = state.inner().clone();
    *inner.nickname.write().unwrap() = nickname.clone();

    let mut relocated_dir: Option<PathBuf> = None;
    if let Some(path) = download_dir.filter(|path| !path.trim().is_empty()) {
        let target = PathBuf::from(path.trim());
        if target.exists() && !target.is_dir() {
            return Err(t!("backend.commands.notFolder"));
        }
        std::fs::create_dir_all(&target)
            .map_err(|err| t!("backend.commands.createFolderFailed", err = err))?;
        let canonical = util::clean_windows_path(target.canonicalize().unwrap_or(target));
        let changed = inner.download_dir.read().unwrap().as_path() != canonical.as_path();
        *inner.download_dir.write().unwrap() = canonical.clone();
        if changed {
            relocated_dir = Some(canonical);
        }
    }

    util::save_config(&inner, &nickname);

    let should_restart = match relocated_dir {
        Some(ref dir) => crate::common::storage::relocate_download_dir(&inner, &nickname, dir)?,
        None => false,
    };

    if !inner.started.swap(true, Ordering::SeqCst) {
        if let Err(err) = server::start(app.clone(), inner.clone()).await {
            inner.started.store(false, Ordering::SeqCst);
            return Err(err);
        }
        tauri::async_runtime::spawn(discovery::start(app.clone(), inner.clone()));
    }

    if should_restart {
        restart_soon(app.clone());
    }

    Ok(util::self_info(&inner))
}

#[tauri::command]
pub fn get_peers(state: State<'_, Arc<AppState>>) -> Vec<Peer> {
    let mut list: Vec<Peer> = state.peers.lock().unwrap().values().cloned().collect();
    list.sort_by(|a, b| a.nickname.cmp(&b.nickname));
    list
}

/// 桌面拖拽面板上报 tabbar、设备列表与设备项布局
#[tauri::command]
pub fn set_drag_panel_layout(
    tabbar: Option<crate::platform::DragPanelRect>,
    list: Option<crate::platform::DragPanelRect>,
    items: Vec<crate::platform::DragPanelItemRect>,
    scale: f64,
) {
    #[cfg(target_os = "windows")]
    crate::platform::drop_target::panel::set_layout(tabbar, list, items, scale);
    #[cfg(not(target_os = "windows"))]
    let _ = (tabbar, list, items, scale);
}

/// 前端拖拽调试日志：写入终端与临时目录 lanlink-drag.log
#[tauri::command]
pub fn drag_debug_log(message: String) {
    use std::io::Write;
    let line = format!("[{}] [frontend] {message}\n", util::now_ms());
    eprintln!("{line}");
    let path = crate::common::storage::app_temp_dir().join("lanlink-drag.log");
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = file.write_all(line.as_bytes());
    }
}
