use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::time::{Duration, Instant};

use crate::core::model::{
    BatchFailedFile, BatchFilesPage, BatchPageMeta, BatchSummary, ChatMessage,
};

use super::{History, BATCH_RETRY_TTL_SECS};

/// 摘要预览文件数上限：与前端宫格预览保持一致
const PREVIEW_LIMIT: usize = 40;

/// 计入批次摘要的轻量字段快照：更新消息时按旧值→新值做差值，避免全表扫描
#[derive(Clone)]
pub(super) struct BatchStat {
    pub batch_id: Option<String>,
    pub status: String,
    pub pause_network: bool,
    pub incoming: bool,
    pub size: u64,
    pub transferred: u64,
    pub batch_total: Option<u32>,
    pub batch_name: Option<String>,
}

impl BatchStat {
    pub(super) fn from_message(message: &ChatMessage) -> Self {
        let size = message.file_size.unwrap_or(0);
        Self {
            batch_id: message.batch_id.clone(),
            status: message.status.clone(),
            pause_network: message.pause_reason.as_deref() == Some("network"),
            incoming: message.direction == "in",
            size,
            transferred: message.transferred.min(size),
            batch_total: message.batch_total,
            batch_name: message
                .batch_name
                .clone()
                .filter(|name| !name.trim().is_empty()),
        }
    }
}

/// 单个批次的增量统计：成员 id、各状态计数与前 40 条预览
#[derive(Default)]
pub(super) struct BatchIndex {
    ids: Vec<String>,
    done: usize,
    failed: usize,
    missing: usize,
    abandoned: usize,
    canceled: usize,
    paused: usize,
    network_paused: usize,
    pending: usize,
    active: usize,
    incoming: usize,
    total_bytes: u64,
    transferred: u64,
    /// 各 announced total 值出现的次数：取最大仍存活的作为批次总数
    announced: HashMap<u32, usize>,
    batch_name: Option<String>,
    failed_files: Vec<BatchFailedFile>,
    preview: Vec<ChatMessage>,
}

impl BatchIndex {
    fn add_stat(&mut self, stat: &BatchStat) {
        match stat.status.as_str() {
            "done" => self.done += 1,
            "failed" => self.failed += 1,
            "missing" => self.missing += 1,
            "abandoned" => self.abandoned += 1,
            "canceled" => self.canceled += 1,
            "pending" => self.pending += 1,
            "sending" | "receiving" | "confirm" => self.active += 1,
            "paused" => {
                if stat.pause_network {
                    self.network_paused += 1;
                } else {
                    self.paused += 1;
                }
            }
            _ => {}
        }
        if stat.incoming {
            self.incoming += 1;
        }
        self.total_bytes = self.total_bytes.saturating_add(stat.size);
        self.transferred = self.transferred.saturating_add(stat.transferred);
        if let Some(total) = stat.batch_total.filter(|value| *value > 0) {
            *self.announced.entry(total).or_insert(0) += 1;
        }
        if self.batch_name.is_none() {
            if let Some(name) = &stat.batch_name {
                self.batch_name = Some(name.clone());
            }
        }
    }

    fn sub_stat(&mut self, stat: &BatchStat) {
        match stat.status.as_str() {
            "done" => self.done = self.done.saturating_sub(1),
            "failed" => self.failed = self.failed.saturating_sub(1),
            "missing" => self.missing = self.missing.saturating_sub(1),
            "abandoned" => self.abandoned = self.abandoned.saturating_sub(1),
            "canceled" => self.canceled = self.canceled.saturating_sub(1),
            "pending" => self.pending = self.pending.saturating_sub(1),
            "sending" | "receiving" | "confirm" => self.active = self.active.saturating_sub(1),
            "paused" => {
                if stat.pause_network {
                    self.network_paused = self.network_paused.saturating_sub(1);
                } else {
                    self.paused = self.paused.saturating_sub(1);
                }
            }
            _ => {}
        }
        if stat.incoming {
            self.incoming = self.incoming.saturating_sub(1);
        }
        self.total_bytes = self.total_bytes.saturating_sub(stat.size);
        self.transferred = self.transferred.saturating_sub(stat.transferred);
        if let Some(total) = stat.batch_total.filter(|value| *value > 0) {
            if let Some(count) = self.announced.get_mut(&total) {
                *count = count.saturating_sub(1);
                if *count == 0 {
                    self.announced.remove(&total);
                }
            }
        }
    }

