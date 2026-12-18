use std::collections::HashMap;
use std::io::BufWriter;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

use crate::common::util;
use crate::core::history::{decode_message_values, encode_message_values};
use crate::core::model::{ChatMessage, TrashItem, TrashItemsPage, TrashItemSummary};

/// 回收站最多保留的条目数：超出后丢弃最早删除的记录，避免 trash.json 无限增长
const MAX_ITEMS: usize = 500;
/// 回收站总消息数上限：大批量删除时仅限制条目数仍会让 trash.json 膨胀到 GB 级
const MAX_MESSAGES: usize = 5_000;
/// 合并写盘延迟：连续删除时只落盘一次，避免每次删除都重写整份 trash.json
const FLUSH_INTERVAL_MS: u64 = 300;

/// 回收站：保存本机删除的消息，持久化到 app_data/trash.json
pub struct Trash {
    path: PathBuf,
    /// 最新的条目在最前，同一批删除保持原消息顺序
    items: Arc<Mutex<Vec<TrashItem>>>,
    dirty: Arc<AtomicBool>,
    /// 重置应用时置位：停掉后台合并写，删除数据文件期间不允许重建 trash.json
    stopped: Arc<AtomicBool>,
}

/// 把超限的旧条目裁掉；单个超大批次只保留最近的 MAX_MESSAGES 条
fn trim_items(items: &mut Vec<TrashItem>) -> bool {
    let mut total = 0usize;
    let mut keep = 0usize;
    let mut changed = false;
    for (index, item) in items.iter_mut().enumerate() {
        if total >= MAX_MESSAGES {
            break;
        }
        let remaining = MAX_MESSAGES - total;
        if item.messages.len() > remaining {
            item.messages.truncate(remaining);
            changed = true;
        }
        total += item.messages.len();
        keep = index + 1;
    }
    if keep < items.len() {
        items.truncate(keep);
        changed = true;
    }
    changed
}

impl Trash {
    pub fn load(path: PathBuf) -> Self {
        let mut items: Vec<TrashItem> = std::fs::read_to_string(&path)
            .ok()
            .map(|raw| parse_items(&raw))
            .unwrap_or_default();
        let mut needs_save = false;
        for item in items.iter_mut() {
            if item.deleted_at == 0 {
                item.deleted_at = item.messages.first().map(|message| message.ts).unwrap_or(0);
                needs_save = true;
            }
            if item.id.trim().is_empty() {
                item.id = uuid::Uuid::new_v4().to_string();
                needs_save = true;
            }
            // 兼容旧版本的单条 message 字段
            if item.normalize() {
                needs_save = true;
            }
        }
        let before = items.len();
        items.retain(|item| !item.messages.is_empty());
        if items.len() != before {
            needs_save = true;
        }
        // 历史数据里同一批次是逐条存的，读取时合并成一条批量记录
        let mut merged: Vec<TrashItem> = Vec::with_capacity(items.len());
        let mut batch_slot: HashMap<String, usize> = HashMap::new();
        for item in items {
            let batch_id = item
                .messages
                .first()
                .and_then(|message| message.batch_id.clone())
                .filter(|id| !id.is_empty());
            match batch_id {
                Some(batch_id) => match batch_slot.get(&batch_id) {
                    Some(&index) if merged[index].source == item.source => {
                        merged[index].messages.extend(item.messages);
                        needs_save = true;
                    }
                    Some(_) => merged.push(item),
                    None => {
                        batch_slot.insert(batch_id, merged.len());
                        merged.push(item);
                    }
                },
                None => merged.push(item),
            }
        }
        let mut items = merged;
        if items.len() > MAX_ITEMS {
            items.truncate(MAX_ITEMS);
            needs_save = true;
        }
        if trim_items(&mut items) {
            needs_save = true;
        }
        let store = Self {
            path,
            items: Arc::new(Mutex::new(items)),
            dirty: Arc::new(AtomicBool::new(false)),
            stopped: Arc::new(AtomicBool::new(false)),
        };
        if needs_save {
            store.persist_now();
        }
        store.spawn_flush_worker();
        store
    }

    fn mark_dirty(&self) {
        self.dirty.store(true, Ordering::SeqCst);
    }

