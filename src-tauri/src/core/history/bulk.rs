use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Serialize};

use crate::core::model::{
    BatchFailedFile, BatchFilesPage, BatchPageMeta, BatchSummary, ChatMessage,
};

/// bulk 批次仅保留前 40 条文件作为预览，其余明细不写入历史
pub(crate) const BULK_PREVIEW_LIMIT: usize = 40;

/// 批次内单个文件的轻量记录：不含公共批次字段，避免为几十万文件生成完整 ChatMessage
#[derive(Clone)]
pub(super) struct BulkEntry {
    pub id: String,
    pub file_name: Option<String>,
    pub file_size: Option<u64>,
    pub file_path: Option<String>,
    pub status: String,
    pub ts: i64,
    pub seq: i64,
    pub sender_ts: i64,
    pub error_message: Option<String>,
    pub favorited: bool,
    pub rich: bool,
    pub transferred: u64,
    pub duration_ms: u64,
    pub rel_path: Option<String>,
    pub pause_reason: Option<String>,
    pub retry_count: u32,
}

impl BulkEntry {
    pub(super) fn from_message(message: &ChatMessage) -> Self {
        Self {
            id: message.id.clone(),
            file_name: message.file_name.clone(),
            file_size: message.file_size,
            file_path: message.file_path.clone(),
            status: message.status.clone(),
            ts: message.ts,
            seq: message.seq,
            sender_ts: message.sender_ts,
            error_message: message.error_message.clone(),
            favorited: message.favorited,
            rich: message.rich,
            transferred: message.transferred,
            duration_ms: message.duration_ms,
            rel_path: message.rel_path.clone(),
            pause_reason: message.pause_reason.clone(),
            retry_count: message.retry_count,
        }
    }
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct BulkCounts {
    #[serde(default)]
    pub done: u32,
    #[serde(default)]
    pub failed: u32,
    #[serde(default)]
    pub missing: u32,
    #[serde(default)]
    pub abandoned: u32,
    #[serde(default)]
    pub canceled: u32,
    #[serde(default)]
    pub paused: u32,
    #[serde(default)]
    pub network_paused: u32,
    #[serde(default)]
    pub pending: u32,
    #[serde(default)]
    pub active: u32,
}

/// 扫描阶段未建明细的小文件：只记恢复重传所需的最小信息，完成后立即移除
#[derive(Clone)]
pub(super) struct PendingBulkFile {
    pub seq: u32,
    pub file_path: String,
    pub rel_path: Option<String>,
}

/// bulk 批次：内存里维护轻量明细用于传输，落盘只写摘要 + 前 40 条预览 + 未完成文件快照
pub(super) struct BulkBatch {
    pub batch_id: String,
    pub peer_id: String,
    pub peer_name: String,
    pub direction: String,
    pub batch_name: Option<String>,
    pub ts: i64,
    pub seq: i64,
    /// 当前存活文件数（内存中等于 entries.len，重载后沿用持久化值）
    pub live_count: u32,
    /// 发送端声明的批次总数（入站 / 在途时用于撑住 total）
    pub declared_total: u32,
    pub total_bytes: u64,
    pub transferred: u64,
    pub counts: BulkCounts,
    /// 后台扫描/入队尚未结束
    pub scanning: bool,
    /// 批次级用户暂停：摘要把未完成文件统一归为暂停，不改动内部调度计数
    pub user_paused: bool,
    /// 批次已取消：后续分组结算不再改动计数
    pub canceled: bool,
    /// 前 40 条预览文件 id，按写入顺序
    pub preview_ids: Vec<String>,
    pub entries: HashMap<String, BulkEntry>,
    /// 尚未完成且无明细的小文件：仅用于重启后恢复可重试路径，按扫描序号排序
    pub pending_files: BTreeMap<u32, PendingBulkFile>,
    /// 失败文件明细：失败 / 放弃时记录并持久化，前端据此展示与逐个重试
    pub failed_files: Vec<BatchFailedFile>,
    /// 整批耗时（毫秒）：完成后固定，重启后沿用
    pub elapsed_ms: u64,
}

/// bulk 批次在消息表中的占位 id：不携带文件明细，仅用于会话列表 / 分页锚点
pub(super) fn anchor_id(batch_id: &str) -> String {
    format!("bulk-anchor:{batch_id}")
}

pub(super) fn is_anchor_id(id: &str) -> bool {
    id.starts_with("bulk-anchor:")
}

impl BulkBatch {
    /// 消息表占位消息：不含任何预览文件，仅提供批次位置与摘要关联
    pub(super) fn anchor_message(&self) -> ChatMessage {
        ChatMessage {
            id: anchor_id(&self.batch_id),
            peer_id: self.peer_id.clone(),
            peer_name: self.peer_name.clone(),
            direction: self.direction.clone(),
            kind: "file".to_string(),
            text: None,
            file_name: None,
            file_size: None,
            file_path: None,
            status: "done".to_string(),
            ts: self.ts,
            seq: self.seq,
            sender_ts: self.ts,
            error_message: None,
            favorited: false,
            rich: false,
            transferred: 0,
            duration_ms: 0,
            batch_id: Some(self.batch_id.clone()),
            batch_name: self.batch_name.clone(),
            batch_total: Some(self.declared_total.max(self.live_count)),
            rel_path: None,
            pause_reason: None,
            retry_count: 0,
        }
    }

