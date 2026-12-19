use std::collections::{HashMap, HashSet};
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use crate::core::model::ChatMessage;

use super::batch::{build_batch_index, index_add, index_update, BatchStat};
use super::bulk::{BulkBatch, BulkEntry};
use super::storage::build_id_index;
use super::{is_bulk_candidate, sync_preview_message, History, TransferClock, FLUSH_HUGE_HISTORY_THRESHOLD};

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

    pub(super) fn upsert_many_inner(&self, items: Vec<ChatMessage>, owned: bool) -> Vec<ChatMessage> {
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
    pub(super) fn assign_seq(&self, stored: &mut ChatMessage) {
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
    pub(super) fn apply_transfer_clock(&self, message: &mut ChatMessage) {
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
}
