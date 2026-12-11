use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, Emitter};

use crate::core::model::Peer;
use crate::core::state::AppState;

#[cfg(target_os = "windows")]
const VERB_PATH: &str = r"Software\Classes\*\shell\LanLink";
#[cfg(target_os = "windows")]
const MENU_PATH: &str = r"Software\Classes\LanLinkShareMenu";
#[cfg(target_os = "windows")]
const MENU_KEY_NAME: &str = "LanLinkShareMenu";
#[cfg(target_os = "windows")]
const PICK_KEY: &str = "pick";

/// 右键菜单发起但尚未发送的分享请求
pub struct PendingShare {
    pub peer_id: Option<String>,
    pub paths: Vec<String>,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareRequest {
    pub peer_id: Option<String>,
    pub paths: Vec<String>,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareSentEvent {
    pub peer_id: String,
    pub nickname: String,
    pub paths: Vec<String>,
}

/// 解析右键菜单传入的 `--share <文件>` / `--share-peer <设备> <文件>` 参数
pub fn parse_launch_args(args: &[String]) -> Option<(Option<String>, Vec<String>)> {
    let mut seen = false;
    let mut peer_id = None;
    let mut paths = Vec::new();
    let mut index = 0;
    while index < args.len() {
        match args[index].as_str() {
            "--share-peer" => {
                seen = true;
                if index + 1 < args.len() {
                    peer_id = Some(args[index + 1].clone());
                    index += 2;
                    continue;
                }
            }
            "--share" => seen = true,
            arg if !arg.starts_with("--") => {
                if seen && PathBuf::from(arg).is_file() {
                    paths.push(arg.to_string());
                }
            }
            _ => {}
        }
        index += 1;
    }
    if paths.is_empty() {
        None
    } else {
        Some((peer_id, paths))
    }
}

/// 记录分享请求；指定了设备时等待其上线后由后台自动发送
pub fn queue_share(
    app: &AppHandle,
    state: &Arc<AppState>,
    peer_id: Option<String>,
    paths: Vec<String>,
) {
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
            Some(existing) if existing.peer_id == peer_id => existing.paths.extend(paths),
            _ => {
                *pending = Some(PendingShare {
                    peer_id: peer_id.clone(),
                    paths,
                })
            }
        }
    }
    if peer_id.is_none() {
        let _ = app.emit("context-share-pick", ());
    }
}

/// 取出「选择设备」类型的分享请求，交给前端弹出设备选择器
pub fn take_orphan(state: &Arc<AppState>) -> Option<ShareRequest> {
    let mut pending = state.pending_share.lock().unwrap();
    let share = pending.as_ref()?;
    if share.peer_id.is_some() {
        return None;
    }
    let request = ShareRequest {
        peer_id: None,
        paths: share.paths.clone(),
    };
    *pending = None;
    Some(request)
}

/// 目标设备上线后把右键菜单选择的文件发出去
pub fn flush_pending(app: &AppHandle, state: &Arc<AppState>) {
    let (peer_id, paths) = {
        let pending = state.pending_share.lock().unwrap();
        match pending
            .as_ref()
            .and_then(|share| share.peer_id.clone().map(|id| (id, share.paths.clone())))
        {
            Some(value) => value,
            None => return,
        }
    };

    let peer = match state.peers.lock().unwrap().get(&peer_id).cloned() {
        Some(peer) => peer,
        None => return,
    };

    {
        let mut pending = state.pending_share.lock().unwrap();
        let same = pending.as_ref().and_then(|share| share.peer_id.as_deref())
            == Some(peer_id.as_str());
        if !same {
            return;
        }
        *pending = None;
    }

    let mut sent = false;
    // 右键一次分享多个文件归为同一批，接收端只提醒一次并归入同一文件夹
    let files: Vec<PathBuf> = paths
        .iter()
        .map(PathBuf::from)
        .filter(|path| path.is_file())
        .collect();
    let batch_id = (files.len() > 1).then(|| uuid::Uuid::new_v4().to_string());
    let batch_name = crate::common::util::batch_folder_name(&files);
    for path in files {
        match crate::net::sender::start_send_file(
            app,
            state,
            &peer,
            path,
            batch_id.clone(),
            batch_name.clone(),
        ) {
            Ok(_) => sent = true,
            Err(err) => eprintln!("[lanlink] 右键分享发送失败：{err}"),
        }
    }

    if sent {
        let _ = app.emit(
            "context-share-sent",
            ShareSentEvent {
                peer_id,
                nickname: peer.nickname,
                paths,
            },
        );
    }
}

