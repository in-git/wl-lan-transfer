use std::path::PathBuf;
use std::sync::Mutex;

use std::collections::BTreeMap;

use crate::model::{ChatMessage, HistoryPage};

/// 聊天记录，持久化到 app_data/history.json
pub struct History {
    path: PathBuf,
    messages: Mutex<Vec<ChatMessage>>,
}

impl History {
    pub fn load(path: PathBuf) -> Self {
        let messages = std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Vec<ChatMessage>>(&raw).ok())
            .unwrap_or_default();
        Self {
            path,
            messages: Mutex::new(messages),
        }
    }

    pub fn all(&self) -> Vec<ChatMessage> {
        self.messages.lock().unwrap().clone()
    }

    /// 每个设备仅返回最新一条，用于会话列表预览，避免一次性加载全部记录
    pub fn summaries(&self) -> Vec<ChatMessage> {
        let messages = self.messages.lock().unwrap();
        let mut latest: BTreeMap<String, ChatMessage> = BTreeMap::new();
        for message in messages.iter() {
            match latest.get_mut(&message.peer_id) {
                Some(current) if current.ts <= message.ts => *current = message.clone(),
                Some(_) => {}
                None => {
                    latest.insert(message.peer_id.clone(), message.clone());
                }
            }
        }
        latest.into_values().collect()
    }

    /// 按游标分页读取单个会话的记录：before_id 之前的 limit 条，结果按时间升序
    pub fn page(&self, peer_id: &str, before_id: Option<&str>, limit: usize) -> HistoryPage {
        let messages = self.messages.lock().unwrap();
        let mut list: Vec<ChatMessage> = messages
            .iter()
            .filter(|message| message.peer_id == peer_id)
            .cloned()
            .collect();
        list.sort_by_key(|message| message.ts);

        let end = match before_id {
            Some(id) => list
                .iter()
                .position(|message| message.id == id)
                .unwrap_or(list.len()),
            None => list.len(),
        };
        let start = end.saturating_sub(limit);
        HistoryPage {
            messages: list[start..end].to_vec(),
            has_more: start > 0,
        }
    }

    /// 同 id 的消息会被覆盖（用于更新传输状态）
    pub fn upsert(&self, message: ChatMessage) {
        let mut messages = self.messages.lock().unwrap();
        if let Some(existing) = messages.iter_mut().find(|m| m.id == message.id) {
            *existing = message;
        } else {
            messages.push(message);
        }
        messages.sort_by_key(|m| m.ts);
        self.save(&messages);
    }

    /// 设置消息的重要标记，只修改目标字段，避免整条覆盖丢失其他状态
    pub fn set_starred(&self, id: &str, starred: bool) -> bool {
        let mut messages = self.messages.lock().unwrap();
        let Some(message) = messages.iter_mut().find(|item| item.id == id) else {
            return false;
        };
        if message.starred == starred {
            return false;
        }
        message.starred = starred;
        self.save(&messages);
        true
    }

    /// 全部已标记的重要文件消息，按时间倒序
    pub fn starred_files(&self) -> Vec<ChatMessage> {
        let mut messages: Vec<ChatMessage> = self
            .messages
            .lock()
            .unwrap()
            .iter()
            .filter(|message| message.kind == "file" && message.starred)
            .cloned()
            .collect();
        messages.sort_by_key(|message| std::cmp::Reverse(message.ts));
        messages
    }

    pub fn remove(&self, id: &str) {
        let mut messages = self.messages.lock().unwrap();
        let before = messages.len();
        messages.retain(|message| message.id != id);
        if messages.len() != before {
            self.save(&messages);
        }
    }

    /// 清空指定设备的聊天记录，重要文件会被保留
    pub fn clear_peer(&self, peer_id: &str) {
        let mut messages = self.messages.lock().unwrap();
        let before = messages.len();
        messages.retain(|message| message.peer_id != peer_id || message.starred);
        if messages.len() != before {
            self.save(&messages);
        }
    }

    fn save(&self, messages: &[ChatMessage]) {
        let Ok(raw) = serde_json::to_string(messages) else {
            return;
        };
        let tmp = self.path.with_extension("json.tmp");
        if std::fs::write(&tmp, raw).is_ok() {
            let _ = std::fs::rename(&tmp, &self.path);
        }
    }
}
