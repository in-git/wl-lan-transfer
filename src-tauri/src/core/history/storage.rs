use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize, Serializer};

use crate::common::util;
use crate::common::util::BULK_BATCH_THRESHOLD;
use crate::core::model::{BatchFailedFile, ChatMessage};

use super::bulk::{BulkBatch, BulkCounts, BulkEntry};

/// 构建 id → 数组下标索引；数组结构变化（push / retain / sort）后必须同步重建
pub(super) fn build_id_index(messages: &[ChatMessage]) -> HashMap<String, usize> {
    messages
        .iter()
        .enumerate()
        .map(|(position, message)| (message.id.clone(), position))
        .collect()
}

/// 按设备分组消息：peers 中的每个设备都会有一个条目（可能为空）
pub(super) fn group_by_peers(
    messages: &[ChatMessage],
    peers: &HashSet<String>,
) -> HashMap<String, Vec<ChatMessage>> {
    let mut grouped: HashMap<String, Vec<ChatMessage>> = peers
        .iter()
        .map(|peer_id| (peer_id.clone(), Vec::new()))
        .collect();
    for message in messages {
        if let Some(list) = grouped.get_mut(&message.peer_id) {
            list.push(message.clone());
        }
    }
    grouped
}

/// 旧版本聊天历史根目录：data_dir/history/<peerId>/messages.json，仅用于升级迁移与清理
pub fn history_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("history")
}

/// 设备专属目录下的消息子目录与数据文件
const PEER_MESSAGE_DIR: &str = "message";
const PEER_MESSAGE_FILE: &str = "data.json";

/// 设备专属目录：<接收目录>/<昵称>-<设备ID后6位>；已存在时沿用现有目录
fn device_message_dir(root: &Path, peer_id: &str, peer_name: &str) -> PathBuf {
    let device_dir = util::find_device_download_dir(root, peer_id)
        .unwrap_or_else(|| util::device_download_dir(root, peer_name, peer_id));
    device_dir.join(PEER_MESSAGE_DIR)
}

/// 单个设备的聊天记录路径：<设备专属目录>/message/data.json
pub fn peer_history_path(root: &Path, peer_id: &str, peer_name: &str) -> PathBuf {
    device_message_dir(root, peer_id, peer_name).join(PEER_MESSAGE_FILE)
}

fn is_false(value: &bool) -> bool {
    !*value
}

fn is_zero_u32(value: &u32) -> bool {
    *value == 0
}

fn is_zero_u64(value: &u64) -> bool {
    *value == 0
}

fn is_zero_i64(value: &i64) -> bool {
    *value == 0
}

/// 落盘用的批次记录：同一 batchId 的文件合并为一条，公共字段只存一份
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StoredBatchRef<'a> {
    record_type: &'static str,
    batch_id: &'a str,
    peer_id: &'a str,
    peer_name: &'a str,
    direction: &'a str,
    kind: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    batch_name: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    batch_total: Option<u32>,
    files: Vec<StoredBatchFileRef<'a>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StoredBatchFileRef<'a> {
    id: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    file_name: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    file_size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    file_path: Option<&'a str>,
    status: &'a str,
    ts: i64,
    seq: i64,
    #[serde(skip_serializing_if = "is_zero_i64")]
    sender_ts: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    error_message: Option<&'a str>,
    #[serde(skip_serializing_if = "is_false")]
    favorited: bool,
    #[serde(skip_serializing_if = "is_false")]
    rich: bool,
    #[serde(skip_serializing_if = "is_zero_u64")]
    transferred: u64,
    #[serde(skip_serializing_if = "is_zero_u64")]
    duration_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    rel_path: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pause_reason: Option<&'a str>,
    #[serde(skip_serializing_if = "is_zero_u32")]
    retry_count: u32,
}

