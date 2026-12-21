use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use serde::Serialize;

use crate::core::state::SendControl;

/// 小文件通道并发槽：合批上传，单个请求承载多个小文件
pub(crate) const SMALL_SLOTS: usize = 32;
/// 中等文件通道并发槽：避免 1MB~100MB 文件占用小文件合批槽
pub(crate) const MEDIUM_SLOTS: usize = 6;
/// 大文件通道并发槽：分片上传，按量子让出槽位，避免长期独占
pub(crate) const LARGE_SLOTS: usize = 2;
/// 队列快照事件最小间隔，避免上万文件逐个结束时打爆 WebView
pub(crate) const EVENT_INTERVAL: Duration = Duration::from_millis(300);
/// 对端冻结后的自动重试间隔：与 AppState 的不可达标记（10s）对齐，
/// 广播丢失导致 peer_online 未到达时也能恢复传输
pub(crate) const FREEZE_RETRY_INTERVAL: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum UploadLane {
    Small,
    Medium,
    Large,
}

impl UploadLane {
    pub fn for_size(size: u64) -> Self {
        if size >= crate::net::uploader::SINGLE_UPLOAD_LIMIT {
            Self::Large
        } else if size >= crate::net::sender::SMALL_BATCH_FILE_LIMIT {
            Self::Medium
        } else {
            Self::Small
        }
    }

    pub(super) fn index(self) -> usize {
        match self {
            Self::Small => 0,
            Self::Medium => 1,
            Self::Large => 2,
        }
    }

    pub(super) fn slots(self) -> usize {
        match self {
            Self::Small => SMALL_SLOTS,
            Self::Medium => MEDIUM_SLOTS,
            Self::Large => LARGE_SLOTS,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum JobState {
    Queued,
    Running,
    Paused,
    Canceled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum WorkerOutcomeKind {
    /// 终态：释放槽位并移除队列项
    Finished,
    /// 大文件传完一个分片量子：让出槽位，放回队尾继续
    Requeue,
    /// 暂停让出槽位：保留任务与 payload，移入暂停集合，恢复后重新派发
    Paused,
}

/// bulk 小文件组内的单个文件：不依赖历史明细，直接参与合批上传
#[derive(Clone)]
pub(crate) struct UploadFileItem {
    pub id: String,
    pub path: PathBuf,
    pub size: u64,
    pub file_name: String,
    pub rel_path: Option<String>,
}

#[derive(Clone)]
pub(crate) struct UploadJob {
    pub message_id: String,
    pub group_id: String,
    pub peer_id: String,
    pub batch_id: Option<String>,
    pub path: PathBuf,
    pub size: u64,
    pub lane: UploadLane,
    pub control: Arc<SendControl>,
    /// Some 表示 bulk 小文件组任务：调度器不再查历史，worker 直接用组内文件构造请求
    pub group_files: Option<Vec<UploadFileItem>>,
    /// 重新入队的单文件任务：上传前先向接收端查询已有断点偏移
    pub resume_offset: bool,
}

impl UploadJob {
    pub fn new(
        message_id: String,
        peer_id: String,
        batch_id: Option<String>,
        path: PathBuf,
        size: u64,
        control: Arc<SendControl>,
        lane: UploadLane,
    ) -> Self {
        Self {
            group_id: batch_id.clone().unwrap_or_else(new_group_id),
            message_id,
            peer_id,
            batch_id,
            path,
            size,
            lane,
            control,
            group_files: None,
            resume_offset: false,
        }
    }

    pub fn resuming(mut self) -> Self {
        self.resume_offset = true;
        self
    }

    pub fn new_group(
        peer_id: String,
        batch_id: String,
        files: Vec<UploadFileItem>,
        control: Arc<SendControl>,
    ) -> Self {
        let first = &files[0];
        Self {
            group_id: batch_id.clone(),
            message_id: first.id.clone(),
            peer_id,
            batch_id: Some(batch_id),
            path: first.path.clone(),
            size: first.size,
            lane: UploadLane::Small,
            control,
            group_files: Some(files),
            resume_offset: false,
        }
    }

    pub fn file_count(&self) -> usize {
        self.group_files
            .as_ref()
            .map(|files| files.len())
            .unwrap_or(1)
    }
}

pub(crate) fn new_group_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// 上传队列快照：按批聚合，避免逐文件 IPC
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadQueueGroup {
    pub group_id: String,
    pub batch_id: Option<String>,
    pub peer_id: String,
    pub frozen: bool,
    pub running: usize,
    pub queued: usize,
    pub paused: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadQueueSnapshot {
    pub groups: Vec<UploadQueueGroup>,
    pub small_slots: usize,
    pub small_used: usize,
    pub large_slots: usize,
    pub large_used: usize,
    pub queued_files: usize,
    pub running_files: usize,
}