    pub(super) fn new(message: &ChatMessage) -> Self {
        let batch_id = message.batch_id.clone().unwrap_or_default();
        Self {
            batch_id,
            peer_id: message.peer_id.clone(),
            peer_name: message.peer_name.clone(),
            direction: message.direction.clone(),
            batch_name: message.batch_name.clone(),
            ts: message.ts,
            seq: message.seq,
            live_count: 0,
            declared_total: message.batch_total.unwrap_or(0),
            total_bytes: 0,
            transferred: 0,
            counts: BulkCounts::default(),
            scanning: false,
            user_paused: false,
            canceled: false,
            preview_ids: Vec::new(),
            entries: HashMap::new(),
            pending_files: BTreeMap::new(),
            failed_files: Vec::new(),
            elapsed_ms: 0,
        }
    }

    pub(super) fn entry_message(&self, entry: &BulkEntry) -> ChatMessage {
        ChatMessage {
            id: entry.id.clone(),
            peer_id: self.peer_id.clone(),
            peer_name: self.peer_name.clone(),
            direction: self.direction.clone(),
            kind: "file".to_string(),
            text: None,
            file_name: entry.file_name.clone(),
            file_size: entry.file_size,
            file_path: entry.file_path.clone(),
            status: entry.status.clone(),
            ts: entry.ts,
            seq: entry.seq,
            sender_ts: entry.sender_ts,
            error_message: entry.error_message.clone(),
            favorited: entry.favorited,
            rich: entry.rich,
            transferred: entry.transferred,
            duration_ms: entry.duration_ms,
            batch_id: Some(self.batch_id.clone()),
            batch_name: self.batch_name.clone(),
            batch_total: if self.declared_total > 0 {
                Some(self.declared_total)
            } else {
                None
            },
            rel_path: entry.rel_path.clone(),
            pause_reason: entry.pause_reason.clone(),
            retry_count: entry.retry_count,
        }
    }

    fn apply_stat(&mut self, status: &str, pause_reason: Option<&str>, add: bool) {
        let counts = &mut self.counts;
        let apply = |slot: &mut u32| {
            if add {
                *slot = slot.saturating_add(1);
            } else {
                *slot = slot.saturating_sub(1);
            }
        };
        match status {
            "done" => apply(&mut counts.done),
            "failed" => apply(&mut counts.failed),
            "missing" => apply(&mut counts.missing),
            "abandoned" => apply(&mut counts.abandoned),
            "canceled" => apply(&mut counts.canceled),
            "pending" => apply(&mut counts.pending),
            "sending" | "receiving" | "confirm" => apply(&mut counts.active),
            "paused" => {
                if pause_reason == Some("network") {
                    apply(&mut counts.network_paused);
                } else {
                    apply(&mut counts.paused);
                }
            }
            _ => {}
        }
    }

    fn add_bytes(&mut self, file_size: u64, transferred: u64, add: bool) {
        let transferred = transferred.min(file_size);
        if add {
            self.total_bytes = self.total_bytes.saturating_add(file_size);
            self.transferred = self.transferred.saturating_add(transferred);
        } else {
            self.total_bytes = self.total_bytes.saturating_sub(file_size);
            self.transferred = self.transferred.saturating_sub(transferred);
        }
    }

    fn failed_file_from_entry(entry: &BulkEntry) -> BatchFailedFile {
        BatchFailedFile {
            id: entry.id.clone(),
            file_name: entry.file_name.clone(),
            file_size: entry.file_size,
            file_path: entry.file_path.clone(),
            error_message: entry.error_message.clone(),
        }
    }

