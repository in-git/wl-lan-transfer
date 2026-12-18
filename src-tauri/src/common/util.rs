use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use tauri::{AppHandle, Manager, UserAttentionType};

use crate::core::model::SelfInfo;
use crate::core::state::AppState;

/// 收到新消息时，闪烁托盘图标与桌面/任务栏图标，提醒接收方查看
pub fn notify_incoming(app: &AppHandle) {
    crate::platform::tray::flash(app);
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
    /// 是否在文件右键菜单中注册「分享到其他设备」
    #[serde(default = "default_true")]
    pub context_menu: bool,
    /// 全局截图快捷键，形如 "F3"、"Ctrl+Shift+A"
    #[serde(default = "default_hotkey")]
    pub screenshot_hotkey: String,
    /// 是否启用全局截图快捷键
    #[serde(default = "default_true")]
    pub screenshot_enabled: bool,
}

fn default_true() -> bool {
    true
}

fn default_hotkey() -> String {
    "F3".to_string()
}

/// 身份锚点放在应用数据目录之外，卸载或重置应用数据后仍可恢复同一个 selfId。
fn identity_anchor_path() -> Option<PathBuf> {
    dirs::home_dir().map(|home| home.join(".lanlink").join("device-identity.txt"))
}

fn read_identity_anchor() -> Option<String> {
    let path = identity_anchor_path()?;
    let value = std::fs::read_to_string(path).ok()?.trim().to_string();
    if value.is_empty() || uuid::Uuid::parse_str(&value).is_err() {
        None
    } else {
        Some(value)
    }
}

fn write_identity_anchor(self_id: &str) {
    let Some(path) = identity_anchor_path() else { return };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = std::fs::write(path, self_id.trim());
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigOut {
    pub self_id: String,
    pub nickname: String,
    pub download_dir: String,
    pub context_menu_enabled: bool,
    pub screenshot_hotkey: String,
    pub screenshot_enabled: bool,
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
            if !cfg.self_id.is_empty() && uuid::Uuid::parse_str(&cfg.self_id).is_ok() {
                // 已有配置是运行时身份的权威来源，顺手修复可能缺失的锚点。
                write_identity_anchor(&cfg.self_id);
                return cfg;
            }
        }
    }
    let self_id = read_identity_anchor().unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    write_identity_anchor(&self_id);
    Config {
        self_id,
        nickname: String::new(),
        download_dir: None,
        // 右键分享菜单默认关闭，用户在设置里主动开启后才写入注册表
        context_menu: false,
        screenshot_hotkey: default_hotkey(),
        screenshot_enabled: true,
    }
}

pub fn save_config(state: &AppState, nickname: &str) {
    let cfg = Config {
        self_id: state.self_id.clone(),
        nickname: nickname.to_string(),
        download_dir: Some(state.download_dir.read().unwrap().to_string_lossy().to_string()),
        context_menu: state
            .context_menu
            .load(std::sync::atomic::Ordering::SeqCst),
        screenshot_hotkey: state.screenshot_hotkey.read().unwrap().clone(),
        screenshot_enabled: state
            .screenshot_enabled
            .load(std::sync::atomic::Ordering::SeqCst),
    };
    if let Ok(raw) = serde_json::to_string_pretty(&cfg) {
        let _ = std::fs::write(state.data_dir.join("config.json"), raw);
    }
    write_identity_anchor(&state.self_id);
}

/// 取本机主网卡 IPv4 地址；结果缓存，避免并发请求反复做同步 UDP/网卡枚举
pub fn primary_ip() -> String {
    static CACHED_IP: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    if let Some(ip) = CACHED_IP.get() {
        return ip.clone();
    }
    let ip = detect_primary_ip();
    let _ = CACHED_IP.set(ip.clone());
    ip
}

fn detect_primary_ip() -> String {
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

/// 清理文件名中的非法字符
pub fn sanitize_file_name(file_name: &str) -> String {
    let sanitized: String = file_name
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => c,
        })
        .collect();
    let name = sanitized.trim().trim_matches('.').to_string();
    if name.is_empty() { crate::common::i18n::tr("common.unnamedFile") } else { name }
}