    /// 后台合并写：连续删除时合并成一次写盘，避免每次删除都同步重写整份 trash.json
    fn spawn_flush_worker(&self) {
        let items = self.items.clone();
        let path = self.path.clone();
        let dirty = self.dirty.clone();
        let stopped = self.stopped.clone();
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_millis(FLUSH_INTERVAL_MS));
            if stopped.load(Ordering::SeqCst) {
                return;
            }
            if !dirty.swap(false, Ordering::SeqCst) {
                continue;
            }
            let guard = items.lock().unwrap();
            if !write_items(&path, &guard) {
                dirty.store(true, Ordering::SeqCst);
            }
        });
    }

    /// 立即落盘当前回收站内容（退出前或加载裁剪后使用）
    pub fn persist_now(&self) {
        self.dirty.store(false, Ordering::SeqCst);
        let guard = self.items.lock().unwrap();
        let _ = write_items(&self.path, &guard);
    }

    /// 重置应用前停写并锁住条目表：删除数据文件期间后台线程无法重建 trash.json
    pub fn lock_for_reset(&self) -> std::sync::MutexGuard<'_, Vec<TrashItem>> {
        self.stopped.store(true, Ordering::SeqCst);
        self.dirty.store(false, Ordering::SeqCst);
        self.items.lock().unwrap()
    }

    /// 把刚被删除的消息放进回收站；source 区分手动删除与清空聊天记录
    ///
    /// 同一批次的文件合成一条记录，回收站里只显示「一批文件」而不是逐个文件；
    /// 逐条删除同批次文件时，并入回收站里已有的同批次条目，并刷新删除时间。
    pub fn add(&self, messages: Vec<ChatMessage>, source: &str) {
        if messages.is_empty() {
            return;
        }
        let deleted_at = util::now_ms();
        let mut items = self.items.lock().unwrap();
        let mut group_index: HashMap<String, usize> = HashMap::new();
        let mut groups: Vec<Vec<ChatMessage>> = Vec::new();
        for message in messages {
            match message.batch_id.as_deref().filter(|id| !id.is_empty()) {
                Some(batch_id) => match group_index.get(batch_id) {
                    Some(&index) => groups[index].push(message),
                    None => {
                        group_index.insert(batch_id.to_string(), groups.len());
                        groups.push(vec![message]);
                    }
                },
                None => groups.push(vec![message]),
            }
        }
        let mut fresh: Vec<TrashItem> = Vec::new();
        for group in groups {
            // 已有同批次且同来源的条目：整批并入，移动到最前并刷新删除时间
            let existing = group[0]
                .batch_id
                .as_deref()
                .filter(|id| !id.is_empty())
                .and_then(|batch_id| {
                    let position = items.iter().position(|item| {
                        item.source == source
                            && item
                                .messages
                                .first()
                                .and_then(|message| message.batch_id.as_deref())
                                == Some(batch_id)
                    });
                    position.map(|index| items.remove(index))
                });
            match existing {
                Some(mut item) => {
                    item.messages.extend(group);
                    item.deleted_at = deleted_at;
                    fresh.push(item);
                }
                None => fresh.push(TrashItem {
                    id: uuid::Uuid::new_v4().to_string(),
                    messages: group,
                    deleted_at,
                    source: source.to_string(),
                    legacy_message: None,
                }),
            }
        }
        fresh.append(&mut items);
        if fresh.len() > MAX_ITEMS {
            fresh.truncate(MAX_ITEMS);
        }
        trim_items(&mut fresh);
        *items = fresh;
        drop(items);
        self.mark_dirty();
    }

    /// 分页读取列表摘要：只返回首条消息与总数/总大小，批量文件不整批克隆，避免列表页拉取全量消息。
    /// sort_by="size" 按条目内文件字节总和降序（稳定排序，同大小仍按删除先后）；其余按删除倒序。
    pub fn page(&self, offset: usize, limit: usize, sort_by: Option<&str>) -> TrashItemsPage {
        let items = self.items.lock().unwrap();
        let mut valid: Vec<&TrashItem> = items.iter().filter(|item| !item.messages.is_empty()).collect();
        if sort_by == Some("size") {
            valid.sort_by(|a, b| item_total_size(b).cmp(&item_total_size(a)));
        }
        let total = valid.len();
        let start = offset.min(total);
        let end = (offset.saturating_add(limit)).min(total);
        let page = if start < end {
            valid[start..end].iter().map(|item| summarize(item)).collect()
        } else {
            Vec::new()
        };
        TrashItemsPage {
            items: page,
            total,
            has_more: end < total,
        }
    }

    /// 收集回收站里已接收文件的路径：重置应用勾选删除文件时使用
    pub fn received_files(&self) -> Vec<PathBuf> {
        self.items
            .lock()
            .unwrap()
            .iter()
            .flat_map(|item| item.messages.iter())
            .filter_map(|message| {
                if message.direction == "in" && message.kind == "file" {
                    message.file_path.clone().map(PathBuf::from)
                } else {
                    None
                }
            })
            .collect()
    }

    /// 条目数量，供启动摘要计数，避免克隆整个列表
    pub fn len(&self) -> usize {
        self.items.lock().unwrap().len()
    }

    /// 取出并移除指定条目，返回其中的消息副本，供恢复使用
    pub fn take(&self, ids: &[String]) -> Vec<ChatMessage> {
        if ids.is_empty() {
            return Vec::new();
        }
        let mut items = self.items.lock().unwrap();
        let mut taken: Vec<ChatMessage> = Vec::new();
        let mut rest: Vec<TrashItem> = Vec::with_capacity(items.len());
        for item in items.drain(..) {
            if ids.contains(&item.id) {
                // 批量条目恢复时把整批消息一起写回
                taken.extend(item.messages);
            } else {
                rest.push(item);
            }
        }
        if taken.is_empty() {
            *items = rest;
            return taken;
        }
        *items = rest;
        drop(items);
        self.mark_dirty();
        taken
    }

    /// 彻底删除指定条目，返回删除的条目数与其中全部消息，供调用方连带清理磁盘文件
    pub fn remove_with_messages(&self, ids: &[String]) -> (usize, Vec<ChatMessage>) {
        if ids.is_empty() {
            return (0, Vec::new());
        }
        let mut items = self.items.lock().unwrap();
        let mut taken: Vec<ChatMessage> = Vec::new();
        let mut removed = 0usize;
        let mut rest: Vec<TrashItem> = Vec::with_capacity(items.len());
        for item in items.drain(..) {
            if ids.contains(&item.id) {
                removed += 1;
                taken.extend(item.messages);
            } else {
                rest.push(item);
            }
        }
        if removed == 0 {
            *items = rest;
            return (0, Vec::new());
        }
        *items = rest;
        drop(items);
        self.mark_dirty();
        (removed, taken)
    }

    /// 取出全部条目并清空回收站，返回条目列表，供调用方连带清理磁盘文件
    pub fn drain(&self) -> Vec<TrashItem> {
        let mut items = self.items.lock().unwrap();
        let drained = std::mem::take(&mut *items);
        drop(items);
        // 清空回收站时立即把空列表写盘，确保 trash.json 同步清空而不是等后台合并写
        self.dirty.store(false, Ordering::SeqCst);
        let _ = write_items(&self.path, &[]);
        drained
    }
}

