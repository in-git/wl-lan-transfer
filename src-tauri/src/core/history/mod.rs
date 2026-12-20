pub(crate) mod batch;
mod bulk;
mod bulk_ops;
mod favorite;
mod messages;
mod query;
mod remove;
mod storage;

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::core::model::{BatchFailedFile, ChatMessage};

pub use storage::{history_dir, peer_history_files, peer_history_path};
pub(crate) use storage::{
    count_messages_file, decode_message_values, encode_message_values, parse_messages_json,
};
use bulk::{BulkBatch, BulkEntry};
use storage::{
    build_id_index, bulk_record, group_by_peers, load_legacy_peer_state, load_peer_state,
    write_peer_file_with_bulk, StoredBulkRecord,
};

/// 传输计时：累计传输中的时间段，暂停时间不计入
pub(super) struct TransferClock {
    pub(super) last: Option<Instant>,
    pub(super) acc: Duration,
}

/// bulk 预览消息与轻量明细同步：保持不变时跳过写入
pub(super) fn sync_preview_message(
    messages: &mut [ChatMessage],
    index: &HashMap<String, usize>,
    message: &ChatMessage,
) {
    if let Some(&position) = index.get(&message.id) {
        if let Some(existing) = messages.get_mut(position) {
            if existing.id == message.id && is_bulk_candidate(existing) {
                *existing = message.clone();
            }
            return;
        }
    }
    if let Some(existing) = messages.iter_mut().find(|item| item.id == message.id) {
        if is_bulk_candidate(existing) {
            *existing = message.clone();
        }
    }
}

/// 是否属于走 bulk 轻量存储的文件消息（批次总数超过阈值且带批次号）
pub(super) fn is_bulk_candidate(message: &ChatMessage) -> bool {
    message
        .batch_total
        .map(|total| total as usize > crate::common::util::BULK_BATCH_THRESHOLD)
        .unwrap_or(false)
        && message
            .batch_id
            .as_deref()
            .map(|id| !id.is_empty())
            .unwrap_or(false)
}

/// 重启加载 bulk 明细时，把在途 / 排队 / 断线暂停统一落为失败，露出手动重传入口。
/// 用户主动暂停保持 paused。返回是否改动了状态。
fn restart_bulk_entry(entry: &mut BulkEntry, direction: &str, inbound_active: bool) -> bool {
    let interrupted = if direction == "out" {
        matches!(entry.status.as_str(), "sending" | "pending")
            || (entry.status == "paused" && entry.pause_reason.as_deref() != Some("user"))
    } else {
        inbound_active && matches!(entry.status.as_str(), "sending" | "receiving" | "confirm")
    };
    if !interrupted {
        return false;
    }
    entry.status = "failed".to_string();
    entry.pause_reason = None;
    entry.error_message = Some(crate::common::i18n::tr("common.transferInterrupted"));
    true
}

/// 批次自动重传标记的兜底有效期：对端异常退出时避免接收端永久停在传输态
pub(super) const BATCH_RETRY_TTL_SECS: u64 = 300;
/// 历史较小时保持较快落盘，较大时全量序列化成本高，拉长合并窗口
const FLUSH_INTERVAL_SMALL_MS: u64 = 400;
const FLUSH_INTERVAL_LARGE_MS: u64 = 1500;
const FLUSH_LARGE_HISTORY_THRESHOLD: usize = 2000;
/// 超大规模历史（几十万文件批次）：全量序列化耗时显著，进一步拉长合并写间隔
const FLUSH_INTERVAL_HUGE_MS: u64 = 5000;
const FLUSH_HUGE_HISTORY_THRESHOLD: usize = 20_000;
/// 超大批次在途进度回写的标脏节流：最多丢失 10s 进度，终态仍立即落盘
const PROGRESS_DIRTY_THROTTLE_MS: u64 = 10_000;

