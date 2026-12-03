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
    /// "sending" | "receiving" | "done" | "failed"
    pub status: String,
    pub ts: i64,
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
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageAction {
    pub id: String,
    pub from: String,
    pub from_name: String,
    pub from_ip: String,
    pub ts: i64,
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
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendRequest {
    /// 目标设备：设备 ID / 昵称 / IP 均可
    pub to: String,
    pub text: Option<String>,
    pub path: Option<String>,
}
