use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, State};

use crate::core::state::{AppState, DropBatchSlice};
use crate::common::util;
use crate::t;

/// 检查聊天中的文件是否仍然存在，失效文件由界面提示“文件已失效”
#[tauri::command]
pub fn file_exists(path: String) -> bool {
    PathBuf::from(path).is_file()
}

#[derive(serde::Serialize)]
pub struct FileMeta {
    path: String,
    name: String,
    size: u64,
    exists: bool,
}

/// 批量读取文件元信息，避免前端逐个 invoke 造成大量 IPC 往返
#[tauri::command]
pub async fn inspect_files(paths: Vec<String>) -> Vec<FileMeta> {
    tauri::async_runtime::spawn_blocking(move || {
        paths
            .into_iter()
            .map(|path| {
                let source = PathBuf::from(&path);
                let meta = std::fs::metadata(&source).ok();
                let exists = meta.as_ref().map(|m| m.is_file()).unwrap_or(false);
                let size = if exists {
                    meta.as_ref().map(|m| m.len()).unwrap_or(0)
                } else {
                    0
                };
                let name = source
                    .file_name()
                    .map(|value| value.to_string_lossy().to_string())
                    .unwrap_or_else(|| path.clone());
                FileMeta {
                    path,
                    name,
                    size,
                    exists,
                }
            })
            .collect()
    })
    .await
    .unwrap_or_default()
}

/// 查询设备对应的接收文件夹，不存在时返回 None
#[tauri::command]
pub fn peer_folder_info(state: State<'_, Arc<AppState>>, peer_id: String) -> Option<String> {
    let root = state.download_dir.read().unwrap().clone();
    util::find_device_download_dir(&root, &peer_id)
        .map(|path| path.to_string_lossy().to_string())
}

/// 确保设备专属文件夹及其 received/shared/cache 三个子目录存在
#[tauri::command]
pub fn ensure_peer_folder(
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    name: String,
) -> Result<String, String> {
    let root = state.download_dir.read().unwrap().clone();
    let dir = util::ensure_peer_subdirs(&root, &name, &peer_id).map_err(|err| err.to_string())?;
    Ok(dir.to_string_lossy().to_string())
}

fn clear_dir_contents(dir: &std::path::Path) -> Result<(), String> {
    if !dir.exists() {
        return Ok(());
    }
    for entry in std::fs::read_dir(dir).map_err(|err| err.to_string())?.flatten() {
        let path = entry.path();
        let _ = if path.is_dir() {
            std::fs::remove_dir_all(&path)
        } else {
            std::fs::remove_file(&path)
        };
    }
    Ok(())
}

/// 按勾选项清空设备专属文件夹下对应的子目录，子目录本身保留
#[tauri::command]
pub async fn delete_peer_folder(
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    clear_received: bool,
    clear_shared: bool,
    clear_cache: bool,
) -> Result<(), String> {
    let root = state.download_dir.read().unwrap().clone();
    // 递归删除大量接收文件是阻塞 I/O，放到阻塞线程执行，避免占住 Tauri 主线程导致界面卡死
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        if let Some(dir) = util::find_device_download_dir(&root, &peer_id) {
            if clear_received {
                clear_dir_contents(&dir.join(util::PEER_SUBDIR_RECEIVED))?;
            }
            if clear_shared {
                clear_dir_contents(&dir.join(util::PEER_SUBDIR_SHARED))?;
            }
            if clear_cache {
                clear_dir_contents(&dir.join(util::PEER_SUBDIR_CACHE))?;
            }
        }
        Ok(())
    })
    .await
    .map_err(|err| err.to_string())?
}

/// 读取纯文本文件头部内容，供聊天文件卡展示正文预览
#[tauri::command]
pub fn read_text_preview(path: String, max_bytes: u32) -> Option<String> {
    use std::io::Read;

    let path = PathBuf::from(path);
    if !path.is_file() {
        return None;
    }
    let file = std::fs::File::open(path).ok()?;
    let limit = u64::from(max_bytes.clamp(1, 64 * 1024));
    let mut buffer = Vec::new();
    file.take(limit).read_to_end(&mut buffer).ok()?;
    let text = String::from_utf8_lossy(&buffer);
    Some(text.trim_start_matches('\u{feff}').to_string())
}