    fn announced_max(&self) -> u32 {
        self.announced.keys().copied().max().unwrap_or(0)
    }

    pub(super) fn add(&mut self, message: &ChatMessage) {
        let stat = BatchStat::from_message(message);
        self.ids.push(message.id.clone());
        self.add_stat(&stat);
        if BatchFailedFile::is_failure_status(&message.status) {
            self.failed_files.push(BatchFailedFile::from_message(message));
        }
        if self.preview.len() < PREVIEW_LIMIT {
            self.preview.push(message.clone());
        }
    }

    pub(super) fn update(&mut self, message: &ChatMessage, old: &BatchStat) {
        let new_stat = BatchStat::from_message(message);
        self.sub_stat(old);
        self.add_stat(&new_stat);
        let was_failed = BatchFailedFile::is_failure_status(&old.status);
        let is_failed = BatchFailedFile::is_failure_status(&message.status);
        match (was_failed, is_failed) {
            (true, false) => self.remove_failed(&message.id),
            (false, true) => self
                .failed_files
                .push(BatchFailedFile::from_message(message)),
            (true, true) => {
                if let Some(slot) = self.failed_files.iter_mut().find(|item| item.id == message.id)
                {
                    *slot = BatchFailedFile::from_message(message);
                }
            }
            (false, false) => {}
        }
        if let Some(slot) = self.preview.iter_mut().find(|item| item.id == message.id) {
            *slot = message.clone();
        }
    }

    pub(super) fn remove(&mut self, id: &str, stat: &BatchStat) {
        self.sub_stat(stat);
        if BatchFailedFile::is_failure_status(&stat.status) {
            self.remove_failed(id);
        }
        if let Some(position) = self.ids.iter().position(|item| item == id) {
            self.ids.remove(position);
        }
        if let Some(position) = self.preview.iter().position(|item| item.id == id) {
            self.preview.remove(position);
        }
    }

    fn remove_failed(&mut self, id: &str) {
        if let Some(position) = self.failed_files.iter().position(|item| item.id == id) {
            self.failed_files.remove(position);
        }
    }

    /// 预览中文件被删除后，从剩余成员里按顺序补齐到 40 条
    pub(super) fn refill_preview(
        &mut self,
        messages: &[ChatMessage],
        id_index: &HashMap<String, usize>,
    ) {
        if self.preview.len() >= PREVIEW_LIMIT {
            return;
        }
        let existing: HashSet<&str> = self.preview.iter().map(|item| item.id.as_str()).collect();
        // ids 顺序即 seq 顺序，补齐时跳过已在预览里的成员
        let mut collected: Vec<ChatMessage> = Vec::new();
        for id in &self.ids {
            if self.preview.len() + collected.len() >= PREVIEW_LIMIT {
                break;
            }
            if existing.contains(id.as_str()) {
                continue;
            }
            if let Some(message) = id_index.get(id).and_then(|position| messages.get(*position)) {
                collected.push(message.clone());
            }
        }
        self.preview.extend(collected);
    }

    pub(super) fn is_empty(&self) -> bool {
        self.ids.is_empty()
    }

    pub(super) fn is_settled(&self) -> bool {
        self.active == 0
    }

    pub(super) fn to_summary(&self, batch_id: &str, retrying: bool) -> Option<BatchSummary> {
        // 与 batch_summary 全表计算保持同一口径：发送端总数只在入站 / 在途 / 重传期间撑大总数
        let announced = if self.incoming > 0 || self.active > 0 || retrying {
            self.announced_max() as usize
        } else {
            0
        };
        let total = self.ids.len().max(announced);
        if total <= 1 {
            return None;
        }
        Some(BatchSummary {
            batch_id: batch_id.to_string(),
            batch_name: self.batch_name.clone(),
            peer_id: String::new(),
            peer_name: String::new(),
            direction: String::new(),
            ts: 0,
            seq: 0,
            sender_ts: 0,
            elapsed_ms: 0,
            total,
            done: self.done,
            failed: self.failed,
            missing: self.missing,
            abandoned: self.abandoned,
            canceled: self.canceled,
            paused: self.paused,
            network_paused: self.network_paused,
            transferred: self.transferred,
            total_bytes: self.total_bytes,
            pending: self.pending,
            retrying,
            scanning: false,
            failed_files: self.failed_files.clone(),
            preview_files: self.preview.clone(),
        })
    }
}

