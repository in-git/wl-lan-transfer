use std::collections::HashMap;

use crate::core::model::ChatMessage;

use super::bulk::{BulkBatch, BulkEntry};
use super::sync_preview_message;
use super::History;

/// 从 bulk 文件 id（<batch_id>-<seq>）取回扫描序号，用于清理待恢复路径快照
fn bulk_file_seq(batch_id: &str, id: &str) -> Option<u32> {
    id.strip_prefix(batch_id)?.strip_prefix('-')?.parse().ok()
}

impl History {
    pub(super) fn upsert_bulk_locked(
        &self,
        messages: &mut Vec<ChatMessage>,
        index: &mut HashMap<String, usize>,
        bulks: &mut HashMap<String, BulkBatch>,
        mut stored: ChatMessage,
    ) -> (ChatMessage, bool, String) {
        let batch_id = stored.batch_id.clone().unwrap_or_default();
        if !bulks.contains_key(&batch_id) {
            bulks.insert(batch_id.clone(), BulkBatch::new(&stored));
        }
        {
            let batch = bulks.get_mut(&batch_id).unwrap();
            if !index.contains_key(&super::bulk::anchor_id(&batch_id)) {
                self.ensure_bulk_anchor_locked(messages, index, batch);
            }
        }
        let canceled_peer = bulks
            .get(&batch_id)
            .filter(|batch| batch.canceled)
            .map(|batch| batch.peer_id.clone());
        if let Some(peer_id) = canceled_peer {
            return (stored, false, peer_id);
        }
        let existing = bulks
            .get(&batch_id)
            .and_then(|batch| batch.entries.get(&stored.id))
            .cloned();
        if let Some(old) = existing {
            // 已取消是终态：迟到的回写不得改变状态与进度
            if old.status == "canceled" {
                stored.status = "canceled".to_string();
                stored.transferred = old.transferred;
            }
            stored.seq = old.seq;
            self.apply_transfer_clock(&mut stored);
            stored.duration_ms = stored.duration_ms.max(old.duration_ms);
            if stored.sender_ts == 0 && old.sender_ts != 0 {
                stored.sender_ts = old.sender_ts;
            }
            let batch = bulks.get_mut(&batch_id).unwrap();
            // 批次公共字段以批次记录为准，文件名等以最新消息为准
            if stored.batch_name.is_none() {
                stored.batch_name = batch.batch_name.clone();
            }
            let new_entry = BulkEntry::from_message(&stored);
            batch.update_entry(&old, &new_entry);
            batch.entries.insert(stored.id.clone(), new_entry);
            let canonical = batch
                .entries
                .get(&stored.id)
                .map(|entry| batch.entry_message(entry))
                .unwrap_or_else(|| stored.clone());
            let is_preview = batch.is_preview(&stored.id);
            let peer_id = batch.peer_id.clone();
            if is_preview {
                sync_preview_message(messages, index, &canonical);
            }
            return (canonical, false, peer_id);
        }
        self.assign_seq(&mut stored);
        self.apply_transfer_clock(&mut stored);
        let entry = BulkEntry::from_message(&stored);
        let batch = bulks.get_mut(&batch_id).unwrap();
        batch.declared_total = batch
            .declared_total
            .max(stored.batch_total.unwrap_or(0));
        batch.add_entry(&entry);
        batch.entries.insert(stored.id.clone(), entry);
        let canonical = batch
            .entries
            .get(&stored.id)
            .map(|entry| batch.entry_message(entry))
            .unwrap_or_else(|| stored.clone());
        let peer_id = batch.peer_id.clone();
        (canonical, false, peer_id)
    }

    /// 首次写入时分配序号；带发送时间戳的补齐为本地时间
    pub fn bulk_group_started(&self, batch_id: &str, ids: &[String]) {
        if ids.is_empty() {
            return;
        }
        let mut messages = self.messages.lock().unwrap();
        let index = self.id_index.lock().unwrap();
        let mut bulks = self.bulk_batches.lock().unwrap();
        let Some(batch) = bulks.get_mut(batch_id) else {
            return;
        };
        if batch.canceled {
            return;
        }
        let mut untracked = 0u32;
        let mut preview_updates: Vec<ChatMessage> = Vec::new();
        for id in ids {
            if let Some(old) = batch.entries.get(id).cloned() {
                if old.status == "canceled" || old.status == "done" {
                    continue;
                }
                let mut new = old.clone();
                new.status = "sending".to_string();
                let mut message = batch.entry_message(&new);
                self.apply_transfer_clock(&mut message);
                new.duration_ms = message.duration_ms;
                batch.update_entry(&old, &new);
                batch.entries.insert(id.clone(), new);
                if batch.is_preview(id) {
                    if let Some(entry) = batch.entries.get(id) {
                        preview_updates.push(batch.entry_message(entry));
                    }
                }
            } else {
                untracked = untracked.saturating_add(1);
            }
        }
        if untracked > 0 {
            // 首次入队只从 pending 移入 active；掉线暂停恢复的计数已由
            // bulk_resume_untracked_network 统一移回，避免重复累加 active
            let from_pending = untracked.min(batch.counts.pending);
            batch.counts.pending = batch.counts.pending.saturating_sub(from_pending);
            batch.counts.active = batch.counts.active.saturating_add(from_pending);
        }
        let peer_id = batch.peer_id.clone();
        for message in &preview_updates {
            sync_preview_message(&mut messages, &index, message);
        }
        drop(bulks);
        drop(index);
        drop(messages);
        self.mark_dirty_peer(&peer_id);
    }

