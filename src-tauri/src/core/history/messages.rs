use std::collections::{HashMap, HashSet};
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use crate::core::model::ChatMessage;

use super::batch::{build_batch_index, index_add, index_update, BatchStat};
use super::bulk::{BulkBatch, BulkEntry, BULK_PREVIEW_LIMIT};
use super::storage::build_id_index;
use super::{is_bulk_candidate, History, TransferClock, FLUSH_HUGE_HISTORY_THRESHOLD};

/// bulk 预览消息与轻量明细同步：保持不变时跳过写入
fn sync_preview_message(
    messages: &mut [ChatMessage],
    index: &HashMap<String, usize>,
    message: &ChatMessage,
) {
    if let Some(&position) = index.get(&message.id) {
        if let Some(existing) = messages.get_mut(position) {
            if existing.id == message.id && is_bulk_candidate(existing) {
                *existing = message.clone();
            }
            return;
        }
    }
    if let Some(existing) = messages.iter_mut().find(|item| item.id == message.id) {
        if is_bulk_candidate(existing) {
            *existing = message.clone();
        }
    }
}

impl History {
    /// 同 id 的消息会被覆盖（用于更新传输状态），序号只在首次写入时分配。
    /// 返回实际写入的消息副本（seq 已正确赋值）。
    pub fn upsert(&self, message: ChatMessage) -> ChatMessage {
        if is_bulk_candidate(&message) {
            return self
                .upsert_many_inner(vec![message], true)
                .pop()
                .unwrap();
        }
        let mut messages = self.messages.lock().unwrap();
        let before = messages.len();
        let old_stat = self
            .find_position_locked(&messages, &message.id)
            .map(|position| BatchStat::from_message(&messages[position]));
        let stored = self.upsert_locked(&mut messages, message);
        let appended = messages.len() != before;
        // 仅新增且尾部乱序时才全量排序；更新已有消息或顺序追加都不需要
        if appended && messages.len() > 1 {
            let n = messages.len();
            let prev = (messages[n - 2].seq, messages[n - 2].ts);
            let last = (messages[n - 1].seq, messages[n - 1].ts);
            if last < prev {
                messages.sort_by_key(|m| (m.seq, m.ts));
                *self.id_index.lock().unwrap() = build_id_index(&messages);
                *self.batch_index.lock().unwrap() = build_batch_index(&messages);
                self.mark_dirty_peer(&stored.peer_id);
                return stored;
            }
        }
        {
            let mut batches = self.batch_index.lock().unwrap();
            if appended {
                index_add(&mut batches, &stored);
            } else if let Some(old) = old_stat {
                index_update(&mut batches, &stored, &old);
            }
        }
        self.mark_dirty_peer(&stored.peer_id);
        stored
    }

    /// 批量写入：一次加锁、一次排序、一次标脏，用于批量发送/离线排队
    /// 内部维护 id→下标索引，把逐条线性查找变成 O(1)，上万文件的批量写入不再 O(n²)
    pub fn upsert_many(&self, items: Vec<ChatMessage>) -> Vec<ChatMessage> {
        self.upsert_many_inner(items, false)
    }

    /// 批量写入（消费入参）：新消息直接移动进存储再拷一份返回，少一次整条消息 clone
    pub fn upsert_many_owned(&self, items: Vec<ChatMessage>) -> Vec<ChatMessage> {
        self.upsert_many_inner(items, true)
    }

