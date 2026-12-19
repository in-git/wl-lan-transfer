use std::collections::{HashMap, HashSet};

use crate::core::model::ChatMessage;

use super::bulk::{BulkBatch, BulkEntry};
use super::sync_preview_message;
use super::{is_bulk_candidate, History};

impl History {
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