    /// 设置 bulk 批次批次级用户暂停态：只改摘要展示口径，不动内部调度计数
    pub fn set_bulk_user_paused(&self, batch_id: &str, paused: bool) {
        let mut bulks = self.bulk_batches.lock().unwrap();
        let Some(batch) = bulks.get_mut(batch_id) else {
            return;
        };
        if batch.canceled || batch.user_paused == paused {
            return;
        }
        batch.user_paused = paused;
        let peer_id = batch.peer_id.clone();
        drop(bulks);
        self.mark_dirty_peer(&peer_id);
    }

    /// bulk 批次“继续发送”：把掉线暂停且无明细的小文件计数移回在途，等待分组任务重跑
    pub fn bulk_resume_untracked_network(&self, batch_id: &str) {
        let mut bulks = self.bulk_batches.lock().unwrap();
        let Some(batch) = bulks.get_mut(batch_id) else {
            return;
        };
        if batch.canceled {
            return;
        }
        batch.resume_untracked_network();
        let peer_id = batch.peer_id.clone();
        drop(bulks);
        self.mark_dirty_peer(&peer_id);
    }

    /// 小文件组上传结算：一次调用更新整组计数，仅预览 / 大文件明细做状态同步
    pub fn bulk_group_settled(&self, batch_id: &str, files: &[(String, u64)], status: &str) {
        if files.is_empty() {
            return;
        }
        let mut messages = self.messages.lock().unwrap();
        let index = self.id_index.lock().unwrap();
        let mut bulks = self.bulk_batches.lock().unwrap();
        let Some(batch) = bulks.get_mut(batch_id) else {
            return;
        };
        if batch.canceled {
            return;
        }
        let mut untracked_count = 0u32;
        let mut untracked_bytes = 0u64;
        let mut preview_updates: Vec<ChatMessage> = Vec::new();
        let release_pending = matches!(status, "done" | "canceled");
        for (id, size) in files {
            if release_pending {
                if let Some(seq) = bulk_file_seq(batch_id, id) {
                    batch.pending_files.remove(&seq);
                }
            }
            if let Some(old) = batch.entries.get(id).cloned() {
                if old.status == "canceled" || old.status == "done" {
                    continue;
                }
                let mut new = old.clone();
                new.status = status.to_string();
                if status == "done" {
                    new.transferred = *size;
                    new.error_message = None;
                }
                let mut message = batch.entry_message(&new);
                self.apply_transfer_clock(&mut message);
                new.duration_ms = message.duration_ms;
                batch.update_entry(&old, &new);
                batch.entries.insert(id.clone(), new);
                if batch.is_preview(id) {
                    if let Some(entry) = batch.entries.get(id) {
                        preview_updates.push(batch.entry_message(entry));
                    }
                }
            } else {
                untracked_count = untracked_count.saturating_add(1);
                untracked_bytes = untracked_bytes.saturating_add(*size);
            }
        }
        if untracked_count > 0 {
            batch.counts.active = batch.counts.active.saturating_sub(untracked_count);
            match status {
                "done" => {
                    batch.counts.done = batch.counts.done.saturating_add(untracked_count);
                    batch.transferred = batch.transferred.saturating_add(untracked_bytes);
                }
                "failed" => {
                    batch.counts.failed = batch.counts.failed.saturating_add(untracked_count);
                }
                "canceled" => {
                    batch.counts.canceled = batch.counts.canceled.saturating_add(untracked_count);
                }
                _ => {}
            }
        }
        let peer_id = batch.peer_id.clone();
        for message in &preview_updates {
            sync_preview_message(&mut messages, &index, message);
        }
        drop(bulks);
        drop(index);
        drop(messages);
        self.mark_dirty_peer(&peer_id);
    }

