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
}