/// 批量传输的文件夹名：含文件夹时取文件夹名，多文件时取「第一个文件名等N个文件」
pub fn batch_folder_name(paths: &[PathBuf]) -> Option<String> {
    if paths.len() <= 1 {
        return None;
    }
    let raw = if let Some(dir) = paths.iter().find(|path| path.is_dir()) {
        dir.file_name().and_then(|name| name.to_str())?.to_string()
    } else {
        let first = paths.iter().find(|path| path.is_file())?;
        let stem = first
            .file_stem()
            .and_then(|name| name.to_str())
            .unwrap_or("")
            .trim();
        if stem.is_empty() {
            return None;
        }
        crate::common::i18n::trf(
            "backend.sender.batchFolderName",
            &[
                ("name", stem.to_string()),
                ("count", paths.len().to_string()),
            ],
        )
    };
    // 文件夹名过长时截断，避免超过文件系统限制
    Some(sanitize_file_name(&raw).chars().take(80).collect())
}

/// 大文件阈值：≥100MB 的文件走分片传输；混合来源命名批次时只按小文件统计
pub const BATCH_FILE_SIZE_LIMIT: u64 = 100 * 1024 * 1024;

/// 批量合并的文件数阈值：一次发送超过该数量（>5）时全部文件共享批次号，
/// 接收端只显示一张批次卡片；不超过时逐个发送
pub const BATCH_FILE_COUNT_THRESHOLD: usize = 5;

/// 大批次阈值：展开后的文件数超过该值时走后端持有路径的 bulk 建批通道，
/// 与前端 `BULK_BATCH_THRESHOLD` 保持一致
pub const BULK_BATCH_THRESHOLD: usize = 2000;

/// bulk 大批次快速计算批次名：不访问文件系统，全部相对路径首段一致时取文件夹名，
/// 混合来源时取「首个文件名等 N 个文件」
pub fn bulk_batch_name(paths: &[String], rels: &[String]) -> Option<String> {
    if paths.len() <= 1 {
        return None;
    }
    let mut folder: Option<&str> = None;
    let mut all_folder = true;
    for rel in rels {
        let Some((first, rest)) = rel.split_once('/') else {
            all_folder = false;
            break;
        };
        if rest.is_empty() || first.is_empty() {
            all_folder = false;
            break;
        }
        match folder {
            Some(name) if name != first => {
                all_folder = false;
                break;
            }
            Some(_) => {}
            None => folder = Some(first),
        }
    }
    if all_folder {
        if let Some(folder) = folder {
            return Some(sanitize_file_name(folder).chars().take(80).collect());
        }
    }
    let first = Path::new(paths.first()?);
    let stem = first
        .file_stem()
        .and_then(|name| name.to_str())
        .unwrap_or("")
        .trim();
    if stem.is_empty() {
        return None;
    }
    let raw = crate::common::i18n::trf(
        "backend.sender.batchFolderName",
        &[
            ("name", stem.to_string()),
            ("count", paths.len().to_string()),
        ],
    );
    Some(sanitize_file_name(&raw).chars().take(80).collect())
}

/// 批次内文件是否全部来自同一拖入文件夹：相对路径均 ≥2 段且首段一致时返回首段文件夹名
fn single_folder_name(rels: &[Option<String>], indices: &[usize]) -> Option<String> {
    let mut folder: Option<String> = None;
    for &index in indices {
        let rel = rels.get(index)?.as_deref()?;
        let (first, rest) = rel.split_once('/')?;
        if rest.is_empty() || first.is_empty() {
            return None;
        }
        match &folder {
            Some(name) if name != first => return None,
            Some(_) => {}
            None => folder = Some(first.to_string()),
        }
    }
    folder
}