    /// bulk 小文件组最终失败：untracked 文件此前只在摘要计数里，失败时补建轻量明细，
    /// 让“重试失败文件”能定位到具体文件路径并逐个续传；成功文件仍不保留明细。
    pub fn bulk_group_failed(
        &self,
        batch_id: &str,
        files: &[(String, u64, String, String, Option<String>)],
        reason: &str,
    ) {
        if files.is_empty() {
            return;
        }
        let mut messages = self.messages.lock().unwrap();
        let index = self.id_index.lock().unwrap();
        let mut bulks = self.bulk_batches.lock().unwrap();
        let Some(batch) = bulks.get_mut(batch_id) else {
            return;
        };
        if batch.canceled {
            return;
        }
        let peer_id = batch.peer_id.clone();
        let direction = batch.direction.clone();
        let peer_name = batch.peer_name.clone();
        let batch_name = batch.batch_name.clone();
        let declared_total = batch.declared_total;
        let batch_ts = if batch.ts > 0 {
            batch.ts
        } else {
            crate::common::util::now_ms()
        };
        let error_message = if reason.trim().is_empty() {
            None
        } else {
            Some(reason.to_string())
        };
        let mut untracked_failed = 0u32;
        let mut preview_updates: Vec<ChatMessage> = Vec::new();
        for (id, size, file_name, path, rel_path) in files {
            if let Some(seq) = bulk_file_seq(batch_id, id) {
                batch.pending_files.remove(&seq);
            }
            if let Some(old) = batch.entries.get(id).cloned() {
                if old.status == "canceled" || old.status == "done" {
                    continue;
                }
                let mut new = old.clone();
                new.status = "failed".to_string();
                new.error_message = error_message.clone();
                let mut message = batch.entry_message(&new);
                self.apply_transfer_clock(&mut message);
                new.duration_ms = message.duration_ms;
                batch.update_entry(&old, &new);
                batch.entries.insert(id.clone(), new);
                if batch.is_preview(id) {
                    if let Some(entry) = batch.entries.get(id) {
                        preview_updates.push(batch.entry_message(entry));
                    }
                }
            } else {
                // 扫描阶段已计入 live_count / total_bytes，入队时已把计数从 pending 移到 active；
                // 这里只把 active 移到 failed，并插入可重试明细，不重复累加总量。
                untracked_failed = untracked_failed.saturating_add(1);
                let mut message = ChatMessage {
                    id: id.clone(),
                    peer_id: peer_id.clone(),
                    peer_name: peer_name.clone(),
                    direction: direction.clone(),
                    kind: "file".to_string(),
                    text: None,
                    file_name: Some(file_name.clone()),
                    file_size: Some(*size),
                    file_path: Some(path.clone()),
                    status: "failed".to_string(),
                    ts: batch_ts,
                    seq: 0,
                    sender_ts: batch_ts,
                    error_message: error_message.clone(),
                    favorited: false,
                    rich: false,
                    transferred: 0,
                    duration_ms: 0,
                    batch_id: Some(batch_id.to_string()),
                    batch_name: batch_name.clone(),
                    batch_total: if declared_total > 0 {
                        Some(declared_total)
                    } else {
                        None
                    },
                    rel_path: rel_path.clone(),
                    pause_reason: None,
                    retry_count: 0,
                };
                self.assign_seq(&mut message);
                let entry = BulkEntry::from_message(&message);
                batch.sync_failed_entry(&entry);
                batch.entries.insert(id.clone(), entry);
            }
        }
        if untracked_failed > 0 {
            batch.counts.active = batch.counts.active.saturating_sub(untracked_failed);
            batch.counts.failed = batch.counts.failed.saturating_add(untracked_failed);
        }
        // 失败明细追加前先按条目状态同步，保证摘要里的列表完整
        for message in &preview_updates {
            sync_preview_message(&mut messages, &index, message);
        }
        drop(bulks);
        drop(index);
        drop(messages);
        self.mark_dirty_peer(&peer_id);
    }