/// bulk 批次中单个文件的重传快照：只保留重启后重建上传任务所需的最小字段。
/// 完整明细只在内存维护，这里仅落未完成文件，避免每批几十万条都写进历史。
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct StoredBulkEntry {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_size: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_path: Option<String>,
    pub status: String,
    #[serde(default)]
    pub ts: i64,
    #[serde(default)]
    pub seq: i64,
    #[serde(default, skip_serializing_if = "is_zero_i64")]
    pub sender_ts: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error_message: Option<String>,
    #[serde(default, skip_serializing_if = "is_zero_u64")]
    pub transferred: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rel_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pause_reason: Option<String>,
    #[serde(default, skip_serializing_if = "is_zero_u32")]
    pub retry_count: u32,
}

impl From<&BulkEntry> for StoredBulkEntry {
    fn from(entry: &BulkEntry) -> Self {
        Self {
            id: entry.id.clone(),
            file_name: entry.file_name.clone(),
            file_size: entry.file_size,
            file_path: entry.file_path.clone(),
            status: entry.status.clone(),
            ts: entry.ts,
            seq: entry.seq,
            sender_ts: entry.sender_ts,
            error_message: entry.error_message.clone(),
            transferred: entry.transferred,
            rel_path: entry.rel_path.clone(),
            pause_reason: entry.pause_reason.clone(),
            retry_count: entry.retry_count,
        }
    }
}

impl StoredBulkEntry {
    pub(super) fn into_bulk_entry(self) -> BulkEntry {
        BulkEntry {
            id: self.id,
            file_name: self.file_name,
            file_size: self.file_size,
            file_path: self.file_path,
            status: self.status,
            ts: self.ts,
            seq: self.seq,
            sender_ts: self.sender_ts,
            error_message: self.error_message,
            favorited: false,
            rich: false,
            transferred: self.transferred,
            duration_ms: 0,
            rel_path: self.rel_path,
            pause_reason: self.pause_reason,
            retry_count: self.retry_count,
        }
    }
}

/// 未完成且尚未建明细的小文件最小快照：[扫描序号, 源路径, 相对路径]。
/// 元组落盘为 JSON 数组以省掉字段名；文件名 / 大小在恢复或重试时从路径得到。
pub(super) type StoredPendingFile = (u32, String, Option<String>);

/// bulk 批次落盘记录：批次摘要 + 前 40 条预览 + 未完成文件的重传快照
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct StoredBulkRecord {
    #[serde(rename = "recordType")]
    pub record_type: String,
    pub batch_id: String,
    pub peer_id: String,
    pub peer_name: String,
    pub direction: String,
    pub kind: String,
    #[serde(default)]
    pub batch_name: Option<String>,
    #[serde(default)]
    pub batch_total: Option<u32>,
    pub total: u32,
    #[serde(default)]
    pub total_bytes: u64,
    #[serde(default)]
    pub transferred: u64,
    #[serde(default)]
    pub counts: BulkCounts,
    /// 批次已取消：终态必须在重启后保留，否则刷新后会被当作未取消批次重新拉起
    #[serde(default)]
    pub canceled: bool,
    /// 批次级用户暂停：重启后保留暂停展示态
    #[serde(default)]
    pub user_paused: bool,
    pub ts: i64,
    pub seq: i64,
    #[serde(default)]
    pub files: Vec<ChatMessage>,
    /// 未完成文件明细：重启后据此重建可重传列表，避免摘要显示失败却无源文件路径
    #[serde(default)]
    pub retry_entries: Vec<StoredBulkEntry>,
    /// 未完成且尚未建明细的小文件：完成后即移除，重启时补建为可重试明细
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pending_files: Vec<StoredPendingFile>,
    /// 失败文件明细：独立持久化，避免仅剩计数而没有路径 / 原因
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub failed_files: Vec<BatchFailedFile>,
    /// 整批传输耗时（毫秒），完成后固定
    #[serde(default)]
    pub elapsed_ms: u64,
}

