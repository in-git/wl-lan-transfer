use std::collections::{BTreeMap, HashSet};

use crate::core::model::{BatchSummary, ChatMessage, HistoryPage};

use super::History;

impl History {
    pub fn all(&self) -> Vec<ChatMessage> {
        self.messages.lock().unwrap().clone()
    }

    /// 只读遍历全部消息，避免为统计摘要克隆整份历史
    pub fn with_all<R>(&self, f: impl FnOnce(&[ChatMessage]) -> R) -> R {
        let messages = self.messages.lock().unwrap();
        f(&messages)
    }

    /// 按 id 集合读取消息：只克隆命中项，避免整份历史克隆
    pub fn by_ids(&self, ids: &[String]) -> Vec<ChatMessage> {
        if ids.is_empty() {
            return Vec::new();
        }
        let wanted: HashSet<&str> = ids.iter().map(String::as_str).collect();
        let mut found: Vec<ChatMessage> = self
            .messages
            .lock()
            .unwrap()
            .iter()
            .filter(|message| wanted.contains(message.id.as_str()))
            .cloned()
            .collect();
        let found_ids: HashSet<String> = found.iter().map(|message| message.id.clone()).collect();
        let remaining: Vec<&str> = wanted
            .iter()
            .filter(|id| !found_ids.contains(**id))
            .copied()
            .collect();
        if !remaining.is_empty() {
            let bulks = self.bulk_batches.lock().unwrap();
            for batch in bulks.values() {
                for id in &remaining {
                    if let Some(entry) = batch.entries.get(*id) {
                        found.push(batch.entry_message(entry));
                    }
                }
            }
        }
        found
    }

    /// 每个设备仅返回最新一条，用于会话列表预览，避免一次性加载全部记录
    pub fn summaries(&self) -> Vec<ChatMessage> {
        let messages = self.messages.lock().unwrap();
        let mut latest: BTreeMap<String, ChatMessage> = BTreeMap::new();
        for message in messages.iter() {
            match latest.get_mut(&message.peer_id) {
                Some(current) if current.seq <= message.seq => *current = message.clone(),
                Some(_) => {}
                None => {
                    latest.insert(message.peer_id.clone(), message.clone());
                }
            }
        }
        latest.into_values().collect()
    }

    /// 按游标分页读取单个会话的记录：before_id 之前的 limit 条，结果按本机写入顺序升序。
    /// 消息在内存中始终按 (seq, ts) 有序，从游标位置倒序收集 limit+1 条即停，不做全量过滤与排序
    pub fn page(&self, peer_id: &str, before_id: Option<&str>, limit: usize) -> HistoryPage {
        let messages = self.messages.lock().unwrap();
        let cursor = match before_id {
            Some(id) => match self.find_position_locked(&messages, id) {
                // 游标失效或不属于本会话时返回空页并停止分页，避免重复回传最新一页
                Some(position)
                    if messages
                        .get(position)
                        .map(|message| message.peer_id == peer_id)
                        .unwrap_or(false) =>
                {
                    position
                }
                _ => {
                    return HistoryPage {
                        messages: Vec::new(),
                        batches: Vec::new(),
                        has_more: false,
                    }
                }
            },
            None => messages.len(),
        };
        let mut page_messages: Vec<ChatMessage> = Vec::new();
        let mut has_more = false;
        if limit > 0 {
            for message in messages[..cursor].iter().rev() {
                if message.peer_id != peer_id {
                    continue;
                }
                if page_messages.len() >= limit {
                    has_more = true;
                    break;
                }
                page_messages.push(message.clone());
            }
        }
        page_messages.reverse();

        // 本页出现的文件批次只带摘要与预览，完整文件由批次分页接口按需拉取
        let mut batch_ids: Vec<String> = Vec::new();
        for message in &page_messages {
            if let Some(batch_id) = &message.batch_id {
                if !batch_ids.contains(batch_id) {
                    batch_ids.push(batch_id.clone());
                }
            }
        }
        let batches: Vec<BatchSummary> = batch_ids
            .into_iter()
            .filter_map(|batch_id| self.summary_for_batch_locked(&messages, &batch_id))
            .collect();

        HistoryPage {
            messages: page_messages,
            batches,
            has_more,
        }
    }
    /// 指定设备待自动发送的文本消息，按写入顺序升序
    pub fn pending_texts(&self, peer_id: &str) -> Vec<ChatMessage> {
        let messages = self.messages.lock().unwrap();
        let mut list: Vec<ChatMessage> = messages
            .iter()
            .filter(|message| {
                message.peer_id == peer_id
                    && message.direction == "out"
                    && message.kind == "text"
                    && message.status == "pending"
            })
            .cloned()
            .collect();
        list.sort_by_key(|message| (message.seq, message.ts));
        list
    }

