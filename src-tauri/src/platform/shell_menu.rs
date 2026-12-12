use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, Emitter};

use crate::core::state::AppState;

#[cfg(target_os = "windows")]
const VERB_PATH: &str = r"Software\Classes\*\shell\LanLink";
/// 旧版级联菜单的宿主键，仅用于升级时清理残留
#[cfg(target_os = "windows")]
const LEGACY_MENU_PATH: &str = r"Software\Classes\LanLinkShareMenu";

/// 右键菜单发起但尚未发送的分享请求
pub struct PendingShare {
    pub paths: Vec<String>,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareRequest {
    pub paths: Vec<String>,
}

/// 解析右键菜单传入的 `--share <文件>` 参数
pub fn parse_launch_args(args: &[String]) -> Option<Vec<String>> {
    let mut seen = false;
    let mut paths = Vec::new();
    for arg in args {
        match arg.as_str() {
            "--share" => seen = true,
            s if !s.starts_with("--") => {
                if seen && PathBuf::from(s).is_file() {
                    paths.push(s.to_string());
                }
            }
            _ => {}
        }
    }
    (!paths.is_empty()).then_some(paths)
}

/// 记录分享请求并通知前端弹出设备选择器
pub fn queue_share(app: &AppHandle, state: &Arc<AppState>, paths: Vec<String>) {
    let paths: Vec<String> = paths
        .into_iter()
        .filter(|path| PathBuf::from(path).is_file())
        .collect();
    if paths.is_empty() {
        return;
    }
    {
        let mut pending = state.pending_share.lock().unwrap();
        match pending.as_mut() {
            // 连续多次右键分享的文件归为同一批
            Some(existing) => existing.paths.extend(paths),
            None => *pending = Some(PendingShare { paths }),
        }
    }
    let _ = app.emit("context-share-pick", ());
}

/// 取出待处理的分享请求，交给前端弹出设备选择器
pub fn take_pending(state: &Arc<AppState>) -> Option<ShareRequest> {
    let mut pending = state.pending_share.lock().unwrap();
    pending
        .take()
        .map(|share| ShareRequest { paths: share.paths })
}

/// 静态安装右键菜单：与设备发现无关，仅在启用、启动和切换语言时写入
#[cfg(target_os = "windows")]
pub fn sync(state: &Arc<AppState>) {
    use std::sync::atomic::Ordering;

    if !state.context_menu.load(Ordering::SeqCst) {
        return;
    }
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    install_menu(&exe);
}

#[cfg(not(target_os = "windows"))]
pub fn sync(_state: &Arc<AppState>) {}

/// 关闭右键菜单时移除注册表项
#[cfg(target_os = "windows")]
pub fn disable() {
    let hkcu = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER);
    let _ = hkcu.delete_subkey_all(VERB_PATH);
    let _ = hkcu.delete_subkey_all(LEGACY_MENU_PATH);
    notify_shell();
}

#[cfg(not(target_os = "windows"))]
pub fn disable() {}

#[cfg(target_os = "windows")]
fn install_menu(exe: &std::path::Path) {
    let hkcu = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER);
    let _ = hkcu.delete_subkey_all(VERB_PATH);
    // 清理旧版级联菜单残留的宿主键
    let _ = hkcu.delete_subkey_all(LEGACY_MENU_PATH);

    let Ok((verb, _)) = hkcu.create_subkey(VERB_PATH) else {
        return;
    };
    let exe_text = exe.to_string_lossy().to_string();
    // 一级菜单直接挂 command，右键点击即唤起应用并在应用内选择设备
    let _ = verb.set_value("MUIVerb", &crate::common::i18n::tr("shell.share"));
    let _ = verb.set_value("Icon", &format!("\"{exe_text}\",0"));
    if let Ok((command, _)) = verb.create_subkey("command") {
        let _ = command.set_value("", &format!("\"{exe_text}\" --share \"%1\""));
    }
    notify_shell();
}

/// 通知资源管理器重新读取文件关联与右键菜单
#[cfg(target_os = "windows")]
fn notify_shell() {
    use windows::Win32::UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};

    unsafe {
        SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None);
    }
}
