use serde::{Deserialize, Serialize};

pub const APP_TAG: &str = "lanlink";
pub const UDP_PORT: u16 = 47810;
pub const HTTP_PORT_BASE: u16 = 47811;

/// 局域网内可被发现的设备
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Peer {
    pub id: String,
    pub nickname: String,
    pub ip: String,
    pub port: u16,
    pub last_seen: i64,
    #[serde(default = "default_windows_platform")]
    pub platform: String,
}

fn default_windows_platform() -> String {
    "windows".to_string()
}

/// 信任设备记录：level 0 陌生设备 / 1 普通信任 / 2 绝对信任
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrustedPeer {
    pub id: String,
    #[serde(default)]
    pub nickname: String,
    pub level: u8,
    #[serde(default)]
    pub since: i64,
}

/// 绝对信任配对请求：发起方 → 被请求方
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrustRequestPayload {
    pub request_id: String,
    pub code: String,
    pub from: String,
    #[serde(default)]
    pub from_name: String,
    #[serde(default)]
    pub from_ip: String,
    #[serde(default)]
    pub from_port: u16,
    #[serde(default)]
    pub ts: i64,
}

/// 绝对信任配对结果：被请求方 → 发起方
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrustRespondPayload {
    pub request_id: String,
    pub approved: bool,
    pub from: String,
    #[serde(default)]
    pub from_name: String,
    #[serde(default)]
    pub from_ip: String,
    #[serde(default)]
    pub ts: i64,
}

/// 发起方取消配对：发起方 → 被请求方
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrustCancelPayload {
    pub request_id: String,
    pub from: String,
}

/// 一方取消信任：本机 → 对方，对方收到后直接移除，无需确认
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrustRevokePayload {
    pub from: String,
    #[serde(default)]
    pub from_name: String,
    #[serde(default)]
    pub ts: i64,
}

/// 对方取消信任后推送给前端
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrustRevokedEvent {
    pub peer_id: String,
    pub peer_name: String,
}

/// 推送给前端的配对请求事件
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrustRequestEvent {
    pub request_id: String,
    pub code: String,
    pub from: String,
    pub from_name: String,
    pub from_ip: String,
}

/// 推送给前端的配对结果事件
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrustResultEvent {
    pub request_id: String,
    pub peer_id: String,
    pub peer_name: String,
    pub approved: bool,
}

/// 发起绝对信任后返回给前端的信息
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrustPairingInfo {
    pub request_id: String,
    pub code: String,
    pub peer_id: String,
    pub peer_name: String,
    pub peer_port: u16,
}

/// 聊天消息（文本或文件）
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub id: String,
    pub peer_id: String,
    pub peer_name: String,
    /// "in" | "out"
    pub direction: String,
    /// "text" | "file"
    pub kind: String,
    pub text: Option<String>,
    pub file_name: Option<String>,
    pub file_size: Option<u64>,
    pub file_path: Option<String>,
    /// "pending" | "sending" | "receiving" | "done" | "failed"
    pub status: String,
    /// 本机创建/接收时刻，作为本机排序的时间锚点
    pub ts: i64,
    /// 本机写入顺序的单调序号，排序主键，不受系统时钟跳变影响
    #[serde(default)]
    pub seq: i64,
    /// 发送方时间戳，仅用于展示，不参与排序
    #[serde(default)]
    pub sender_ts: i64,
    /// 传输中断等错误提示
    #[serde(default)]
    pub error_message: Option<String>,
    /// 是否收藏
    #[serde(default, alias = "starred")]
    pub favorited: bool,
    /// 是否为富文本卡片模式发送的文本消息
    #[serde(default)]
    pub rich: bool,
    /// 已传输字节数，用于退出应用后恢复进度展示
    #[serde(default)]
    pub transferred: u64,
    /// 传输耗时（毫秒），传输完成后写入，暂停时长不计入
    #[serde(default)]
    pub duration_ms: u64,
    /// 同一批多文件发送共享的批次 ID，接收端据此合并提醒；旧版本无该字段
    #[serde(default)]
    pub batch_id: Option<String>,
    /// 批量传输的文件夹名，接收端据此归入同一目录；空值表示不建文件夹
    #[serde(default)]
    pub batch_name: Option<String>,
    /// 本批次文件总数：发送端写入，接收端据此在收齐前显示批次占位卡片
    #[serde(default)]
    pub batch_total: Option<u32>,
    /// 发送方相对路径（拖入文件夹时保留目录结构），接收端据此镜像子目录；旧版本不发送
    #[serde(default)]
    pub rel_path: Option<String>,
    /// 暂停原因："user" 用户手动暂停 | "network" 断线自动暂停；None 表示未暂停或旧数据
    #[serde(default)]
    pub pause_reason: Option<String>,
    /// 已用过的自动重传次数（每个文件最多一次）；持久化以便掉线/重启后不重复重传
    #[serde(default)]
    pub retry_count: u32,
}