    /// bulk 小文件组在途断网：把组内文件补建为 paused/network 明细，保留文件列表供“继续发送”续传。
    /// 对端不可达时 pause_outgoing_to_peer 已把无明细文件计数移到 network_paused，这里不重复调整。
    pub fn bulk_group_paused_network(
        &self,
        batch_id: &str,
        files: &[(String, u64, String, String, Option<String>)],
        reason: &str,
    ) {
        if files.is_empty() {
            return;
        }
        let mut messages = self.messages.lock().unwrap();
        let index = self.id_index.lock().unwrap();
        let mut bulks = self.bulk_batches.lock().unwrap();
        let Some(batch) = bulks.get_mut(batch_id) else {
            return;
        };
        if batch.canceled {
            return;
        }
        let peer_id = batch.peer_id.clone();
        let direction = batch.direction.clone();
        let peer_name = batch.peer_name.clone();
        let batch_name = batch.batch_name.clone();
        let declared_total = batch.declared_total;
        let batch_ts = if batch.ts > 0 {
            batch.ts
        } else {
            crate::common::util::now_ms()
        };
        let error_message = if reason.trim().is_empty() {
            None
        } else {
            Some(reason.to_string())
        };
        let mut preview_updates: Vec<ChatMessage> = Vec::new();
        for (id, size, file_name, path, rel_path) in files {
            if let Some(seq) = bulk_file_seq(batch_id, id) {
                batch.pending_files.remove(&seq);
            }
            if let Some(old) = batch.entries.get(id).cloned() {
                if old.status == "canceled" || old.status == "done" {
                    continue;
                }
                let mut new = old.clone();
                new.status = "paused".to_string();
                new.pause_reason = Some("network".to_string());
                new.error_message = error_message.clone();
                let mut message = batch.entry_message(&new);
                self.apply_transfer_clock(&mut message);
                new.duration_ms = message.duration_ms;
                batch.update_entry(&old, &new);
                batch.entries.insert(id.clone(), new);
                if batch.is_preview(id) {
                    if let Some(entry) = batch.entries.get(id) {
                        preview_updates.push(batch.entry_message(entry));
                    }
                }
            } else {
                let mut message = ChatMessage {
                    id: id.clone(),
                    peer_id: peer_id.clone(),
                    peer_name: peer_name.clone(),
                    direction: direction.clone(),
                    kind: "file".to_string(),
                    text: None,
                    file_name: Some(file_name.clone()),
                    file_size: Some(*size),
                    file_path: Some(path.clone()),
                    status: "paused".to_string(),
                    ts: batch_ts,
                    seq: 0,
                    sender_ts: batch_ts,
                    error_message: error_message.clone(),
                    favorited: false,
                    rich: false,
                    transferred: 0,
                    duration_ms: 0,
                    batch_id: Some(batch_id.to_string()),
                    batch_name: batch_name.clone(),
                    batch_total: if declared_total > 0 {
                        Some(declared_total)
                    } else {
                        None
                    },
                    rel_path: rel_path.clone(),
                    pause_reason: Some("network".to_string()),
                    retry_count: 0,
                };
                self.assign_seq(&mut message);
                let entry = BulkEntry::from_message(&message);
                batch.entries.insert(id.clone(), entry);
            }
        }
        for message in &preview_updates {
            sync_preview_message(&mut messages, &index, message);
        }
        drop(bulks);
        drop(index);
        drop(messages);
        self.mark_dirty_peer(&peer_id);
    }

    /// 整批取消 bulk：停止扫描，把未完成计数统一归为 canceled，并同步预览状态
    pub fn bulk_cancel(&self, batch_id: &str) -> Vec<ChatMessage> {
        let mut messages = self.messages.lock().unwrap();
        let index = self.id_index.lock().unwrap();
        let mut bulks = self.bulk_batches.lock().unwrap();
        let Some(batch) = bulks.get_mut(batch_id) else {
            return Vec::new();
        };
        batch.scanning = false;
        batch.user_paused = false;
        if batch.canceled {
            return batch.preview_messages();
        }
        batch.canceled = true;
        let moved = batch
            .counts
            .pending
            .saturating_add(batch.counts.active)
            .saturating_add(batch.counts.paused)
            .saturating_add(batch.counts.network_paused)
            .saturating_add(batch.counts.failed);
        batch.counts.canceled = batch.counts.canceled.saturating_add(moved);
        batch.counts.pending = 0;
        batch.counts.active = 0;
        batch.counts.paused = 0;
        batch.counts.network_paused = 0;
        batch.counts.failed = 0;
        batch.pending_files.clear();
        batch.failed_files.clear();
        for entry in batch.entries.values_mut() {
            if matches!(
                entry.status.as_str(),
                "pending" | "sending" | "receiving" | "confirm" | "paused" | "failed"
            ) {
                entry.status = "canceled".to_string();
                entry.pause_reason = None;
            }
        }
        let previews = batch.preview_messages();
        let peer_id = batch.peer_id.clone();
        for message in &previews {
            sync_preview_message(&mut messages, &index, message);
        }
        drop(bulks);
        drop(index);
        drop(messages);
        self.mark_dirty_peer(&peer_id);
        previews
    }