/// 从完整消息表构建批次索引（加载 / 恢复 / 重排后重建）
pub(super) fn build_batch_index(messages: &[ChatMessage]) -> HashMap<String, BatchIndex> {
    let mut index: HashMap<String, BatchIndex> = HashMap::new();
    for message in messages {
        if crate::core::history::is_bulk_candidate(message) {
            continue;
        }
        let Some(batch_id) = message.batch_id.as_deref() else {
            continue;
        };
        index.entry(batch_id.to_string()).or_default().add(message);
    }
    index
}

/// 新消息加入批次索引
pub(super) fn index_add(index: &mut HashMap<String, BatchIndex>, message: &ChatMessage) {
    if crate::core::history::is_bulk_candidate(message) {
        return;
    }
    if let Some(batch_id) = message.batch_id.as_deref() {
        index.entry(batch_id.to_string()).or_default().add(message);
    }
}

/// 更新已有消息的索引计数；批次号变化时从旧批次摘除并加入新批次
pub(super) fn index_update(
    index: &mut HashMap<String, BatchIndex>,
    message: &ChatMessage,
    old: &BatchStat,
) {
    if crate::core::history::is_bulk_candidate(message) {
        return;
    }
    match (old.batch_id.as_deref(), message.batch_id.as_deref()) {
        (Some(old_id), Some(new_id)) if old_id == new_id => {
            if let Some(entry) = index.get_mut(new_id) {
                entry.update(message, old);
            }
        }
        (old_id, new_id) => {
            if let Some(old_id) = old_id {
                if let Some(entry) = index.get_mut(old_id) {
                    entry.remove(&message.id, old);
                }
            }
            if let Some(new_id) = new_id {
                index.entry(new_id.to_string()).or_default().add(message);
            }
        }
    }
}

impl History {
    /// 指定方向与批次的文件消息：优先走批次索引，缺失时回退全表过滤
    pub fn batch_messages(&self, batch_id: &str, direction: &str) -> Vec<ChatMessage> {
        {
            let bulks = self.bulk_batches.lock().unwrap();
            if let Some(batch) = bulks.get(batch_id) {
                return batch.messages(direction);
            }
        }
        let messages = self.messages.lock().unwrap();
        let id_index = self.id_index.lock().unwrap();
        let batches = self.batch_index.lock().unwrap();
        if let Some(entry) = batches.get(batch_id) {
            return entry
                .ids
                .iter()
                .filter_map(|id| {
                    id_index
                        .get(id)
                        .and_then(|position| messages.get(*position))
                        .filter(|message| message.direction == direction)
                        .cloned()
                })
                .collect();
        }
        drop(batches);
        drop(id_index);
        messages
            .iter()
            .filter(|message| {
                message.direction == direction && message.batch_id.as_deref() == Some(batch_id)
            })
            .cloned()
            .collect()
    }

    /// 标记批次正在自动重传：两端批次卡片据此保持传输态，不提前落九宫格
    pub fn set_batch_retrying(&self, batch_id: &str, retrying: bool) {
        let mut batches = self.retrying_batches.lock().unwrap();
        if retrying {
            batches.insert(
                batch_id.to_string(),
                Instant::now() + Duration::from_secs(BATCH_RETRY_TTL_SECS),
            );
        } else {
            batches.remove(batch_id);
        }
    }

    /// 批次是否仍在自动重传；超过兜底时限视为已结束，避免对端异常退出后卡片永久卡住
    pub fn is_batch_retrying(&self, batch_id: &str) -> bool {
        let mut batches = self.retrying_batches.lock().unwrap();
        match batches.get(batch_id) {
            Some(until) if Instant::now() < *until => true,
            Some(_) => {
                batches.remove(batch_id);
                false
            }
            None => false,
        }
    }

