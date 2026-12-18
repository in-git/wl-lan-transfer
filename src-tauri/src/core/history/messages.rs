use std::collections::HashSet;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use crate::core::model::ChatMessage;

use super::batch::{build_batch_index, index_add, index_update, BatchStat};
use super::storage::build_id_index;
use super::{History, TransferClock, FLUSH_HUGE_HISTORY_THRESHOLD};

impl History {
    /// 同 id 的消息会被覆盖（用于更新传输状态），序号只在首次写入时分配。
    /// 返回实际写入的消息副本（seq 已正确赋值）。
    pub fn upsert(&self, message: ChatMessage) -> ChatMessage {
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
        let mut batches = self.batch_index.lock().unwrap();
        // 只有新增消息才可能打乱顺序：纯状态更新不排序，避免整批暂停 / 继续时重排全部历史
        let mut appended = false;
        let mut unordered = false;
        let mut stored_list = Vec::with_capacity(items.len());
        for message in items {
            let mut stored = if owned { message } else { message.clone() };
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
            stored_list.push(stored);
        }
        if appended && unordered {
            messages.sort_by_key(|m| (m.seq, m.ts));
            *index = build_id_index(&messages);
            *batches = build_batch_index(&messages);
        }
        drop(batches);
        drop(index);
        self.mark_dirty_peers(stored_list.iter().map(|message| message.peer_id.clone()));
        stored_list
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

    /// 更新传输进度与状态（发送过程中节流写入）
    /// 已取消的文件是终态：在途分片的迟到进度回写不能把它覆盖回 sending，
    /// 否则刷新后卡片会以“传输中”复活，而取消标记已被 worker 清理，表现为取消不掉。
    /// 仅判断消息是否属于 bulk 批次，不克隆整条消息（进度上报高频调用）
    pub fn is_bulk_transfer(&self, id: &str) -> bool {
        let messages = self.messages.lock().unwrap();
        let Some(position) = self.find_position_locked(&messages, id) else {
            return false;
        };
        messages[position]
            .batch_total
            .map(|total| total as usize > crate::common::util::BULK_BATCH_THRESHOLD)
            .unwrap_or(false)
    }

    pub fn update_transfer(&self, id: &str, transferred: u64, status: &str) -> Option<ChatMessage> {
        let mut messages = self.messages.lock().unwrap();
        let large_history = messages.len() >= FLUSH_HUGE_HISTORY_THRESHOLD;
        let position = self.find_position_locked(&messages, id)?;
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
        let position = self.find_position_locked(&messages, id)?;
        let message = &mut messages[position];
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
        let position = self.find_position_locked(&messages, id)?;
        let message = &mut messages[position];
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
        let mut batches = self.batch_index.lock().unwrap();
        let mut changed = Vec::new();
        for message in messages.iter_mut() {
            if !wanted.contains(message.id.as_str()) || message.status == status {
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
            changed.push(stored);
        }
        drop(batches);
        if !changed.is_empty() {
            self.mark_dirty_peers(changed.iter().map(|message| message.peer_id.clone()));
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
        let mut changed = Vec::new();
        for message in messages.iter_mut() {
            if message.favorited == favorited || !wanted.contains(message.id.as_str()) {
                continue;
            }
            message.favorited = favorited;
            changed.push(message.clone());
        }
        if !changed.is_empty() {
            self.mark_dirty_peers(changed.iter().map(|message| message.peer_id.clone()));
        }
        changed
    }
    /// 把回收站中的消息放回历史记录：保留原序号，插入后整表按序号重排
    pub fn restore(&self, items: Vec<ChatMessage>) -> Vec<ChatMessage> {
        if items.is_empty() {
            return Vec::new();
        }
        let mut messages = self.messages.lock().unwrap();
        let restored: Vec<ChatMessage> = items
            .into_iter()
            .map(|message| self.upsert_locked(&mut messages, message))
            .collect();
        messages.sort_by_key(|message| (message.seq, message.ts));
        *self.id_index.lock().unwrap() = build_id_index(&messages);
        *self.batch_index.lock().unwrap() = build_batch_index(&messages);
        self.mark_dirty_peers(restored.iter().map(|message| message.peer_id.clone()));
        restored
    }

    pub fn remove(&self, id: &str) {
        let mut messages = self.messages.lock().unwrap();
        let Some(position) = self.find_position_locked(&messages, id) else {
            return;
        };
        let removed = messages[position].clone();
        let peer_id = removed.peer_id.clone();
        messages.remove(position);
        let mut index = self.id_index.lock().unwrap();
        index.remove(id);
        for (offset, message) in messages[position..].iter().enumerate() {
            if let Some(slot) = index.get_mut(message.id.as_str()) {
                *slot = position + offset;
            }
        }
        if let Some(batch_id) = removed.batch_id.as_deref() {
            let stat = BatchStat::from_message(&removed);
            let mut batches = self.batch_index.lock().unwrap();
            let mut touched = Vec::new();
            if let Some(entry) = batches.get_mut(batch_id) {
                entry.remove(id, &stat);
                entry.refill_preview(&messages, &index);
                if entry.is_empty() {
                    touched.push(batch_id.to_string());
                }
            }
            for empty in touched {
                batches.remove(&empty);
            }
        }
        drop(index);
        self.mark_dirty_peer(&peer_id);
    }

    /// 一次移除多条消息，避免批量删除时逐条加锁重写
    pub fn remove_many(&self, ids: &[String]) {
        if ids.is_empty() {
            return;
        }
        let removed: HashSet<&str> = ids.iter().map(String::as_str).collect();
        let mut messages = self.messages.lock().unwrap();
        let mut index = self.id_index.lock().unwrap();
        let before = messages.len();
        let mut first_removed: Option<usize> = None;
        let mut removed_peers: HashSet<String> = HashSet::new();
        let mut removed_batches: HashSet<String> = HashSet::new();
        let mut removed_items: Vec<(String, Option<String>, BatchStat)> = Vec::new();
        let mut keep: Vec<ChatMessage> = Vec::with_capacity(before);
        for message in messages.drain(..) {
            if removed.contains(message.id.as_str()) {
                if first_removed.is_none() {
                    first_removed = Some(keep.len());
                }
                removed_peers.insert(message.peer_id.clone());
                if let Some(batch_id) = message.batch_id.clone() {
                    removed_batches.insert(batch_id.clone());
                    removed_items.push((message.id.clone(), Some(batch_id), BatchStat::from_message(&message)));
                }
                index.remove(message.id.as_str());
            } else {
                keep.push(message);
            }
        }
        let Some(start) = first_removed else {
            *messages = keep;
            return;
        };
        for (position, message) in keep.iter().enumerate().skip(start) {
            if let Some(slot) = index.get_mut(message.id.as_str()) {
                *slot = position;
            }
        }
        *messages = keep;
        if !removed_batches.is_empty() {
            let mut batches = self.batch_index.lock().unwrap();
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
        drop(index);
        self.mark_dirty_peers(removed_peers);
    }

    /// 清空指定设备的聊天记录；keep_favorite 为 true 时保留已收藏的文件与收藏批次
    pub fn clear_peer(&self, peer_id: &str, keep_favorite: bool, keep_batches: &HashSet<String>) {
        let mut messages = self.messages.lock().unwrap();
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
        if messages.len() != before {
            *self.id_index.lock().unwrap() = build_id_index(&messages);
            *self.batch_index.lock().unwrap() = build_batch_index(&messages);
            self.mark_dirty_peer(peer_id);
        }
    }
}