    /// 接收端 bulk 批次聚合落库：一次锁更新整批计数，仅前 40 条文件保留预览消息
    pub fn bulk_receive_append(
        &self,
        batch_id: &str,
        peer_id: &str,
        peer_name: &str,
        batch_name: Option<String>,
        declared_total: u32,
        file_count: u32,
        total_bytes: u64,
        previews: Vec<ChatMessage>,
        initial_paused: bool,
    ) -> bool {
        let mut messages = self.messages.lock().unwrap();
        let mut index = self.id_index.lock().unwrap();
        let mut bulks = self.bulk_batches.lock().unwrap();
        let mut fresh = false;
        if !bulks.contains_key(batch_id) {
            fresh = true;
            bulks.insert(
                batch_id.to_string(),
                BulkBatch {
                    batch_id: batch_id.to_string(),
                    peer_id: peer_id.to_string(),
                    peer_name: peer_name.to_string(),
                    direction: "in".to_string(),
                    batch_name: batch_name.clone(),
                    ts: crate::common::util::now_ms(),
                    seq: 0,
                    live_count: 0,
                    declared_total,
                    total_bytes: 0,
                    transferred: 0,
                    counts: Default::default(),
                    scanning: false,
                    // 暂停指令可能早于首批文件到达：首次建批读取已有暂停标记
                    user_paused: initial_paused,
                    canceled: false,
                    preview_ids: Vec::new(),
                    entries: HashMap::new(),
                    pending_files: Default::default(),
                    failed_files: Vec::new(),
                    elapsed_ms: 0,
                },
            );
        }
        {
            let batch = bulks.get_mut(batch_id).unwrap();
            if !index.contains_key(&super::bulk::anchor_id(batch_id)) {
                self.ensure_bulk_anchor_locked(&mut messages, &mut index, batch);
            }
        }
        let batch = bulks.get_mut(batch_id).unwrap();
        if initial_paused && !batch.canceled {
            batch.user_paused = true;
        }
        batch.declared_total = batch.declared_total.max(declared_total);
        batch.live_count = batch.live_count.saturating_add(file_count);
        batch.counts.done = batch.counts.done.saturating_add(file_count);
        batch.total_bytes = batch.total_bytes.saturating_add(total_bytes);
        batch.transferred = batch.transferred.saturating_add(total_bytes);
        if batch.batch_name.is_none() {
            batch.batch_name = batch_name;
        }
        let _ = previews;
        let peer_id = peer_id.to_string();
        drop(bulks);
        drop(index);
        drop(messages);
        self.mark_dirty_peer(&peer_id);
        fresh
    }

}

#[cfg(test)]
mod tests {
    use std::collections::{HashMap, HashSet};
    use std::path::PathBuf;
    use std::sync::atomic::AtomicBool;
    use std::sync::{Arc, Mutex};

    use super::super::bulk::{BulkBatch, BulkCounts};
    use super::*;

    fn history_with_bulk() -> History {
        History {
            root: PathBuf::new(),
            messages: Arc::new(Mutex::new(Vec::new())),
            id_index: Mutex::new(HashMap::new()),
            batch_index: Mutex::new(HashMap::new()),
            bulk_batches: Arc::new(Mutex::new(HashMap::new())),
            dirty_peer_at: Mutex::new(HashMap::new()),
            next_seq: std::sync::atomic::AtomicI64::new(1),
            clocks: Mutex::new(HashMap::new()),
            retrying_batches: Mutex::new(HashMap::new()),
            dirty: Arc::new(AtomicBool::new(false)),
            dirty_peers: Arc::new(Mutex::new(HashSet::new())),
            stopped: Arc::new(AtomicBool::new(false)),
        }
    }

    #[test]
    fn bulk_group_failed_records_retryable_entries_without_double_counting() {
        let history = history_with_bulk();
        history.bulk_batches.lock().unwrap().insert(
            "batch-1".to_string(),
            BulkBatch {
                batch_id: "batch-1".to_string(),
                peer_id: "peer-1".to_string(),
                peer_name: "peer".to_string(),
                direction: "out".to_string(),
                batch_name: None,
                ts: 10,
                seq: 1,
                live_count: 2,
                declared_total: 2,
                total_bytes: 30,
                transferred: 0,
                counts: BulkCounts {
                    active: 2,
                    ..BulkCounts::default()
                },
                scanning: false,
                user_paused: false,
                canceled: false,
                preview_ids: Vec::new(),
                entries: HashMap::new(),
                pending_files: Default::default(),
                failed_files: Default::default(),
                elapsed_ms: 0,
            },
        );
        let files = vec![
            (
                "f1".to_string(),
                10,
                "a.txt".to_string(),
                "C:/src/a.txt".to_string(),
                None,
            ),
            (
                "f2".to_string(),
                20,
                "b.txt".to_string(),
                "C:/src/b.txt".to_string(),
                Some("sub/b.txt".to_string()),
            ),
        ];
        history.bulk_group_failed("batch-1", &files, "network interrupted");

        let messages = history.batch_messages("batch-1", "out");
        assert_eq!(messages.len(), 2);
        assert!(messages
            .iter()
            .all(|message| message.status == "failed" && message.file_path.is_some()));
        let batch = history.bulk_batches.lock().unwrap();
        let batch = batch.get("batch-1").unwrap();
        assert_eq!(batch.counts.active, 0);
        assert_eq!(batch.counts.failed, 2);
        assert_eq!(batch.live_count, 2);
        assert_eq!(batch.total_bytes, 30);
    }