/// 按当前在线设备重建右键菜单
#[cfg(target_os = "windows")]
pub fn sync(state: &Arc<AppState>) {
    use std::sync::atomic::Ordering;

    if !state.context_menu.load(Ordering::SeqCst) {
        return;
    }
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let mut peers: Vec<Peer> = state.peers.lock().unwrap().values().cloned().collect();
    peers.sort_by(|a, b| a.nickname.cmp(&b.nickname));
    install_menu(&exe, &peers);
}

#[cfg(not(target_os = "windows"))]
pub fn sync(_state: &Arc<AppState>) {}

/// 关闭右键菜单时移除注册表项
#[cfg(target_os = "windows")]
pub fn disable() {
    let hkcu = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER);
    let _ = hkcu.delete_subkey_all(VERB_PATH);
    let _ = hkcu.delete_subkey_all(MENU_PATH);
    notify_shell();
}

#[cfg(not(target_os = "windows"))]
pub fn disable() {}

#[cfg(target_os = "windows")]
fn install_menu(exe: &std::path::Path, peers: &[Peer]) {
    let hkcu = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER);
    let _ = hkcu.delete_subkey_all(VERB_PATH);
    let _ = hkcu.delete_subkey_all(MENU_PATH);

    let Ok((verb, _)) = hkcu.create_subkey(VERB_PATH) else {
        return;
    };
    let exe_text = exe.to_string_lossy().to_string();
    let icon = format!("\"{exe_text}\",0");
    // 级联菜单的父项默认值必须留空，二级菜单通过 ExtendedSubCommandsKey 引用
    let _ = verb.set_value("MUIVerb", &crate::common::i18n::tr("shell.share"));
    let _ = verb.set_value("Icon", &icon);
    let _ = verb.set_value("ExtendedSubCommandsKey", &MENU_KEY_NAME);

    let Ok((menu, _)) = hkcu.create_subkey(MENU_PATH) else {
        return;
    };
    let Ok((shell, _)) = menu.create_subkey("shell") else {
        return;
    };

    let Ok((pick, _)) = shell.create_subkey(PICK_KEY) else {
        return;
    };
    let _ = pick.set_value("MUIVerb", &crate::common::i18n::tr("shell.pickDevice"));
    let _ = pick.set_value("Icon", &icon);
    if let Ok((command, _)) = pick.create_subkey("command") {
        let _ = command.set_value("", &format!("\"{exe_text}\" --share \"%1\""));
    }

    for peer in peers {
        let Ok((item, _)) = shell.create_subkey(&peer_key(&peer.id)) else {
            continue;
        };
        let label = if peer.nickname.trim().is_empty() {
            peer.ip.clone()
        } else {
            peer.nickname.clone()
        };
        let _ = item.set_value("MUIVerb", &label);
        let _ = item.set_value("Icon", &icon);
        if let Ok((command, _)) = item.create_subkey("command") {
            let _ = command.set_value(
                "",
                &format!(
                    "\"{exe_text}\" --share-peer \"{}\" \"%1\"",
                    peer.id.replace('"', "")
                ),
            );
        }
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

#[cfg(target_os = "windows")]
fn peer_key(id: &str) -> String {
    let safe: String = id
        .chars()
        .map(|ch| match ch {
            '\\' | '/' | '"' => '_',
            _ => ch,
        })
        .collect();
    format!("peer_{safe}")
}