/// 批量发送的批次名与相对路径归一化：
/// 全部来源（含大文件、单文件文件夹）来自同一拖入文件夹时，批次名取该文件夹名；
/// 相对路径始终保留完整层级（含首段文件夹名），接收端据此在接收目录镜像目录结构。
/// 混合多个来源时沿用原有批次命名，相对路径同样保留首段以区分不同来源文件夹。
/// 返回 (批次名, 与 sources 一一对应的相对路径)。
pub fn batch_name_and_rels(
    sources: &[(PathBuf, Option<String>, u64)],
) -> (Option<String>, Vec<Option<String>>) {
    let rels: Vec<Option<String>> = sources.iter().map(|(_, rel, _)| rel.clone()).collect();
    // 单一文件夹时批次名取文件夹名用于界面展示；接收端已改为只按 rel_path 建目录，
    // 因此相对路径必须保留首段文件夹名，否则文件会平铺并产生大量同名冲突。
    let all: Vec<usize> = (0..sources.len()).collect();
    if let Some(folder) = single_folder_name(&rels, &all) {
        let name = sanitize_file_name(&folder).chars().take(80).collect::<String>();
        return (Some(name), rels);
    }
    // 混合来源：只有小文件参与批次合并，批次名沿用「第一个文件名等 N 个文件」
    let small: Vec<usize> = sources
        .iter()
        .enumerate()
        .filter(|(_, (_, _, size))| *size < BATCH_FILE_SIZE_LIMIT)
        .map(|(index, _)| index)
        .collect();
    if small.len() <= 1 {
        return (None, rels);
    }
    let paths: Vec<PathBuf> = small.iter().map(|&index| sources[index].0.clone()).collect();
    (batch_folder_name(&paths), rels)
}

/// 拖入路径的最大递归深度（防止异常目录环）
const DROP_MAX_DEPTH: usize = 32;

/// 相对拖入项父目录的相对路径，统一用 / 分隔；无法归位时退化为文件名
pub fn rel_path_string(path: &Path, base: Option<&Path>) -> String {
    let rel = base
        .and_then(|base| path.strip_prefix(base).ok())
        .filter(|rel| !rel.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new(path.file_name().unwrap_or_default()));
    rel.to_string_lossy().replace('\\', "/")
}

/// 把拖入 / 粘贴的路径展开：文件夹递归展开为其中的普通文件，并记录保留目录结构的相对路径
pub fn expand_paths_with_rels(paths: Vec<PathBuf>) -> Vec<(PathBuf, String)> {
    let mut files = Vec::new();
    for path in paths {
        let Ok(meta) = std::fs::symlink_metadata(&path) else {
            continue;
        };
        if meta.is_dir() {
            let base = path.parent().map(Path::to_path_buf);
            let rel_dir = rel_path_string(&path, base.as_deref());
            collect_dir_paths(&path, &rel_dir, &mut files, 0);
        } else if meta.is_file() {
            let rel = rel_path_string(&path, path.parent());
            files.push((path, rel));
        }
    }
    files
}

/// 顶层全是文件的海量拖入：跳过逐项 symlink_metadata，直接按文件名生成相对路径
pub fn expand_files_with_rels(paths: Vec<PathBuf>) -> Vec<(PathBuf, String)> {
    paths
        .into_iter()
        .map(|path| {
            let rel = path
                .file_name()
                .map(|name| name.to_string_lossy().replace('\\', "/"))
                .unwrap_or_default();
            (path, rel)
        })
        .collect()
}

