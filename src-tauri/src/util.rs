use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use tauri::{AppHandle, Manager, UserAttentionType};

use crate::model::SelfInfo;
use crate::state::AppState;

/// 收到新消息时，闪烁托盘图标与桌面/任务栏图标，提醒接收方查看
pub fn notify_incoming(app: &AppHandle) {
    crate::tray::flash(app);
    if let Some(window) = app.get_webview_window("main") {
        if !window.is_focused().unwrap_or(true) {
            let _ = window.request_user_attention(Some(UserAttentionType::Critical));
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub self_id: String,
    pub nickname: String,
    #[serde(default)]
    pub download_dir: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigOut {
    pub self_id: String,
    pub nickname: String,
    pub download_dir: String,
}

/// Windows canonicalize() 会返回 \\?\ 前缀路径，界面显示和配置文件都不需要它。
pub fn clean_windows_path(path: PathBuf) -> PathBuf {
    let text = path.to_string_lossy();
    if let Some(rest) = text.strip_prefix(r"\\?\") {
        return PathBuf::from(rest);
    }
    path
}

pub fn now_ms() -> i64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn load_config(data_dir: &Path) -> Config {
    let path = data_dir.join("config.json");
    if let Ok(raw) = std::fs::read_to_string(&path) {
        if let Ok(cfg) = serde_json::from_str::<Config>(&raw) {
            if !cfg.self_id.is_empty() {
                return cfg;
            }
        }
    }
    Config {
        self_id: uuid::Uuid::new_v4().to_string(),
        nickname: String::new(),
        download_dir: None,
    }
}

pub fn save_config(state: &AppState, nickname: &str) {
    let cfg = Config {
        self_id: state.self_id.clone(),
        nickname: nickname.to_string(),
        download_dir: Some(state.download_dir.read().unwrap().to_string_lossy().to_string()),
    };
    if let Ok(raw) = serde_json::to_string_pretty(&cfg) {
        let _ = std::fs::write(state.data_dir.join("config.json"), raw);
    }
}

/// 取本机主网卡 IPv4 地址
pub fn primary_ip() -> String {
    if let Ok(sock) = std::net::UdpSocket::bind("0.0.0.0:0") {
        if sock.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = sock.local_addr() {
                if let std::net::IpAddr::V4(v4) = addr.ip() {
                    if !v4.is_loopback() {
                        return v4.to_string();
                    }
                }
            }
        }
    }
    if let Ok(ifaces) = if_addrs::get_if_addrs() {
        for iface in ifaces {
            if let if_addrs::IfAddr::V4(v4) = iface.addr {
                if !v4.ip.is_loopback() && !v4.ip.is_link_local() {
                    return v4.ip.to_string();
                }
            }
        }
    }
    "127.0.0.1".to_string()
}

/// 所有需要发送 UDP 广播的地址（全局广播 + 每个网卡的定向广播）
pub fn broadcast_addrs() -> Vec<std::net::IpAddr> {
    let mut out = vec![std::net::IpAddr::V4(std::net::Ipv4Addr::BROADCAST)];
    if let Ok(ifaces) = if_addrs::get_if_addrs() {
        for iface in ifaces {
            if let if_addrs::IfAddr::V4(v4) = iface.addr {
                if v4.ip.is_loopback() {
                    continue;
                }
                let ip = u32::from(v4.ip);
                let mask = u32::from(v4.netmask);
                let broadcast = ip | !mask;
                if broadcast != ip && broadcast != u32::MAX {
                    out.push(std::net::IpAddr::V4(std::net::Ipv4Addr::from(broadcast)));
                }
            }
        }
    }
    out
}

/// 在目录中生成不重名的文件路径
pub fn unique_path(dir: &Path, file_name: &str) -> PathBuf {
    let sanitized: String = file_name
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => c,
        })
        .collect();
    let name = sanitized.trim().trim_matches('.').to_string();
    let name = if name.is_empty() { "未命名文件".to_string() } else { name };

    let p = Path::new(&name);
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("文件");
    let ext = p.extension().and_then(|s| s.to_str()).unwrap_or("");

    let mut candidate = dir.join(&name);
    let mut i = 1;
    while candidate.exists() {
        let next = if ext.is_empty() {
            format!("{stem} ({i})")
        } else {
            format!("{stem} ({i}).{ext}")
        };
        candidate = dir.join(next);
        i += 1;
    }
    candidate
}

pub fn self_info(state: &AppState) -> SelfInfo {
    let port = state.http_port.load(std::sync::atomic::Ordering::SeqCst);
    SelfInfo {
        id: state.self_id.clone(),
        nickname: state.nickname(),
        ip: primary_ip(),
        http_port: port,
        api_base: format!("http://127.0.0.1:{port}/api"),
        download_dir: state.download_dir.read().unwrap().to_string_lossy().to_string(),
    }
}

pub fn app_version() -> &'static str {
    "0.1.71"
}

pub fn open_path(path: &str) {
    #[cfg(target_os = "windows")]
    {
        use windows::core::PCWSTR;
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

        let operation: Vec<u16> = "open".encode_utf16().chain(std::iter::once(0)).collect();
        let file: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
        let result = unsafe {
            ShellExecuteW(
                None,
                PCWSTR(operation.as_ptr()),
                PCWSTR(file.as_ptr()),
                None::<&PCWSTR>,
                None::<&PCWSTR>,
                SW_SHOWNORMAL,
            )
        };
        if (result.0 as isize) <= 32 {
            eprintln!("无法打开文件 {path}：ShellExecuteW 返回 {}", result.0 as isize);
        }
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").arg(path).spawn();
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = std::process::Command::new("xdg-open").arg(path).spawn();
    }
}

pub fn open_url(url: &str) {
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url])
            .spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").arg(url).spawn();
    }
    #[cfg(all(unix, not(any(target_os = "macos", target_os = "android"))))]
    {
        let _ = std::process::Command::new("xdg-open").arg(url).spawn();
    }
}

pub fn reveal_in_folder(path: &str) {
    #[cfg(target_os = "windows")]
    {
        let target = Path::new(path);
        if target.is_dir() {
            let _ = std::process::Command::new("explorer").arg(path).spawn();
        } else {
            let _ = std::process::Command::new("explorer")
                .arg("/select,")
                .arg(path)
                .spawn();
        }
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").args(["-R", path]).spawn();
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Some(parent) = Path::new(path).parent() {
            let _ = std::process::Command::new("xdg-open").arg(parent).spawn();
        }
    }
}
