use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use crate::common::util;
use crate::core::history::History;
use crate::core::model::{BatchFavorite, BatchFavoriteFile, ChatMessage};

/// 收藏卡片首屏只展示这么多文件，剩余数量由总数汇总块兜底
const PREVIEW_LIMIT: usize = 9;

/// 批次收藏，持久化到 app_data/batch_favorites.json
pub struct BatchFavorites {
    path: PathBuf,
    items: Mutex<Vec<BatchFavorite>>,
    /// 旧数据（逐条收藏）只迁移一次
    migrated: AtomicBool,
}

impl BatchFavorites {
    pub fn load(path: PathBuf) -> Self {
        let mut items: Vec<BatchFavorite> = std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Vec<BatchFavorite>>(&raw).ok())
            .unwrap_or_default();
        items.sort_by_key(|item| std::cmp::Reverse(item.favorited_at));
        Self {
            path,
            items: Mutex::new(items),
            migrated: AtomicBool::new(false),
        }
    }

    /// 全部批次收藏，按收藏时间倒序
    pub fn all(&self) -> Vec<BatchFavorite> {
        let mut items = self.items.lock().unwrap().clone();
        items.sort_by_key(|item| std::cmp::Reverse(item.favorited_at));
        items
    }

    /// 已收藏的批次 id 列表，聊天页只靠它判断宫格星标状态
    pub fn ids(&self) -> Vec<String> {
        self.items
            .lock()
            .unwrap()
            .iter()
            .map(|item| item.batch_id.clone())
            .collect()
    }

    /// 已收藏的批次 id 集合，清空记录时用于保留对应消息
    pub fn batch_ids(&self) -> HashSet<String> {
        self.items
            .lock()
            .unwrap()
            .iter()
            .map(|item| item.batch_id.clone())
            .collect()
    }

    pub fn is_favorited(&self, batch_id: &str) -> bool {
        self.items
            .lock()
            .unwrap()
            .iter()
            .any(|item| item.batch_id == batch_id)
    }

    /// 删除某台设备的全部批次收藏：连带删除会话时使用
    pub fn remove_peer(&self, peer_id: &str) {
        let mut items = self.items.lock().unwrap();
        let before = items.len();
        items.retain(|item| item.peer_id != peer_id);
        if items.len() != before {
            self.save(&items);
        }
    }

    /// 批量删除批次收藏：收藏页一键清空时只写一次文件
    pub fn remove_many(&self, batch_ids: &[String]) {
        if batch_ids.is_empty() {
            return;
        }
        let wanted: HashSet<&str> = batch_ids.iter().map(String::as_str).collect();
        let mut items = self.items.lock().unwrap();
        let before = items.len();
        items.retain(|item| !wanted.contains(item.batch_id.as_str()));
        if items.len() != before {
            self.save(&items);
        }
    }

    /// 收藏 / 取消收藏整批文件；收藏时从历史构建一条快照记录
    pub fn set(&self, history: &History, batch_id: &str, favorited: bool) -> Option<BatchFavorite> {
        if batch_id.trim().is_empty() {
            return None;
        }
        let mut items = self.items.lock().unwrap();
        if !favorited {
            items.retain(|item| item.batch_id != batch_id);
            self.save(&items);
            return None;
        }
        let record = build_record(batch_id, batch_messages(history, batch_id))?;
        match items.iter_mut().find(|item| item.batch_id == batch_id) {
            Some(slot) => *slot = record.clone(),
            None => items.push(record.clone()),
        }
        items.sort_by_key(|item| std::cmp::Reverse(item.favorited_at));
        self.save(&items);
        Some(record)
    }

    /// 打开收藏页时把历史里的最新进度与路径合并回快照，返回最新列表
    pub fn refresh(&self, history: &History) -> Vec<BatchFavorite> {
        let mut items = self.items.lock().unwrap();
        if items.is_empty() {
            return Vec::new();
        }
        let mut grouped: HashMap<String, Vec<ChatMessage>> = HashMap::new();
        for message in history.all() {
            if message.kind != "file" || message.status == "confirm" {
                continue;
            }
            if let Some(batch_id) = message.batch_id.clone() {
                grouped.entry(batch_id).or_default().push(message);
            }
        }
        let mut changed = false;
        for item in items.iter_mut() {
            let Some(files) = grouped.get(&item.batch_id) else {
                continue;
            };
            let Some(mut fresh) = build_record(&item.batch_id, files.clone()) else {
                continue;
            };
            // 收藏时间保持首次收藏的时刻
            fresh.favorited_at = item.favorited_at;
            if serde_json::to_string(&fresh).ok() != serde_json::to_string(&*item).ok() {
                *item = fresh;
                changed = true;
            }
        }
        if changed {
            self.save(&items);
        }
        let mut list = items.clone();
        list.sort_by_key(|item| std::cmp::Reverse(item.favorited_at));
        list
    }

    /// 旧版本逐条收藏的整批文件升级为批次收藏，并清掉逐条标记避免重复展示
    pub fn migrate(&self, history: &History) {
        if self.migrated.swap(true, Ordering::SeqCst) {
            return;
        }
        let mut grouped: HashMap<String, Vec<ChatMessage>> = HashMap::new();
        for message in history.all() {
            if message.kind != "file" || message.status == "confirm" {
                continue;
            }
            let Some(batch_id) = message.batch_id.clone().filter(|id| !id.is_empty()) else {
                continue;
            };
            grouped.entry(batch_id).or_default().push(message);
        }
        let mut cleared: Vec<String> = Vec::new();
        let mut created: Vec<BatchFavorite> = Vec::new();
        {
            let mut items = self.items.lock().unwrap();
            let existing: HashSet<String> =
                items.iter().map(|item| item.batch_id.clone()).collect();
            for (batch_id, files) in grouped {
                // 只有整批都被收藏过的旧数据才升级，部分收藏保持原样
                if !files.iter().all(|file| file.favorited) {
                    continue;
                }
                if !existing.contains(&batch_id) {
                    if let Some(record) = build_record(&batch_id, files.clone()) {
                        created.push(record);
                    }
                }
                cleared.extend(files.iter().map(|file| file.id.clone()));
            }
            if !created.is_empty() {
                items.extend(created);
                items.sort_by_key(|item| std::cmp::Reverse(item.favorited_at));
                self.save(&items);
            }
        }
        if !cleared.is_empty() {
            history.set_favorited_many(&cleared, false);
        }
    }

    fn save(&self, items: &[BatchFavorite]) {
        let Ok(raw) = serde_json::to_string(items) else {
            return;
        };
        let tmp = self.path.with_extension("json.tmp");
        if std::fs::write(&tmp, raw).is_ok() {
            let _ = std::fs::rename(&tmp, &self.path);
        }
    }
}