/// 聊天记录：内存中维护全部消息，落盘时按设备拆到 <设备专属目录>/message/data.json
pub struct History {
    /// 接收目录（下载根目录）：聊天记录位于 <接收目录>/<设备专属目录>/message/data.json
    root: PathBuf,
    messages: Arc<Mutex<Vec<ChatMessage>>>,
    /// id → messages 下标：几十万文件的批量传输里，逐条 upsert / 进度回写
    /// 若每次线性扫描会退化成 O(n²)，这里把按 id 查找降到 O(1)。
    /// 与 messages 用同一把外层锁保护：先锁 messages、再锁本索引，顺序固定避免死锁。
    id_index: Mutex<HashMap<String, usize>>,
    /// 批次增量统计缓存：batch_id → 计数 / 成员 id / 前 40 条预览
    /// 锁顺序固定为 messages → id_index → bulk_batches → batch_index
    batch_index: Mutex<HashMap<String, batch::BatchIndex>>,
    /// bulk 批次轻量状态：完整明细只在内存维护，落盘只写摘要 + 前 40 条预览
    bulk_batches: Arc<Mutex<HashMap<String, BulkBatch>>>,
    /// 进度回写标脏节流时间：peer_id → 上次标脏时刻
    dirty_peer_at: Mutex<HashMap<String, Instant>>,
    /// 本机下一条消息的单调序号，仅存在于内存中
    next_seq: AtomicI64,
    /// 各文件消息的传输计时器，仅在传输期间存在
    clocks: Mutex<HashMap<String, TransferClock>>,
    /// 正在自动重传失败文件的批次，带过期时间避免对端异常退出后永久停留
    retrying_batches: Mutex<HashMap<String, Instant>>,
    /// 有未落盘的修改；后台线程按固定间隔合并写入
    dirty: Arc<AtomicBool>,
    /// 有改动的设备 id：只重写这些设备的独立文件
    dirty_peers: Arc<Mutex<HashSet<String>>>,
    /// 重置应用时置位：停掉后台合并写，删除数据文件期间不允许重建历史目录
    stopped: Arc<AtomicBool>,
}

impl History {
    /// 为 bulk 批次写入消息表占位消息（不生成任何预览文件）；已存在则跳过
    pub(in crate::core::history) fn ensure_bulk_anchor_locked(
        &self,
        messages: &mut Vec<ChatMessage>,
        index: &mut HashMap<String, usize>,
        batch: &mut BulkBatch,
    ) -> bool {
        let anchor_id = bulk::anchor_id(&batch.batch_id);
        if index.contains_key(&anchor_id) {
            return false;
        }
        let mut anchor = batch.anchor_message();
        self.assign_seq(&mut anchor);
        if batch.seq == 0 {
            batch.seq = anchor.seq;
        }
        let position = messages.partition_point(|m| (m.seq, m.ts) <= (anchor.seq, anchor.ts));
        messages.insert(position, anchor);
        *index = build_id_index(messages);
        true
    }