/// 批次收藏里用于展示的文件快照，只保留卡片渲染需要的字段
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchFavoriteFile {
    pub id: String,
    #[serde(default)]
    pub file_name: Option<String>,
    #[serde(default)]
    pub file_size: Option<u64>,
    #[serde(default)]
    pub file_path: Option<String>,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub ts: i64,
    #[serde(default)]
    pub seq: i64,
}

/// 批次级收藏：一批文件只存一条记录（批次 id + 元信息 + 待展示快照）
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchFavorite {
    /// 与 batch_id 一致，前端按它判断宫格是否已收藏
    pub id: String,
    pub batch_id: String,
    pub peer_id: String,
    pub peer_name: String,
    pub direction: String,
    #[serde(default)]
    pub batch_name: Option<String>,
    #[serde(default)]
    pub total: u32,
    #[serde(default)]
    pub total_bytes: u64,
    #[serde(default)]
    pub ts: i64,
    #[serde(default)]
    pub sender_ts: i64,
    #[serde(default)]
    pub favorited_at: i64,
    #[serde(default)]
    pub preview_files: Vec<BatchFavoriteFile>,
}

/// 收藏便签：独立于聊天消息收藏状态的便签表
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: String,
    #[serde(default)]
    pub title: String,
    /// 纯文本，或带 data-lanlink-rich 标记的富文本 HTML（可编辑）
    pub content: String,
    /// 收藏时的原始内容快照，只读，编辑不影响它
    #[serde(default)]
    pub original_content: String,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub sort_index: i64,
    /// "message"：从聊天消息收藏而来；"manual"：本机新增
    #[serde(default = "default_note_source")]
    pub source: String,
    /// 收藏来源设备昵称（来自消息时记录）
    #[serde(default)]
    pub source_name: String,
    #[serde(default)]
    pub source_message_id: Option<String>,
    #[serde(default)]
    pub created_at: i64,
}

fn default_note_source() -> String {
    "manual".to_string()
}

/// 回收站条目：本机删除的消息快照，持久化到 app_data/trash.json
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashItem {
    /// 回收站条目 ID，与消息 ID 无关，避免恢复后再次删除时冲突
    pub id: String,
    /// 被删除消息的完整副本；同一批次的文件作为一条记录整体保存与恢复
    #[serde(default)]
    pub messages: Vec<ChatMessage>,
    /// 删除时刻（毫秒）
    #[serde(default)]
    pub deleted_at: i64,
    /// "manual"：手动删除；"clear"：清空聊天记录
    #[serde(default = "default_trash_source")]
    pub source: String,
    /// 旧版本 trash.json 的单条消息字段，只在读取时兼容，不再写出
    #[serde(default, rename = "message", skip_serializing)]
    pub legacy_message: Option<ChatMessage>,
}

impl TrashItem {
    /// 把旧版本的单条 message 字段并进 messages，保证只有一种数据形态
    pub fn normalize(&mut self) -> bool {
        if self.messages.is_empty() {
            if let Some(message) = self.legacy_message.take() {
                self.messages.push(message);
                return true;
            }
        }
        if self.legacy_message.is_some() {
            self.legacy_message = None;
            return true;
        }
        false
    }
}

fn default_trash_source() -> String {
    "manual".to_string()
}

/// 回收站列表摘要：只带列表卡片需要的元信息；批量文件不整批返回，避免拉取全量消息
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashItemSummary {
    pub id: String,
    /// 删除时刻（毫秒）
    pub deleted_at: i64,
    /// "manual"：手动删除；"clear"：清空聊天记录
    pub source: String,
    /// 条目内消息总数：批量文件为整批文件数
    pub total: usize,
    /// 文件条目的字节总大小
    pub total_size: u64,
    /// 展示用的首条消息；批量文件仅含首条，恢复/删除仍按 id 由后端取完整数据
    pub message: ChatMessage,
}