enum StoredRecordRef<'a> {
    Message(&'a ChatMessage),
    Batch(StoredBatchRef<'a>),
    Bulk(StoredBulkRecord),
}

impl Serialize for StoredRecordRef<'_> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Message(message) => message.serialize(serializer),
            Self::Batch(batch) => batch.serialize(serializer),
            Self::Bulk(bulk) => bulk.serialize(serializer),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredBatch {
    #[serde(rename = "recordType", default)]
    _record_type: String,
    batch_id: String,
    peer_id: String,
    peer_name: String,
    direction: String,
    kind: String,
    #[serde(default)]
    batch_name: Option<String>,
    #[serde(default)]
    batch_total: Option<u32>,
    files: Vec<StoredBatchFile>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredBatchFile {
    id: String,
    #[serde(default)]
    file_name: Option<String>,
    #[serde(default)]
    file_size: Option<u64>,
    #[serde(default)]
    file_path: Option<String>,
    status: String,
    ts: i64,
    #[serde(default)]
    seq: i64,
    #[serde(default)]
    sender_ts: i64,
    #[serde(default)]
    error_message: Option<String>,
    #[serde(default)]
    favorited: bool,
    #[serde(default)]
    rich: bool,
    #[serde(default)]
    transferred: u64,
    #[serde(default)]
    duration_ms: u64,
    #[serde(default)]
    rel_path: Option<String>,
    #[serde(default)]
    pause_reason: Option<String>,
    #[serde(default)]
    retry_count: u32,
}

fn is_bulk_stored_message(message: &ChatMessage) -> bool {
    message
        .batch_total
        .map(|total| total as usize > BULK_BATCH_THRESHOLD)
        .unwrap_or(false)
        && message
            .batch_id
            .as_deref()
            .map(|value| !value.is_empty())
            .unwrap_or(false)
}

/// bulk 批次转为落盘记录：摘要 + 前 40 条预览 + 未完成文件的重传快照
pub(super) fn bulk_record(batch: &BulkBatch) -> StoredBulkRecord {
    let mut retry_entries: Vec<StoredBulkEntry> = if batch.canceled {
        Vec::new()
    } else {
        batch
            .entries
            .values()
            .filter(|entry| {
                matches!(
                    entry.status.as_str(),
                    "pending" | "sending" | "receiving" | "confirm" | "paused" | "failed"
                        | "abandoned"
                )
            })
            .map(StoredBulkEntry::from)
            .collect()
    };
    let pending_files: Vec<StoredPendingFile> = if batch.canceled {
        Vec::new()
    } else {
        batch
            .pending_files
            .values()
            .map(|item| (item.seq, item.file_path.clone(), item.rel_path.clone()))
            .collect()
    };
    retry_entries.sort_by(|a, b| (a.seq, a.ts).cmp(&(b.seq, b.ts)));
    StoredBulkRecord {
        record_type: "bulk".to_string(),
        batch_id: batch.batch_id.clone(),
        peer_id: batch.peer_id.clone(),
        peer_name: batch.peer_name.clone(),
        direction: batch.direction.clone(),
        kind: "file".to_string(),
        batch_name: batch.batch_name.clone(),
        batch_total: if batch.declared_total > 0 {
            Some(batch.declared_total)
        } else {
            None
        },
        total: batch.live_count,
        total_bytes: batch.total_bytes,
        transferred: batch.transferred,
        counts: batch.counts.clone(),
        canceled: batch.canceled,
        user_paused: batch.user_paused,
        ts: batch.ts,
        seq: batch.seq,
        // bulk 批次不再生成 / 持久化预览文件，前端由摘要渲染批次卡片
        files: Vec::new(),
        retry_entries,
        pending_files,
        failed_files: batch.failed_files.clone(),
        elapsed_ms: batch.elapsed_ms,
    }
}

/// 把内存消息编码为落盘 JSON：同 batchId 合并成一条批次记录，bulk 批次只写摘要 + 40 条预览
fn encode_messages(
    messages: &[ChatMessage],
    bulks: &[StoredBulkRecord],
) -> Option<String> {
    serde_json::to_string(&build_records(messages, bulks)).ok()
}

/// 编码为 JSON 值数组，供回收站等内嵌消息列表复用同一压缩格式
pub(crate) fn encode_message_values(messages: &[ChatMessage]) -> Option<Vec<serde_json::Value>> {
    let records = build_records(messages, &[]);
    serde_json::to_value(&records)
        .ok()
        .and_then(|value| value.as_array().cloned())
}

fn build_records<'a>(
    messages: &'a [ChatMessage],
    bulks: &[StoredBulkRecord],
) -> Vec<StoredRecordRef<'a>> {
    let mut records: Vec<StoredRecordRef<'_>> = Vec::new();
    let mut batch_slots: HashMap<&str, usize> = HashMap::new();
    for message in messages {
        // bulk 批次及其占位消息由 Bulk 记录统一落盘，这里跳过避免重复写
        if is_bulk_stored_message(message) || super::bulk::is_anchor_id(&message.id) {
            continue;
        }
        let batch_id = message
            .batch_id
            .as_deref()
            .filter(|value| !value.is_empty());
        match batch_id {
            Some(batch_id) => {
                let slot = match batch_slots.get(batch_id) {
                    Some(&slot) => slot,
                    None => {
                        let slot = records.len();
                        batch_slots.insert(batch_id, slot);
                        records.push(StoredRecordRef::Batch(StoredBatchRef {
                            record_type: "batch",
                            batch_id,
                            peer_id: &message.peer_id,
                            peer_name: &message.peer_name,
                            direction: &message.direction,
                            kind: &message.kind,
                            batch_name: message.batch_name.as_deref(),
                            batch_total: message.batch_total,
                            files: Vec::new(),
                        }));
                        slot
                    }
                };
                if let Some(StoredRecordRef::Batch(batch)) = records.get_mut(slot) {
                    batch.files.push(StoredBatchFileRef {
                        id: &message.id,
                        file_name: message.file_name.as_deref(),
                        file_size: message.file_size,
                        file_path: message.file_path.as_deref(),
                        status: &message.status,
                        ts: message.ts,
                        seq: message.seq,
                        sender_ts: message.sender_ts,
                        error_message: message.error_message.as_deref(),
                        favorited: message.favorited,
                        rich: message.rich,
                        transferred: message.transferred,
                        duration_ms: message.duration_ms,
                        rel_path: message.rel_path.as_deref(),
                        pause_reason: message.pause_reason.as_deref(),
                        retry_count: message.retry_count,
                    });
                }
            }
            None => records.push(StoredRecordRef::Message(message)),
        }
    }
    for bulk in bulks {
        records.push(StoredRecordRef::Bulk(bulk.clone()));
    }
    records
}