    fn upsert_many_inner(&self, items: Vec<ChatMessage>, owned: bool) -> Vec<ChatMessage> {
        if items.is_empty() {
            return Vec::new();
        }
        let mut messages = self.messages.lock().unwrap();
        // 复用常驻索引，不再每次 upsert_many 都重建整份 HashMap
        let mut index = self.id_index.lock().unwrap();
        let mut bulks = self.bulk_batches.lock().unwrap();
        let mut batches = self.batch_index.lock().unwrap();
        // 只有新增消息才可能打乱顺序：纯状态更新不排序，避免整批暂停 / 继续时重排全部历史
        let mut appended = false;
        let mut unordered = false;
        let mut stored_list = Vec::with_capacity(items.len());
        let mut dirty_peers: HashSet<String> = HashSet::new();
        for message in items {
            let mut stored = if owned { message } else { message.clone() };
            if is_bulk_candidate(&stored) {
                let (canonical, changed, peer_id) =
                    self.upsert_bulk_locked(&mut messages, &mut index, &mut bulks, stored);
                if changed {
                    appended = true;
                }
                dirty_peers.insert(peer_id);
                stored_list.push(canonical);
                continue;
            }
            match index.get(&stored.id).copied() {
                Some(position) => {
                    let existing = &mut messages[position];
                    let old_stat = BatchStat::from_message(existing);
                    // 已取消是终态：在途任务迟到的暂停/失败/进度回写不得把它复活。
                    // 状态与进度都以已落盘的 canceled 为准，其余字段正常更新。
                    if existing.status == "canceled" {
                        stored.status = "canceled".to_string();
                        stored.transferred = existing.transferred;
                    }
                    self.apply_transfer_clock(&mut stored);
                    stored.seq = existing.seq;
                    stored.duration_ms = stored.duration_ms.max(existing.duration_ms);
                    if stored.sender_ts == 0 && existing.sender_ts != 0 {
                        stored.sender_ts = existing.sender_ts;
                    }
                    index_update(&mut batches, &stored, &old_stat);
                    *existing = stored.clone();
                }
                None => {
                    self.assign_seq(&mut stored);
                    self.apply_transfer_clock(&mut stored);
                    if let Some(last) = messages.last() {
                        if (stored.seq, stored.ts) < (last.seq, last.ts) {
                            unordered = true;
                        }
                    }
                    index.insert(stored.id.clone(), messages.len());
                    index_add(&mut batches, &stored);
                    messages.push(stored.clone());
                    appended = true;
                }
            }
            dirty_peers.insert(stored.peer_id.clone());
            stored_list.push(stored);
        }
        if appended && unordered {
            messages.sort_by_key(|m| (m.seq, m.ts));
            *index = build_id_index(&messages);
            *batches = build_batch_index(&messages);
        }
        drop(batches);
        drop(bulks);
        drop(index);
        self.mark_dirty_peers(dirty_peers);
        stored_list
    }

    /// 写入 / 更新一条 bulk 批次文件：历史只留前 40 条预览，其余只在批次明细表里维护
    fn upsert_bulk_locked(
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
        let mut changed = false;
        if batch.preview_ids.len() < BULK_PREVIEW_LIMIT && !batch.is_preview(&stored.id) {
            batch.preview_ids.push(stored.id.clone());
            if !index.contains_key(&stored.id) {
                if let Some(last) = messages.last() {
                    if (canonical.seq, canonical.ts) < (last.seq, last.ts) {
                        let position = messages
                            .partition_point(|m| (m.seq, m.ts) <= (canonical.seq, canonical.ts));
                        messages.insert(position, canonical.clone());
                        *index = build_id_index(messages);
                    } else {
                        index.insert(canonical.id.clone(), messages.len());
                        messages.push(canonical.clone());
                    }
                } else {
                    index.insert(canonical.id.clone(), messages.len());
                    messages.push(canonical.clone());
                }
                changed = true;
            }
        }
        let peer_id = batch.peer_id.clone();
        (canonical, changed, peer_id)
    }

    /// 首次写入时分配序号；带发送时间戳的补齐为本地时间
    fn assign_seq(&self, stored: &mut ChatMessage) {
        if stored.seq <= 0 {
            stored.seq = self.next_seq.load(Ordering::SeqCst);
            self.next_seq.store(stored.seq + 1, Ordering::SeqCst);
        } else {
            let current = self.next_seq.load(Ordering::SeqCst);
            self.next_seq
                .store(current.max(stored.seq + 1), Ordering::SeqCst);
        }
        if stored.sender_ts == 0 {
            stored.sender_ts = stored.ts;
        }
    }