/// 回收站列表分页结果：items 为当前页摘要，total 为条目总数
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashItemsPage {
    pub items: Vec<TrashItemSummary>,
    pub total: usize,
    pub has_more: bool,
}

/// 后台清理任务启动回执：元数据已从回收站移除，磁盘文件删除转入后台队列
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashCleanupStart {
    pub task_id: String,
    /// 本次待删文件数，供前端即时提示
    pub total: usize,
}

/// 后台清理任务进度/结果事件；失败数单独统计，便于提示仍被占用的文件
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashCleanupEvent {
    pub task_id: String,
    /// queued（排队中）/ running（删除中）/ done / canceled
    pub phase: String,
    pub total: usize,
    pub deleted: usize,
    pub failed: usize,
}

/// 批次内失败文件的明细：供进度弹窗展示与逐个重试
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchFailedFile {
    pub id: String,
    #[serde(default)]
    pub file_name: Option<String>,
    #[serde(default)]
    pub file_size: Option<u64>,
    #[serde(default)]
    pub file_path: Option<String>,
    #[serde(default)]
    pub error_message: Option<String>,
}

impl BatchFailedFile {
    pub fn from_message(message: &ChatMessage) -> Self {
        Self {
            id: message.id.clone(),
            file_name: message.file_name.clone(),
            file_size: message.file_size,
            file_path: message.file_path.clone(),
            error_message: message.error_message.clone(),
        }
    }

    pub fn is_failure_status(status: &str) -> bool {
        matches!(status, "failed" | "abandoned")
    }
}

/// 聊天页中文件批次的摘要，只带宫格预览所需的少量文件
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchSummary {
    pub batch_id: String,
    /// 批量文件夹名，空值表示未命名
    #[serde(default)]
    pub batch_name: Option<String>,
    /// 批次元信息：bulk 批次不再生成预览消息，前端据摘要渲染批次卡片
    #[serde(default)]
    pub peer_id: String,
    #[serde(default)]
    pub peer_name: String,
    #[serde(default)]
    pub direction: String,
    #[serde(default)]
    pub ts: i64,
    #[serde(default)]
    pub seq: i64,
    #[serde(default)]
    pub sender_ts: i64,
    /// 整批传输耗时（毫秒），完成后固定不再增长
    #[serde(default)]
    pub elapsed_ms: u64,
    pub total: usize,
    /// 批次中已传输完成的文件数，供宫格与文件弹层展示进度
    #[serde(default)]
    pub done: usize,
    /// 批次中已失败的文件数，收齐判断用它区分「仍在传」和「已结束」
    #[serde(default)]
    pub failed: usize,
    /// 源文件丢失、无法重传的文件数
    #[serde(default)]
    pub missing: usize,
    /// 重传机会用尽后放弃的文件数
    #[serde(default)]
    pub abandoned: usize,
    /// 批次中已取消的文件数，整批结束判断同样计入
    #[serde(default)]
    pub canceled: usize,
    /// 批次中被用户暂停的文件数，卡片据此展示整批暂停 / 继续按钮
    #[serde(default)]
    pub paused: usize,
    /// 批次中因对端不可达而自动暂停的文件数，只用于展示“等待对方”
    #[serde(default)]
    pub network_paused: usize,
    /// 批次内已完成传输的字节数
    #[serde(default)]
    pub transferred: u64,
    /// 批次内文件总字节数
    #[serde(default)]
    pub total_bytes: u64,
    /// 批次内处于待发队列的文件数
    #[serde(default)]
    pub pending: usize,
    /// 批次正在自动重传失败文件：两端据此继续显示批次卡片，重传结束再落九宫格
    #[serde(default)]
    pub retrying: bool,
    /// 后台仍在扫描/加入文件：扫描结束前不能判定整批完成
    #[serde(default)]
    pub scanning: bool,
    /// 当前失败文件明细：记录路径、大小、名称与失败原因
    #[serde(default)]
    pub failed_files: Vec<BatchFailedFile>,
    pub preview_files: Vec<ChatMessage>,
}

/// 批次自动重传状态事件：两端批次卡片据此保持传输态，重传结束再落九宫格
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchRetryingEvent {
    pub batch_id: String,
    pub retrying: bool,
}