/// 解析落盘 JSON：兼容逐条消息旧格式与批次合并新格式，统一展开为逐条 ChatMessage
pub(crate) fn parse_messages_json(raw: &str) -> Option<Vec<ChatMessage>> {
    let values: Vec<serde_json::Value> = serde_json::from_str(raw).ok()?;
    Some(decode_message_values(values))
}

/// 把已解析的 JSON 值数组展开为逐条 ChatMessage
pub(crate) fn decode_message_values(values: Vec<serde_json::Value>) -> Vec<ChatMessage> {
    decode_values_with_bulk(values).0
}

/// 解析并同时返回 bulk 批次摘要记录（供 History 恢复轻量批次状态）
pub(super) fn decode_values_with_bulk(
    values: Vec<serde_json::Value>,
) -> (Vec<ChatMessage>, Vec<StoredBulkRecord>) {
    let mut out = Vec::new();
    let mut bulks = Vec::new();
    for value in values {
        let record_type = value
            .get("recordType")
            .and_then(|item| item.as_str())
            .unwrap_or_default();
        if record_type == "bulk" {
            let Ok(bulk) = serde_json::from_value::<StoredBulkRecord>(value) else {
                continue;
            };
            out.extend(bulk.files.clone());
            bulks.push(bulk);
            continue;
        }
        if record_type == "batch" {
            let Ok(batch) = serde_json::from_value::<StoredBatch>(value) else {
                continue;
            };
            let StoredBatch {
                batch_id,
                peer_id,
                peer_name,
                direction,
                kind,
                batch_name,
                batch_total,
                files,
                ..
            } = batch;
            for file in files {
                out.push(ChatMessage {
                    id: file.id,
                    peer_id: peer_id.clone(),
                    peer_name: peer_name.clone(),
                    direction: direction.clone(),
                    kind: kind.clone(),
                    text: None,
                    file_name: file.file_name,
                    file_size: file.file_size,
                    file_path: file.file_path,
                    status: file.status,
                    ts: file.ts,
                    seq: file.seq,
                    sender_ts: if file.sender_ts == 0 {
                        file.ts
                    } else {
                        file.sender_ts
                    },
                    error_message: file.error_message,
                    favorited: file.favorited,
                    rich: file.rich,
                    transferred: file.transferred,
                    duration_ms: file.duration_ms,
                    batch_id: Some(batch_id.clone()),
                    batch_name: batch_name.clone(),
                    batch_total,
                    rel_path: file.rel_path,
                    pause_reason: file.pause_reason,
                    retry_count: file.retry_count,
                });
            }
        } else if let Ok(message) = serde_json::from_value::<ChatMessage>(value) {
            out.push(message);
        }
    }
    (out, bulks)
}