    fn upsert_locked(&self, messages: &mut Vec<ChatMessage>, message: ChatMessage) -> ChatMessage {
        let mut stored = message.clone();
        let position = self.find_position_locked(messages, &message.id);
        if let Some(position) = position {
            let existing = &mut messages[position];
            // 已取消是终态：迟到的回写不得改变状态与进度（与 update_transfer / upsert_many 一致）
            if existing.status == "canceled" {
                stored.status = "canceled".to_string();
                stored.transferred = existing.transferred;
            }
            self.apply_transfer_clock(&mut stored);
            stored.seq = existing.seq;
            stored.duration_ms = stored.duration_ms.max(existing.duration_ms);
            if stored.sender_ts == 0 && existing.sender_ts != 0 {
                stored.sender_ts = existing.sender_ts;
            }
            *existing = stored.clone();
        } else {
            self.assign_seq(&mut stored);
            self.apply_transfer_clock(&mut stored);
            messages.push(stored.clone());
            self.id_index
                .lock()
                .unwrap()
                .insert(stored.id.clone(), messages.len() - 1);
        }
        stored
    }

    /// 更新单条 bulk 明细（状态 / 进度 / 错误），并同步预览消息
    fn update_bulk_entry_locked(
        &self,
        messages: &mut [ChatMessage],
        index: &HashMap<String, usize>,
        bulks: &mut HashMap<String, BulkBatch>,
        id: &str,
        status: Option<&str>,
        transferred: Option<u64>,
        error_message: Option<Option<String>>,
    ) -> Option<ChatMessage> {
        let batch_id = bulks
            .iter()
            .find(|(_, batch)| batch.entries.contains_key(id))
            .map(|(batch_id, _)| batch_id.clone())?;
        let (stored, peer_id, is_preview) = {
            let batch = bulks.get_mut(&batch_id)?;
            let old = batch.entries.get(id)?.clone();
            if old.status == "canceled" {
                return Some(batch.entry_message(&old));
            }
            let mut new = old.clone();
            if let Some(status) = status {
                new.status = status.to_string();
            }
            if let Some(value) = transferred {
                new.transferred = value;
            }
            if let Some(error) = error_message {
                new.error_message = error;
            }
            let mut message = batch.entry_message(&new);
            self.apply_transfer_clock(&mut message);
            new.duration_ms = message.duration_ms;
            batch.update_entry(&old, &new);
            batch.entries.insert(id.to_string(), new);
            let stored = batch
                .entries
                .get(id)
                .map(|entry| batch.entry_message(entry))?;
            let is_preview = batch.is_preview(id);
            (stored, batch.peer_id.clone(), is_preview)
        };
        if is_preview {
            sync_preview_message(messages, index, &stored);
        }
        self.mark_dirty_peer(&peer_id);
        Some(stored)
    }