    /// 指定批次的当前摘要：优先读增量缓存，缺失时回退全表计算并回填缓存
    pub fn batch_summaries(&self, batch_ids: &[String]) -> Vec<BatchSummary> {
        if batch_ids.is_empty() {
            return Vec::new();
        }
        let mut results: Vec<Option<BatchSummary>> = vec![None; batch_ids.len()];
        let mut missing: Vec<usize> = Vec::new();
        {
            let mut bulks = self.bulk_batches.lock().unwrap();
            for (slot, batch_id) in batch_ids.iter().enumerate() {
                if let Some(batch) = bulks.get_mut(batch_id) {
                    results[slot] = batch.to_summary(self.is_batch_retrying(batch_id));
                } else {
                    missing.push(slot);
                }
            }
        }
        if missing.is_empty() {
            return results.into_iter().flatten().collect();
        }
        {
            let batches = self.batch_index.lock().unwrap();
            let pending_slots = std::mem::take(&mut missing);
            for slot in pending_slots {
                let batch_id = &batch_ids[slot];
                match batches.get(batch_id) {
                    Some(entry) => {
                        results[slot] = entry.to_summary(batch_id, self.is_batch_retrying(batch_id));
                    }
                    None => missing.push(slot),
                }
            }
        }
        if !missing.is_empty() {
            let messages = self.messages.lock().unwrap();
            let mut backfill: HashMap<String, BatchIndex> = HashMap::new();
            for &slot in &missing {
                let batch_id = &batch_ids[slot];
                let retrying = self.is_batch_retrying(batch_id);
                let summary = batch_summary(&messages, batch_id, retrying);
                if let Some(summary) = summary {
                    let mut entry = BatchIndex::default();
                    for message in messages
                        .iter()
                        .filter(|message| message.batch_id.as_deref() == Some(batch_id.as_str()))
                    {
                        entry.add(message);
                    }
                    backfill.insert(batch_id.clone(), entry);
                    results[slot] = Some(summary);
                }
            }
            if !backfill.is_empty() {
                self.batch_index.lock().unwrap().extend(backfill);
            }
        }
        results.into_iter().flatten().collect()
    }

    /// 单个批次摘要：调用方已持有 messages 锁时使用，避免重复加锁与全表扫描
    pub(super) fn summary_for_batch_locked(
        &self,
        messages: &[ChatMessage],
        batch_id: &str,
    ) -> Option<BatchSummary> {
        let retrying = self.is_batch_retrying(batch_id);
        {
            let mut bulks = self.bulk_batches.lock().unwrap();
            if let Some(batch) = bulks.get_mut(batch_id) {
                return batch.to_summary(retrying);
            }
        }
        {
            let batches = self.batch_index.lock().unwrap();
            if let Some(entry) = batches.get(batch_id) {
                return entry.to_summary(batch_id, retrying);
            }
        }
        let summary = batch_summary(messages, batch_id, retrying)?;
        let mut entry = BatchIndex::default();
        for message in messages
            .iter()
            .filter(|message| message.batch_id.as_deref() == Some(batch_id))
        {
            entry.add(message);
        }
        self.batch_index.lock().unwrap().insert(batch_id.to_string(), entry);
        Some(summary)
    }

    /// 是否 bulk 轻量批次（完整明细只在内存，历史仅保留摘要 + 40 条预览）
    pub fn is_bulk_batch(&self, batch_id: &str) -> bool {
        self.bulk_batches.lock().unwrap().contains_key(batch_id)
    }