fn batch_messages(history: &History, batch_id: &str) -> Vec<ChatMessage> {
    history
        .all()
        .into_iter()
        .filter(|message| {
            message.kind == "file"
                && message.status != "confirm"
                && message.batch_id.as_deref() == Some(batch_id)
        })
        .collect()
}

fn build_record(batch_id: &str, mut files: Vec<ChatMessage>) -> Option<BatchFavorite> {
    files.sort_by_key(|file| (file.seq, file.ts));
    let first = files.first()?;
    let announced = files
        .iter()
        .filter_map(|file| file.batch_total)
        .max()
        .unwrap_or(0);
    let total = (files.len() as u32).max(announced);
    let total_bytes = files
        .iter()
        .map(|file| file.file_size.unwrap_or(0))
        .sum::<u64>();
    let batch_name = files
        .iter()
        .find_map(|file| file.batch_name.clone().filter(|name| !name.trim().is_empty()));
    let preview_files = files
        .iter()
        .take(PREVIEW_LIMIT)
        .map(|file| BatchFavoriteFile {
            id: file.id.clone(),
            file_name: file.file_name.clone(),
            file_size: file.file_size,
            file_path: file.file_path.clone(),
            status: file.status.clone(),
            ts: file.ts,
            seq: file.seq,
        })
        .collect();
    Some(BatchFavorite {
        id: batch_id.to_string(),
        batch_id: batch_id.to_string(),
        peer_id: first.peer_id.clone(),
        peer_name: first.peer_name.clone(),
        direction: first.direction.clone(),
        batch_name,
        total,
        total_bytes,
        ts: first.ts,
        sender_ts: first.sender_ts,
        favorited_at: util::now_ms(),
        preview_files,
    })
}