    /// root 为接收目录（download_dir），data_dir 为全局数据目录（仍兼容旧版 history.json / history/ 迁移）
    pub fn load(root: PathBuf, data_dir: PathBuf) -> Self {
        // 兼容旧版本单文件 data_dir/history.json：首次加载时拆分迁移到各设备目录
        let legacy_path = data_dir.join("history.json");
        let legacy_messages: Vec<ChatMessage> = std::fs::read_to_string(&legacy_path)
            .ok()
            .and_then(|raw| parse_messages_json(&raw))
            .unwrap_or_default();
        let legacy_present = legacy_path.is_file();

        // 兼容旧版本按设备分目录的 data_dir/history/<peerId>/messages.json：迁移到设备专属目录
        let legacy_dir = storage::history_dir(&data_dir);
        let legacy_dir_present = legacy_dir.is_dir();
        let (legacy_dir_messages, legacy_dir_bulks) = load_legacy_peer_state(&legacy_dir);

        // 先读新结构 <接收目录>/<设备专属目录>/message/data.json，再补入旧文件中尚未迁移的消息
        let (mut messages, mut bulk_records): (Vec<ChatMessage>, Vec<StoredBulkRecord>) =
            load_peer_state(&root);
        let seen: HashSet<String> = messages.iter().map(|message| message.id.clone()).collect();
        let mut seen = seen;
        let mut legacy_added: HashSet<String> = HashSet::new();
        for message in legacy_messages {
            if seen.contains(&message.id) {
                continue;
            }
            seen.insert(message.id.clone());
            legacy_added.insert(message.peer_id.clone());
            messages.push(message);
        }
        for message in legacy_dir_messages {
            if seen.contains(&message.id) {
                continue;
            }
            seen.insert(message.id.clone());
            legacy_added.insert(message.peer_id.clone());
            messages.push(message);
        }
        for record in legacy_dir_bulks {
            if bulk_records
                .iter()
                .any(|item| item.batch_id == record.batch_id)
            {
                continue;
            }
            legacy_added.insert(record.peer_id.clone());
            bulk_records.push(record);
        }
        let mut needs_save = legacy_present || legacy_dir_present;
        let mut dirty_peers: HashSet<String> = legacy_added;
        messages.sort_by_key(|message| (message.seq, message.ts));
        let mut next_seq = 1i64;
        for (index, message) in messages.iter_mut().enumerate() {
            let mut changed = false;
            if message.seq <= 0 {
                message.seq = index as i64 + 1;
                changed = true;
            }
            if message.sender_ts == 0 {
                message.sender_ts = message.ts;
                changed = true;
            }
            // 上次退出时正在补发的文本消息恢复为待发，等对方上线后重试
            if message.direction == "out"
                && message.kind == "text"
                && message.status == "sending"
            {
                message.status = "pending".to_string();
                changed = true;
            }
            // 上次退出时仍在发送、或排队等待上线的文件：统一标记为失败并保留 transferred 断点，
            // 由用户在消息卡片上手动点“继续发送 / 重新发送”，不再等上线自动发送。
            if message.direction == "out"
                && message.kind == "file"
                && (message.status == "sending" || message.status == "pending")
            {
                message.status = "failed".to_string();
                message.error_message = Some(crate::common::i18n::tr("common.transferInterrupted"));
                changed = true;
            }
            // 断线暂停（含旧版本无暂停原因）同样转为失败，以露出手动续传按钮；
            // 用户主动暂停 pause_reason=user 保持 paused，由用户自行点继续。
            if message.direction == "out"
                && message.kind == "file"
                && message.status == "paused"
                && (message.pause_reason.is_none()
                    || message.pause_reason.as_deref() == Some("network"))
            {
                message.status = "failed".to_string();
                message.pause_reason = None;
                message.error_message = Some(crate::common::i18n::tr("common.transferInterrupted"));
                changed = true;
            }
            if changed {
                needs_save = true;
                dirty_peers.insert(message.peer_id.clone());
            }
            next_seq = next_seq.max(message.seq + 1);
        }
        // bulk 批次：新格式按摘要 + 重传快照恢复；旧格式全量消息在此压缩为轻量批次
        let mut bulks: HashMap<String, BulkBatch> = HashMap::new();
        let mut anchor_candidates: Vec<ChatMessage> = Vec::new();
        for record in &bulk_records {
            if record.batch_id.is_empty() {
                continue;
            }
            let mut batch = BulkBatch {
                batch_id: record.batch_id.clone(),
                peer_id: record.peer_id.clone(),
                peer_name: record.peer_name.clone(),
                direction: record.direction.clone(),
                batch_name: record.batch_name.clone(),
                ts: record.ts,
                seq: record.seq,
                live_count: record.total,
                declared_total: record
                    .batch_total
                    .unwrap_or(record.total),
                total_bytes: record.total_bytes,
                transferred: record.transferred,
                counts: record.counts.clone(),
                scanning: false,
                user_paused: record.user_paused,
                canceled: record.canceled,
                preview_ids: Vec::new(),
                entries: HashMap::new(),
                pending_files: Default::default(),
                failed_files: Vec::new(),
                elapsed_ms: record.elapsed_ms,
            };
            // 上次退出时未完成的传输统一转为失败：发送端在途 / 排队 / 断线暂停，接收端在途接收
            // 已取消是终态：取消时计数已归为 canceled，不能再转回 failed 露出重试入口
            let inbound_active =
                !batch.canceled && batch.direction != "out" && batch.counts.active > 0;
            if batch.direction == "out" && !batch.canceled {
                let moved = batch
                    .counts
                    .active
                    .saturating_add(batch.counts.pending)
                    .saturating_add(batch.counts.network_paused);
                if moved > 0 {
                    batch.counts.failed = batch.counts.failed.saturating_add(moved);
                    batch.counts.active = 0;
                    batch.counts.pending = 0;
                    batch.counts.network_paused = 0;
                    needs_save = true;
                    dirty_peers.insert(batch.peer_id.clone());
                }
            } else if inbound_active {
                let moved = batch.counts.active;
                batch.counts.failed = batch.counts.failed.saturating_add(moved);
                batch.counts.active = 0;
                needs_save = true;
                dirty_peers.insert(batch.peer_id.clone());
            }
            let mut files = record.files.clone();
            files.sort_by_key(|message| (message.seq, message.ts));
            for file in files {
                // 接收端在途接收的预览在重启后也同步转为失败，保持与汇总计数一致
                if inbound_active
                    && matches!(file.status.as_str(), "sending" | "receiving" | "confirm")
                {
                    if let Some(message) =
                        messages.iter_mut().find(|message| message.id == file.id)
                    {
                        if matches!(
                            message.status.as_str(),
                            "sending" | "receiving" | "confirm"
                        ) {
                            message.status = "failed".to_string();
                            message.error_message =
                                Some(crate::common::i18n::tr("common.transferInterrupted"));
                        }
                    }
                }
                let normalized = messages
                    .iter()
                    .find(|message| message.id == file.id)
                    .cloned()
                    .unwrap_or(file);
                // 旧记录中的文件明细仅用于保留失败重试入口，不再作为预览展示
                let entry = BulkEntry::from_message(&normalized);
                if !batch.entries.contains_key(&entry.id) {
                    batch.entries.insert(entry.id.clone(), entry);
                }
            }
            // 恢复未完成文件的重传快照：摘要里的大批失败文件没有完整 ChatMessage，
            // 不并入明细的话 retry_failed_batch 只能看到前 40 条，剩余文件永久无法重传。
            for stored in record.retry_entries.iter().cloned() {
                if batch.entries.contains_key(&stored.id) {
                    continue;
                }
                let mut entry = stored.into_bulk_entry();
                if restart_bulk_entry(&mut entry, &batch.direction, inbound_active) {
                    needs_save = true;
                }
                batch.entries.insert(entry.id.clone(), entry);
            }
            // 扫描阶段未建明细的小文件只有路径快照：重启后补建为可重试明细，
            // 与摘要里已并入 failed 的计数保持一一对应
            let mut pending_files = record.pending_files.clone();
            pending_files.sort_by_key(|item| item.0);
            for (seq, path, rel_path) in pending_files {
                let id = format!("{}-{}", record.batch_id, seq);
                if batch.entries.contains_key(&id) {
                    continue;
                }
                let file_name = std::path::Path::new(&path)
                    .file_name()
                    .map(|name| name.to_string_lossy().into_owned());
                let mut entry = BulkEntry {
                    id,
                    file_name,
                    file_size: None,
                    file_path: Some(path),
                    status: "pending".to_string(),
                    ts: batch.ts,
                    seq: 0,
                    sender_ts: batch.ts,
                    error_message: None,
                    favorited: false,
                    rich: false,
                    transferred: 0,
                    duration_ms: 0,
                    rel_path,
                    pause_reason: None,
                    retry_count: 0,
                };
                restart_bulk_entry(&mut entry, &batch.direction, inbound_active);
                entry.seq = next_seq;
                next_seq += 1;
                batch.entries.insert(entry.id.clone(), entry);
                needs_save = true;
            }
            if !batch.canceled {
                let entries: Vec<BulkEntry> = batch.entries.values().cloned().collect();
                for entry in &entries {
                    if BatchFailedFile::is_failure_status(&entry.status) {
                        batch.sync_failed_entry(entry);
                    }
                }
                for item in &record.failed_files {
                    if !batch.entries.contains_key(&item.id)
                        && !batch.failed_files.iter().any(|failed| failed.id == item.id)
                    {
                        batch.failed_files.push(item.clone());
                    }
                }
            }
            if batch.elapsed_ms == 0 {
                let terminal = batch.counts.active == 0
                    && batch.counts.pending == 0
                    && batch.counts.paused == 0
                    && batch.counts.network_paused == 0;
                // 旧记录没有耗时字段：已结束批次不再按当前时间补算，避免显示成跨天耗时
                if terminal {
                    batch.elapsed_ms = 1;
                }
            }
            anchor_candidates.push(batch.anchor_message());
            bulks.insert(record.batch_id.clone(), batch);
        }
        // 旧格式 bulk 批次（历史文件里已经写了全量消息）：压缩为轻量批次，仅保留重传明细
        let mut legacy_groups: HashMap<String, Vec<ChatMessage>> = HashMap::new();
        for message in &messages {
            if !is_bulk_candidate(message) {
                continue;
            }
            if let Some(batch_id) = message.batch_id.as_deref() {
                if !bulks.contains_key(batch_id) {
                    legacy_groups
                        .entry(batch_id.to_string())
                        .or_default()
                        .push(message.clone());
                }
            }
        }
        for (batch_id, mut list) in legacy_groups {
            list.sort_by_key(|message| (message.seq, message.ts));
            let Some(first) = list.first().cloned() else {
                continue;
            };
            let mut batch = BulkBatch::new(&first);
            batch.seq = first.seq;
            batch.ts = first.ts;
            batch.declared_total = list
                .iter()
                .filter_map(|message| message.batch_total)
                .max()
                .unwrap_or(list.len() as u32);
            for message in &list {
                let entry = BulkEntry::from_message(message);
                batch.add_entry(&entry);
                batch.entries.insert(entry.id.clone(), entry);
            }
            if batch.elapsed_ms == 0 {
                let terminal = batch.counts.active == 0
                    && batch.counts.pending == 0
                    && batch.counts.paused == 0
                    && batch.counts.network_paused == 0;
                if terminal {
                    batch.elapsed_ms = 1;
                }
            }
            anchor_candidates.push(batch.anchor_message());
            dirty_peers.insert(batch.peer_id.clone());
            needs_save = true;
            bulks.insert(batch_id, batch);
        }
        // 消息表里旧版 bulk 预览全部移除，只保留一条批次占位消息（无文件明细）
        let before_retain = messages.len();
        messages.retain(|message| {
            !is_bulk_candidate(message) && !bulk::is_anchor_id(&message.id)
        });
        if messages.len() != before_retain {
            needs_save = true;
        }
        for mut anchor in anchor_candidates {
            let batch_id = anchor
                .batch_id
                .clone()
                .unwrap_or_default();
            if let Some(batch) = bulks.get_mut(&batch_id) {
                if batch.seq > 0 {
                    anchor.seq = batch.seq;
                } else {
                    anchor.seq = next_seq;
                    batch.seq = next_seq;
                    next_seq += 1;
                }
                if anchor.ts == 0 {
                    anchor.ts = crate::common::util::now_ms();
                }
                messages.push(anchor);
            }
        }
        messages.sort_by_key(|message| (message.seq, message.ts));
        for batch in bulks.values() {
            for entry in batch.entries.values() {
                next_seq = next_seq.max(entry.seq + 1);
            }
        }
        // keep next_seq monotonic relative to restored anchors/messages
        for message in &messages {
            next_seq = next_seq.max(message.seq + 1);
        }
        for batch in bulks.values_mut() {
            for entry in batch.entries.values_mut() {
                if entry.seq <= 0 {
                    entry.seq = next_seq;
                    next_seq += 1;
                }
            }
        }
        let id_index = build_id_index(&messages);
        let batch_index = batch::build_batch_index(&messages);
        let history = Self {
            root,
            messages: Arc::new(Mutex::new(messages)),
            id_index: Mutex::new(id_index),
            batch_index: Mutex::new(batch_index),
            bulk_batches: Arc::new(Mutex::new(bulks)),
            dirty_peer_at: Mutex::new(HashMap::new()),
            next_seq: AtomicI64::new(next_seq),
            clocks: Mutex::new(HashMap::new()),
            retrying_batches: Mutex::new(HashMap::new()),
            dirty: Arc::new(AtomicBool::new(false)),
            dirty_peers: Arc::new(Mutex::new(dirty_peers)),
            stopped: Arc::new(AtomicBool::new(false)),
        };
        if needs_save {
            history.mark_dirty();
            if history.persist_now() {
                // 迁移成功后删除旧数据文件，避免中途失败丢数据
                if legacy_present {
                    let _ = std::fs::remove_file(&legacy_path);
                }
                if legacy_dir_present {
                    let _ = std::fs::remove_dir_all(&legacy_dir);
                }
            }
        }
        history.spawn_flush_worker();
        history
    }