    /// 流式扫描开始前先建摘要，让前端立刻看到批次而不是等待全量 stat / 入库
    pub fn bulk_begin(
        &self,
        batch_id: &str,
        peer_id: &str,
        peer_name: &str,
        direction: &str,
        batch_name: Option<String>,
        declared_total: u32,
    ) {
        let mut messages = self.messages.lock().unwrap();
        let mut index = self.id_index.lock().unwrap();
        let mut bulks = self.bulk_batches.lock().unwrap();
        if bulks.contains_key(batch_id) {
            return;
        }
        let mut created = super::bulk::BulkBatch {
            batch_id: batch_id.to_string(),
            peer_id: peer_id.to_string(),
            peer_name: peer_name.to_string(),
            direction: direction.to_string(),
            batch_name,
            ts: crate::common::util::now_ms(),
            seq: 0,
            live_count: 0,
            declared_total,
            total_bytes: 0,
            transferred: 0,
            counts: super::bulk::BulkCounts::default(),
            scanning: true,
            user_paused: false,
            canceled: false,
            preview_ids: Vec::new(),
            entries: HashMap::new(),
            pending_files: std::collections::BTreeMap::new(),
            failed_files: Vec::new(),
            elapsed_ms: 0,
        };
        self.ensure_bulk_anchor_locked(&mut messages, &mut index, &mut created);
        bulks.insert(batch_id.to_string(), created);
        drop(bulks);
        drop(index);
        drop(messages);
        self.mark_dirty_peer(peer_id);
    }

    /// 追加不保留明细的小文件计数：这些文件参与批次汇总，同时记录最小恢复路径；
    pub fn bulk_add_scan_progress(
        &self,
        batch_id: &str,
        file_count: u32,
        total_bytes: u64,
        pending_files: Vec<(u32, String, Option<String>)>,
    ) {
        if file_count == 0 && total_bytes == 0 && pending_files.is_empty() {
            return;
        }
        let mut bulks = self.bulk_batches.lock().unwrap();
        let Some(batch) = bulks.get_mut(batch_id) else {
            return;
        };
        if batch.canceled {
            return;
        }
        batch.live_count = batch.live_count.saturating_add(file_count);
        batch.total_bytes = batch.total_bytes.saturating_add(total_bytes);
        batch.counts.pending = batch.counts.pending.saturating_add(file_count);
        for (seq, file_path, rel_path) in pending_files {
            batch.pending_files.insert(
                seq,
                super::bulk::PendingBulkFile {
                    seq,
                    file_path,
                    rel_path,
                },
            );
        }

        if batch.ts == 0 {
            batch.ts = crate::common::util::now_ms();
        }
        let peer_id = batch.peer_id.clone();
        drop(bulks);
        self.mark_dirty_peer(&peer_id);
    }

    /// 扫描/入队结束：后续摘要按实际文件数展示，允许批次进入完成判定
    pub fn bulk_finish_scan(&self, batch_id: &str) {
        let mut bulks = self.bulk_batches.lock().unwrap();
        let Some(batch) = bulks.get_mut(batch_id) else {
            return;
        };
        batch.scanning = false;
        let peer_id = batch.peer_id.clone();
        drop(bulks);
        self.mark_dirty_peer(&peer_id);
    }

    /// 对端掉线：把该设备 bulk 批次里没有轻量明细的待发 / 在途计数转为网络暂停
    pub fn bulk_pause_network_untracked(&self, peer_id: &str) -> Vec<String> {
        let mut touched = Vec::new();
        let mut bulks = self.bulk_batches.lock().unwrap();
        for batch in bulks.values_mut() {
            if batch.peer_id != peer_id || batch.direction != "out" || batch.canceled {
                continue;
            }
            if batch.pause_untracked_for_network() {
                touched.push(batch.batch_id.clone());
            }
        }
        drop(bulks);
        if !touched.is_empty() {
            self.mark_dirty_peer(peer_id);
        }
        touched
    }

    /// bulk 批次方向：in 接收端，out 发送端
    pub fn bulk_direction(&self, batch_id: &str) -> Option<String> {
        self.bulk_batches
            .lock()
            .unwrap()
            .get(batch_id)
            .map(|batch| batch.direction.clone())
    }

    /// bulk 批次当前在内存中的明细 id（预览 + 大文件）：取消时用于标记在途任务
    pub fn bulk_entry_ids(&self, batch_id: &str) -> Vec<String> {
        let bulks = self.bulk_batches.lock().unwrap();
        bulks
            .get(batch_id)
            .map(|batch| batch.entries.keys().cloned().collect())
            .unwrap_or_default()
    }

    /// bulk 批次是否已取消：扫描线程与分组 worker 据此停止入队 / 结算
    pub fn is_bulk_canceled(&self, batch_id: &str) -> bool {
        self.bulk_batches
            .lock()
            .unwrap()
            .get(batch_id)
            .map(|batch| batch.canceled)
            .unwrap_or(false)
    }

