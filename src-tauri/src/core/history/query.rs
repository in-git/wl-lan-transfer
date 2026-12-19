use std::collections::{BTreeMap, HashSet};

use crate::core::model::{BatchSummary, ChatMessage, HistoryPage};

use super::History;

/// 宫格消息的批次键：同一批次的文件消息在前端合并为一张宫格，分页时按一条消息计
fn grid_batch_id(message: &ChatMessage) -> Option<&str> {
    if message.kind != "file" || message.status == "confirm" {
        return None;
    }
    message
        .batch_id
        .as_deref()
        .filter(|batch_id| !batch_id.is_empty())
}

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
    /// 同一批次的文件消息视为一条宫格消息，不占用多条分页额度，也不会被拆到相邻两页。
    /// 消息在内存中始终按 (seq, ts) 有序，从游标位置倒序收集 limit+1 条即停，不做全量过滤与排序
    pub fn page(&self, peer_id: &str, before_id: Option<&str>, limit: usize) -> HistoryPage {
        let messages = self.messages.lock().unwrap();
        let (cursor, cursor_batch) = match before_id {
            Some(id) => match self.find_position_locked(&messages, id) {
                // 游标失效或不属于本会话时返回空页并停止分页，避免重复回传最新一页
                Some(position)
                    if messages
                        .get(position)
                        .map(|message| message.peer_id == peer_id)
                        .unwrap_or(false) =>
                {
                    let batch = messages
                        .get(position)
                        .and_then(grid_batch_id)
                        .map(str::to_string);
                    (position, batch)
                }
                _ => {
                    return HistoryPage {
                        messages: Vec::new(),
                        batches: Vec::new(),
                        has_more: false,
                    }
                }
            },
            None => (messages.len(), None),
        };
        let mut page_messages: Vec<ChatMessage> = Vec::new();
        let mut has_more = false;
        let mut counted_items = 0usize;
        let mut counted_batches: HashSet<String> = HashSet::new();
        if limit > 0 {
            for message in messages[..cursor].iter().rev() {
                if message.peer_id != peer_id {
                    continue;
                }
                let batch_id = grid_batch_id(message);
                // 游标落在宫格内时整张宫格都属于游标本身，不能又把较早的文件当成下一页
                if let (Some(batch_id), Some(skip)) = (batch_id, cursor_batch.as_deref()) {
                    if batch_id == skip {
                        continue;
                    }
                }
                match batch_id {
                    Some(batch_id) => {
                        if counted_batches.contains(batch_id) {
                            page_messages.push(message.clone());
                            continue;
                        }
                        if counted_items >= limit {
                            has_more = true;
                            break;
                        }
                        counted_items += 1;
                        counted_batches.insert(batch_id.to_string());
                        page_messages.push(message.clone());
                    }
                    None => {
                        if counted_items >= limit {
                            has_more = true;
                            break;
                        }
                        counted_items += 1;
                        page_messages.push(message.clone());
                    }
                }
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

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::path::PathBuf;
    use std::sync::atomic::AtomicBool;
    use std::sync::{Arc, Mutex};

    use super::*;
    use crate::core::history::storage::build_id_index;

    fn message(id: &str, seq: i64, kind: &str, batch_id: Option<&str>) -> ChatMessage {
        ChatMessage {
            id: id.to_string(),
            peer_id: "peer".to_string(),
            peer_name: "peer".to_string(),
            direction: "out".to_string(),
            kind: kind.to_string(),
            text: (kind == "text").then(|| id.to_string()),
            file_name: (kind == "file").then(|| format!("{id}.txt")),
            file_size: (kind == "file").then_some(1),
            file_path: None,
            status: "done".to_string(),
            ts: seq,
            seq,
            sender_ts: seq,
            error_message: None,
            favorited: false,
            rich: false,
            transferred: 0,
            duration_ms: 0,
            batch_id: batch_id.map(str::to_string),
            batch_name: None,
            batch_total: batch_id.map(|_| 3),
            rel_path: None,
            pause_reason: None,
            retry_count: 0,
        }
    }

    fn history_with(messages: Vec<ChatMessage>) -> History {
        let id_index = build_id_index(&messages);
        History {
            root: PathBuf::new(),
            messages: Arc::new(Mutex::new(messages)),
            id_index: Mutex::new(id_index),
            batch_index: Mutex::new(HashMap::new()),
            bulk_batches: Arc::new(Mutex::new(HashMap::new())),
            dirty_peer_at: Mutex::new(HashMap::new()),
            next_seq: std::sync::atomic::AtomicI64::new(100),
            clocks: Mutex::new(HashMap::new()),
            retrying_batches: Mutex::new(HashMap::new()),
            dirty: Arc::new(AtomicBool::new(false)),
            dirty_peers: Arc::new(Mutex::new(HashSet::new())),
            stopped: Arc::new(AtomicBool::new(false)),
        }
    }

    fn ids(page: HistoryPage) -> Vec<String> {
        page.messages.into_iter().map(|message| message.id).collect()
    }

    #[test]
    fn page_counts_batch_as_single_item() {
        let history = history_with(vec![
            message("t1", 1, "text", None),
            message("b1", 2, "file", Some("batch")),
            message("b2", 3, "file", Some("batch")),
            message("b3", 4, "file", Some("batch")),
            message("t2", 5, "text", None),
        ]);
        let page = history.page("peer", None, 2);
        assert_eq!(ids(page.clone()), vec!["b1", "b2", "b3", "t2"]);
        assert!(page.has_more);
        assert_eq!(page.batches.len(), 1);
        assert_eq!(page.batches[0].total, 3);

        let older = history.page("peer", Some("b1"), 2);
        assert_eq!(ids(older.clone()), vec!["t1"]);
        assert!(!older.has_more);
    }

    #[test]
    fn page_does_not_split_batch_at_limit() {
        let history = history_with(vec![
            message("t1", 1, "text", None),
            message("b1", 2, "file", Some("batch")),
            message("b2", 3, "file", Some("batch")),
            message("b3", 4, "file", Some("batch")),
        ]);
        let page = history.page("peer", None, 1);
        assert_eq!(ids(page.clone()), vec!["b1", "b2", "b3"]);
        assert!(page.has_more);
    }

    #[test]
    fn page_cursor_inside_batch_skips_whole_batch() {
        let history = history_with(vec![
            message("t1", 1, "text", None),
            message("b1", 2, "file", Some("batch")),
            message("b2", 3, "file", Some("batch")),
            message("b3", 4, "file", Some("batch")),
        ]);
        let page = history.page("peer", Some("b2"), 5);
        assert_eq!(ids(page.clone()), vec!["t1"]);
        assert!(!page.has_more);
    }
}
