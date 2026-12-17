use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::core::model::ChatMessage;
use crate::core::state::AppState;

/// HTTP 处理函数共享的上下文
#[derive(Clone)]
pub(crate) struct Ctx {
    pub(crate) app: AppHandle,
    pub(crate) state: Arc<AppState>,
    pub(crate) uploads: Arc<tokio::sync::Mutex<HashMap<String, UploadSession>>>,
}

/// 分片上传会话；内存状态会同步写到 sidecar，应用重启后可续传
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UploadSession {
    pub(crate) temp_path: PathBuf,
    pub(crate) final_path: PathBuf,
    pub(crate) size: u64,
    pub(crate) received: u64,
    pub(crate) expected_index: u32,
    pub(crate) message: ChatMessage,
    /// 安卓端不调用 /complete，收满后自动落盘
    pub(crate) auto_complete: bool,
    #[serde(default)]
    pub(crate) last_chunk_ts: i64,
    #[serde(default)]
    pub(crate) interrupted: bool,
    /// 发送方主动暂停：与断线中断(interrupted)区分，避免在途分片误触发恢复
    #[serde(default)]
    pub(crate) sender_paused: bool,
    /// 发送方暂停的生效时间，用于判定后续分片是“在途分片”还是“已恢复但通知丢失”
    #[serde(default)]
    pub(crate) sender_paused_at: i64,
    /// 本次会话实际使用的分片大小；旧 sidecar 默认 8MiB
    #[serde(default = "default_chunk_size")]
    pub(crate) chunk_size: u64,
    /// true 表示协商过多路并行分片，按偏移写入并用 received_chunks 跟踪。
    /// 旧 sidecar 默认 false，继续走原来的顺序 append 逻辑。
    #[serde(default)]
    pub(crate) parallel: bool,
    /// 并行模式下已确认落盘的分片序号；顺序模式不用
    #[serde(default)]
    pub(crate) received_chunks: Vec<u32>,
}

fn default_chunk_size() -> u64 {
    8 * 1024 * 1024
}