    /// bulk 批次级用户暂停标记：扫描、调度、接收统一读取的只读查询
    pub fn is_bulk_user_paused(&self, batch_id: &str) -> bool {
        self.bulk_batches
            .lock()
            .unwrap()
            .get(batch_id)
            .map(|batch| batch.user_paused && !batch.canceled)
            .unwrap_or(false)
    }

    /// bulk 批次对端设备：纯小文件批次没有明细消息，需从批次记录定位
    pub fn bulk_peer_id(&self, batch_id: &str) -> Option<String> {
        self.bulk_batches
            .lock()
            .unwrap()
            .get(batch_id)
            .map(|batch| batch.peer_id.clone())
            .filter(|peer_id| !peer_id.is_empty())
    }

    /// 分组上传需要的批次公共元信息：(peer_name, batch_name, batch_total, ts)
    pub fn bulk_batch_meta(&self, batch_id: &str) -> Option<(String, Option<String>, Option<u32>, i64)> {
        let bulks = self.bulk_batches.lock().unwrap();
        let batch = bulks.get(batch_id)?;
        let batch_total = if batch.declared_total > 0 {
            Some(batch.declared_total)
        } else {
            None
        };
        Some((
            batch.peer_name.clone(),
            batch.batch_name.clone(),
            batch_total,
            batch.ts,
        ))
    }

    /// 批次是否已有消息：接收端据此判断 bulk 批次的首条占位消息是否已下发
    pub fn batch_exists(&self, batch_id: &str) -> bool {
        {
            let bulks = self.bulk_batches.lock().unwrap();
            if let Some(batch) = bulks.get(batch_id) {
                return batch.live_count > 0 || !batch.entries.is_empty() || batch.scanning;
            }
        }
        let batches = self.batch_index.lock().unwrap();
        batches
            .get(batch_id)
            .map(|entry| !entry.is_empty())
            .unwrap_or(false)
    }

    /// 批次是否已无在途传输：用于摘要事件节流窗口内判断是否需要立即补发
    pub fn batch_is_settled(&self, batch_id: &str) -> bool {
        {
            let bulks = self.bulk_batches.lock().unwrap();
            if let Some(batch) = bulks.get(batch_id) {
                // 用户暂停属于稳定展示态：暂停后摘要需立即补发，不等在途请求结束
                return batch.user_paused || (batch.counts.active == 0 && !batch.scanning);
            }
        }
        let batches = self.batch_index.lock().unwrap();
        batches
            .get(batch_id)
            .map(|entry| entry.is_settled())
            .unwrap_or(false)
    }

    /// 按批次分页读取文件，并附带当前页文件是否存在
    pub fn batch_page(&self, batch_id: &str, offset: usize, limit: usize) -> BatchFilesPage {
        {
            let bulks = self.bulk_batches.lock().unwrap();
            if let Some(batch) = bulks.get(batch_id) {
                // bulk 历史只保留前 40 条预览，分页也只提供预览范围
                return batch.page(offset, limit);
            }
        }
        let messages = self.messages.lock().unwrap();
        let id_index = self.id_index.lock().unwrap();
        let cached = {
            let batches = self.batch_index.lock().unwrap();
            batches.get(batch_id).map(|entry| {
                let total = entry.ids.len();
                let start = offset.min(total);
                let end = (offset.saturating_add(limit)).min(total);
                let files: Vec<ChatMessage> = if start < end {
                    entry.ids[start..end]
                        .iter()
                        .filter_map(|id| {
                            id_index
                                .get(id)
                                .and_then(|position| messages.get(*position))
                                .cloned()
                        })
                        .collect()
                } else {
                    Vec::new()
                };
                (files, total, end < total)
            })
        };
        let (files, total, has_more) = match cached {
            Some(value) => value,
            None => {
                // 索引缺失（异常路径）：回退全表过滤并排序
                let mut all: Vec<ChatMessage> = messages
                    .iter()
                    .filter(|message| message.batch_id.as_deref() == Some(batch_id))
                    .cloned()
                    .collect();
                all.sort_by_key(|message| (message.seq, message.ts));
                let total = all.len();
                let start = offset.min(total);
                let end = (offset.saturating_add(limit)).min(total);
                let files = if start < end {
                    all[start..end].to_vec()
                } else {
                    Vec::new()
                };
                (files, total, end < total)
            }
        };
        let metas = files
            .iter()
            .map(|message| {
                let path = message.file_path.clone().unwrap_or_default();
                let exists = !path.is_empty() && PathBuf::from(&path).is_file();
                BatchPageMeta { path, exists }
            })
            .collect();

        BatchFilesPage {
            files,
            metas,
            total,
            has_more,
        }
    }
}