fn collect_dir_paths(
    dir: &Path,
    rel_dir: &str,
    out: &mut Vec<(PathBuf, String)>,
    depth: usize,
) {
    if depth > DROP_MAX_DEPTH {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    // 用 DirEntry 自带的类型判断目录 / 文件，去掉每项的 symlink_metadata 系统调用；
    // 符号链接直接跳过，避免目录环导致无限递归
    let entries: Vec<(PathBuf, bool)> = entries
        .flatten()
        .filter_map(|entry| {
            let file_type = entry.file_type().ok()?;
            if file_type.is_symlink() {
                None
            } else if file_type.is_dir() {
                Some((entry.path(), true))
            } else if file_type.is_file() {
                Some((entry.path(), false))
            } else {
                None
            }
        })
        .collect();
    for (path, is_dir) in entries {
        let name = path
            .file_name()
            .map(|value| value.to_string_lossy())
            .unwrap_or_default();
        let rel = if rel_dir.is_empty() {
            name.into_owned()
        } else {
            format!("{rel_dir}/{name}")
        };
        if is_dir {
            collect_dir_paths(&path, &rel, out, depth + 1);
        } else {
            out.push((path, rel));
        }
    }
}

/// 设备专属文件夹下的三个固定子目录
pub const PEER_SUBDIR_RECEIVED: &str = "received";
pub const PEER_SUBDIR_SHARED: &str = "shared";
pub const PEER_SUBDIR_CACHE: &str = "cache";

/// 新结构的时间目录名：固定英文格式 月_日_年（如 12_18_2026）
pub fn peer_time_dir_name(ts_ms: i64) -> String {
    let date = if ts_ms > 0 {
        chrono::DateTime::from_timestamp_millis(ts_ms)
            .map(|dt| dt.with_timezone(&chrono::Local))
            .unwrap_or_else(chrono::Local::now)
    } else {
        chrono::Local::now()
    };
    date.format("%m_%d_%Y").to_string()
}

/// <设备目录>/<子目录>/<时间目录>，不负责创建
pub fn peer_subdir_time_dir(device_dir: &Path, subdir: &str, ts_ms: i64) -> PathBuf {
    device_dir.join(subdir).join(peer_time_dir_name(ts_ms))
}

/// 幂等创建设备目录下的三个固定子目录；设备目录不存在时按名字新建
pub fn ensure_peer_subdirs(root: &Path, peer_name: &str, peer_id: &str) -> std::io::Result<PathBuf> {
    let dir = find_device_download_dir(root, peer_id)
        .unwrap_or_else(|| device_download_dir(root, peer_name, peer_id));
    for sub in [PEER_SUBDIR_RECEIVED, PEER_SUBDIR_SHARED, PEER_SUBDIR_CACHE] {
        std::fs::create_dir_all(dir.join(sub))?;
    }
    Ok(dir)
}

/// 接收文件的设备专属目录：<接收目录>/<昵称>-<设备ID后 6 位>
pub fn device_download_dir(root: &Path, peer_name: &str, peer_id: &str) -> PathBuf {
    let name: String = peer_name
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => c,
        })
        .collect();
    let mut name = name.trim().trim_matches('.').to_string();
    if name.is_empty() {
        name = crate::common::i18n::tr("common.unknownDevice");
    }
    let suffix: String = peer_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect::<String>()
        .chars()
        .rev()
        .take(6)
        .collect::<String>()
        .chars()
        .rev()
        .collect();
    if suffix.is_empty() {
        root.join(name)
    } else {
        root.join(format!("{name}-{suffix}"))
    }
}

/// 在接收目录中查找设备专属文件夹（按设备 ID 后 6 位匹配）
pub fn find_device_download_dir(root: &Path, peer_id: &str) -> Option<PathBuf> {
    let suffix: String = peer_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect::<String>()
        .chars()
        .rev()
        .take(6)
        .collect::<String>()
        .chars()
        .rev()
        .collect();
    if suffix.is_empty() {
        return None;
    }
    let marker = format!("-{suffix}");
    std::fs::read_dir(root)
        .ok()?
        .flatten()
        .map(|entry| entry.path())
        .find(|path| {
            path.is_dir()
                && path
                    .file_name()
                    .map(|name| name.to_string_lossy().ends_with(&marker))
                    .unwrap_or(false)
        })
}

/// 在目录中生成不重名的文件路径
pub fn unique_path(dir: &Path, file_name: &str) -> PathBuf {    let name = sanitize_file_name(file_name);

    let p = Path::new(&name);
    let stem_fallback = crate::common::i18n::tr("common.file");
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or(&stem_fallback);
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

/// 原子占用一个不重名的文件路径：用 create_new 保证并发请求不会拿到相同路径。
/// 返回的占位文件为空文件，调用方随后写入或删除它。
pub fn reserve_unique_path(dir: &Path, file_name: &str) -> std::io::Result<PathBuf> {
    let name = sanitize_file_name(file_name);
    let p = Path::new(&name);
    let stem_fallback = crate::common::i18n::tr("common.file");
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or(&stem_fallback);
    let ext = p.extension().and_then(|s| s.to_str()).unwrap_or("");
    let build = |i: usize| {
        if i == 0 {
            name.clone()
        } else if ext.is_empty() {
            format!("{stem} ({i})")
        } else {
            format!("{stem} ({i}).{ext}")
        }
    };
    for i in 0..100_000 {
        let candidate = dir.join(build(i));
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&candidate)
        {
            Ok(_) => return Ok(candidate),
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(err),
        }
    }
    Err(std::io::Error::new(
        std::io::ErrorKind::AlreadyExists,
        "too many duplicate file names",
    ))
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
    env!("CARGO_PKG_VERSION")
}