/// 统计历史文件中的消息条数（批次记录按 files 数量计）
pub(crate) fn count_messages_file(path: &Path) -> usize {
    let Ok(raw) = std::fs::read_to_string(path) else {
        return 0;
    };
    let Ok(values) = serde_json::from_str::<Vec<serde_json::Value>>(&raw) else {
        return 0;
    };
    values
        .iter()
        .map(|value| {
            let record_type = value.get("recordType").and_then(|item| item.as_str());
            if matches!(record_type, Some("batch" | "bulk")) {
                value
                    .get("files")
                    .and_then(|item| item.as_array())
                    .map(|list| list.len())
                    .unwrap_or(0)
            } else {
                1
            }
        })
        .sum()
}

pub(super) fn write_peer_file_with_bulk(
    root: &Path,
    peer_id: &str,
    peer_name: &str,
    messages: &[ChatMessage],
    bulks: &[StoredBulkRecord],
) -> bool {
    let path = peer_history_path(root, peer_id, peer_name);
    let Some(parent) = path.parent() else {
        return false;
    };
    if messages.is_empty() && bulks.is_empty() {
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_dir(parent);
        return true;
    }
    if std::fs::create_dir_all(parent).is_err() {
        return false;
    }
    let Some(raw) = encode_messages(messages, bulks) else {
        return false;
    };
    let tmp = path.with_extension("json.tmp");
    if std::fs::write(&tmp, raw).is_ok() && std::fs::rename(&tmp, &path).is_ok() {
        true
    } else {
        let _ = std::fs::remove_file(&tmp);
        false
    }
}