    /// 小文件组开始上传：组内文件从 pending 转为 active；预览/大文件明细同步状态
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
        // 掉线暂停过的无明细小文件重新入队：先把计数放回在途，避免批次卡在暂停态
        batch.resume_untracked_network();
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
            batch.counts.pending = batch.counts.pending.saturating_sub(untracked);
            batch.counts.active = batch.counts.active.saturating_add(untracked);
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
        for (id, size) in files {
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

    /// 整批取消 bulk：停止扫描，把未完成计数统一归为 canceled，并同步预览状态
    pub fn bulk_cancel(&self, batch_id: &str) -> Vec<ChatMessage> {
        let mut messages = self.messages.lock().unwrap();
        let index = self.id_index.lock().unwrap();
        let mut bulks = self.bulk_batches.lock().unwrap();
        let Some(batch) = bulks.get_mut(batch_id) else {
            return Vec::new();
        };
        batch.scanning = false;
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
                    canceled: false,
                    preview_ids: Vec::new(),
                    entries: HashMap::new(),
                },
            );
        }
        let batch = bulks.get_mut(batch_id).unwrap();
        batch.declared_total = batch.declared_total.max(declared_total);
        batch.live_count = batch.live_count.saturating_add(file_count);
        batch.counts.done = batch.counts.done.saturating_add(file_count);
        batch.total_bytes = batch.total_bytes.saturating_add(total_bytes);
        batch.transferred = batch.transferred.saturating_add(total_bytes);
        if batch.batch_name.is_none() {
            batch.batch_name = batch_name;
        }
        for mut message in previews {
            if batch.preview_ids.len() >= BULK_PREVIEW_LIMIT {
                break;
            }
            if batch.entries.contains_key(&message.id) || batch.is_preview(&message.id) {
                continue;
            }
            message.status = "done".to_string();
            message.transferred = message.file_size.unwrap_or(0);
            self.assign_seq(&mut message);
            if message.sender_ts == 0 {
                message.sender_ts = message.ts;
            }
            let entry = BulkEntry::from_message(&message);
            batch.preview_ids.push(entry.id.clone());
            batch.entries.insert(entry.id.clone(), entry);
            if !index.contains_key(&message.id) {
                index.insert(message.id.clone(), messages.len());
                messages.push(message);
            }
        }
        let peer_id = peer_id.to_string();
        drop(bulks);
        drop(index);
        drop(messages);
        self.mark_dirty_peer(&peer_id);
        fresh
    }

    /// 更新传输进度与状态（发送过程中节流写入）
    /// 已取消的文件是终态：在途分片的迟到进度回写不能把它覆盖回 sending，
    /// 否则刷新后卡片会以“传输中”复活，而取消标记已被 worker 清理，表现为取消不掉。
    pub fn is_bulk_transfer(&self, id: &str) -> bool {
        {
            let messages = self.messages.lock().unwrap();
            if let Some(position) = self.find_position_locked(&messages, id) {
                return is_bulk_candidate(&messages[position]);
            }
        }
        let bulks = self.bulk_batches.lock().unwrap();
        bulks
            .values()
            .any(|batch| batch.entries.contains_key(id))
    }

    pub fn update_transfer(&self, id: &str, transferred: u64, status: &str) -> Option<ChatMessage> {
        let mut messages = self.messages.lock().unwrap();
        let large_history = messages.len() >= FLUSH_HUGE_HISTORY_THRESHOLD;
        let position = self.find_position_locked(&messages, id);
        if let Some(position) = position {
            if is_bulk_candidate(&messages[position]) {
                let index = self.id_index.lock().unwrap();
                let mut bulks = self.bulk_batches.lock().unwrap();
                return self.update_bulk_entry_locked(
                    &mut messages,
                    &index,
                    &mut bulks,
                    id,
                    Some(status),
                    Some(transferred),
                    None,
                );
            }
        }
        let Some(position) = position else {
            let index = self.id_index.lock().unwrap();
            let mut bulks = self.bulk_batches.lock().unwrap();
            return self.update_bulk_entry_locked(
                &mut messages,
                &index,
                &mut bulks,
                id,
                Some(status),
                Some(transferred),
                None,
            );
        };
        let message = &mut messages[position];
        if message.status == "canceled" {
            return Some(message.clone());
        }
        let old_stat = BatchStat::from_message(message);
        message.transferred = transferred;
        message.status = status.to_string();
        self.apply_transfer_clock(message);
        let stored = message.clone();
        {
            let mut batches = self.batch_index.lock().unwrap();
            index_update(&mut batches, &stored, &old_stat);
        }
        self.mark_transfer_dirty(&stored.peer_id, status, large_history);
        Some(stored)
    }

    /// 只更新传输状态，保留已记录的进度
    /// 已取消是终态：迟到回写不能把 canceled 改成 failed / paused 等状态
    pub fn set_status(&self, id: &str, status: &str) -> Option<ChatMessage> {
        let mut messages = self.messages.lock().unwrap();
        let position = self.find_position_locked(&messages, id);
        if let Some(position) = position {
            if is_bulk_candidate(&messages[position]) {
                let index = self.id_index.lock().unwrap();
                let mut bulks = self.bulk_batches.lock().unwrap();
                return self.update_bulk_entry_locked(
                    &mut messages,
                    &index,
                    &mut bulks,
                    id,
                    Some(status),
                    None,
                    None,
                );
            }
        } else {
            let index = self.id_index.lock().unwrap();
            let mut bulks = self.bulk_batches.lock().unwrap();
            return self.update_bulk_entry_locked(
                &mut messages,
                &index,
                &mut bulks,
                id,
                Some(status),
                None,
                None,
            );
        }
        let message = &mut messages[position.unwrap()];
        if message.status == "canceled" {
            return Some(message.clone());
        }
        let old_stat = BatchStat::from_message(message);
        message.status = status.to_string();
        self.apply_transfer_clock(message);
        let stored = message.clone();
        {
            let mut batches = self.batch_index.lock().unwrap();
            index_update(&mut batches, &stored, &old_stat);
        }
        self.mark_dirty_peer(&stored.peer_id);
        Some(stored)
    }

    /// 更新传输状态并写入失败原因，其余语义与 set_status 一致
    pub fn set_status_with_error(
        &self,
        id: &str,
        status: &str,
        error_message: Option<String>,
    ) -> Option<ChatMessage> {
        let mut messages = self.messages.lock().unwrap();
        let position = self.find_position_locked(&messages, id);
        if let Some(position) = position {
            if is_bulk_candidate(&messages[position]) {
                let index = self.id_index.lock().unwrap();
                let mut bulks = self.bulk_batches.lock().unwrap();
                return self.update_bulk_entry_locked(
                    &mut messages,
                    &index,
                    &mut bulks,
                    id,
                    Some(status),
                    None,
                    Some(error_message),
                );
            }
        } else {
            let index = self.id_index.lock().unwrap();
            let mut bulks = self.bulk_batches.lock().unwrap();
            return self.update_bulk_entry_locked(
                &mut messages,
                &index,
                &mut bulks,
                id,
                Some(status),
                None,
                Some(error_message),
            );
        }
        let message = &mut messages[position.unwrap()];
        if message.status == "canceled" {
            return Some(message.clone());
        }
        let old_stat = BatchStat::from_message(message);
        message.status = status.to_string();
        message.error_message = error_message;
        self.apply_transfer_clock(message);
        let stored = message.clone();
        {
            let mut batches = self.batch_index.lock().unwrap();
            index_update(&mut batches, &stored, &old_stat);
        }
        self.mark_dirty_peer(&stored.peer_id);
        Some(stored)
    }

    /// 批量更新传输状态（发送端整批取消用）：一次扫描完成，返回实际发生变化的消息。
    /// 改动仍在传输链路上的文件（pending/sending/receiving/paused）以及失败文件（failed）——
    /// 失败文件必须能被改成 canceled 落盘，否则重启后仍会以 failed 重新出现，且会被自动重传再次拉起。
    /// 已完成（done）的文件不动。
    pub fn set_transfer_status_many(&self, ids: &[String], status: &str) -> Vec<ChatMessage> {
        if ids.is_empty() {
            return Vec::new();
        }
        let wanted: HashSet<&str> = ids.iter().map(String::as_str).collect();
        let mut messages = self.messages.lock().unwrap();
        let index = self.id_index.lock().unwrap();
        let mut bulks = self.bulk_batches.lock().unwrap();
        let mut batches = self.batch_index.lock().unwrap();
        let mut changed = Vec::new();
        let mut dirty_peers: HashSet<String> = HashSet::new();
        for message in messages.iter_mut() {
            if is_bulk_candidate(message)
                || !wanted.contains(message.id.as_str())
                || message.status == status
            {
                continue;
            }
            if !matches!(
                message.status.as_str(),
                "pending" | "sending" | "receiving" | "paused" | "failed"
            ) {
                continue;
            }
            let old_stat = BatchStat::from_message(message);
            message.status = status.to_string();
            self.apply_transfer_clock(message);
            let stored = message.clone();
            index_update(&mut batches, &stored, &old_stat);
            dirty_peers.insert(stored.peer_id.clone());
            changed.push(stored);
        }
        // bulk 批次明细：只改动命中 id 的轻量条目，预览中的文件同步回消息表
        let mut pending: Vec<(String, BulkEntry, BulkEntry)> = Vec::new();
        for (batch_id, batch) in bulks.iter() {
            for entry in batch.entries.values() {
                if !wanted.contains(entry.id.as_str()) || entry.status == status {
                    continue;
                }
                if !matches!(
                    entry.status.as_str(),
                    "pending" | "sending" | "receiving" | "paused" | "failed"
                ) {
                    continue;
                }
                let old = entry.clone();
                let mut new = entry.clone();
                new.status = status.to_string();
                pending.push((batch_id.clone(), old, new));
            }
        }
        for (batch_id, old, new) in pending {
            let Some(batch) = bulks.get_mut(&batch_id) else {
                continue;
            };
            batch.update_entry(&old, &new);
            batch.entries.insert(new.id.clone(), new.clone());
            let stored = batch.entry_message(&new);
            let is_preview = batch.is_preview(&new.id);
            let peer_id = batch.peer_id.clone();
            if is_preview {
                sync_preview_message(&mut messages, &index, &stored);
            }
            dirty_peers.insert(peer_id);
            changed.push(stored);
        }
        drop(batches);
        if !changed.is_empty() || !dirty_peers.is_empty() {
            self.mark_dirty_peers(dirty_peers);
        }
        changed
    }

    /// 维护文件消息的传输计时：传输中计时，暂停冻结，完成时写入耗时
    fn apply_transfer_clock(&self, message: &mut ChatMessage) {
        if message.kind != "file" {
            return;
        }
        let mut clocks = self.clocks.lock().unwrap();
        match message.status.as_str() {
            "sending" | "receiving" => {
                let clock = clocks.entry(message.id.clone()).or_insert(TransferClock {
                    last: None,
                    acc: Duration::ZERO,
                });
                if clock.last.is_none() {
                    clock.last = Some(Instant::now());
                }
            }
            "paused" | "pending" | "failed" => {
                if let Some(clock) = clocks.get_mut(&message.id) {
                    if let Some(last) = clock.last.take() {
                        clock.acc += last.elapsed();
                    }
                }
            }
            "done" => {
                if let Some(mut clock) = clocks.remove(&message.id) {
                    if let Some(last) = clock.last.take() {
                        clock.acc += last.elapsed();
                    }
                    message.duration_ms = message
                        .duration_ms
                        .max(clock.acc.as_millis().min(u64::MAX as u128) as u64);
                }
            }
            _ => {}
        }
    }
    pub fn set_favorited(&self, id: &str, favorited: bool) -> bool {
        let mut messages = self.messages.lock().unwrap();
        let index = self.id_index.lock().unwrap();
        let mut bulks = self.bulk_batches.lock().unwrap();
        if let Some((batch_id, old)) = find_bulk_entry(&bulks, id) {
            if old.favorited == favorited {
                return false;
            }
            let mut new = old.clone();
            new.favorited = favorited;
            let batch = bulks.get_mut(&batch_id).unwrap();
            batch.entries.insert(id.to_string(), new);
            let stored = batch.entry_message(batch.entries.get(id).unwrap());
            let is_preview = batch.is_preview(id);
            let peer_id = batch.peer_id.clone();
            if is_preview {
                sync_preview_message(&mut messages, &index, &stored);
            }
            drop(bulks);
            drop(index);
            self.mark_dirty_peer(&peer_id);
            return true;
        }
        // 非 bulk 分支不再需要索引与批次锁；find_position_locked 会自行加 id_index，
        // 若继续持有 index，std::sync::Mutex 不可重入会在同一线程死锁。
        drop(bulks);
        drop(index);
        let Some(position) = self.find_position_locked(&messages, id) else {
            return false;
        };
        let message = &mut messages[position];
        if message.favorited == favorited {
            return false;
        }
        message.favorited = favorited;
        let peer_id = message.peer_id.clone();
        self.mark_dirty_peer(&peer_id);
        true
    }

    /// 批量设置收藏状态，返回实际发生变化的消息；一次加锁完成，避免逐条扫描全表
    pub fn set_favorited_many(&self, ids: &[String], favorited: bool) -> Vec<ChatMessage> {
        if ids.is_empty() {
            return Vec::new();
        }
        let wanted: HashSet<&str> = ids.iter().map(String::as_str).collect();
        let mut messages = self.messages.lock().unwrap();
        let index = self.id_index.lock().unwrap();
        let mut bulks = self.bulk_batches.lock().unwrap();
        let mut changed = Vec::new();
        let mut dirty_peers: HashSet<String> = HashSet::new();
        for message in messages.iter_mut() {
            if is_bulk_candidate(message)
                || message.favorited == favorited
                || !wanted.contains(message.id.as_str())
            {
                continue;
            }
            message.favorited = favorited;
            dirty_peers.insert(message.peer_id.clone());
            changed.push(message.clone());
        }
        let mut bulk_changes: Vec<(String, BulkEntry)> = Vec::new();
        for (batch_id, batch) in bulks.iter() {
            for entry in batch.entries.values() {
                if entry.favorited != favorited && wanted.contains(entry.id.as_str()) {
                    let mut new = entry.clone();
                    new.favorited = favorited;
                    bulk_changes.push((batch_id.clone(), new));
                }
            }
        }
        for (batch_id, new) in bulk_changes {
            let Some(batch) = bulks.get_mut(&batch_id) else {
                continue;
            };
            batch.entries.insert(new.id.clone(), new.clone());
            let stored = batch.entry_message(&new);
            let is_preview = batch.is_preview(&new.id);
            dirty_peers.insert(batch.peer_id.clone());
            if is_preview {
                sync_preview_message(&mut messages, &index, &stored);
            }
            changed.push(stored);
        }
        drop(bulks);
        drop(index);
        if !changed.is_empty() {
            self.mark_dirty_peers(dirty_peers);
        }
        changed
    }
    /// 把回收站中的消息放回历史记录：保留原序号，插入后整表按序号重排
    pub fn restore(&self, items: Vec<ChatMessage>) -> Vec<ChatMessage> {
        if items.is_empty() {
            return Vec::new();
        }
        let restored = self.upsert_many_inner(items, true);
        let mut messages = self.messages.lock().unwrap();
        messages.sort_by_key(|message| (message.seq, message.ts));
        *self.id_index.lock().unwrap() = build_id_index(&messages);
        *self.batch_index.lock().unwrap() = build_batch_index(&messages);
        restored
    }

    /// 删除整个 bulk 批次（含未持久化明细），返回预览消息供回收站 / 事件使用
    pub fn remove_bulk_batch(&self, batch_id: &str) -> Vec<ChatMessage> {
        let mut messages = self.messages.lock().unwrap();
        let mut index = self.id_index.lock().unwrap();
        let mut bulks = self.bulk_batches.lock().unwrap();
        let Some(batch) = bulks.remove(batch_id) else {
            return Vec::new();
        };
        let preview_ids: HashSet<String> = batch.preview_ids.iter().cloned().collect();
        let previews = batch.preview_messages();
        let peer_id = batch.peer_id.clone();
        let before = messages.len();
        messages.retain(|message| !preview_ids.contains(&message.id));
        if messages.len() != before {
            *index = build_id_index(&messages);
        }
        drop(index);
        drop(bulks);
        self.mark_dirty_peer(&peer_id);
        previews
    }

    pub fn remove(&self, id: &str) {
        self.remove_many(&[id.to_string()]);
    }

    /// 一次移除多条消息，避免批量删除时逐条加锁重写
    pub fn remove_many(&self, ids: &[String]) -> Vec<ChatMessage> {
        if ids.is_empty() {
            return Vec::new();
        }
        let removed: HashSet<&str> = ids.iter().map(String::as_str).collect();
        let mut messages = self.messages.lock().unwrap();
        let mut index = self.id_index.lock().unwrap();
        let mut bulks = self.bulk_batches.lock().unwrap();
        let mut batches = self.batch_index.lock().unwrap();
        let before = messages.len();
        let mut first_removed: Option<usize> = None;
        let mut removed_peers: HashSet<String> = HashSet::new();
        let mut removed_batches: HashSet<String> = HashSet::new();
        let mut removed_items: Vec<(String, Option<String>, BatchStat)> = Vec::new();
        let mut removed_messages: Vec<ChatMessage> = Vec::new();
        let mut keep: Vec<ChatMessage> = Vec::with_capacity(before);
        for message in messages.drain(..) {
            if removed.contains(message.id.as_str()) {
                if first_removed.is_none() {
                    first_removed = Some(keep.len());
                }
                removed_peers.insert(message.peer_id.clone());
                if !is_bulk_candidate(&message) {
                    if let Some(batch_id) = message.batch_id.clone() {
                        removed_batches.insert(batch_id.clone());
                        removed_items.push((
                            message.id.clone(),
                            Some(batch_id),
                            BatchStat::from_message(&message),
                        ));
                    }
                }
                removed_messages.push(message);
            } else {
                keep.push(message);
            }
        }
        // 处理 bulk 批次：移除命中条目；被移除的是预览时按 seq 补齐预览
        let bulk_removed: Vec<(String, Vec<BulkEntry>)> = {
            let mut list = Vec::new();
            for (batch_id, batch) in bulks.iter() {
                let entries: Vec<BulkEntry> = batch
                    .entries
                    .values()
                    .filter(|entry| removed.contains(entry.id.as_str()))
                    .cloned()
                    .collect();
                if !entries.is_empty() {
                    list.push((batch_id.clone(), entries));
                }
            }
            list
        };
        let mut new_preview_messages: Vec<ChatMessage> = Vec::new();
        for (batch_id, entries) in bulk_removed {
            let Some(batch) = bulks.get_mut(&batch_id) else {
                continue;
            };
            for entry in entries {
                if batch.entries.remove(&entry.id).is_none() {
                    continue;
                }
                batch.remove_entry(&entry);
                let was_preview = batch.is_preview(&entry.id);
                batch.preview_ids.retain(|id| id != &entry.id);
                if was_preview {
                    if let Some(next) = batch.next_preview_entry() {
                        batch.preview_ids.push(next.id.clone());
                        new_preview_messages.push(batch.entry_message(&next));
                    }
                }
                removed_peers.insert(batch.peer_id.clone());
            }
            if batch.live_count == 0 {
                bulks.remove(&batch_id);
            }
        }
        if first_removed.is_some() || !new_preview_messages.is_empty() {
            messages.clear();
            messages.append(&mut keep);
            for message in new_preview_messages {
                let position = messages
                    .partition_point(|m| (m.seq, m.ts) <= (message.seq, message.ts));
                messages.insert(position, message);
            }
            *index = build_id_index(&messages);
        } else {
            *messages = keep;
        }
        if !removed_batches.is_empty() {
            for (id, batch_id, stat) in &removed_items {
                if let Some(batch_id) = batch_id {
                    if let Some(entry) = batches.get_mut(batch_id) {
                        entry.remove(id, stat);
                    }
                }
            }
            for batch_id in &removed_batches {
                let empty = batches
                    .get(batch_id)
                    .map(|entry| entry.is_empty())
                    .unwrap_or(false);
                if empty {
                    batches.remove(batch_id);
                } else if let Some(entry) = batches.get_mut(batch_id) {
                    entry.refill_preview(&messages, &index);
                }
            }
        }
        drop(batches);
        drop(bulks);
        drop(index);
        if first_removed.is_some() || !removed_peers.is_empty() {
            self.mark_dirty_peers(removed_peers);
        }
        removed_messages
    }

    /// 清空指定设备的聊天记录；keep_favorite 为 true 时保留已收藏的文件与收藏批次
    pub fn clear_peer(&self, peer_id: &str, keep_favorite: bool, keep_batches: &HashSet<String>) {
        let mut messages = self.messages.lock().unwrap();
        let mut bulks = self.bulk_batches.lock().unwrap();
        let before = messages.len();
        messages.retain(|message| {
            message.peer_id != peer_id
                || (keep_favorite
                    && (message.favorited
                        || message
                            .batch_id
                            .as_deref()
                            .map(|batch_id| keep_batches.contains(batch_id))
                            .unwrap_or(false)))
        });
        let bulk_removed = bulks.len();
        bulks.retain(|batch_id, batch| {
            if batch.peer_id != peer_id {
                return true;
            }
            if !keep_favorite {
                return false;
            }
            if keep_batches.contains(batch_id) {
                return true;
            }
            batch.entries.values().any(|entry| entry.favorited)
        });
        if messages.len() != before || bulks.len() != bulk_removed {
            *self.id_index.lock().unwrap() = build_id_index(&messages);
            *self.batch_index.lock().unwrap() = build_batch_index(&messages);
            self.mark_dirty_peer(peer_id);
        }
    }
}

fn find_bulk_entry(
    bulks: &HashMap<String, BulkBatch>,
    id: &str,
) -> Option<(String, BulkEntry)> {
    for (batch_id, batch) in bulks {
        if let Some(entry) = batch.entries.get(id) {
            return Some((batch_id.clone(), entry.clone()));
        }
    }
    None
}