    /// 按条目当前状态同步失败明细：失败 / 放弃时写入或更新，其余状态移除
    pub(super) fn sync_failed_entry(&mut self, entry: &BulkEntry) {
        let failed = BatchFailedFile::is_failure_status(&entry.status);
        let existing = self.failed_files.iter().position(|item| item.id == entry.id);
        if failed {
            let item = Self::failed_file_from_entry(entry);
            match existing {
                Some(position) => self.failed_files[position] = item,
                None => self.failed_files.push(item),
            }
        } else if let Some(position) = existing {
            self.failed_files.remove(position);
        }
    }

    pub(super) fn add_entry(&mut self, entry: &BulkEntry) {
        self.live_count = self.live_count.saturating_add(1);
        self.apply_stat(&entry.status, entry.pause_reason.as_deref(), true);
        self.add_bytes(
            entry.file_size.unwrap_or(0),
            entry.transferred,
            true,
        );
        if BatchFailedFile::is_failure_status(&entry.status) {
            self.sync_failed_entry(entry);
        }
        if self.seq == 0 {
            self.seq = entry.seq;
        }
        if self.ts == 0 {
            self.ts = entry.ts;
        }
    }

    pub(super) fn remove_entry(&mut self, entry: &BulkEntry) {
        self.live_count = self.live_count.saturating_sub(1);
        self.apply_stat(&entry.status, entry.pause_reason.as_deref(), false);
        self.add_bytes(
            entry.file_size.unwrap_or(0),
            entry.transferred,
            false,
        );
        if BatchFailedFile::is_failure_status(&entry.status) {
            if let Some(position) = self
                .failed_files
                .iter()
                .position(|item| item.id == entry.id)
            {
                self.failed_files.remove(position);
            }
        }
    }

    pub(super) fn update_entry(&mut self, old: &BulkEntry, new: &BulkEntry) {
        self.apply_stat(&old.status, old.pause_reason.as_deref(), false);
        self.add_bytes(
            old.file_size.unwrap_or(0),
            old.transferred,
            false,
        );
        self.apply_stat(&new.status, new.pause_reason.as_deref(), true);
        self.add_bytes(
            new.file_size.unwrap_or(0),
            new.transferred,
            true,
        );
        if BatchFailedFile::is_failure_status(&old.status)
            || BatchFailedFile::is_failure_status(&new.status)
        {
            self.sync_failed_entry(new);
        }
    }

    /// 掉线暂停：没有轻量明细的小文件只计入批次计数，需单独从待发 / 在途移入网络暂停
    pub(super) fn pause_untracked_for_network(&mut self) -> bool {
        let tracked_pending = self
            .entries
            .values()
            .filter(|entry| entry.status == "pending")
            .count() as u32;
        let tracked_active = self
            .entries
            .values()
            .filter(|entry| {
                matches!(entry.status.as_str(), "sending" | "receiving" | "confirm")
            })
            .count() as u32;
        let pending = self.counts.pending.saturating_sub(tracked_pending);
        let active = self.counts.active.saturating_sub(tracked_active);
        self.counts.pending = self.counts.pending.saturating_sub(pending);
        self.counts.active = self.counts.active.saturating_sub(active);
        self.counts.network_paused = self
            .counts
            .network_paused
            .saturating_add(pending.saturating_add(active));
        pending > 0 || active > 0
    }

    /// 小文件组重新入队：把此前掉线暂停且无明细的计数放回在途
    pub(super) fn resume_untracked_network(&mut self) {
        let tracked = self
            .entries
            .values()
            .filter(|entry| {
                entry.status == "paused" && entry.pause_reason.as_deref() == Some("network")
            })
            .count() as u32;
        let untracked = self.counts.network_paused.saturating_sub(tracked);
        self.counts.network_paused = self.counts.network_paused.saturating_sub(untracked);
        self.counts.active = self.counts.active.saturating_add(untracked);
    }

    pub(super) fn is_preview(&self, id: &str) -> bool {
        self.preview_ids.iter().any(|item| item == id)
    }

    fn ordered_preview_ids(&self) -> Vec<String> {
        let mut ids = self.preview_ids.clone();
        ids.sort_by_key(|id| {
            self.entries
                .get(id)
                .map(|entry| (entry.seq, entry.ts))
                .unwrap_or((i64::MAX, i64::MAX))
        });
        ids
    }

    pub(super) fn preview_messages(&self) -> Vec<ChatMessage> {
        self.ordered_preview_ids()
            .iter()
            .filter_map(|id| self.entries.get(id))
            .map(|entry| self.entry_message(entry))
            .collect()
    }