    /// 后台合并写：只重写有改动的设备文件，按规模拉长合并窗口
    fn spawn_flush_worker(&self) {
        let messages = self.messages.clone();
        let bulk_batches = self.bulk_batches.clone();
        let root = self.root.clone();
        let dirty = self.dirty.clone();
        let dirty_peers = self.dirty_peers.clone();
        let stopped = self.stopped.clone();
        std::thread::spawn(move || loop {
            let interval = {
                let count = messages.lock().unwrap().len();
                if count >= FLUSH_HUGE_HISTORY_THRESHOLD {
                    FLUSH_INTERVAL_HUGE_MS
                } else if count >= FLUSH_LARGE_HISTORY_THRESHOLD {
                    FLUSH_INTERVAL_LARGE_MS
                } else {
                    FLUSH_INTERVAL_SMALL_MS
                }
            };
            std::thread::sleep(Duration::from_millis(interval));
            if stopped.load(Ordering::SeqCst) {
                return;
            }
            if !dirty.swap(false, Ordering::SeqCst) {
                continue;
            }
            let peers: HashSet<String> = {
                let mut set = dirty_peers.lock().unwrap();
                std::mem::take(&mut *set)
            };
            if peers.is_empty() {
                continue;
            }
            // 锁内只克隆有改动设备的消息，立即放锁后再序列化写盘
            let grouped = {
                let messages = messages.lock().unwrap();
                group_by_peers(&messages, &peers)
            };
            for (peer_id, list) in grouped {
                if stopped.load(Ordering::SeqCst) {
                    return;
                }
                let bulks: Vec<StoredBulkRecord> = {
                    let map = bulk_batches.lock().unwrap();
                    map.values()
                        .filter(|batch| batch.peer_id == peer_id)
                        .map(bulk_record)
                        .collect()
                };
                let peer_name = list
                    .first()
                    .map(|message| message.peer_name.clone())
                    .or_else(|| bulks.first().map(|bulk| bulk.peer_name.clone()))
                    .unwrap_or_default();
                if !write_peer_file_with_bulk(&root, &peer_id, &peer_name, &list, &bulks) {
                    dirty_peers.lock().unwrap().insert(peer_id);
                    dirty.store(true, Ordering::SeqCst);
                }
            }
        });
    }