/// 汇总单个批次：只带预览文件，完整列表由批次分页接口按需拉取。
/// 一次遍历完成计数与预览收集，不克隆、不排序整批，避免上万文件批次在每次轮询时全量拷贝
pub(super) fn batch_summary(messages: &[ChatMessage], batch_id: &str, retrying: bool) -> Option<BatchSummary> {
    let mut count = 0usize;
    let mut done = 0usize;
    let mut failed = 0usize;
    let mut missing = 0usize;
    let mut abandoned = 0usize;
    let mut canceled = 0usize;
    let mut paused = 0usize;
    let mut network_paused = 0usize;
    let mut pending = 0usize;
    let mut transferred = 0u64;
    let mut total_bytes = 0u64;
    let mut announced = 0u32;
    let mut incoming = false;
    let mut active = false;
    let mut batch_name: Option<String> = None;
    let mut failed_files: Vec<BatchFailedFile> = Vec::new();
    let mut preview_files: Vec<ChatMessage> = Vec::with_capacity(PREVIEW_LIMIT);
    // messages 全程按 (seq, ts) 有序，顺序遍历即可保持预览文件的原始顺序
    for message in messages {
        if message.batch_id.as_deref() != Some(batch_id) {
            continue;
        }
        count += 1;
        if message.direction == "in" {
            incoming = true;
        }
        match message.status.as_str() {
            "done" => done += 1,
            "failed" => failed += 1,
            "missing" => missing += 1,
            "abandoned" => abandoned += 1,
            "canceled" => canceled += 1,
            "paused" => {
                if message.pause_reason.as_deref() == Some("network") {
                    network_paused += 1;
                } else {
                    paused += 1;
                }
            }
            "pending" => pending += 1,
            // sending / receiving / confirm 等仍算进行中，后续完成 / 恢复事件会更新
            "sending" | "receiving" | "confirm" => active = true,
            _ => {}
        }
        transferred += message.transferred.min(message.file_size.unwrap_or(0));
        total_bytes += message.file_size.unwrap_or(0);
        if let Some(total) = message.batch_total {
            announced = announced.max(total);
        }
        if batch_name.is_none() {
            batch_name = message
                .batch_name
                .clone()
                .filter(|name| !name.trim().is_empty());
        }
        if BatchFailedFile::is_failure_status(&message.status) {
            failed_files.push(BatchFailedFile::from_message(message));
        }
        if preview_files.len() < PREVIEW_LIMIT {
            preview_files.push(message.clone());
        }
    }
    // 发送端会把批次总数随文件带过来：收齐之前总数也保持准确。
    // 整批都结束了（完成 / 失败）就回落到实际条数，避免删掉个别文件后仍显示在传；
    // 自动重传期间除外：此时还没收齐，不能提前把总数缩小导致接收端落九宫格；
    // 入站批次始终保留下发总数：文件没收齐就不能算传完，只能继续显示状态卡片
    let announced = if incoming || active || retrying {
        announced as usize
    } else {
        0
    };
    let total = count.max(announced);
    if total <= 1 {
        return None;
    }
    Some(BatchSummary {
        batch_id: batch_id.to_string(),
        batch_name,
        peer_id: String::new(),
        peer_name: String::new(),
        direction: String::new(),
        ts: 0,
        seq: 0,
        sender_ts: 0,
        elapsed_ms: 0,
        total,
        done,
        failed,
        missing,
        abandoned,
        canceled,
        paused,
        network_paused,
        transferred,
        total_bytes,
        pending,
        retrying,
        scanning: false,
        failed_files,
        preview_files,
    })
}