    /// 从剩余明细里按 seq 顺序补一条预览；没有可用明细时返回 None
    pub(super) fn next_preview_entry(&self) -> Option<BulkEntry> {
        if self.preview_ids.len() >= BULK_PREVIEW_LIMIT {
            return None;
        }
        self.entries
            .values()
            .filter(|entry| !self.is_preview(&entry.id))
            .min_by_key(|entry| (entry.seq, entry.ts))
            .cloned()
    }

    /// 批次是否已到达终态：无在途 / 待发 / 暂停且扫描结束
    fn is_terminal(&self, retrying: bool) -> bool {
        !self.scanning
            && !retrying
            && self.counts.active == 0
            && self.counts.pending == 0
            && self.counts.paused == 0
            && self.counts.network_paused == 0
    }

    pub(super) fn to_summary(&mut self, retrying: bool) -> Option<BatchSummary> {
        // 扫描中 / 入站 / 重传期间用声明的批次总数撑住分母；扫描结束后发送端按实际文件数显示
        let announced = if self.direction == "in" || retrying || self.scanning {
            self.declared_total as usize
        } else {
            0
        };
        let total = (self.live_count as usize).max(announced);
        if total <= 1 {
            return None;
        }
        let failed_files = self.failed_files.clone();
        let elapsed_ms = if self.elapsed_ms > 0 {
            self.elapsed_ms
        } else if self.ts > 0 {
            let elapsed = (crate::common::util::now_ms() - self.ts).max(0) as u64;
            if self.is_terminal(retrying) && elapsed > 0 {
                self.elapsed_ms = elapsed;
            }
            elapsed
        } else {
            0
        };
        let done = self.counts.done as usize;
        let failed = self.counts.failed as usize;
        let missing = self.counts.missing as usize;
        let abandoned = self.counts.abandoned as usize;
        let canceled = self.counts.canceled as usize;
        let network_paused = self.counts.network_paused as usize;
        // 用户暂停整批时，未完成文件（含只存在计数里的未跟踪小文件与尚未到达的入站文件）
        // 在摘要里统一显示为暂停，内部计数保持原样供调度与结算使用
        let paused = if self.user_paused && !self.canceled {
            total
                .saturating_sub(done + failed + missing + abandoned + canceled)
                .saturating_sub(network_paused)
        } else {
            self.counts.paused as usize
        };
        Some(BatchSummary {
            batch_id: self.batch_id.clone(),
            batch_name: self.batch_name.clone(),
            peer_id: self.peer_id.clone(),
            peer_name: self.peer_name.clone(),
            direction: self.direction.clone(),
            ts: self.ts,
            seq: self.seq,
            sender_ts: self.ts,
            elapsed_ms,
            total,
            done,
            failed,
            missing,
            abandoned,
            canceled,
            paused,
            network_paused,
            transferred: self.transferred,
            total_bytes: self.total_bytes,
            pending: self.counts.pending as usize,
            retrying,
            scanning: self.scanning,
            failed_files,
            preview_files: self.preview_messages(),
        })
    }

    pub(super) fn ids(&self, direction: &str) -> Vec<String> {
        if self.direction != direction {
            return Vec::new();
        }
        let mut entries: Vec<&BulkEntry> = self.entries.values().collect();
        entries.sort_by_key(|entry| (entry.seq, entry.ts));
        entries.into_iter().map(|entry| entry.id.clone()).collect()
    }

    pub(super) fn messages(&self, direction: &str) -> Vec<ChatMessage> {
        self.ids(direction)
            .into_iter()
            .filter_map(|id| self.entries.get(&id))
            .map(|entry| self.entry_message(entry))
            .collect()
    }

    pub(super) fn page(&self, offset: usize, limit: usize) -> BatchFilesPage {
        let ids = self.ordered_preview_ids();
        let total = ids.len();
        let start = offset.min(total);
        let end = offset.saturating_add(limit).min(total);
        let files: Vec<ChatMessage> = ids[start..end]
            .iter()
            .filter_map(|id| self.entries.get(id))
            .map(|entry| self.entry_message(entry))
            .collect();
        let metas = files
            .iter()
            .map(|message| {
                let path = message.file_path.clone().unwrap_or_default();
                let exists = !path.is_empty() && std::path::Path::new(&path).is_file();
                BatchPageMeta { path, exists }
            })
            .collect();
        BatchFilesPage {
            files,
            metas,
            total,
            has_more: end < total,
        }
    }

}