    #[test]
    fn bulk_group_paused_network_materializes_entries_without_double_counting() {
        let history = history_with_bulk();
        history.bulk_batches.lock().unwrap().insert(
            "batch-1".to_string(),
            BulkBatch {
                batch_id: "batch-1".to_string(),
                peer_id: "peer-1".to_string(),
                peer_name: "peer".to_string(),
                direction: "out".to_string(),
                batch_name: None,
                ts: 10,
                seq: 1,
                live_count: 2,
                declared_total: 2,
                total_bytes: 30,
                transferred: 0,
                counts: BulkCounts {
                    network_paused: 2,
                    ..BulkCounts::default()
                },
                scanning: false,
                user_paused: false,
                canceled: false,
                preview_ids: Vec::new(),
                entries: HashMap::new(),
                pending_files: Default::default(),
                failed_files: Default::default(),
                elapsed_ms: 0,
            },
        );
        let files = vec![
            (
                "f1".to_string(),
                10,
                "a.txt".to_string(),
                "C:/src/a.txt".to_string(),
                None,
            ),
            (
                "f2".to_string(),
                20,
                "b.txt".to_string(),
                "C:/src/b.txt".to_string(),
                Some("sub/b.txt".to_string()),
            ),
        ];
        history.bulk_group_paused_network("batch-1", &files, "network interrupted");

        let messages = history.batch_messages("batch-1", "out");
        assert_eq!(messages.len(), 2);
        assert!(messages.iter().all(|message| {
            message.status == "paused"
                && message.pause_reason.as_deref() == Some("network")
                && message.file_path.is_some()
        }));
        let batch = history.bulk_batches.lock().unwrap();
        let batch = batch.get("batch-1").unwrap();
        assert_eq!(batch.counts.network_paused, 2);
        assert_eq!(batch.counts.active, 0);
        assert_eq!(batch.counts.failed, 0);
    }

    #[test]
    fn bulk_group_settled_releases_pending_scan_snapshots() {
        let history = history_with_bulk();
        let mut pending: std::collections::BTreeMap<u32, super::super::bulk::PendingBulkFile> =
            Default::default();
        pending.insert(
            1,
            super::super::bulk::PendingBulkFile {
                seq: 1,
                file_path: "C:/src/a.txt".to_string(),
                rel_path: None,
            },
        );
        pending.insert(
            2,
            super::super::bulk::PendingBulkFile {
                seq: 2,
                file_path: "C:/src/b.txt".to_string(),
                rel_path: None,
            },
        );
        history.bulk_batches.lock().unwrap().insert(
            "batch-1".to_string(),
            BulkBatch {
                batch_id: "batch-1".to_string(),
                peer_id: "peer-1".to_string(),
                peer_name: "peer".to_string(),
                direction: "out".to_string(),
                batch_name: None,
                ts: 10,
                seq: 1,
                live_count: 2,
                declared_total: 2,
                total_bytes: 30,
                transferred: 0,
                counts: BulkCounts {
                    active: 1,
                    pending: 1,
                    ..BulkCounts::default()
                },
                scanning: false,
                user_paused: false,
                canceled: false,
                preview_ids: Vec::new(),
                entries: HashMap::new(),
                pending_files: pending,
                failed_files: Default::default(),
                elapsed_ms: 0,
            },
        );
        history.bulk_group_started("batch-1", &["batch-1-1".to_string()]);
        history.bulk_group_settled(
            "batch-1",
            &[("batch-1-1".to_string(), 10), ("batch-1-2".to_string(), 20)],
            "done",
        );
        let batch = history.bulk_batches.lock().unwrap();
        let batch = batch.get("batch-1").unwrap();
        assert!(batch.pending_files.is_empty());
        assert_eq!(batch.counts.pending, 0);
        assert_eq!(batch.counts.active, 0);
        assert_eq!(batch.counts.done, 2);
    }