/// 单会话的一页聊天记录
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPage {
    pub messages: Vec<ChatMessage>,
    /// 本页消息所属批次的摘要，不参与聊天历史分页游标
    #[serde(default)]
    pub batches: Vec<BatchSummary>,
    /// 更早的位置是否还有记录
    pub has_more: bool,
}

/// 批次分页返回的文件存在状态
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchPageMeta {
    pub path: String,
    pub exists: bool,
}

/// 按批次分页拉取的文件页
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchFilesPage {
    pub files: Vec<ChatMessage>,
    pub metas: Vec<BatchPageMeta>,
    pub total: usize,
    pub has_more: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelfInfo {
    pub id: String,
    pub nickname: String,
    pub ip: String,
    pub http_port: u16,
    pub api_base: String,
    pub download_dir: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferEvent {
    pub id: String,
    pub peer_id: String,
    pub direction: String,
    pub file_name: String,
    pub size: u64,
    pub transferred: u64,
    pub status: String,
}

/// 清空会话记录后剩余的（被保留的）消息
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MessagesCleared {
    pub peer_id: String,
    pub messages: Vec<ChatMessage>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Announce {
    pub app: String,
    pub v: u32,
    pub id: String,
    pub nickname: String,
    pub ip: String,
    pub port: u16,
    pub ts: i64,
    #[serde(default = "default_windows_platform")]
    pub platform: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IncomingText {
    #[serde(default, alias = "messageId")]
    pub id: String,
    #[serde(default, alias = "senderCode")]
    pub from: String,
    #[serde(default, alias = "senderName")]
    pub from_name: String,
    #[serde(default)]
    pub from_ip: String,
    #[serde(default, alias = "content")]
    pub text: String,
    #[serde(default, alias = "timestamp")]
    pub ts: i64,
    /// 对方是否以富文本卡片模式发送
    #[serde(default)]
    pub rich: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageAction {
    pub id: String,
    pub from: String,
    /// 兼容安卓端 snake_case 字段名（Android @SerialName("from_name")）
    #[serde(alias = "from_name")]
    pub from_name: String,
    #[serde(alias = "from_ip")]
    pub from_ip: String,
    pub ts: i64,
}

/// 发送方整批撤回的请求体：接收方按批次号一次性删除本批次全部消息
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchRemoveAction {
    #[serde(alias = "batch_id")]
    pub batch_id: String,
    pub from: String,
    #[serde(alias = "from_name")]
    pub from_name: String,
    #[serde(alias = "from_ip")]
    pub from_ip: String,
    pub ts: i64,
}

/// 对端撤回消息时推给聊天流的提示信息
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PeerRecallEvent {
    pub peer_id: String,
    pub peer_name: String,
    pub kind: String,
    pub file_name: Option<String>,
    pub batch_id: Option<String>,
    pub batch_name: Option<String>,
}

/// 对端取消接收文件时推给聊天流的提示信息
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PeerCancelReceiveEvent {
    pub peer_id: String,
    pub peer_name: String,
    pub file_name: Option<String>,
    pub batch_id: Option<String>,
    pub batch_name: Option<String>,
    pub count: u32,
}

/// 接收方要求发送方暂停 / 继续
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferPause {
    pub id: String,
    pub paused: bool,
    #[serde(default)]
    pub from: String,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UploadMeta {
    pub id: String,
    pub file_name: String,
    pub size: u64,
    pub from: String,
    pub from_name: String,
    pub from_ip: String,
    pub ts: i64,
    /// 同一批多文件发送共享的批次 ID，旧版本与安卓端不发送
    #[serde(default)]
    pub batch_id: Option<String>,
    /// 批量文件夹名，接收端据此建子目录；旧版本与安卓端不发送
    #[serde(default)]
    pub batch_name: Option<String>,
    /// 本批次文件总数；旧版本与安卓端不发送
    #[serde(default)]
    pub batch_total: Option<u32>,
    /// 文件相对发送方拖入目录的路径，接收端据此镜像目录结构；旧版本与安卓端不发送
    #[serde(default)]
    pub rel_path: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendRequest {
    /// 目标设备：设备 ID / 昵称 / IP 均可
    pub to: String,
    pub text: Option<String>,
    pub path: Option<String>,
}