/// 落盘用的回收站条目：messages 复用历史的批次合并格式（同批次只存一条批次记录）
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TrashItemFile<'a> {
    id: &'a str,
    messages: Vec<Value>,
    deleted_at: i64,
    source: &'a str,
}

/// 读取回收站条目：兼容逐条消息旧格式、批次合并新格式以及旧版单条 message 字段
fn parse_items(raw: &str) -> Vec<TrashItem> {
    let Ok(values) = serde_json::from_str::<Vec<Value>>(raw) else {
        return Vec::new();
    };
    let mut out = Vec::with_capacity(values.len());
    for value in values {
        let id = value
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let deleted_at = value
            .get("deletedAt")
            .and_then(Value::as_i64)
            .unwrap_or(0);
        let source = value
            .get("source")
            .and_then(Value::as_str)
            .map(str::to_string)
            .unwrap_or_else(|| "manual".to_string());
        let messages = value
            .get("messages")
            .and_then(Value::as_array)
            .cloned()
            .map(decode_message_values)
            .unwrap_or_default();
        let legacy_message = value
            .get("message")
            .filter(|item| !item.is_null())
            .and_then(|item| serde_json::from_value::<ChatMessage>(item.clone()).ok());
        out.push(TrashItem {
            id,
            messages,
            deleted_at,
            source,
            legacy_message,
        });
    }
    out
}