    #[test]
    fn bulk_user_paused_reports_unfinished_as_paused() {
        let history = history_with_bulk();
        history.bulk_batches.lock().unwrap().insert(
            "batch-1".to_string(),
            BulkBatch {
                batch_id: "batch-1".to_string(),
                peer_id: "peer-1".to_string(),
                peer_name: "peer".to_string(),
                direction: "in".to_string(),
                batch_name: None,
                ts: 10,
                seq: 1,
                live_count: 8,
                declared_total: 20,
                total_bytes: 0,
                transferred: 0,
                counts: BulkCounts {
                    done: 8,
                    ..BulkCounts::default()
                },
                scanning: false,
                user_paused: false,
                canceled: false,
                preview_ids: Vec::new(),
                entries: HashMap::new(),
                pending_files: Default::default(),
                failed_files: Default::default(),
                elapsed_ms: 0,
            },
        );
        let ids = vec!["batch-1".to_string()];
        history.set_bulk_user_paused("batch-1", true);
        let summary = history.batch_summaries(&ids).remove(0);
        assert_eq!(summary.total, 20);
        assert_eq!(summary.done, 8);
        assert_eq!(summary.paused, 12);
        assert!(history.batch_is_settled("batch-1"));

        history.set_bulk_user_paused("batch-1", false);
        let summary = history.batch_summaries(&ids).remove(0);
        assert_eq!(summary.paused, 0);
    }

    #[test]
    fn bulk_resume_untracked_network_does_not_double_count_on_group_start() {
        let history = history_with_bulk();
        history.bulk_batches.lock().unwrap().insert(
            "batch-1".to_string(),
            BulkBatch {
                batch_id: "batch-1".to_string(),
                peer_id: "peer-1".to_string(),
                peer_name: "peer".to_string(),
                direction: "out".to_string(),
                batch_name: None,
                ts: 10,
                seq: 1,
                live_count: 2,
                declared_total: 2,
                total_bytes: 30,
                transferred: 0,
                counts: BulkCounts {
                    network_paused: 2,
                    ..BulkCounts::default()
                },
                scanning: false,
                user_paused: false,
                canceled: false,
                preview_ids: Vec::new(),
                entries: HashMap::new(),
                pending_files: Default::default(),
                failed_files: Default::default(),
                elapsed_ms: 0,
            },
        );
        history.bulk_resume_untracked_network("batch-1");
        {
            let batch = history.bulk_batches.lock().unwrap();
            let batch = batch.get("batch-1").unwrap();
            assert_eq!(batch.counts.network_paused, 0);
            assert_eq!(batch.counts.active, 2);
        }
        history.bulk_group_started("batch-1", &["f1".to_string(), "f2".to_string()]);
        let batch = history.bulk_batches.lock().unwrap();
        let batch = batch.get("batch-1").unwrap();
        assert_eq!(batch.counts.pending, 0);
        assert_eq!(batch.counts.active, 2);
    }

    #[test]
    fn bulk_user_paused_summary_excludes_terminal_states_and_is_idempotent() {
        let history = history_with_bulk();
        history.bulk_batches.lock().unwrap().insert(
            "batch-1".to_string(),
            BulkBatch {
                batch_id: "batch-1".to_string(),
                peer_id: "peer-1".to_string(),
                peer_name: "peer".to_string(),
                direction: "out".to_string(),
                batch_name: None,
                ts: 10,
                seq: 1,
                live_count: 12,
                declared_total: 12,
                total_bytes: 120,
                transferred: 20,
                counts: BulkCounts {
                    done: 2,
                    failed: 1,
                    missing: 1,
                    abandoned: 1,
                    canceled: 1,
                    pending: 2,
                    active: 1,
                    network_paused: 1,
                    ..BulkCounts::default()
                },
                scanning: false,
                user_paused: false,
                canceled: false,
                preview_ids: Vec::new(),
                entries: HashMap::new(),
                pending_files: Default::default(),
                failed_files: Default::default(),
                elapsed_ms: 0,
            },
        );
        let ids = vec!["batch-1".to_string()];
        history.set_bulk_user_paused("batch-1", true);
        history.set_bulk_user_paused("batch-1", true);
        let summary = history.batch_summaries(&ids).remove(0);
        assert_eq!(summary.total, 12);
        assert_eq!(summary.done, 2);
        assert_eq!(summary.failed, 1);
        assert_eq!(summary.missing, 1);
        assert_eq!(summary.abandoned, 1);
        assert_eq!(summary.canceled, 1);
        assert_eq!(summary.network_paused, 1);
        // 12 总数中已结算 6、网络暂停 1，剩余 5 才是用户暂停
        assert_eq!(summary.paused, 5);
        {
            let bulks = history.bulk_batches.lock().unwrap();
            let batch = bulks.get("batch-1").unwrap();
            assert_eq!(batch.counts.done, 2);
            assert_eq!(batch.counts.pending, 2);
            assert_eq!(batch.counts.active, 1);
            assert_eq!(batch.counts.network_paused, 1);
        }
        history.set_bulk_user_paused("batch-1", false);
        history.set_bulk_user_paused("batch-1", false);
        let summary = history.batch_summaries(&ids).remove(0);
        assert_eq!(summary.paused, 0);
        assert_eq!(summary.done, 2);
        assert_eq!(summary.failed, 1);
    }