fn download_owner(state: &AppState, root: &std::path::Path, source: &std::path::Path) -> Option<(String, String)> {
    // 源文件已在某个设备专属目录内时沿用该设备目录
    if let Ok(rel) = source.strip_prefix(root) {
        if let Some(first) = rel.components().next().map(|part| part.as_os_str()) {
            let candidate = root.join(first);
            let is_device_dir = [
                util::PEER_SUBDIR_RECEIVED,
                util::PEER_SUBDIR_SHARED,
                util::PEER_SUBDIR_CACHE,
            ]
            .iter()
            .any(|sub| candidate.join(sub).is_dir());
            if is_device_dir {
                if let Some(name) = candidate.file_name().and_then(|name| name.to_str()) {
                    return Some((name.to_string(), String::new()));
                }
            }
        }
    }
    let target = source.to_string_lossy().to_string();
    state.history.with_all(|messages| {
        messages
            .iter()
            .rev()
            .find(|message| {
                message.kind == "file" && message.file_path.as_deref() == Some(target.as_str())
            })
            .map(|message| (message.peer_name.clone(), message.peer_id.clone()))
    })
}

/// 把聊天中的文件保存到接收目录
#[tauri::command]
pub fn download_file(
    state: State<'_, Arc<AppState>>,
    path: String,
) -> Result<String, String> {
    let source = PathBuf::from(&path);
    if !source.is_file() {
        return Err(t!("backend.commands.fileGone"));
    }
    let root = state.download_dir.read().unwrap().clone();
    let (peer_name, peer_id) = download_owner(state.inner(), &root, &source)
        .unwrap_or_else(|| (t!("common.unknownDevice"), String::new()));
    let dir = util::ensure_peer_subdir_time_dir(
        &root,
        &peer_name,
        &peer_id,
        util::PEER_SUBDIR_RECEIVED,
        util::now_ms(),
    )
    .map_err(|err| t!("backend.commands.createReceiveDirFailed", err = err))?;
    let file_name = source
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| "downloaded-file".to_string());
    let target = util::unique_path(&dir, &file_name);
    std::fs::copy(&source, &target).map_err(|err| t!("backend.commands.saveFileFailed", err = err))?;
    Ok(target.to_string_lossy().to_string())
}

/// 把聊天文件另存到用户选择的路径
#[tauri::command]
pub fn save_file_as(source: String, target: String) -> Result<String, String> {
    let source = PathBuf::from(&source);
    if !source.is_file() {
        return Err(t!("backend.commands.fileGone"));
    }
    let target = PathBuf::from(&target);
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)
        .map_err(|err| t!("backend.commands.createDirFailed", err = err))?;
    }
    std::fs::copy(&source, &target).map_err(|err| t!("backend.commands.saveFileFailed", err = err))?;
    Ok(target.to_string_lossy().to_string())
}

/// 打开 http/https 链接的系统浏览器
#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    let parsed = reqwest::Url::parse(&url).map_err(|_| t!("backend.commands.invalidUrl"))?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return Err(t!("backend.commands.httpOnly"));
    }
    util::open_url(parsed.as_str());
    Ok(())
}

#[tauri::command]
pub fn reveal_in_folder(path: String) {
    util::reveal_in_folder(&path);
}

#[tauri::command]
pub fn open_path(app: AppHandle, path: String) {
    crate::platform::window::open_external(&app, || util::open_path(&path));
}

#[tauri::command]
pub fn open_images(app: AppHandle, paths: Vec<String>, start: String) {
    crate::platform::window::open_external(&app, || util::open_images(&paths, &start));
}