/// 流式写出回收站 JSON：避免先拼出 GB 级字符串再写盘
fn write_items(path: &PathBuf, items: &[TrashItem]) -> bool {
    let encoded: Vec<TrashItemFile<'_>> = items
        .iter()
        .map(|item| TrashItemFile {
            id: &item.id,
            messages: encode_message_values(&item.messages).unwrap_or_default(),
            deleted_at: item.deleted_at,
            source: &item.source,
        })
        .collect();
    let tmp = path.with_extension("json.tmp");
    let Ok(file) = std::fs::File::create(&tmp) else {
        return false;
    };
    let mut writer = BufWriter::new(file);
    if serde_json::to_writer(&mut writer, &encoded).is_err() {
        let _ = std::fs::remove_file(&tmp);
        return false;
    }
    if std::io::Write::flush(&mut writer).is_err() {
        return false;
    }
    drop(writer);
    std::fs::rename(&tmp, path).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn file_msg(id: &str, size: u64) -> ChatMessage {
        serde_json::from_value(json!({
            "id": id,
            "peerId": "peer",
            "peerName": "设备",
            "direction": "in",
            "kind": "file",
            "text": null,
            "fileName": id,
            "fileSize": size,
            "filePath": null,
            "status": "done",
            "ts": 1,
        }))
        .unwrap()
    }

    fn trash_item(id: &str, deleted_at: i64, sizes: &[u64]) -> TrashItem {
        TrashItem {
            id: id.to_string(),
            messages: sizes
                .iter()
                .enumerate()
                .map(|(i, size)| file_msg(&format!("{id}-{i}"), *size))
                .collect(),
            deleted_at,
            source: "manual".to_string(),
            legacy_message: None,
        }
    }

    fn store(items: Vec<TrashItem>) -> Trash {
        Trash {
            path: std::path::PathBuf::from("unused.json"),
            items: Arc::new(Mutex::new(items)),
            dirty: Arc::new(AtomicBool::new(false)),
            stopped: Arc::new(AtomicBool::new(false)),
        }
    }

    #[test]
    fn page_default_keeps_deletion_order() {
        let trash = store(vec![
            trash_item("newest", 300, &[10]),
            trash_item("older", 200, &[999]),
        ]);
        let page = trash.page(0, 10, None);
        let ids: Vec<_> = page.items.iter().map(|item| item.id.as_str()).collect();
        assert_eq!(ids, ["newest", "older"]);
    }

    #[test]
    fn page_size_sort_uses_sum_of_batch_and_is_stable() {
        let trash = store(vec![
            trash_item("first-small", 300, &[10, 20]),
            trash_item("second-large", 200, &[400, 600]),
            trash_item("third-small", 100, &[30]),
        ]);
        let page = trash.page(0, 10, Some("size"));
        let ids: Vec<_> = page.items.iter().map(|item| item.id.as_str()).collect();
        // second-large 总和 1000 最大；两个小条目按原顺序稳定排列
        assert_eq!(ids, ["second-large", "first-small", "third-small"]);
        // 摘要里的 total_size 是整批求和，不是首条消息
        assert_eq!(page.items[0].total_size, 1000);
    }

    #[test]
    fn non_file_messages_do_not_count_toward_size() {
        let mut item = trash_item("text", 100, &[]);
        let text: ChatMessage = serde_json::from_value(json!({
            "id": "t",
            "peerId": "peer",
            "peerName": "设备",
            "direction": "out",
            "kind": "text",
            "text": "hi",
            "fileName": null,
            "fileSize": null,
            "filePath": null,
            "status": "done",
            "ts": 1,
        }))
        .unwrap();
        item.messages.push(text);
        assert_eq!(item_total_size(&item), 0);
    }
}

/// 条目内文件的字节总和，供列表摘要与按大小排序共用
fn item_total_size(item: &TrashItem) -> u64 {
    item.messages
        .iter()
        .filter(|message| message.kind == "file")
        .map(|message| message.file_size.unwrap_or(0))
        .sum()
}

/// 单个条目的列表摘要：只克隆首条消息，批量文件不整批返回
fn summarize(item: &TrashItem) -> TrashItemSummary {
    TrashItemSummary {
        id: item.id.clone(),
        deleted_at: item.deleted_at,
        source: item.source.clone(),
        total: item.messages.len(),
        total_size: item_total_size(item),
        message: item.messages[0].clone(),
    }
}