pub fn open_path(path: &str) {
    #[cfg(target_os = "windows")]
    {
        windows_open(path);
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

/// Windows 下用系统默认程序打开文件，并确保打开它的窗口被提到前台。
/// 已在后台运行的单实例看图软件由外壳转发激活时会被系统前台锁拦下，
/// 表现为文件已打开、窗口却仍被本应用盖住，因此这里主动交还前台。
#[cfg(target_os = "windows")]
fn windows_open(path: &str) {
    use std::time::{Duration, Instant};

    use windows::core::PCWSTR;
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{GetCurrentProcessId, GetProcessId, WaitForInputIdle};
    use windows::Win32::UI::Shell::{
        ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        AllowSetForegroundWindow, GetForegroundWindow, GetShellWindow, GetWindowThreadProcessId,
        SetForegroundWindow, ShowWindow, ASFW_ANY, SW_RESTORE, SW_SHOWNORMAL,
    };

    let operation: Vec<u16> = "open".encode_utf16().chain(std::iter::once(0)).collect();
    let file: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();

    // 允许被激活的外部程序（含已运行的单实例应用）合法抢占前台
    let _ = unsafe { AllowSetForegroundWindow(ASFW_ANY) };

    let mut info = SHELLEXECUTEINFOW {
        cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS,
        lpVerb: PCWSTR(operation.as_ptr()),
        lpFile: PCWSTR(file.as_ptr()),
        nShow: SW_SHOWNORMAL.0,
        ..Default::default()
    };
    if let Err(err) = unsafe { ShellExecuteExW(&mut info) } {
        eprintln!("无法打开文件 {path}：{err}");
        return;
    }
    if info.hProcess.is_invalid() {
        return;
    }

    // 外壳（explorer.exe）自身也有带标题的窗口，交给外壳激活即可，
    // 不再枚举它的窗口，避免误把无关的资源管理器窗口提到前台
    let shell_pid = unsafe {
        let mut pid = 0u32;
        GetWindowThreadProcessId(GetShellWindow(), Some(&mut pid));
        pid
    };
    let pid = unsafe { GetProcessId(info.hProcess) };
    if pid == 0 || pid == shell_pid || pid == unsafe { GetCurrentProcessId() } {
        let _ = unsafe { CloseHandle(info.hProcess) };
        return;
    }

    // 等待目标进程创建主窗口；前台仍属于本应用时主动把它提到最前，
    // 若用户已切到其他程序则不再打扰
    let process_raw = info.hProcess.0 as isize;
    std::thread::spawn(move || {
        let process = windows::Win32::Foundation::HANDLE(process_raw as *mut core::ffi::c_void);
        unsafe {
            let _ = WaitForInputIdle(process, 1200);
            let deadline = Instant::now() + Duration::from_secs(2);
            loop {
                let foreground = GetForegroundWindow();
                let mut foreground_pid = 0u32;
                GetWindowThreadProcessId(foreground, Some(&mut foreground_pid));
                if foreground_pid != GetCurrentProcessId() {
                    break;
                }
                if let Some(target) = find_top_level_window(pid) {
                    let _ = ShowWindow(target, SW_RESTORE);
                    let _ = SetForegroundWindow(target);
                    break;
                }
                if Instant::now() >= deadline {
                    break;
                }
                std::thread::sleep(Duration::from_millis(80));
            }
            let _ = CloseHandle(process);
        }
    });
}

/// 找出指定进程下可激活的顶层窗口，跳过桌面、任务栏等外壳窗口与工具窗口
#[cfg(target_os = "windows")]
fn find_top_level_window(pid: u32) -> Option<windows::Win32::Foundation::HWND> {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindow, GetWindowTextLengthW, GetWindowThreadProcessId,
        IsWindowVisible, GW_OWNER,
    };

    struct Ctx {
        pid: u32,
        found: Option<HWND>,
    }

    unsafe extern "system" fn callback(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut Ctx);
        let mut window_pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut window_pid));
        if window_pid != ctx.pid || !IsWindowVisible(hwnd).as_bool() {
            return BOOL(1);
        }
        let mut class = [0u16; 128];
        let len = GetClassNameW(hwnd, &mut class);
        let class = String::from_utf16_lossy(&class[..len.max(0) as usize]);
        if matches!(
            class.as_str(),
            "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd"
        ) {
            return BOOL(1);
        }
        // 只取无所有者、带标题的窗口，过滤工具窗口和隐藏的辅助窗口
        if GetWindowTextLengthW(hwnd) <= 0 {
            return BOOL(1);
        }
        if let Ok(owner) = GetWindow(hwnd, GW_OWNER) {
            if !owner.0.is_null() {
                return BOOL(1);
            }
        }
        ctx.found = Some(hwnd);
        BOOL(0)
    }

    let mut ctx = Ctx { pid, found: None };
    unsafe {
        let _ = EnumWindows(Some(callback), LPARAM(&mut ctx as *mut _ as isize));
    }
    ctx.found
}