    /// 指定设备待自动上传的离线排队文件，按写入顺序升序
    pub fn pending_files(&self, peer_id: &str) -> Vec<ChatMessage> {
        let messages = self.messages.lock().unwrap();
        let mut seen: HashSet<String> = HashSet::new();
        let mut list: Vec<ChatMessage> = messages
            .iter()
            .filter(|message| {
                message.peer_id == peer_id
                    && message.direction == "out"
                    && message.kind == "file"
                    && message.status == "pending"
            })
            .cloned()
            .collect();
        for message in &list {
            seen.insert(message.id.clone());
        }
        let bulks = self.bulk_batches.lock().unwrap();
        for batch in bulks.values() {
            if batch.peer_id != peer_id || batch.direction != "out" {
                continue;
            }
            for entry in batch.entries.values() {
                if entry.status == "pending" && !seen.contains(&entry.id) {
                    list.push(batch.entry_message(entry));
                }
            }
        }
        list.sort_by_key(|message| (message.seq, message.ts));
        list
    }

    /// 指定设备尚未结束的发送文件（含 bulk 明细），用于掉线时整批暂停
    pub fn outgoing_active_files(&self, peer_id: &str) -> Vec<ChatMessage> {
        let mut list: Vec<ChatMessage> = self
            .messages
            .lock()
            .unwrap()
            .iter()
            .filter(|message| {
                message.peer_id == peer_id
                    && message.direction == "out"
                    && message.kind == "file"
                    && matches!(message.status.as_str(), "sending" | "pending")
            })
            .cloned()
            .collect();
        let mut seen: HashSet<String> = list.iter().map(|message| message.id.clone()).collect();
        let bulks = self.bulk_batches.lock().unwrap();
        for batch in bulks.values() {
            if batch.peer_id != peer_id || batch.direction != "out" {
                continue;
            }
            for entry in batch.entries.values() {
                if !matches!(entry.status.as_str(), "sending" | "pending") {
                    continue;
                }
                if seen.insert(entry.id.clone()) {
                    list.push(batch.entry_message(entry));
                }
            }
        }
        list.sort_by_key(|message| (message.seq, message.ts));
        list
    }

    /// 设备是否有待补发的消息（文本或离线排队的文件）
    pub fn has_pending(&self, peer_id: &str) -> bool {
        if self.messages.lock().unwrap().iter().any(|message| {
            message.peer_id == peer_id
                && message.direction == "out"
                && message.status == "pending"
        }) {
            return true;
        }
        let bulks = self.bulk_batches.lock().unwrap();
        bulks.values().any(|batch| {
            batch.peer_id == peer_id
                && batch.direction == "out"
                && batch
                    .entries
                    .values()
                    .any(|entry| entry.status == "pending")
        })
    }

    /// 按 id 取单条消息的轻量快照
    pub fn get(&self, id: &str) -> Option<ChatMessage> {
        {
            let messages = self.messages.lock().unwrap();
            if let Some(position) = self.find_position_locked(&messages, id) {
                return messages.get(position).cloned();
            }
        }
        let bulks = self.bulk_batches.lock().unwrap();
        for batch in bulks.values() {
            if let Some(entry) = batch.entries.get(id) {
                return Some(batch.entry_message(entry));
            }
        }
        None
    }

    /// 设备是否有因断线自动暂停的发送文件
    /// 注：上线自动续传已改为手动，保留供将来手动整批续传入口复用
    #[allow(dead_code)]
    pub fn has_network_paused(&self, peer_id: &str) -> bool {
        self.messages.lock().unwrap().iter().any(|message| {
            message.peer_id == peer_id
                && message.direction == "out"
                && message.status == "paused"
                && message.pause_reason.as_deref() == Some("network")
        })
    }

    /// 指定设备因断线暂停的发送文件，按写入顺序升序
    /// 注：上线自动续传已改为手动，保留供将来手动整批续传入口复用
    #[allow(dead_code)]
    pub fn network_paused_files(&self, peer_id: &str) -> Vec<ChatMessage> {
        let messages = self.messages.lock().unwrap();
        let mut list: Vec<ChatMessage> = messages
            .iter()
            .filter(|message| {
                message.peer_id == peer_id
                    && message.direction == "out"
                    && message.kind == "file"
                    && message.status == "paused"
                    && message.pause_reason.as_deref() == Some("network")
            })
            .cloned()
            .collect();
        list.sort_by_key(|message| (message.seq, message.ts));
        list
    }

    /// 从历史记录中取该设备最近使用的昵称，离线发消息时用于展示
    pub fn peer_name(&self, peer_id: &str) -> Option<String> {
        if let Some(name) = self
            .messages
            .lock()
            .unwrap()
            .iter()
            .rev()
            .find(|message| message.peer_id == peer_id)
            .map(|message| message.peer_name.clone())
        {
            return Some(name);
        }
        let bulks = self.bulk_batches.lock().unwrap();
        bulks
            .values()
            .filter(|batch| batch.peer_id == peer_id)
            .max_by_key(|batch| batch.seq)
            .map(|batch| batch.peer_name.clone())
    }

    /// 全部已收藏的消息（文本与文件），按本机写入顺序倒序
    pub fn favorite_messages(&self) -> Vec<ChatMessage> {
        let mut messages: Vec<ChatMessage> = self
            .messages
            .lock()
            .unwrap()
            .iter()
            .filter(|message| message.favorited)
            .cloned()
            .collect();
        messages.sort_by_key(|message| std::cmp::Reverse((message.seq, message.ts)));
        messages
    }
}