/// 读取系统剪贴板中的文件路径列表
/// Windows: 调 PowerShell `Get-Clipboard -Format FileDropList`
/// macOS/Linux: 暂返回空
#[tauri::command]
pub fn clipboard_files() -> Vec<String> {
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;

        // PowerShell: 拿到 FileDropList → 输出为 JSON 数组，每项是路径字符串
        let output = Command::new("powershell")
            .arg("-NoProfile")
            .arg("-Command")
            .arg("$items = Get-Clipboard -Format FileDropList 2>$null; if ($items) { $items | ForEach-Object { if ($_ -is [System.IO.FileInfo] -or $_ -is [System.IO.DirectoryInfo]) { $_.FullName } else { $_ } } | ConvertTo-Json -Compress }")
            .output();

        match output {
            Ok(o) if o.status.success() => {
                let stdout = String::from_utf8_lossy(&o.stdout).trim().to_string();
                if stdout.is_empty() {
                    return Vec::new();
                }
                // PowerShell 可能输出单个字符串（无引号）或 JSON 数组
                // 尝试 JSON 解析
                if let Ok(arr) = serde_json::from_str::<Vec<String>>(&stdout) {
                    return arr;
                }
                // 尝试一行一个路径
                return stdout
                    .lines()
                    .map(|l| l.trim().trim_matches('"').to_string())
                    .filter(|l| !l.is_empty() && (l.contains('\\') || l.contains('/')))
                    .collect();
            }
            _ => Vec::new(),
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        Vec::new()
    }
}

/// 拖入 / 粘贴路径的展开结果：paths 与 relPaths 一一对应
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpandedDropPaths {
    paths: Vec<String>,
    rel_paths: Vec<String>,
}

/// 展开剪贴板等来源的路径：文件夹递归展开为文件，并返回保留目录结构的相对路径
#[tauri::command]
pub async fn expand_drop_paths(paths: Vec<String>) -> ExpandedDropPaths {
    tauri::async_runtime::spawn_blocking(move || {
        let expanded = util::expand_paths_with_rels(paths.into_iter().map(PathBuf::from).collect());
        let (paths, rel_paths): (Vec<PathBuf>, Vec<String>) = expanded.into_iter().unzip();
        ExpandedDropPaths {
            paths: paths
                .iter()
                .map(|path| path.to_string_lossy().to_string())
                .collect(),
            rel_paths,
        }
    })
    .await
    .unwrap_or(ExpandedDropPaths {
        paths: Vec::new(),
        rel_paths: Vec::new(),
    })
}

/// 分片拉取外部拖入展开后的路径：避免几十万路径一次性塞进事件/IPC 载荷。
/// 拉到末片时顺手释放暂存，前端按 done 结束循环。
#[tauri::command]
pub async fn take_drop_batch(
    token: String,
    offset: usize,
    limit: usize,
    state: State<'_, Arc<AppState>>,
) -> Result<Option<DropBatchSlice>, String> {
    let state = state.inner().clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let limit = limit.clamp(1, 2000);
        let slice = state.take_drop_slice(&token, offset, limit);
        if slice.as_ref().map(|item| item.done).unwrap_or(false) {
            state.finish_drop_batch(&token);
        }
        slice
    })
    .await
    .map_err(|err| err.to_string())?;
    Ok(result)
}

/// 释放外部拖入暂存的路径集合：bulk 建批或落点无目标设备时调用，避免几十万路径常驻内存
#[tauri::command]
pub fn discard_drop_batch(token: String, state: State<'_, Arc<AppState>>) {
    state.finish_drop_batch(&token);
}

