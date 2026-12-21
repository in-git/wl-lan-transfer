use std::collections::{HashMap, HashSet, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use tokio::sync::Notify;

use crate::net::access::{
    AccessGrant, AccessSession, IncomingAccessRequest, OutgoingAccessRequest, RemoteImportSession,
    SharedActivityEvent,
};
use crate::core::batch_favorites::BatchFavorites;
use crate::core::history::History;
use crate::core::model::Peer;
use crate::core::notes::Notes;
use crate::platform::shell_menu::PendingShare;
use crate::core::trust::{IncomingTrustRequest, OutgoingTrustRequest, TrustStore};
use crate::core::trash::Trash;
use crate::core::trash_cleanup::TrashCleaner;
use crate::net::uploader::scheduler::UploadScheduler;
use crate::common::util::Config;

/// 随主任务一起打包发送的小文件：主任务只占一个调度槽，
/// 其余文件不单独入队，避免重复派发。
pub struct SmallBatchFile {
    pub id: String,
    pub path: PathBuf,
    pub size: u64,
    pub control: Arc<SendControl>,
}

/// 一次外部拖入展开后的路径集合：暂存供前端按 token 分片拉取，
/// 避免几十万路径一次性塞进 Tauri 事件载荷
pub struct DroppedBatch {
    pub paths: Vec<String>,
    pub rel_paths: Vec<String>,
    saved_at: Instant,
}

/// 分片拉取结果，字段供前端直接消费
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DropBatchSlice {
    pub paths: Vec<String>,
    pub rel_paths: Vec<String>,
    pub total: usize,
    pub done: bool,
}

struct SendControlState {
    paused: bool,
    finished: bool,
}

pub struct SendControl {
    state: Mutex<SendControlState>,
    notify: Notify,
}

impl SendControl {
    pub(crate) fn new() -> Self {
        Self {
            state: Mutex::new(SendControlState {
                paused: false,
                finished: false,
            }),
            notify: Notify::new(),
        }
    }

    pub async fn wait_if_paused(&self) {
        loop {
            let notified = self.notify.notified();
            if !self.state.lock().unwrap().paused {
                return;
            }
            notified.await;
        }
    }

    pub fn set_paused(&self, paused: bool) -> Result<(), String> {
        let mut state = self.state.lock().unwrap();
        if state.finished {
            return Err(crate::common::i18n::tr("common.transferEnded"));
        }
        state.paused = paused;
        drop(state);
        if !paused {
            self.notify.notify_one();
        }
        Ok(())
    }

    pub fn is_paused(&self) -> bool {
        self.state.lock().unwrap().paused
    }

    pub fn wake(&self) {
        self.state.lock().unwrap().paused = false;
        self.notify.notify_one();
    }

    pub fn finish(&self) {
        let mut state = self.state.lock().unwrap();
        state.finished = true;
        state.paused = false;
        drop(state);
        self.notify.notify_one();
    }
}

/// 控制方发起的远程下载任务
pub struct RemoteDownloadTask {
    pub id: String,
    pub peer_id: String,
    pub peer_name: String,
    pub file_name: String,
    pub target: PathBuf,
    total: AtomicU64,
    received: AtomicU64,
    paused: AtomicBool,
    canceled: AtomicBool,
}

impl RemoteDownloadTask {
    pub fn new(
        id: String,
        peer_id: String,
        peer_name: String,
        file_name: String,
        target: PathBuf,
    ) -> Self {
        Self {
            id,
            peer_id,
            peer_name,
            file_name,
            target,
            total: AtomicU64::new(0),
            received: AtomicU64::new(0),
            paused: AtomicBool::new(false),
            canceled: AtomicBool::new(false),
        }
    }

    pub fn total(&self) -> u64 {
        self.total.load(Ordering::SeqCst)
    }

    pub fn set_total(&self, total: u64) {
        self.total.store(total, Ordering::SeqCst);
    }

    pub fn received(&self) -> u64 {
        self.received.load(Ordering::SeqCst)
    }

    pub fn add_received(&self, bytes: u64) {
        self.received.fetch_add(bytes, Ordering::SeqCst);
    }

    pub fn is_paused(&self) -> bool {
        self.paused.load(Ordering::SeqCst)
    }

    pub fn set_paused(&self, paused: bool) {
        self.paused.store(paused, Ordering::SeqCst);
    }

    pub fn is_canceled(&self) -> bool {
        self.canceled.load(Ordering::SeqCst)
    }

    pub fn cancel(&self) {
        self.canceled.store(true, Ordering::SeqCst);
        self.paused.store(false, Ordering::SeqCst);
    }
}

/// 共享方看到的入站下载任务
pub struct SharedDownloadTask {
    pub id: String,
    pub peer_id: String,
    pub peer_name: String,
    pub file_name: String,
    pub total: u64,
    received: AtomicU64,
    paused: AtomicBool,
    canceled: AtomicBool,
}

impl SharedDownloadTask {
    pub fn new(
        id: String,
        peer_id: String,
        peer_name: String,
        file_name: String,
        total: u64,
    ) -> Self {
        Self {
            id,
            peer_id,
            peer_name,
            file_name,
            total,
            received: AtomicU64::new(0),
            paused: AtomicBool::new(false),
            canceled: AtomicBool::new(false),
        }
    }

    pub fn received(&self) -> u64 {
        self.received.load(Ordering::SeqCst)
    }

    pub fn add_received(&self, bytes: u64) {
        self.received.fetch_add(bytes, Ordering::SeqCst);
    }

    pub fn is_paused(&self) -> bool {
        self.paused.load(Ordering::SeqCst)
    }

    pub fn set_paused(&self, paused: bool) {
        self.paused.store(paused, Ordering::SeqCst);
    }

    pub fn is_canceled(&self) -> bool {
        self.canceled.load(Ordering::SeqCst)
    }

    pub fn cancel(&self) {
        self.canceled.store(true, Ordering::SeqCst);
        self.paused.store(false, Ordering::SeqCst);
    }
}

impl AppState {
    /// 标记接收端已移除的 bulk 批次，避免在途请求重新写回历史
    pub fn mark_receive_batch_cancelled(&self, batch_id: &str) {
        let now = Instant::now();
        let mut map = self.receive_batch_cancels.lock().unwrap();
        map.retain(|_, at| now.duration_since(*at) < Duration::from_secs(600));
        map.insert(batch_id.to_string(), now);
    }

    pub fn is_receive_batch_cancelled(&self, batch_id: &str) -> bool {
        let now = Instant::now();
        let mut map = self.receive_batch_cancels.lock().unwrap();
        map.retain(|_, at| now.duration_since(*at) < Duration::from_secs(600));
        map.contains_key(batch_id)
    }

    /// 取出随主任务一起发送的小文件；取出后由主任务负责收尾，避免重复入队
    pub fn take_small_batch(&self, primary_id: &str) -> Vec<SmallBatchFile> {
        self.small_batches
            .lock()
            .unwrap()
            .remove(primary_id)
            .unwrap_or_default()
    }
}

pub struct AppState {
    pub self_id: String,
    pub nickname: RwLock<String>,
    pub http_port: AtomicU16,
    pub udp_port: u16,
    pub peers: Mutex<HashMap<String, Peer>>,
    pub client: reqwest::Client,
    /// 文件传输专用客户端：局域网直连（禁用代理），带读超时以识别对端失联
    pub transfer_client: reqwest::Client,
    pub data_dir: PathBuf,
    pub download_dir: RwLock<PathBuf>,
    pub started: AtomicBool,
    pub context_menu: AtomicBool,
    /// 全局截图快捷键
    pub screenshot_hotkey: RwLock<String>,
    /// 是否启用全局截图快捷键
    pub screenshot_enabled: AtomicBool,
    /// 是否启用桌面拖拽放置面板
    pub drag_panel_enabled: AtomicBool,
    pub pending_share: Mutex<Option<PendingShare>>,
    /// 外部拖入展开结果：按 token 暂存，前端分片拉取后再走原有发送流程
    pub pending_drops: Mutex<HashMap<String, DroppedBatch>>,
    drop_seq: AtomicU64,
    /// 正在准备中的 bulk 建批 token：用户点取消时置位，建批循环每 500 条检查一次
    drop_cancels: Mutex<HashSet<String>>,
    /// bulk 批次摘要事件的节流时间：batchId → 上次发送时刻
    pub batch_summary_sent: Mutex<HashMap<String, Instant>>,
    /// 节流窗口内仍需补发的批次，避免终态摘要被窗口吞掉
    pub batch_summary_pending: Mutex<HashSet<String>>,
    /// 接收端已取消/移除的 bulk 批次：拦截在途批量请求重新建卡（带过期时间）
    receive_batch_cancels: Mutex<HashMap<String, Instant>>,
    /// 小文件批量发送：主任务 id → 随行文件，发送时一次请求带完
    pub small_batches: Mutex<HashMap<String, Vec<SmallBatchFile>>>,
    pub history: History,
    pub notes: Notes,
    /// 批次级收藏：一批文件只存一条记录
    pub batch_favorites: BatchFavorites,
    /// 被本机删除的消息，支持恢复与一键清理
    pub trash: Trash,
    /// 回收站文件后台清理队列：元数据移除后异步删除磁盘文件
    pub trash_cleaner: Arc<TrashCleaner>,
    pub trust: TrustStore,
    pub trust_incoming: Mutex<HashMap<String, IncomingTrustRequest>>,
    pub trust_outgoing: Mutex<Option<OutgoingTrustRequest>>,
    /// 远程访问：待处理的入站申请
    pub access_requests: Mutex<HashMap<String, IncomingAccessRequest>>,
    /// 远程访问：本机发起的等待申请，按 requestId
    pub access_outgoing: Mutex<HashMap<String, OutgoingAccessRequest>>,
    /// 远程访问：本机作为共享方保存的授权，按被授权设备 ID
    pub access_grants: Mutex<HashMap<String, AccessGrant>>,
    /// 远程访问：共享方收到的文件迁入会话，按授权 token 聚合到同一条消息
    pub remote_import_sessions: Mutex<HashMap<String, RemoteImportSession>>,
    /// 远程访问：本机作为控制方保存的会话，按对方设备 ID
    pub access_sessions: Mutex<HashMap<String, AccessSession>>,
    /// 远程访问：本机发起的下载任务，按任务 ID
    pub remote_downloads: Mutex<HashMap<String, Arc<RemoteDownloadTask>>>,
    /// 远程访问：本机共享出去的下载任务，按任务 ID
    pub shared_downloads: Mutex<HashMap<String, Arc<SharedDownloadTask>>>,
    /// 远程访问：共享方操作轨迹，最新条目在尾部
    pub shared_activity: Mutex<VecDeque<SharedActivityEvent>>,
    /// 待同步的取消信任设备，对方上线后补发
    pub pending_trust_removals: Mutex<HashSet<String>>,
    pending_trust_removals_path: PathBuf,
    pub upload_cancels: Mutex<HashSet<String>>,
    /// 接收方主动暂停中的上传任务
    pub upload_pauses: Mutex<HashSet<String>>,
    /// 接收端分片上传会话（HTTP 服务与命令共用，取消接收时清理断点临时文件）
    pub uploads: Arc<tokio::sync::Mutex<HashMap<String, crate::net::server::ctx::UploadSession>>>,
    /// 发送方主动暂停中的入站任务（socket 通知，无分片会话时也生效）
    sender_pauses: Mutex<HashSet<String>>,
    /// 对方通知的整批暂停：暂停先于文件到达时，新建的入站任务直接显示暂停
    sender_batch_pauses: Mutex<HashSet<String>>,
    /// 本端主动暂停的整批接收：之后到达的文件不再回到接收中
    batch_upload_pauses: Mutex<HashSet<String>>,
    /// 入站传输最近一次收到数据的时间，用于扫描长时间无进展的接收任务
    receive_activity: Mutex<HashMap<String, Instant>>,
    send_controls: Mutex<HashMap<String, Arc<SendControl>>>,
    /// 传输控制 WebSocket 连接池，key 为 "ip:port"，推送暂停/继续/取消
    pub socket_hub: Mutex<HashMap<String, tokio::sync::mpsc::Sender<String>>>,
    /// 上传队列调度器：按批轮询、双通道限流、暂停/取消/续传统一入口
    pub upload_scheduler: Arc<UploadScheduler>,
    /// 正在补发待发消息的设备，避免重复并发补发
    flushing: Mutex<HashSet<String>>,
    /// 已提醒过的文件批次，同一批多文件只提醒一次
    notified_batches: Mutex<HashMap<String, Instant>>,
    /// 上传失败后短时不可达的设备，熔断后续排队任务，避免逐文件探测/失败
    peer_unreachable: Mutex<HashMap<String, Instant>>,
    /// 断线恢复时被唤醒的在途任务：其连接大概率已失效，失败时应回到暂停而不是判失败
    resumed_wakeups: Mutex<HashSet<String>>,
}

impl AppState {
    pub fn new(
        config: Config,
        data_dir: PathBuf,
        download_dir: PathBuf,
        history: History,
        notes: Notes,
        batch_favorites: BatchFavorites,
        trash: Trash,
        trust: TrustStore,
    ) -> Self {
        let client = reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(8))
            .build()
            .expect("build reqwest client");
        let transfer_client = reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(8))
            // 单次 socket 读超过 60 秒视为对端失联，避免分片上传无限挂起
            .read_timeout(std::time::Duration::from_secs(60))
            // 小文件批量发送时复用连接，避免每文件重新握手
            .pool_max_idle_per_host(64)
            // 十几 KB 的请求对延迟敏感，关闭 Nagle 合并等待
            .tcp_nodelay(true)
            .no_proxy()
            .build()
            .expect("build reqwest transfer client");

        let pending_trust_removals_path = data_dir.join("pending_trust_revocations.json");
        let pending_trust_removals = std::fs::read_to_string(&pending_trust_removals_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Vec<String>>(&raw).ok())
            .map(|list| list.into_iter().collect())
            .unwrap_or_default();

        Self {
            self_id: config.self_id,
            nickname: RwLock::new(config.nickname),
            http_port: AtomicU16::new(crate::core::model::HTTP_PORT_BASE),
            udp_port: crate::core::model::UDP_PORT,
            peers: Mutex::new(HashMap::new()),
            client,
            transfer_client,
            data_dir,
            download_dir: RwLock::new(download_dir),
            started: AtomicBool::new(false),
            context_menu: AtomicBool::new(config.context_menu),
            screenshot_hotkey: RwLock::new(config.screenshot_hotkey),
            screenshot_enabled: AtomicBool::new(config.screenshot_enabled),
            drag_panel_enabled: AtomicBool::new(config.drag_panel_enabled),
            pending_share: Mutex::new(None),
            pending_drops: Mutex::new(HashMap::new()),
            drop_seq: AtomicU64::new(0),
            drop_cancels: Mutex::new(HashSet::new()),
            batch_summary_sent: Mutex::new(HashMap::new()),
            batch_summary_pending: Mutex::new(HashSet::new()),
            receive_batch_cancels: Mutex::new(HashMap::new()),
            small_batches: Mutex::new(HashMap::new()),
            history,
            notes,
            batch_favorites,
            trash,
            trash_cleaner: Arc::new(TrashCleaner::new()),
            trust,
            trust_incoming: Mutex::new(HashMap::new()),
            trust_outgoing: Mutex::new(None),
            access_requests: Mutex::new(HashMap::new()),
            access_outgoing: Mutex::new(HashMap::new()),
            access_grants: Mutex::new(HashMap::new()),
            remote_import_sessions: Mutex::new(HashMap::new()),
            access_sessions: Mutex::new(HashMap::new()),
            remote_downloads: Mutex::new(HashMap::new()),
            shared_downloads: Mutex::new(HashMap::new()),
            shared_activity: Mutex::new(VecDeque::new()),
            pending_trust_removals: Mutex::new(pending_trust_removals),
            pending_trust_removals_path,
            upload_cancels: Mutex::new(HashSet::new()),
            upload_pauses: Mutex::new(HashSet::new()),
            uploads: Arc::new(tokio::sync::Mutex::new(HashMap::new())),
            sender_pauses: Mutex::new(HashSet::new()),
            sender_batch_pauses: Mutex::new(HashSet::new()),
            batch_upload_pauses: Mutex::new(HashSet::new()),
            receive_activity: Mutex::new(HashMap::new()),
            send_controls: Mutex::new(HashMap::new()),
            socket_hub: Mutex::new(HashMap::new()),
            upload_scheduler: Arc::new(UploadScheduler::new()),
            flushing: Mutex::new(HashSet::new()),
            notified_batches: Mutex::new(HashMap::new()),
            peer_unreachable: Mutex::new(HashMap::new()),
            resumed_wakeups: Mutex::new(HashSet::new()),
        }
    }

    /// 暂存一次拖入的展开结果，返回供前端分片拉取的 token
    pub fn save_dropped_batch(&self, paths: Vec<String>, rel_paths: Vec<String>) -> String {
        let seq = self.drop_seq.fetch_add(1, Ordering::SeqCst);
        let token = format!("drop-{}-{}", crate::common::util::now_ms(), seq);
        let mut drops = self.pending_drops.lock().unwrap();
        // 前端中途放弃拉取的批次不应长期占内存，新拖入时顺手清理超时项
        drops.retain(|_, batch| batch.saved_at.elapsed() < Duration::from_secs(600));
        drops.insert(
            token.clone(),
            DroppedBatch {
                paths,
                rel_paths,
                saved_at: Instant::now(),
            },
        );
        token
    }

    /// 按 offset/limit 取一批路径；token 不存在时返回 None
    pub fn take_drop_slice(
        &self,
        token: &str,
        offset: usize,
        limit: usize,
    ) -> Option<DropBatchSlice> {
        let drops = self.pending_drops.lock().unwrap();
        let batch = drops.get(token)?;
        let total = batch.paths.len();
        let end = offset.saturating_add(limit).min(total);
        let slice = if offset >= end {
            DropBatchSlice {
                paths: Vec::new(),
                rel_paths: Vec::new(),
                total,
                done: true,
            }
        } else {
            DropBatchSlice {
                paths: batch.paths[offset..end].to_vec(),
                rel_paths: batch.rel_paths.get(offset..end).unwrap_or(&[]).to_vec(),
                total,
                done: end >= total,
            }
        };
        Some(slice)
    }

    /// 拉完后释放暂存，避免大批量长期占用内存
    pub fn finish_drop_batch(&self, token: &str) {
        self.pending_drops.lock().unwrap().remove(token);
        self.drop_cancels.lock().unwrap().remove(token);
    }

    /// 取出并移除整份拖入结果：bulk 建批一次性拿走所有权，不再经过前端分片拉取
    pub fn take_dropped_batch(&self, token: &str) -> Option<(Vec<String>, Vec<String>)> {
        let batch = self.pending_drops.lock().unwrap().remove(token)?;
        // 保留取消标记：前端可能在命令真正开始执行前就点了取消
        Some((batch.paths, batch.rel_paths))
    }

    /// 只读取前 limit 个路径（用于陌生设备确认弹窗展示文件名），不把全量路径交给前端
    pub fn peek_drop_paths(&self, token: &str, limit: usize) -> Vec<String> {
        let drops = self.pending_drops.lock().unwrap();
        let Some(batch) = drops.get(token) else {
            return Vec::new();
        };
        batch.paths.iter().take(limit).cloned().collect()
    }

    /// 标记 bulk 建批正在被用户取消
    pub fn mark_drop_cancelled(&self, token: &str) {
        self.drop_cancels.lock().unwrap().insert(token.to_string());
    }

    pub fn is_drop_cancelled(&self, token: &str) -> bool {
        self.drop_cancels.lock().unwrap().contains(token)
    }

    pub fn clear_drop_cancel(&self, token: &str) {
        self.drop_cancels.lock().unwrap().remove(token);
    }

    /// 批次提醒去重：同一批次只提醒一次，超过 10 分钟的记录自动清理
    pub fn take_batch_notice(&self, batch_id: Option<&str>) -> bool {
        let Some(batch_id) = batch_id.filter(|value| !value.is_empty()) else {
            return true;
        };
        let mut batches = self.notified_batches.lock().unwrap();
        let now = Instant::now();
        batches.retain(|_, at| now.duration_since(*at) < Duration::from_secs(600));
        if batches.contains_key(batch_id) {
            return false;
        }
        batches.insert(batch_id.to_string(), now);
        true
    }

    pub fn try_begin_flush(&self, peer_id: &str) -> bool {
        self.flushing.lock().unwrap().insert(peer_id.to_string())
    }

    pub fn end_flush(&self, peer_id: &str) {
        self.flushing.lock().unwrap().remove(peer_id);
    }

    pub fn has_pending_trust_removal(&self, peer_id: &str) -> bool {
        self.pending_trust_removals
            .lock()
            .unwrap()
            .contains(peer_id)
    }

    pub fn mark_trust_removal_pending(&self, peer_id: &str) {
        let changed = self
            .pending_trust_removals
            .lock()
            .unwrap()
            .insert(peer_id.to_string());
        if changed {
            self.save_pending_trust_removals();
        }
    }

    pub fn clear_pending_trust_removal(&self, peer_id: &str) {
        let changed = self
            .pending_trust_removals
            .lock()
            .unwrap()
            .remove(peer_id);
        if changed {
            self.save_pending_trust_removals();
        }
    }

    fn save_pending_trust_removals(&self) {
        let list: Vec<String> = self
            .pending_trust_removals
            .lock()
            .unwrap()
            .iter()
            .cloned()
            .collect();
        if let Ok(raw) = serde_json::to_vec_pretty(&list) {
            let _ = std::fs::write(&self.pending_trust_removals_path, raw);
        }
    }

    pub fn mark_upload_cancelled(&self, id: &str) {
        self.upload_cancels.lock().unwrap().insert(id.to_string());
    }

    pub fn is_upload_cancelled(&self, id: &str) -> bool {
        self.upload_cancels.lock().unwrap().contains(id)
    }

    pub fn clear_upload_cancel(&self, id: &str) {
        self.upload_cancels.lock().unwrap().remove(id);
    }

    pub fn set_upload_paused(&self, id: &str, paused: bool) {
        let mut pauses = self.upload_pauses.lock().unwrap();
        if paused {
            pauses.insert(id.to_string());
        } else {
            pauses.remove(id);
        }
    }

    pub fn is_upload_paused(&self, id: &str) -> bool {
        self.upload_pauses.lock().unwrap().contains(id)
    }

    /// 发送方通过 socket 通知的暂停标记：用于无分片会话的单流接收
    pub fn set_sender_paused(&self, id: &str, paused: bool) {
        let mut pauses = self.sender_pauses.lock().unwrap();
        if paused {
            pauses.insert(id.to_string());
        } else {
            pauses.remove(id);
        }
    }

    pub fn is_sender_paused(&self, id: &str) -> bool {
        self.sender_pauses.lock().unwrap().contains(id)
    }

    fn batch_pause_key(from: &str, batch_id: &str) -> String {
        format!("{from}\u{0}{batch_id}")
    }

    /// 对方通知的整批暂停：覆盖暂停指令早于文件请求的竞态
    pub fn set_batch_sender_paused(&self, from: &str, batch_id: &str, paused: bool) {
        let mut pauses = self.sender_batch_pauses.lock().unwrap();
        let key = Self::batch_pause_key(from, batch_id);
        if paused {
            pauses.insert(key);
        } else {
            pauses.remove(&key);
        }
    }

    pub fn is_batch_sender_paused(&self, from: &str, batch_id: Option<&str>) -> bool {
        batch_id.map_or(false, |id| {
            self.sender_batch_pauses
                .lock()
                .unwrap()
                .contains(&Self::batch_pause_key(from, id))
        })
    }

    /// 本端暂停整批接收：后续到达的文件也保持暂停
    pub fn set_batch_upload_paused(&self, from: &str, batch_id: &str, paused: bool) {
        let mut pauses = self.batch_upload_pauses.lock().unwrap();
        let key = Self::batch_pause_key(from, batch_id);
        if paused {
            pauses.insert(key);
        } else {
            pauses.remove(&key);
        }
    }

    pub fn is_batch_upload_paused(&self, from: &str, batch_id: Option<&str>) -> bool {
        batch_id.map_or(false, |id| {
            self.batch_upload_pauses
                .lock()
                .unwrap()
                .contains(&Self::batch_pause_key(from, id))
        })
    }

    pub fn clear_batch_pauses(&self, from: &str, batch_id: &str) {
        let key = Self::batch_pause_key(from, batch_id);
        self.sender_batch_pauses.lock().unwrap().remove(&key);
        self.batch_upload_pauses.lock().unwrap().remove(&key);
    }

    /// 入站 bulk 批次是否处于暂停：对端暂停、本端暂停或批次级暂停标记任一为真。
    /// 接收端单文件 / 合批 / 分片入口统一用它判断，避免暂停后继续落盘计数。
    pub fn is_incoming_bulk_paused(&self, from: &str, batch_id: Option<&str>) -> bool {
        let Some(batch_id) = batch_id.filter(|id| !id.is_empty()) else {
            return false;
        };
        self.is_batch_sender_paused(from, Some(batch_id))
            || self.is_batch_upload_paused(from, Some(batch_id))
            || self.history.is_bulk_user_paused(batch_id)
    }

    /// 发送端 bulk 批次是否仍处于任一方暂停（本端或对端发起的暂停）
    pub fn is_bulk_pause_effective(&self, batch_id: &str, peer_id: &str) -> bool {
        self.is_batch_upload_paused(peer_id, Some(batch_id))
            || self.is_batch_sender_paused(peer_id, Some(batch_id))
            || self.history.is_bulk_user_paused(batch_id)
    }

    /// 记录入站传输的最新活跃时间
    pub fn mark_receive_activity(&self, id: &str) {
        self.receive_activity
            .lock()
            .unwrap()
            .insert(id.to_string(), Instant::now());
    }

    pub fn clear_receive_activity(&self, id: &str) {
        self.receive_activity.lock().unwrap().remove(id);
    }

    /// 入站传输距上次收到数据的空闲时长；从未记录时返回 None
    pub fn receive_idle(&self, id: &str) -> Option<Duration> {
        self.receive_activity
            .lock()
            .unwrap()
            .get(id)
            .map(Instant::elapsed)
    }

    pub fn register_send_control(&self, id: &str) -> Arc<SendControl> {
        let control = Arc::new(SendControl::new());
        self.send_controls
            .lock()
            .unwrap()
            .insert(id.to_string(), control.clone());
        control
    }

    pub fn send_control(&self, id: &str) -> Option<Arc<SendControl>> {
        self.send_controls.lock().unwrap().get(id).cloned()
    }

    pub fn remove_send_control(&self, id: &str) {
        self.send_controls.lock().unwrap().remove(id);
    }

    /// 只移除自己注册的控制句柄：断线暂停后恢复会替换句柄，旧任务退出时不能误删新句柄
    pub fn remove_send_control_if(&self, id: &str, control: &Arc<SendControl>) {
        let mut controls = self.send_controls.lock().unwrap();
        if let Some(current) = controls.get(id) {
            if Arc::ptr_eq(current, control) {
                controls.remove(id);
            }
        }
    }

    /// 标记设备短时不可达：批量排队任务据此直接暂停，不再逐文件发起请求
    pub fn mark_peer_unreachable(&self, peer_id: &str) {
        self.peer_unreachable.lock().unwrap().insert(
            peer_id.to_string(),
            Instant::now() + Duration::from_secs(10),
        );
    }

    pub fn is_peer_unreachable(&self, peer_id: &str) -> bool {
        let mut markers = self.peer_unreachable.lock().unwrap();
        match markers.get(peer_id) {
            Some(until) if Instant::now() < *until => true,
            Some(_) => {
                markers.remove(peer_id);
                false
            }
            None => false,
        }
    }

    pub fn clear_peer_unreachable(&self, peer_id: &str) {
        self.peer_unreachable.lock().unwrap().remove(peer_id);
    }

    /// 本机网络恢复：清空所有熔断标记，让排队任务重新尝试
    pub fn clear_all_peer_unreachable(&self) {
        self.peer_unreachable.lock().unwrap().clear();
    }

    /// 标记被断线恢复唤醒的在途任务
    pub fn mark_resumed_wakeup(&self, id: &str) {
        self.resumed_wakeups.lock().unwrap().insert(id.to_string());
    }

    /// 取出并清除唤醒标记：命中说明本次失败发生在断线恢复后的旧连接上
    pub fn take_resumed_wakeup(&self, id: &str) -> bool {
        self.resumed_wakeups.lock().unwrap().remove(id)
    }

    pub fn nickname(&self) -> String {
        self.nickname.read().unwrap().clone()
    }

    pub fn is_started(&self) -> bool {
        self.started.load(Ordering::SeqCst)
    }
}
