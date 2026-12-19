use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// 远程目录项；isDir 为 true 时 size 为 0
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteEntry {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub is_dir: bool,
    #[serde(default)]
    pub size: u64,
    /// 修改时间（毫秒时间戳），旧版本可能缺失
    #[serde(default)]
    pub modified: i64,
    /// 目录内项目数，-1 表示未知
    #[serde(default = "unknown_child_count")]
    pub child_count: i64,
    /// 直接子文件夹数，-1 表示未知
    #[serde(default = "unknown_child_count")]
    pub sub_dir_count: i64,
}

fn unknown_child_count() -> i64 {
    -1
}

/// 一次目录浏览结果；path 为空时 entries 为已授权的根目录
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteListing {
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub entries: Vec<RemoteEntry>,
}

/// 发起远程访问：控制方 → 共享方
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessRequestPayload {
    pub request_id: String,
    pub from: String,
    #[serde(default)]
    pub from_name: String,
    #[serde(default)]
    pub from_ip: String,
    #[serde(default)]
    pub from_port: u16,
    #[serde(default)]
    pub ts: i64,
    /// 控制方请求重新选择共享目录
    #[serde(default)]
    pub reselect: bool,
}

/// 远程访问授权结果：共享方 → 控制方
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessRespondPayload {
    pub request_id: String,
    pub approved: bool,
    pub from: String,
    #[serde(default)]
    pub from_name: String,
    #[serde(default)]
    pub from_ip: String,
    #[serde(default)]
    pub token: String,
    #[serde(default)]
    pub roots: Vec<String>,
    #[serde(default)]
    pub ts: i64,
}

/// 控制方结束会话：控制方 → 共享方
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessRevokePayload {
    pub from: String,
    #[serde(default)]
    pub token: String,
}

/// 共享方主动断开：共享方 → 控制方
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessEndedPayload {
    pub from: String,
    #[serde(default)]
    pub token: String,
}