/// 用系统图片查看器打开图片，并把当前页所有图片集中到临时目录以便前后翻看
pub fn open_images(paths: &[String], start: &str) {
    #[cfg(target_os = "windows")]
    {
        use std::collections::HashSet;
        use std::path::PathBuf;

        let mut files: Vec<PathBuf> = Vec::new();
        let mut seen = HashSet::new();
        for path in paths {
            let file = PathBuf::from(path);
            if file.is_file() && seen.insert(file.clone()) {
                files.push(file);
            }
        }
        if files.is_empty() {
            open_path(start);
            return;
        }

        use std::time::{Duration, SystemTime, UNIX_EPOCH};

        let root = std::env::temp_dir().join("lanlink-image-preview");
        let _ = std::fs::create_dir_all(&root);
        // 清理一天前的预览目录，避免临时文件堆积
        if let Ok(entries) = std::fs::read_dir(&root) {
            let now = SystemTime::now();
            for entry in entries.flatten() {
                let stale = entry
                    .metadata()
                    .ok()
                    .and_then(|meta| meta.modified().ok())
                    .map(|modified| now.duration_since(modified).unwrap_or_default() > Duration::from_secs(24 * 3600))
                    .unwrap_or(false);
                if stale {
                    let _ = std::fs::remove_dir_all(entry.path());
                }
            }
        }
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();
        let dir = root.join(stamp.to_string());
        if std::fs::create_dir_all(&dir).is_err() {
            open_path(start);
            return;
        }

        let start_path = PathBuf::from(start);
        let mut target = start.to_string();
        for (index, file) in files.iter().enumerate() {
            let name = file
                .file_name()
                .map(|name| name.to_string_lossy().to_string())
                .unwrap_or_else(|| format!("image-{index}"));
            let dest = dir.join(format!("{:04}-{name}", index + 1));
            // 优先符号链接/硬链接，跨盘且无权限时再复制文件
            let linked = std::os::windows::fs::symlink_file(file, &dest).is_ok()
                || std::fs::hard_link(file, &dest).is_ok();
            if !linked && std::fs::copy(file, &dest).is_err() {
                continue;
            }
            if file == &start_path {
                target = dest.to_string_lossy().to_string();
            }
        }
        open_path(&target);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = paths;
        open_path(start);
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

#[cfg(test)]
mod tests {
    use super::{batch_name_and_rels, reserve_unique_path};
    use std::fs;
    use std::path::PathBuf;

    #[test]
    fn batch_name_keeps_full_rel_path_for_single_folder() {
        let sources: Vec<(PathBuf, Option<String>, u64)> = vec![
            (PathBuf::from("A/a.txt"), Some("A/a.txt".into()), 1),
            (PathBuf::from("A/sub/b.txt"), Some("A/sub/b.txt".into()), 1),
        ];
        let (name, rels) = batch_name_and_rels(&sources);
        assert_eq!(name.as_deref(), Some("A"));
        assert_eq!(rels[0].as_deref(), Some("A/a.txt"));
        assert_eq!(rels[1].as_deref(), Some("A/sub/b.txt"));
    }

    #[test]
    fn reserve_unique_path_claims_distinct_empty_placeholders() {
        let base = std::env::temp_dir().join(format!("lanlink-reserve-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&base).unwrap();
        let first = reserve_unique_path(&base, "index.js").unwrap();
        let second = reserve_unique_path(&base, "index.js").unwrap();
        let third = reserve_unique_path(&base, "index.js").unwrap();
        assert_eq!(first.file_name().unwrap(), "index.js");
        assert_eq!(second.file_name().unwrap(), "index (1).js");
        assert_eq!(third.file_name().unwrap(), "index (2).js");
        assert_eq!(fs::metadata(first).unwrap().len(), 0);
        assert_eq!(fs::metadata(second).unwrap().len(), 0);
        assert_eq!(fs::metadata(third).unwrap().len(), 0);
        let _ = fs::remove_dir_all(&base);
    }
}