/// 把本地文件/文件夹写入系统剪贴板（FileDropList），供在资源管理器中粘贴
/// Windows: 调 PowerShell `Set-Clipboard -Path`
/// macOS/Linux: 暂不支持
#[tauri::command]
pub fn copy_files_to_clipboard(paths: Vec<String>) -> Result<(), String> {
    if paths.is_empty() {
        return Err("未选择要复制的文件".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;

        // 单引号包裹路径并转义内部单引号，避免空格与特殊字符破坏命令
        let joined = paths
            .iter()
            .map(|path| format!("'{}'", path.replace('\'', "''")))
            .collect::<Vec<_>>()
            .join(", ");
        let script = format!("Set-Clipboard -Path @({joined}) -ErrorAction Stop");
        let output = Command::new("powershell")
            .arg("-NoProfile")
            .arg("-Command")
            .arg(&script)
            .output();
        match output {
            Ok(result) if result.status.success() => Ok(()),
            Ok(result) => Err(String::from_utf8_lossy(&result.stderr).trim().to_string()),
            Err(err) => Err(err.to_string()),
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = paths;
        Err("当前系统暂不支持复制文件到剪贴板".to_string())
    }
}

/// 将前端粘贴的图片（data URL）保存到设备 cache/clipboard 临时目录，返回可直接用于发送的文件路径。
/// 发送完成或取消后由清理逻辑删除；不属于长期文件，也不写入 shared。
/// 不走 PowerShell 读剪贴板，避免剪贴板中是图片时读 FileDropList 阻塞窗口。
#[tauri::command]
pub fn save_clipboard_image(
    data_url: String,
    peer_id: String,
    peer_name: String,
    state: State<'_, Arc<AppState>>,
) -> Result<String, String> {
    use base64::Engine;

    let (header, payload) = data_url
        .split_once(',')
        .ok_or_else(|| t!("backend.commands.imageFormatInvalid"))?;
    let raw_ext = header
        .strip_prefix("data:image/")
        .and_then(|rest| rest.split(';').next())
        .unwrap_or("png")
        .to_ascii_lowercase();
    let ext = match raw_ext.as_str() {
        "jpeg" => "jpg",
        "svg+xml" => "svg",
        "x-icon" => "ico",
        "png" | "jpg" | "gif" | "webp" | "bmp" | "svg" | "heic" | "heif" | "ico" => raw_ext.as_str(),
        _ => "png",
    };

    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .map_err(|err| t!("backend.commands.imageDecodeFailed", err = err))?;
    if bytes.is_empty() {
        return Err(t!("backend.commands.imageEmpty"));
    }

    let root = state.download_dir.read().unwrap().clone();
    let device_dir = util::ensure_peer_subdirs(&root, &peer_name, &peer_id)
        .map_err(|err| t!("backend.commands.createImageDirFailed", err = err))?;
    let dir = device_dir
        .join(util::PEER_SUBDIR_CACHE)
        .join("clipboard");
    std::fs::create_dir_all(&dir).map_err(|err| t!("backend.commands.createImageDirFailed", err = err))?;
    let file_name = format!("paste-{}.{}", util::now_ms(), ext);
    let target = util::unique_path(&dir, &file_name);
    std::fs::write(&target, &bytes).map_err(|err| t!("backend.commands.saveImageFailed", err = err))?;

    Ok(target.to_string_lossy().to_string())
}

/// 判断路径是否为本应用保存的临时剪贴板图片（位于设备 cache/clipboard 下）
pub(crate) fn is_temp_clipboard_path(root: &std::path::Path, path: &std::path::Path) -> bool {
    let root = std::fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    let path_abs = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let Ok(rel) = path_abs.strip_prefix(&root) else {
        return false;
    };
    let mut parts = rel.components();
    let Some(_device) = parts.next() else { return false };
    let Some(sub) = parts.next() else { return false };
    let Some(clip) = parts.next() else { return false };
    if sub.as_os_str() != std::ffi::OsStr::new(util::PEER_SUBDIR_CACHE)
        || clip.as_os_str() != std::ffi::OsStr::new("clipboard")
    {
        return false;
    }
    path.file_name()
        .and_then(|name| name.to_str())
        .map(|name| name.starts_with("paste-"))
        .unwrap_or(false)
}

/// 仅删除临时剪贴板图片，不触碰 shared / received 或长期截图
pub(crate) fn cleanup_temp_clipboard_path(root: &std::path::Path, path: &std::path::Path) {
    if is_temp_clipboard_path(root, path) {
        let _ = std::fs::remove_file(path);
    }
}

/// 待发送区移除 / 切换会话时清理未发送的临时剪贴板图片
#[tauri::command]
pub fn cleanup_clipboard_images(
    paths: Vec<String>,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let root = state.download_dir.read().unwrap().clone();
    for raw in paths {
        cleanup_temp_clipboard_path(&root, std::path::Path::new(&raw));
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn clipboard_file_drop_paths() -> Vec<PathBuf> {
    use windows::Win32::System::DataExchange::{CloseClipboard, GetClipboardData, OpenClipboard};
    use windows::Win32::System::Ole::CF_HDROP;
    use windows::Win32::UI::Shell::{DragQueryFileW, HDROP};

    unsafe {
        let mut opened = false;
        for _ in 0..5 {
            if OpenClipboard(None).is_ok() {
                opened = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        if !opened {
            return Vec::new();
        }
        let mut paths = Vec::new();
        if let Ok(handle) = GetClipboardData(CF_HDROP.0 as u32) {
            let hdrop = HDROP(handle.0 as *mut core::ffi::c_void);
            let count = DragQueryFileW(hdrop, u32::MAX, None);
            for index in 0..count {
                let length = DragQueryFileW(hdrop, index, None) as usize;
                if length == 0 {
                    continue;
                }
                let mut buffer = vec![0u16; length + 1];
                if DragQueryFileW(hdrop, index, Some(&mut buffer)) > 0 {
                    paths.push(PathBuf::from(String::from_utf16_lossy(&buffer[..length])));
                }
            }
        }
        let _ = CloseClipboard();
        paths
    }
}

/// 读取剪贴板 CF_HDROP 中属于本应用长期截图目录（<接收目录>/screenshots）的文件路径，
/// 供前端粘贴截图时直接发送原文件，避免再复制一份临时图
#[tauri::command]
pub fn clipboard_screenshot_images(state: State<'_, Arc<AppState>>) -> Vec<String> {
    #[cfg(target_os = "windows")]
    {
        let root = state.download_dir.read().unwrap().clone();
        let Ok(root) = std::fs::canonicalize(&root) else {
            return Vec::new();
        };
        let screenshots = root.join("screenshots");
        clipboard_file_drop_paths()
            .into_iter()
            .filter(|path| path.is_file())
            .filter(|path| {
                std::fs::canonicalize(path)
                    .map(|abs| abs.starts_with(&screenshots))
                    .unwrap_or(false)
            })
            .map(|path| path.to_string_lossy().to_string())
            .collect()
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = state;
        Vec::new()
    }
}

/// 将富文本消息保存为独立 HTML 文件，复用普通文件发送链路传给对端。
/// 指定设备时落到该设备专属目录的 cache/<时间目录> 下；无设备的便签导出仍放全局 AppData/rich。
#[tauri::command]
pub fn save_rich_html_file(
    html: String,
    peer_id: Option<String>,
    peer_name: Option<String>,
    state: State<'_, Arc<AppState>>,
) -> Result<String, String> {
    if html.trim().is_empty() {
        return Err(t!("backend.commands.richTextEmpty"));
    }
    let peer_id = peer_id.unwrap_or_default();
    let peer_name = peer_name.unwrap_or_default();
    let dir = if peer_id.trim().is_empty() {
        let dir = state.data_dir.join("rich");
        std::fs::create_dir_all(&dir)
            .map_err(|err| t!("backend.commands.createRichDirFailed", err = err))?;
        dir
    } else {
        let root = state.download_dir.read().unwrap().clone();
        util::ensure_peer_subdir_time_dir(
            &root,
            &peer_name,
            &peer_id,
            util::PEER_SUBDIR_CACHE,
            util::now_ms(),
        )
        .map_err(|err| t!("backend.commands.createRichDirFailed", err = err))?
    };
    let file_name = t!("backend.commands.richTextFile", ts = util::now_ms());
    let target = util::reserve_unique_path(&dir, &file_name)
        .map_err(|err| t!("backend.commands.saveRichFailed", err = err))?;
    if let Err(err) = std::fs::write(&target, html.as_bytes()) {
        let _ = std::fs::remove_file(&target);
        return Err(t!("backend.commands.saveRichFailed", err = err));
    }
    Ok(target.to_string_lossy().to_string())
}

/// 把收藏便签保存为 txt 文件到接收目录。
#[tauri::command]
pub fn save_text_note(
    text: String,
    state: State<'_, Arc<AppState>>,
) -> Result<String, String> {
    if text.trim().is_empty() {
        return Err(t!("backend.commands.noteEmpty"));
    }
    let dir = state.download_dir.read().unwrap().clone();
    std::fs::create_dir_all(&dir).map_err(|err| t!("backend.commands.createReceiveDirFailed", err = err))?;
    let file_name = t!("backend.commands.noteFile", ts = util::now_ms());
    let target = util::unique_path(&dir, &file_name);
    std::fs::write(&target, text.as_bytes()).map_err(|err| t!("backend.commands.saveNoteFailed", err = err))?;
    Ok(target.to_string_lossy().to_string())
}