/// 控制方取消尚未授权的申请：控制方 → 共享方
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessRequestCancelPayload {
    pub request_id: String,
    pub from: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessRequestEvent {
    pub request_id: String,
    pub from: String,
    pub from_name: String,
    pub from_ip: String,
    #[serde(default)]
    pub reselect: bool,
}

/// 申请被控制方取消：通知共享方前端关闭授权弹窗
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessRequestCancelledEvent {
    pub request_id: String,
    pub from: String,
    #[serde(default)]
    pub from_name: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessStateEvent {
    pub peer_id: String,
    pub peer_name: String,
    /// granted | denied | revoked
    pub status: String,
    pub roots: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

/// 本机被其他设备访问/停止访问
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessSharedEvent {
    pub peer_id: String,
    pub peer_name: String,
    /// active | ended
    pub status: String,
    pub roots: Vec<String>,
}

/// 控制方下载任务进度
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteDownloadEvent {
    pub id: String,
    pub peer_id: String,
    pub peer_name: String,
    pub file_name: String,
    pub total: u64,
    pub received: u64,
    /// downloading | paused | done | failed | canceled
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// 共享方看到的入站下载进度
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedDownloadEvent {
    pub id: String,
    pub peer_id: String,
    pub peer_name: String,
    pub file_name: String,
    pub total: u64,
    pub received: u64,
    /// downloading | paused | done | failed | canceled
    pub status: String,
}

/// 共享方操作轨迹
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedActivityEvent {
    pub id: String,
    pub peer_id: String,
    pub peer_name: String,
    /// request | grant | deny | browse | download | download-done | revoke | ended
    pub kind: String,
    pub detail: String,
    pub ts: i64,
}

/// 双方取消下载时互相通知
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessDownloadCancelPayload {
    pub token: String,
    pub download_id: String,
}

/// 共享方收到的待处理申请
#[derive(Clone)]
pub struct IncomingAccessRequest {
    pub from: String,
    pub from_name: String,
    pub from_ip: String,
    pub from_port: u16,
    pub received_at: i64,
    /// 控制方请求重新选择共享目录
    pub reselect: bool,
}

/// 控制方等待中的申请
#[derive(Clone)]
pub struct OutgoingAccessRequest {
    pub peer_id: String,
    pub peer_name: String,
    pub peer_ip: String,
    pub peer_port: u16,
}

/// 共享方保存的授权：按被授权设备 ID 唯一
#[derive(Clone)]
pub struct AccessGrant {
    pub token: String,
    pub peer_name: String,
    pub peer_ip: String,
    pub peer_port: u16,
    pub roots: Vec<PathBuf>,
    /// 最近一次携带 token 的请求时间，用于回收控制方已静默离线的孤儿授权
    pub last_seen: i64,
}

/// 远程迁入文件分类：用于共享文件消息卡片的统计
#[derive(Clone, Copy)]
pub enum RemoteImportKind {
    File,
    Image,
    Video,
    Audio,
    Document,
}

/// 单次共享授权内的迁入文件计数
#[derive(Clone, Default)]
pub struct RemoteImportCounts {
    pub files: u32,
    pub images: u32,
    pub videos: u32,
    pub audios: u32,
    pub documents: u32,
}

impl RemoteImportCounts {
    pub fn add(&mut self, kind: RemoteImportKind) {
        match kind {
            RemoteImportKind::File => self.files += 1,
            RemoteImportKind::Image => self.images += 1,
            RemoteImportKind::Video => self.videos += 1,
            RemoteImportKind::Audio => self.audios += 1,
            RemoteImportKind::Document => self.documents += 1,
        }
    }
}

/// 一次共享授权对应的迁入消息：同 token 内只更新同一条消息
#[derive(Clone)]
pub struct RemoteImportSession {
    pub message_id: String,
    pub created_at: i64,
    pub counts: RemoteImportCounts,
}

/// 控制方保存的远程会话
#[derive(Clone)]
pub struct AccessSession {
    pub peer_name: String,
    pub peer_ip: String,
    pub peer_port: u16,
    pub token: String,
    /// 被授权的根目录，会话快照对账时回填给界面
    pub roots: Vec<String>,
}

/// 单条远程访问关系，用于界面状态对账
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessInfo {
    pub peer_id: String,
    pub peer_name: String,
    pub roots: Vec<String>,
}

/// 本机全部远程访问关系快照：sessions 为本机控制别人，shared 为本机共享给别人
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessSnapshot {
    pub sessions: Vec<AccessInfo>,
    pub shared: Vec<AccessInfo>,
}

/// 去掉 Windows 扩展长度前缀，便于展示与回传
pub fn display_path(path: &Path) -> String {
    let raw = path.to_string_lossy().to_string();
    raw.strip_prefix(r"\\?\").unwrap_or(&raw).to_string()
}

fn modified_ms(meta: &std::fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

/// 目录直接子项数量与子文件夹数量，文件返回 (-1, -1)
fn child_counts(path: &Path, meta: &std::fs::Metadata) -> (i64, i64) {
    if !meta.is_dir() {
        return (-1, -1);
    }
    let read = match std::fs::read_dir(path) {
        Ok(read) => read,
        Err(_) => return (-1, -1),
    };
    let mut total = 0i64;
    let mut dirs = 0i64;
    for entry in read.flatten() {
        total += 1;
        if entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false) {
            dirs += 1;
        }
    }
    (total, dirs)
}

fn entry_of(path: &Path) -> Option<RemoteEntry> {
    let meta = std::fs::metadata(path).ok()?;
    let name = path
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| display_path(path));
    let counts = child_counts(path, &meta);
    Some(RemoteEntry {
        name,
        path: display_path(path),
        is_dir: meta.is_dir(),
        size: if meta.is_dir() { 0 } else { meta.len() },
        modified: modified_ms(&meta),
        child_count: counts.0,
        sub_dir_count: counts.1,
    })
}

/// 根目录展示项，name 为 C: 这类短名
pub fn root_entry(path: &Path) -> Option<RemoteEntry> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_dir() {
        return None;
    }
    let display = display_path(path);
    let name = display
        .trim_end_matches(['\\', '/'])
        .to_string();
    if name.is_empty() {
        return None;
    }
    let counts = child_counts(path, &meta);
    Some(RemoteEntry {
        name,
        path: display,
        is_dir: true,
        size: 0,
        modified: modified_ms(&meta),
        child_count: counts.0,
        sub_dir_count: counts.1,
    })
}

/// 列出磁盘根目录（Windows 为 C:、D: 等）
#[cfg(target_os = "windows")]
pub fn list_roots() -> Vec<RemoteEntry> {
    let mut roots = Vec::new();
    for letter in b'A'..=b'Z' {
        let path = PathBuf::from(format!("{}:\\", letter as char));
        if let Some(entry) = root_entry(&path) {
            roots.push(entry);
        }
    }
    roots
}

#[cfg(not(target_os = "windows"))]
pub fn list_roots() -> Vec<RemoteEntry> {
    let mut roots = Vec::new();
    if let Some(entry) = root_entry(Path::new("/")) {
        roots.push(entry);
    }
    if let Some(home) = dirs::home_dir() {
        if let Some(entry) = root_entry(&home) {
            roots.push(entry);
        }
    }
    roots
}

/// 列出一个目录下的子项，目录优先、名称升序
pub fn list_dir(dir: &Path) -> Vec<RemoteEntry> {
    let mut entries = Vec::new();
    let Ok(read) = std::fs::read_dir(dir) else {
        return entries;
    };
    for item in read.flatten() {
        if item.file_type().map(|kind| kind.is_symlink()).unwrap_or(true) {
            continue;
        }
        let path = item.path();
        if let Some(entry) = entry_of(&path) {
            entries.push(entry);
        }
    }
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    entries
}

/// 规范化用户选择的根目录，必须是已存在的文件夹
pub fn normalize_root(raw: &str) -> Option<PathBuf> {
    let path = PathBuf::from(raw.trim());
    let canonical = path.canonicalize().ok()?;
    if canonical.is_dir() {
        Some(canonical)
    } else {
        None
    }
}

/// 去掉被其他根目录包含的重复根
pub fn dedupe_roots(mut roots: Vec<PathBuf>) -> Vec<PathBuf> {
    roots.sort();
    roots.dedup();
    let mut result: Vec<PathBuf> = Vec::new();
    for root in roots {
        if !result.iter().any(|parent| root.starts_with(parent)) {
            result.push(root);
        }
    }
    result
}

/// 请求路径必须落在授权根目录内，返回规范化后的绝对路径
pub fn canonical_inside(roots: &[PathBuf], raw: &str) -> Option<PathBuf> {
    let canonical = PathBuf::from(raw).canonicalize().ok()?;
    if roots.iter().any(|root| canonical.starts_with(root)) {
        Some(canonical)
    } else {
        None
    }
}
