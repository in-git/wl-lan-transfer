use std::collections::HashSet;

use crate::core::model::ChatMessage;

use super::batch::{build_batch_index, BatchStat};
use super::bulk::BulkEntry;
use super::storage::build_id_index;
use super::{is_bulk_candidate, History};

impl History {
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
        let anchor_id = super::bulk::anchor_id(batch_id);
        let before = messages.len();
        messages.retain(|message| message.id != anchor_id && !preview_ids.contains(&message.id));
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
        let mut anchor_removed = false;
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
                let anchor_id = super::bulk::anchor_id(&batch_id);
                keep.retain(|message| message.id != anchor_id);
                bulks.remove(&batch_id);
                anchor_removed = true;
            }
        }
        if first_removed.is_some() || !new_preview_messages.is_empty() || anchor_removed {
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
