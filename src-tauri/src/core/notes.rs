use std::path::PathBuf;
use std::sync::Mutex;

use crate::core::model::Note;
use crate::common::util;

/// 收藏便签，持久化到 app_data/notes.json
pub struct Notes {
    path: PathBuf,
    notes: Mutex<Vec<Note>>,
}

impl Notes {
    pub fn load(path: PathBuf) -> Self {
        let mut notes: Vec<Note> = std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Vec<Note>>(&raw).ok())
            .unwrap_or_default();
        notes.sort_by_key(|note| (note.sort_index, note.created_at));
        let mut needs_save = false;
        for (index, note) in notes.iter_mut().enumerate() {
            if note.sort_index != index as i64 {
                note.sort_index = index as i64;
                needs_save = true;
            }
            if note.created_at == 0 {
                note.created_at = util::now_ms();
                needs_save = true;
            }
        }
        let store = Self {
            path,
            notes: Mutex::new(notes),
        };
        if needs_save {
            let notes = store.notes.lock().unwrap();
            store.save(&notes);
        }
        store
    }

    /// 按 sortIndex 升序返回全部便签
    pub fn all(&self) -> Vec<Note> {
        let mut notes = self.notes.lock().unwrap().clone();
        notes.sort_by_key(|note| (note.sort_index, note.created_at));
        notes
    }

    /// 便签数量，供启动摘要计数，避免克隆整个列表
    pub fn len(&self) -> usize {
        self.notes.lock().unwrap().len()
    }

    /// 新增便签；来源为消息时按 sourceMessageId 去重，避免重复迁移
    pub fn create(
        &self,
        title: String,
        content: String,
        color: String,
        source: String,
        source_message_id: Option<String>,
        source_name: String,
    ) -> Option<Note> {
        let mut notes = self.notes.lock().unwrap();
        if let Some(message_id) = source_message_id.as_deref() {
            if let Some(existing) = notes
                .iter()
                .find(|note| note.source_message_id.as_deref() == Some(message_id))
            {
                return Some(existing.clone());
            }
        }
        let sort_index = notes
            .iter()
            .map(|note| note.sort_index)
            .max()
            .map(|max| max + 1)
            .unwrap_or(0);
        let note = Note {
            id: uuid::Uuid::new_v4().to_string(),
            title,
            original_content: content.clone(),
            content,
            color,
            sort_index,
            source,
            source_name,
            source_message_id,
            created_at: util::now_ms(),
        };
        notes.push(note.clone());
        self.save(&notes);
        Some(note)
    }

    pub fn delete(&self, id: &str) -> Option<Note> {
        let mut notes = self.notes.lock().unwrap();
        let index = notes.iter().position(|note| note.id == id)?;
        let removed = notes.remove(index);
        self.save(&notes);
        Some(removed)
    }

    /// 删除由指定消息生成的便签（取消收藏时同步）
    pub fn delete_by_message(&self, message_id: &str) -> Option<Note> {
        let mut notes = self.notes.lock().unwrap();
        let index = notes
            .iter()
            .position(|note| note.source_message_id.as_deref() == Some(message_id))?;
        let removed = notes.remove(index);
        self.save(&notes);
        Some(removed)
    }

    pub fn set_color(&self, id: &str, color: String) -> Option<Note> {
        let mut notes = self.notes.lock().unwrap();
        let note = notes.iter_mut().find(|note| note.id == id)?;
        note.color = color;
        let updated = note.clone();
        self.save(&notes);
        Some(updated)
    }

    /// 更新便签标题、正文与颜色
    pub fn update(
        &self,
        id: &str,
        title: String,
        content: String,
        color: Option<String>,
    ) -> Option<Note> {
        let mut notes = self.notes.lock().unwrap();
        let note = notes.iter_mut().find(|note| note.id == id)?;
        note.title = title;
        note.content = content;
        if let Some(color) = color {
            note.color = color;
        }
        let updated = note.clone();
        self.save(&notes);
        Some(updated)
    }

    /// 按给定 id 顺序重排，未列出的便签保持原有相对顺序追加到尾部
    pub fn reorder(&self, ids: Vec<String>) {
        let mut notes = self.notes.lock().unwrap();
        notes.sort_by_key(|note| (note.sort_index, note.created_at));
        let mut ordered: Vec<Note> = Vec::with_capacity(notes.len());
        for id in &ids {
            if let Some(index) = notes.iter().position(|note| &note.id == id) {
                ordered.push(notes.remove(index));
            }
        }
        let mut rest = std::mem::take(&mut *notes);
        ordered.append(&mut rest);
        for (index, note) in ordered.iter_mut().enumerate() {
            note.sort_index = index as i64;
        }
        self.save(&ordered);
        *notes = ordered;
    }

    fn save(&self, notes: &[Note]) {
        let Ok(raw) = serde_json::to_string(notes) else {
            return;
        };
        let tmp = self.path.with_extension("json.tmp");
        if std::fs::write(&tmp, raw).is_ok() {
            let _ = std::fs::rename(&tmp, &self.path);
        }
    }
}