    /// 重置应用前停写并锁住消息表：删除数据文件期间后台线程无法重建历史目录
    pub fn lock_for_reset(&self) -> std::sync::MutexGuard<'_, Vec<ChatMessage>> {
        self.stopped.store(true, Ordering::SeqCst);
        self.dirty.store(false, Ordering::SeqCst);
        self.dirty_peers.lock().unwrap().clear();
        self.messages.lock().unwrap()
    }

    fn mark_dirty(&self) {
        self.dirty.store(true, Ordering::SeqCst);
    }

    fn mark_dirty_peer(&self, peer_id: &str) {
        self.dirty_peers.lock().unwrap().insert(peer_id.to_string());
        self.dirty.store(true, Ordering::SeqCst);
    }

    /// 超大规模历史下的在途进度只按固定间隔标脏，减少全量重写磁盘的次数
    fn mark_dirty_peer_throttled(&self, peer_id: &str) {
        let mut at = self.dirty_peer_at.lock().unwrap();
        let now = Instant::now();
        if let Some(last) = at.get(peer_id) {
            if now.duration_since(*last) < Duration::from_millis(PROGRESS_DIRTY_THROTTLE_MS) {
                return;
            }
        }
        at.insert(peer_id.to_string(), now);
        drop(at);
        self.mark_dirty_peer(peer_id);
    }

    /// 按状态决定标脏策略：超大规模历史的在途进度走节流，终态 / 状态切换立即落盘
    /// 调用方须已持有 messages 锁，`large_history` 由调用方传入避免重复加锁
    fn mark_transfer_dirty(&self, peer_id: &str, status: &str, large_history: bool) {
        if large_history && (status == "sending" || status == "receiving") {
            self.mark_dirty_peer_throttled(peer_id);
        } else {
            self.mark_dirty_peer(peer_id);
        }
    }

    fn mark_dirty_peers(&self, peers: impl IntoIterator<Item = String>) {
        let mut set = self.dirty_peers.lock().unwrap();
        let mut added = false;
        for peer_id in peers {
            added = set.insert(peer_id) || added;
        }
        if added {
            self.dirty.store(true, Ordering::SeqCst);
        }
    }

    /// 按 id 定位下标。正常走索引 O(1)；索引与数组不同步时退回线性查找，
    /// 宁可偶发慢一次也不能让越界下标导致 panic 或写错消息。
    /// 调用方须已持有 messages 锁，锁顺序固定为 messages → id_index。
    fn find_position_locked(&self, messages: &[ChatMessage], id: &str) -> Option<usize> {
        let indexed = self.id_index.lock().unwrap().get(id).copied();
        if let Some(position) = indexed {
            if messages.get(position).map(|message| message.id.as_str()) == Some(id) {
                return Some(position);
            }
        }
        messages.iter().position(|message| message.id == id)
    }

    /// 立即把内存中的历史按设备全部落盘（退出前或加载修正时使用）
    pub fn persist_now(&self) -> bool {
        // 先清脏再取快照：快照之后的新修改会重新标脏，下次继续写，避免丢更新
        self.dirty.store(false, Ordering::SeqCst);
        let peers: HashSet<String> = {
            let mut set = self.dirty_peers.lock().unwrap();
            std::mem::take(&mut *set)
        };
        let grouped = {
            let messages = self.messages.lock().unwrap();
            // 全部消息涉及的设备都写；已清空的设备（在 peers 里但已无消息）也要写空/删文件
            let mut all: HashSet<String> = peers;
            all.extend(messages.iter().map(|message| message.peer_id.clone()));
            group_by_peers(&messages, &all)
        };
        let bulk_by_peer: HashMap<String, Vec<StoredBulkRecord>> = {
            let map = self.bulk_batches.lock().unwrap();
            let mut by_peer: HashMap<String, Vec<StoredBulkRecord>> = HashMap::new();
            for batch in map.values() {
                by_peer
                    .entry(batch.peer_id.clone())
                    .or_default()
                    .push(bulk_record(batch));
            }
            by_peer
        };
        let mut ok = true;
        let mut all_peers: HashSet<String> = grouped.keys().cloned().collect();
        all_peers.extend(bulk_by_peer.keys().cloned());
        for peer_id in all_peers {
            let list = grouped.get(&peer_id).cloned().unwrap_or_default();
            let bulks = bulk_by_peer.get(&peer_id).cloned().unwrap_or_default();
            let peer_name = list
                .first()
                .map(|message| message.peer_name.clone())
                .or_else(|| bulks.first().map(|bulk| bulk.peer_name.clone()))
                .unwrap_or_default();
            if !write_peer_file_with_bulk(&self.root, &peer_id, &peer_name, &list, &bulks) {
                ok = false;
                self.dirty_peers.lock().unwrap().insert(peer_id);
            }
        }
        if !ok {
            self.dirty.store(true, Ordering::SeqCst);
        }
        ok
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn load_materializes_pending_scan_files_as_retryable_failures() {
        let base = std::env::temp_dir().join(format!("lanlink-history-{}", uuid::Uuid::new_v4()));
        let root = base.join("root");
        let data_dir = base.join("data");
        let file = root
            .join("device-peer1")
            .join("message")
            .join("data.json");
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::create_dir_all(&data_dir).unwrap();
        let raw = r#"[
            {
                "recordType": "bulk",
                "batchId": "batch-1",
                "peerId": "peer-1",
                "peerName": "peer",
                "direction": "out",
                "kind": "file",
                "batchTotal": 3,
                "total": 3,
                "totalBytes": 300,
                "transferred": 0,
                "counts": {"pending": 2, "active": 1},
                "canceled": false,
                "ts": 100,
                "seq": 1,
                "files": [],
                "retryEntries": [],
                "pendingFiles": [
                    [40, "C:/src/a.txt", "src/a.txt"],
                    [41, "C:/src/b.txt", null],
                    [42, "C:/src/c.txt", "src/c.txt"]
                ]
            }
        ]"#;
        std::fs::write(&file, raw).unwrap();

        let history = History::load(root.clone(), data_dir);
        let messages = history.batch_messages("batch-1", "out");
        assert_eq!(messages.len(), 3);
        assert!(messages
            .iter()
            .all(|message| message.status == "failed" && message.file_path.is_some()));
        let by_id: HashMap<&str, &ChatMessage> = messages
            .iter()
            .map(|message| (message.id.as_str(), message))
            .collect();
        assert_eq!(
            by_id["batch-1-40"].file_name.as_deref(),
            Some("a.txt")
        );
        assert_eq!(by_id["batch-1-41"].rel_path, None);
        let summary = history
            .batch_summaries(&["batch-1".to_string()])
            .into_iter()
            .next()
            .unwrap();
        assert_eq!(summary.failed, 3);
        assert_eq!(summary.pending, 0);

        let persisted: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        let record = &persisted[0];
        assert!(record.get("pendingFiles").is_none());
        assert_eq!(record["retryEntries"].as_array().unwrap().len(), 3);

        drop(history.lock_for_reset());
        let _ = std::fs::remove_dir_all(&base);
    }
}