    #[test]
    fn bulk_receive_append_reads_initial_paused_marker_and_keeps_counting_stable() {
        let history = history_with_bulk();
        let fresh = history.bulk_receive_append(
            "batch-2",
            "peer-1",
            "peer",
            Some("batch".to_string()),
            10,
            3,
            30,
            Vec::new(),
            true,
        );
        assert!(fresh);
        {
            let bulks = history.bulk_batches.lock().unwrap();
            let batch = bulks.get("batch-2").unwrap();
            assert!(batch.user_paused);
            assert_eq!(batch.counts.done, 3);
            assert_eq!(batch.live_count, 3);
        }
        let ids = vec!["batch-2".to_string()];
        let summary = history.batch_summaries(&ids).remove(0);
        assert_eq!(summary.total, 10);
        assert_eq!(summary.done, 3);
        assert_eq!(summary.paused, 7);

        let fresh = history.bulk_receive_append(
            "batch-2",
            "peer-1",
            "peer",
            Some("batch".to_string()),
            10,
            2,
            20,
            Vec::new(),
            true,
        );
        assert!(!fresh);
        let summary = history.batch_summaries(&ids).remove(0);
        assert_eq!(summary.total, 10);
        assert_eq!(summary.done, 5);
        assert_eq!(summary.paused, 5);
    }

    #[test]
    fn bulk_pause_network_untracked_transfers_counts_without_double_counting() {
        let history = history_with_bulk();
        history.bulk_batches.lock().unwrap().insert(
            "batch-1".to_string(),
            BulkBatch {
                batch_id: "batch-1".to_string(),
                peer_id: "peer-1".to_string(),
                peer_name: "peer".to_string(),
                direction: "out".to_string(),
                batch_name: None,
                ts: 10,
                seq: 1,
                live_count: 5,
                declared_total: 5,
                total_bytes: 50,
                transferred: 0,
                counts: BulkCounts {
                    pending: 2,
                    active: 3,
                    ..BulkCounts::default()
                },
                scanning: false,
                user_paused: false,
                canceled: false,
                preview_ids: Vec::new(),
                entries: HashMap::new(),
                pending_files: Default::default(),
                failed_files: Default::default(),
                elapsed_ms: 0,
            },
        );
        let touched = history.bulk_pause_network_untracked("peer-1");
        assert_eq!(touched, vec!["batch-1".to_string()]);
        {
            let bulks = history.bulk_batches.lock().unwrap();
            let batch = bulks.get("batch-1").unwrap();
            assert_eq!(batch.counts.pending, 0);
            assert_eq!(batch.counts.active, 0);
            assert_eq!(batch.counts.network_paused, 5);
        }
        let ids = vec!["batch-1".to_string()];
        let summary = history.batch_summaries(&ids).remove(0);
        assert_eq!(summary.network_paused, 5);
        assert_eq!(summary.paused, 0);

        history.bulk_resume_untracked_network("batch-1");
        history.bulk_group_started("batch-1", &["batch-1-0".to_string()]);
        history.bulk_group_settled(
            "batch-1",
            &[("batch-1-0".to_string(), 10), ("batch-1-1".to_string(), 10)],
            "done",
        );
        let bulks = history.bulk_batches.lock().unwrap();
        let batch = bulks.get("batch-1").unwrap();
        assert_eq!(batch.counts.network_paused, 0);
        assert_eq!(batch.counts.pending, 0);
        assert_eq!(batch.counts.done, 2);
        assert_eq!(batch.counts.active, 3);
        assert_eq!(
            batch.counts.pending
                + batch.counts.active
                + batch.counts.done
                + batch.counts.failed
                + batch.counts.missing
                + batch.counts.abandoned
                + batch.counts.canceled
                + batch.counts.paused
                + batch.counts.network_paused,
            5
        );
    }
}