/// 列出接收目录下所有设备的聊天记录文件：返回 (设备目录名, message/data.json 路径)
pub fn peer_history_files(root: &Path) -> Vec<(String, PathBuf)> {
    let mut out = Vec::new();
    let Ok(entries) = std::fs::read_dir(root) else {
        return out;
    };
    for entry in entries.flatten() {
        let device_dir = entry.path();
        if !device_dir.is_dir() {
            continue;
        }
        let file = device_dir.join(PEER_MESSAGE_DIR).join(PEER_MESSAGE_FILE);
        if !file.is_file() {
            continue;
        }
        let Some(name) = device_dir.file_name().and_then(|value| value.to_str()) else {
            continue;
        };
        out.push((name.to_string(), file));
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

/// 读取接收目录下各设备目录的 message/data.json，并一并取出 bulk 批次摘要记录
pub(super) fn load_peer_state(root: &Path) -> (Vec<ChatMessage>, Vec<StoredBulkRecord>) {
    let mut out = Vec::new();
    let mut bulks = Vec::new();
    let Ok(entries) = std::fs::read_dir(root) else {
        return (out, bulks);
    };
    for entry in entries.flatten() {
        let device_dir = entry.path();
        if !device_dir.is_dir() {
            continue;
        }
        let file = device_dir.join(PEER_MESSAGE_DIR).join(PEER_MESSAGE_FILE);
        let Ok(raw) = std::fs::read_to_string(&file) else {
            continue;
        };
        if let Ok(values) = serde_json::from_str::<Vec<serde_json::Value>>(&raw) {
            let (messages, records) = decode_values_with_bulk(values);
            out.extend(messages);
            bulks.extend(records);
        }
    }
    (out, bulks)
}

/// 读取旧版本 AppData/history/<peerId>/messages.json，供升级时迁移到设备目录
pub(super) fn load_legacy_peer_state(dir: &Path) -> (Vec<ChatMessage>, Vec<StoredBulkRecord>) {
    let mut out = Vec::new();
    let mut bulks = Vec::new();
    let Ok(entries) = std::fs::read_dir(dir) else {
        return (out, bulks);
    };
    for entry in entries.flatten() {
        let peer_dir = entry.path();
        if !peer_dir.is_dir() {
            continue;
        }
        let file = peer_dir.join("messages.json");
        let Ok(raw) = std::fs::read_to_string(&file) else {
            continue;
        };
        if let Ok(values) = serde_json::from_str::<Vec<serde_json::Value>>(&raw) {
            let (messages, records) = decode_values_with_bulk(values);
            out.extend(messages);
            bulks.extend(records);
        }
    }
    (out, bulks)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bulk_retry_snapshot_keeps_unfinished_files() {
        let mut batch = BulkBatch {
            batch_id: "batch-1".to_string(),
            peer_id: "peer-1".to_string(),
            peer_name: "peer".to_string(),
            direction: "out".to_string(),
            batch_name: None,
            declared_total: 3,
            ts: 1,
            seq: 1,
            live_count: 3,
            total_bytes: 300,
            transferred: 100,
            counts: BulkCounts {
                done: 1,
                failed: 2,
                ..BulkCounts::default()
            },
            scanning: false,
            user_paused: false,
            canceled: false,
            preview_ids: Vec::new(),
            entries: HashMap::new(),
            pending_files: Default::default(),
            failed_files: Default::default(),
            elapsed_ms: 0,
        };
        for (index, status) in ["done", "failed", "failed"].iter().enumerate() {
            let entry = BulkEntry {
                id: format!("file-{}", index),
                file_name: Some(format!("{}.txt", index)),
                file_size: Some(100),
                file_path: Some(format!("C:/src/{}.txt", index)),
                status: status.to_string(),
                ts: index as i64,
                seq: index as i64,
                sender_ts: index as i64,
                error_message: None,
                favorited: false,
                rich: false,
                transferred: 100,
                duration_ms: 0,
                rel_path: None,
                pause_reason: None,
                retry_count: 0,
            };
            batch.entries.insert(entry.id.clone(), entry);
        }
        let record = bulk_record(&batch);
        assert_eq!(record.retry_entries.len(), 2);
        let json = serde_json::to_string(&record).unwrap();
        let restored: StoredBulkRecord = serde_json::from_str(&json).unwrap();
        assert_eq!(restored.retry_entries.len(), 2);
        let paths: Vec<String> = restored
            .retry_entries
            .iter()
            .filter_map(|entry| entry.file_path.clone())
            .collect();
        assert_eq!(paths, vec!["C:/src/1.txt", "C:/src/2.txt"]);
    }

    #[test]
    fn bulk_record_persists_pending_scan_files_minimally() {
        let mut batch = BulkBatch {
            batch_id: "batch-1".to_string(),
            peer_id: "peer-1".to_string(),
            peer_name: "peer".to_string(),
            direction: "out".to_string(),
            batch_name: None,
            declared_total: 10,
            ts: 1,
            seq: 1,
            live_count: 10,
            total_bytes: 0,
            transferred: 0,
            counts: BulkCounts {
                pending: 10,
                ..BulkCounts::default()
            },
            scanning: false,
            user_paused: false,
            canceled: false,
            preview_ids: Vec::new(),
            entries: HashMap::new(),
            pending_files: Default::default(),
            failed_files: Default::default(),
            elapsed_ms: 0,
        };
        batch.pending_files.insert(
            2,
            super::super::bulk::PendingBulkFile {
                seq: 2,
                file_path: "C:/src/b.txt".to_string(),
                rel_path: Some("src/b.txt".to_string()),
            },
        );
        batch.pending_files.insert(
            1,
            super::super::bulk::PendingBulkFile {
                seq: 1,
                file_path: "C:/src/a.txt".to_string(),
                rel_path: None,
            },
        );
        let record = bulk_record(&batch);
        assert!(record.retry_entries.is_empty());
        assert_eq!(record.pending_files.len(), 2);
        assert_eq!(record.pending_files[0].0, 1);
        assert_eq!(record.pending_files[1].1, "C:/src/b.txt");
        let json = serde_json::to_string(&record).unwrap();
        assert!(json.contains("pendingFiles"));
        let restored: StoredBulkRecord = serde_json::from_str(&json).unwrap();
        assert_eq!(restored.pending_files.len(), 2);
        assert_eq!(
            restored.pending_files[1].2.as_deref(),
            Some("src/b.txt")
        );
    }

    #[test]
    fn bulk_canceled_survives_persistence_roundtrip() {
        let record = StoredBulkRecord {
            record_type: "bulk".to_string(),
            batch_id: "batch-1".to_string(),
            peer_id: "peer-1".to_string(),
            peer_name: "peer".to_string(),
            direction: "out".to_string(),
            kind: "file".to_string(),
            batch_name: None,
            batch_total: Some(3),
            total: 3,
            total_bytes: 100,
            transferred: 20,
            counts: BulkCounts {
                done: 1,
                canceled: 2,
                ..BulkCounts::default()
            },
            canceled: true,
            user_paused: false,
            ts: 1,
            seq: 1,
            files: Vec::new(),
            retry_entries: Vec::new(),
            failed_files: Vec::new(),
            pending_files: Vec::new(),
            elapsed_ms: 0,
        };
        let json = serde_json::to_string(&record).unwrap();
        let restored: StoredBulkRecord = serde_json::from_str(&json).unwrap();
        assert!(restored.canceled);
        assert_eq!(restored.counts.canceled, 2);
        assert!(json.contains("\"canceled\":true"));
    }

    #[test]
    fn bulk_user_paused_survives_persistence_roundtrip() {
        let record = StoredBulkRecord {
            record_type: "bulk".to_string(),
            batch_id: "batch-1".to_string(),
            peer_id: "peer-1".to_string(),
            peer_name: "peer".to_string(),
            direction: "out".to_string(),
            kind: "file".to_string(),
            batch_name: None,
            batch_total: Some(3),
            total: 3,
            total_bytes: 100,
            transferred: 20,
            counts: BulkCounts {
                done: 1,
                pending: 2,
                ..BulkCounts::default()
            },
            canceled: false,
            user_paused: true,
            ts: 1,
            seq: 1,
            files: Vec::new(),
            retry_entries: Vec::new(),
            failed_files: Vec::new(),
            pending_files: Vec::new(),
            elapsed_ms: 0,
        };
        let json = serde_json::to_string(&record).unwrap();
        let restored: StoredBulkRecord = serde_json::from_str(&json).unwrap();
        assert!(restored.user_paused);
        assert_eq!(restored.counts.done, 1);
        assert_eq!(restored.counts.pending, 2);
    }
}
