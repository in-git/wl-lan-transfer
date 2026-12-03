use std::path::PathBuf;
use std::sync::Mutex;

use crate::model::ChatMessage;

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

    pub fn remove(&self, id: &str) {
        let mut messages = self.messages.lock().unwrap();
        let before = messages.len();
        messages.retain(|message| message.id != id);
        if messages.len() != before {
            self.save(&messages);
        }
    }

    /// 清空指定设备的全部聊天记录
    pub fn clear_peer(&self, peer_id: &str) {
        let mut messages = self.messages.lock().unwrap();
        let before = messages.len();
        messages.retain(|message| message.peer_id != peer_id);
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
