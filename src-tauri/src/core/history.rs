use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use std::collections::{BTreeMap, HashMap, HashSet};

use crate::core::model::{BatchFilesPage, BatchPageMeta, BatchSummary, ChatMessage, HistoryPage};

/// 传输计时：累计传输中的时间段，暂停时间不计入
struct TransferClock {
    last: Option<Instant>,
    acc: Duration,
}

/// 批次自动重传标记的兜底有效期：对端异常退出时避免接收端永久停在传输态
const BATCH_RETRY_TTL_SECS: u64 = 300;
/// 历史较小时保持较快落盘，较大时全量序列化成本高，拉长合并窗口
const FLUSH_INTERVAL_SMALL_MS: u64 = 400;
const FLUSH_INTERVAL_LARGE_MS: u64 = 1500;
const FLUSH_LARGE_HISTORY_THRESHOLD: usize = 2000;

/// 构建 id → 数组下标索引；数组结构变化（push / retain / sort）后必须同步重建
fn build_id_index(messages: &[ChatMessage]) -> HashMap<String, usize> {
    messages
        .iter()
        .enumerate()
        .map(|(position, message)| (message.id.clone(), position))
        .collect()
}

/// 聊天记录，持久化到 app_data/history.json
pub struct History {
    path: PathBuf,
    messages: Arc<Mutex<Vec<ChatMessage>>>,
    /// id → messages 下标：几十万文件的批量传输里，逐条 upsert / 进度回写
    /// 若每次线性扫描会退化成 O(n²)，这里把按 id 查找降到 O(1)。
    /// 与 messages 用同一把外层锁保护：先锁 messages、再锁本索引，顺序固定避免死锁。
    id_index: Mutex<HashMap<String, usize>>,
    /// 本机下一条消息的单调序号，仅存在于内存中
    next_seq: AtomicI64,
    /// 各文件消息的传输计时器，仅在传输期间存在
    clocks: Mutex<HashMap<String, TransferClock>>,
    /// 正在自动重传失败文件的批次，带过期时间避免对端异常退出后永久停留
    retrying_batches: Mutex<HashMap<String, Instant>>,
    /// 有未落盘的修改；后台线程按固定间隔合并写入，避免每次变更都重写整份历史
    dirty: Arc<AtomicBool>,
    /// 重置应用时置位：停掉后台合并写，删除数据文件期间不允许重建 history.json
    stopped: Arc<AtomicBool>,
}

impl History {
    pub fn load(path: PathBuf) -> Self {
        let mut messages: Vec<ChatMessage> = std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Vec<ChatMessage>>(&raw).ok())
            .unwrap_or_default();
        let mut needs_save = false;
        messages.sort_by_key(|message| (message.seq, message.ts));
        let mut next_seq = 1i64;
        for (index, message) in messages.iter_mut().enumerate() {
            if message.seq <= 0 {
                message.seq = index as i64 + 1;
                needs_save = true;
            }
            if message.sender_ts == 0 {
                message.sender_ts = message.ts;
                needs_save = true;
            }
            // 上次退出时正在补发的文本消息恢复为待发，等对方上线后重试
            if message.direction == "out"
                && message.kind == "text"
                && message.status == "sending"
            {
                message.status = "pending".to_string();
                needs_save = true;
            }
            // 上次退出时仍在发送、或排队等待上线的文件：统一标记为失败并保留 transferred 断点，
            // 由用户在消息卡片上手动点“继续发送 / 重新发送”，不再等上线自动发送。
            if message.direction == "out"
                && message.kind == "file"
                && (message.status == "sending" || message.status == "pending")
            {
                message.status = "failed".to_string();
                message.error_message = Some(crate::common::i18n::tr("common.transferInterrupted"));
                needs_save = true;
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
                needs_save = true;
            }
            next_seq = next_seq.max(message.seq + 1);
        }
        let id_index = build_id_index(&messages);
        let history = Self {
            path,
            messages: Arc::new(Mutex::new(messages)),
            id_index: Mutex::new(id_index),
            next_seq: AtomicI64::new(next_seq),
            clocks: Mutex::new(HashMap::new()),
            retrying_batches: Mutex::new(HashMap::new()),
            dirty: Arc::new(AtomicBool::new(false)),
            stopped: Arc::new(AtomicBool::new(false)),
        };
        if needs_save {
            history.persist_now();
        }
        history.spawn_flush_worker();
        history
    }

    /// 后台合并写：历史条目多时全量序列化很贵，按规模拉长合并窗口
    fn spawn_flush_worker(&self) {
        let messages = self.messages.clone();
        let path = self.path.clone();
        let dirty = self.dirty.clone();
        let stopped = self.stopped.clone();
        std::thread::spawn(move || loop {
            let interval = {
                let count = messages.lock().unwrap().len();
                if count >= FLUSH_LARGE_HISTORY_THRESHOLD {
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
            // 先在锁内克隆快照、立即放锁，再到锁外序列化：
            // 上万条历史序列化耗时数毫秒到数百毫秒，持锁序列化会卡住所有上传任务的历史写入
            let snapshot = messages.lock().unwrap().clone();
            let raw = match serde_json::to_string(&snapshot) {
                Ok(raw) => raw,
                Err(_) => continue,
            };
            drop(snapshot);
            // 重置应用删除数据文件后不允许写回：落盘前再查一次停写标记
            if stopped.load(Ordering::SeqCst) {
                return;
            }
            let tmp = path.with_extension("json.tmp");
            if std::fs::write(&tmp, raw).is_ok() {
                let _ = std::fs::rename(&tmp, &path);
            }
        });
    }

    /// 重置应用前停写并锁住消息表：删除数据文件期间后台线程无法重建 history.json
    pub fn lock_for_reset(&self) -> std::sync::MutexGuard<'_, Vec<ChatMessage>> {
        self.stopped.store(true, Ordering::SeqCst);
        self.dirty.store(false, Ordering::SeqCst);
        self.messages.lock().unwrap()
    }

    fn mark_dirty(&self) {
        self.dirty.store(true, Ordering::SeqCst);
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

    /// 立即把内存中的历史落盘（退出前或加载修正时使用）
    pub fn persist_now(&self) {
        // 先清脏再取快照：快照之后的新修改会重新标脏，下次继续写，避免丢更新
        self.dirty.store(false, Ordering::SeqCst);
        // 锁内克隆、锁外序列化，避免序列化期间阻塞其他历史读写
        let snapshot = self.messages.lock().unwrap().clone();
        let raw = match serde_json::to_string(&snapshot) {
            Ok(raw) => raw,
            Err(_) => {
                self.dirty.store(true, Ordering::SeqCst);
                return;
            }
        };
        let tmp = self.path.with_extension("json.tmp");
        if std::fs::write(&tmp, raw).is_ok() {
            let _ = std::fs::rename(&tmp, &self.path);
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
                Some(current) if current.seq <= message.seq => *current = message.clone(),
                Some(_) => {}
                None => {
                    latest.insert(message.peer_id.clone(), message.clone());
                }
            }
        }
        latest.into_values().collect()
    }

    /// 按游标分页读取单个会话的记录：before_id 之前的 limit 条，结果按本机写入顺序升序
    pub fn page(&self, peer_id: &str, before_id: Option<&str>, limit: usize) -> HistoryPage {
        let messages = self.messages.lock().unwrap();
        let mut list: Vec<ChatMessage> = messages
            .iter()
            .filter(|message| message.peer_id == peer_id)
            .cloned()
            .collect();
        list.sort_by_key(|message| (message.seq, message.ts));

        let end = match before_id {
            Some(id) => list
                .iter()
                .position(|message| message.id == id)
                .unwrap_or(list.len()),
            None => list.len(),
        };
        let start = end.saturating_sub(limit);
        let page_messages = list[start..end].to_vec();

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
            .filter_map(|batch_id| {
                batch_summary(&messages, &batch_id, self.is_batch_retrying(&batch_id))
            })
            .collect();

        HistoryPage {
            messages: page_messages,
            batches,
            has_more: start > 0,
        }
    }

    /// 指定方向与批次的文件消息：只克隆匹配项，避免为了一个批次复制整份历史
    pub fn batch_messages(&self, batch_id: &str, direction: &str) -> Vec<ChatMessage> {
        self.messages
            .lock()
            .unwrap()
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

    /// 指定批次的当前摘要：传输期间前端按批号向后端对账，避免漏事件后卡片一直停在未完成
    pub fn batch_summaries(&self, batch_ids: &[String]) -> Vec<BatchSummary> {
        let messages = self.messages.lock().unwrap();
        batch_ids
            .iter()
            .filter_map(|batch_id| {
                batch_summary(&messages, batch_id, self.is_batch_retrying(batch_id))
            })
            .collect()
    }

    /// 按批次分页读取文件，并附带当前页文件是否存在
    pub fn batch_page(&self, batch_id: &str, offset: usize, limit: usize) -> BatchFilesPage {
        let mut all: Vec<ChatMessage> = self
            .messages
            .lock()
            .unwrap()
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
            has_more: end < total,
        }
    }

    /// 同 id 的消息会被覆盖（用于更新传输状态），序号只在首次写入时分配。
    /// 返回实际写入的消息副本（seq 已正确赋值）。
    pub fn upsert(&self, message: ChatMessage) -> ChatMessage {
        let mut messages = self.messages.lock().unwrap();
        let before = messages.len();
        let stored = self.upsert_locked(&mut messages, message);
        // 仅新增且尾部乱序时才全量排序；更新已有消息或顺序追加都不需要
        if messages.len() != before && messages.len() > 1 {
            let n = messages.len();
            let prev = (messages[n - 2].seq, messages[n - 2].ts);
            let last = (messages[n - 1].seq, messages[n - 1].ts);
            if last < prev {
                messages.sort_by_key(|m| (m.seq, m.ts));
                *self.id_index.lock().unwrap() = build_id_index(&messages);
            }
        }
        self.mark_dirty();
        stored
    }

    /// 批量写入：一次加锁、一次排序、一次标脏，用于批量发送/离线排队
    /// 内部维护 id→下标索引，把逐条线性查找变成 O(1)，上万文件的批量写入不再 O(n²)
    pub fn upsert_many(&self, items: Vec<ChatMessage>) -> Vec<ChatMessage> {
        if items.is_empty() {
            return Vec::new();
        }
        let mut messages = self.messages.lock().unwrap();
        // 复用常驻索引，不再每次 upsert_many 都重建整份 HashMap
        let mut index = self.id_index.lock().unwrap();
        // 只有新增消息才可能打乱顺序：纯状态更新不排序，避免整批暂停 / 继续时重排全部历史
        let mut appended = false;
        let mut unordered = false;
        let stored: Vec<ChatMessage> = items
            .into_iter()
            .map(|message| {
                let mut stored = message.clone();
                match index.get(&message.id).copied() {
                    Some(position) => {
                        let existing = &mut messages[position];
                        // 已取消是终态：在途任务迟到的暂停/失败/进度回写不得把它复活。
                        // 状态与进度都以已落盘的 canceled 为准，其余字段正常更新。
                        if existing.status == "canceled" {
                            stored.status = "canceled".to_string();
                            stored.transferred = existing.transferred;
                        }
                        self.apply_transfer_clock(&mut stored);
                        stored.seq = existing.seq;
                        stored.duration_ms = stored.duration_ms.max(existing.duration_ms);
                        if stored.sender_ts == 0 && existing.sender_ts != 0 {
                            stored.sender_ts = existing.sender_ts;
                        }
                        *existing = stored.clone();
                    }
                    None => {
                        self.assign_seq(&mut stored);
                        self.apply_transfer_clock(&mut stored);
                        if let Some(last) = messages.last() {
                            if (stored.seq, stored.ts) < (last.seq, last.ts) {
                                unordered = true;
                            }
                        }
                        index.insert(stored.id.clone(), messages.len());
                        messages.push(stored.clone());
                        appended = true;
                    }
                }
                stored
            })
            .collect();
        if appended && unordered {
            messages.sort_by_key(|m| (m.seq, m.ts));
            *index = build_id_index(&messages);
        }
        drop(index);
        self.mark_dirty();
        stored
    }

    /// 首次写入时分配序号；带发送时间戳的补齐为本地时间
    fn assign_seq(&self, stored: &mut ChatMessage) {
        if stored.seq <= 0 {
            stored.seq = self.next_seq.load(Ordering::SeqCst);
            self.next_seq.store(stored.seq + 1, Ordering::SeqCst);
        } else {
            let current = self.next_seq.load(Ordering::SeqCst);
            self.next_seq
                .store(current.max(stored.seq + 1), Ordering::SeqCst);
        }
        if stored.sender_ts == 0 {
            stored.sender_ts = stored.ts;
        }
    }

    fn upsert_locked(&self, messages: &mut Vec<ChatMessage>, message: ChatMessage) -> ChatMessage {
        let mut stored = message.clone();
        let position = self.find_position_locked(messages, &message.id);
        if let Some(position) = position {
            let existing = &mut messages[position];
            // 已取消是终态：迟到的回写不得改变状态与进度（与 update_transfer / upsert_many 一致）
            if existing.status == "canceled" {
                stored.status = "canceled".to_string();
                stored.transferred = existing.transferred;
            }
            self.apply_transfer_clock(&mut stored);
            stored.seq = existing.seq;
            stored.duration_ms = stored.duration_ms.max(existing.duration_ms);
            if stored.sender_ts == 0 && existing.sender_ts != 0 {
                stored.sender_ts = existing.sender_ts;
            }
            *existing = stored.clone();
        } else {
            self.assign_seq(&mut stored);
            self.apply_transfer_clock(&mut stored);
            messages.push(stored.clone());
            self.id_index
                .lock()
                .unwrap()
                .insert(stored.id.clone(), messages.len() - 1);
        }
        stored
    }

    /// 更新传输进度与状态（发送过程中节流写入）
    /// 已取消的文件是终态：在途分片的迟到进度回写不能把它覆盖回 sending，
    /// 否则刷新后卡片会以“传输中”复活，而取消标记已被 worker 清理，表现为取消不掉。
    pub fn update_transfer(&self, id: &str, transferred: u64, status: &str) -> Option<ChatMessage> {
        let mut messages = self.messages.lock().unwrap();
        let position = self.find_position_locked(&messages, id)?;
        let message = &mut messages[position];
        if message.status == "canceled" {
            return Some(message.clone());
        }
        message.transferred = transferred;
        message.status = status.to_string();
        self.apply_transfer_clock(message);
        let stored = message.clone();
        self.mark_dirty();
        Some(stored)
    }

    /// 只更新传输状态，保留已记录的进度
    /// 已取消是终态：迟到回写不能把 canceled 改成 failed / paused 等状态
    pub fn set_status(&self, id: &str, status: &str) -> Option<ChatMessage> {
        let mut messages = self.messages.lock().unwrap();
        let position = self.find_position_locked(&messages, id)?;
        let message = &mut messages[position];
        if message.status == "canceled" {
            return Some(message.clone());
        }
        message.status = status.to_string();
        self.apply_transfer_clock(message);
        let stored = message.clone();
        self.mark_dirty();
        Some(stored)
    }

    /// 更新传输状态并写入失败原因，其余语义与 set_status 一致
    pub fn set_status_with_error(
        &self,
        id: &str,
        status: &str,
        error_message: Option<String>,
    ) -> Option<ChatMessage> {
        let mut messages = self.messages.lock().unwrap();
        let position = self.find_position_locked(&messages, id)?;
        let message = &mut messages[position];
        if message.status == "canceled" {
            return Some(message.clone());
        }
        message.status = status.to_string();
        message.error_message = error_message;
        self.apply_transfer_clock(message);
        let stored = message.clone();
        self.mark_dirty();
        Some(stored)
    }

    /// 批量更新传输状态（发送端整批取消用）：一次扫描完成，返回实际发生变化的消息。
    /// 改动仍在传输链路上的文件（pending/sending/receiving/paused）以及失败文件（failed）——
    /// 失败文件必须能被改成 canceled 落盘，否则重启后仍会以 failed 重新出现，且会被自动重传再次拉起。
    /// 已完成（done）的文件不动。
    pub fn set_transfer_status_many(&self, ids: &[String], status: &str) -> Vec<ChatMessage> {
        if ids.is_empty() {
            return Vec::new();
        }
        let wanted: HashSet<&str> = ids.iter().map(String::as_str).collect();
        let mut messages = self.messages.lock().unwrap();
        let mut changed = Vec::new();
        for message in messages.iter_mut() {
            if !wanted.contains(message.id.as_str()) || message.status == status {
                continue;
            }
            if !matches!(
                message.status.as_str(),
                "pending" | "sending" | "receiving" | "paused" | "failed"
            ) {
                continue;
            }
            message.status = status.to_string();
            self.apply_transfer_clock(message);
            changed.push(message.clone());
        }
        if !changed.is_empty() {
            self.mark_dirty();
        }
        changed
    }

    /// 维护文件消息的传输计时：传输中计时，暂停冻结，完成时写入耗时
    fn apply_transfer_clock(&self, message: &mut ChatMessage) {
        if message.kind != "file" {
            return;
        }
        let mut clocks = self.clocks.lock().unwrap();
        match message.status.as_str() {
            "sending" | "receiving" => {
                let clock = clocks.entry(message.id.clone()).or_insert(TransferClock {
                    last: None,
                    acc: Duration::ZERO,
                });
                if clock.last.is_none() {
                    clock.last = Some(Instant::now());
                }
            }
            "paused" | "pending" | "failed" => {
                if let Some(clock) = clocks.get_mut(&message.id) {
                    if let Some(last) = clock.last.take() {
                        clock.acc += last.elapsed();
                    }
                }
            }
            "done" => {
                if let Some(mut clock) = clocks.remove(&message.id) {
                    if let Some(last) = clock.last.take() {
                        clock.acc += last.elapsed();
                    }
                    message.duration_ms = message
                        .duration_ms
                        .max(clock.acc.as_millis().min(u64::MAX as u128) as u64);
                }
            }
            _ => {}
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
        list.sort_by_key(|message| (message.seq, message.ts));
        list
    }

    /// 设备是否有待补发的消息（文本或离线排队的文件）
    pub fn has_pending(&self, peer_id: &str) -> bool {
        self.messages.lock().unwrap().iter().any(|message| {
            message.peer_id == peer_id
                && message.direction == "out"
                && message.status == "pending"
        })
    }

    /// 按 id 取单条消息的轻量快照
    pub fn get(&self, id: &str) -> Option<ChatMessage> {
        let messages = self.messages.lock().unwrap();
        let position = self.find_position_locked(&messages, id)?;
        messages.get(position).cloned()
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
        self.messages
            .lock()
            .unwrap()
            .iter()
            .rev()
            .find(|message| message.peer_id == peer_id)
            .map(|message| message.peer_name.clone())
    }

    /// 设置消息的收藏状态，只修改目标字段，避免整条覆盖丢失其他状态
    pub fn set_favorited(&self, id: &str, favorited: bool) -> bool {
        let mut messages = self.messages.lock().unwrap();
        let Some(position) = self.find_position_locked(&messages, id) else {
            return false;
        };
        let message = &mut messages[position];
        if message.favorited == favorited {
            return false;
        }
        message.favorited = favorited;
        self.mark_dirty();
        true
    }

    /// 批量设置收藏状态，返回实际发生变化的消息；一次加锁完成，避免逐条扫描全表
    pub fn set_favorited_many(&self, ids: &[String], favorited: bool) -> Vec<ChatMessage> {
        if ids.is_empty() {
            return Vec::new();
        }
        let wanted: HashSet<&str> = ids.iter().map(String::as_str).collect();
        let mut messages = self.messages.lock().unwrap();
        let mut changed = Vec::new();
        for message in messages.iter_mut() {
            if message.favorited == favorited || !wanted.contains(message.id.as_str()) {
                continue;
            }
            message.favorited = favorited;
            changed.push(message.clone());
        }
        if !changed.is_empty() {
            self.mark_dirty();
        }
        changed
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

    /// 把回收站中的消息放回历史记录：保留原序号，插入后整表按序号重排
    pub fn restore(&self, items: Vec<ChatMessage>) -> Vec<ChatMessage> {
        if items.is_empty() {
            return Vec::new();
        }
        let mut messages = self.messages.lock().unwrap();
        let restored: Vec<ChatMessage> = items
            .into_iter()
            .map(|message| self.upsert_locked(&mut messages, message))
            .collect();
        messages.sort_by_key(|message| (message.seq, message.ts));
        *self.id_index.lock().unwrap() = build_id_index(&messages);
        self.mark_dirty();
        restored
    }

    pub fn remove(&self, id: &str) {
        let mut messages = self.messages.lock().unwrap();
        let before = messages.len();
        messages.retain(|message| message.id != id);
        if messages.len() != before {
            *self.id_index.lock().unwrap() = build_id_index(&messages);
            self.mark_dirty();
        }
    }

    /// 一次移除多条消息，避免批量删除时逐条加锁重写
    pub fn remove_many(&self, ids: &[String]) {
        let removed: HashSet<&str> = ids.iter().map(String::as_str).collect();
        let mut messages = self.messages.lock().unwrap();
        let before = messages.len();
        messages.retain(|message| !removed.contains(message.id.as_str()));
        if messages.len() != before {
            *self.id_index.lock().unwrap() = build_id_index(&messages);
            self.mark_dirty();
        }
    }

    /// 清空指定设备的聊天记录；keep_favorite 为 true 时保留已收藏的文件与收藏批次
    pub fn clear_peer(&self, peer_id: &str, keep_favorite: bool, keep_batches: &HashSet<String>) {
        let mut messages = self.messages.lock().unwrap();
        let before = messages.len();
        messages.retain(|message| {
            message.peer_id != peer_id
                || (keep_favorite
                    && (message.favorited
                        || message
                            .batch_id
                            .as_deref()
                            .map(|batch_id| keep_batches.contains(batch_id))
                            .unwrap_or(false)))
        });
        if messages.len() != before {
            *self.id_index.lock().unwrap() = build_id_index(&messages);
            self.mark_dirty();
        }
    }
}

/// 汇总单个批次：只带预览文件，完整列表由批次分页接口按需拉取。
/// 一次遍历完成计数与预览收集，不克隆、不排序整批，避免上万文件批次在每次轮询时全量拷贝
fn batch_summary(messages: &[ChatMessage], batch_id: &str, retrying: bool) -> Option<BatchSummary> {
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
    let mut preview_files: Vec<ChatMessage> = Vec::with_capacity(40);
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
        if preview_files.len() < 40 {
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
        preview_files,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn out_file(id: &str, status: &str) -> ChatMessage {
        serde_json::from_value(json!({
            "id": id,
            "peerId": "peer",
            "peerName": "设备",
            "direction": "out",
            "kind": "file",
            "text": null,
            "fileName": id,
            "fileSize": 100,
            "filePath": "/tmp/x",
            "status": status,
            "ts": 1,
            "batchId": "batch-1",
        }))
        .unwrap()
    }

    fn history_with(messages: Vec<ChatMessage>) -> History {
        let path = std::env::temp_dir().join(format!(
            "lanlink_history_test_{}_{}.json",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        std::fs::write(&path, serde_json::to_string(&messages).unwrap()).unwrap();
        History::load(path)
    }

    #[test]
    fn cancel_marks_failed_file_canceled_but_leaves_done_untouched() {
        let history = history_with(vec![
            out_file("failed-one", "failed"),
            out_file("sending-one", "sending"),
            out_file("done-one", "done"),
        ]);
        let ids = vec![
            "failed-one".to_string(),
            "sending-one".to_string(),
            "done-one".to_string(),
        ];
        let changed = history.set_transfer_status_many(&ids, "canceled");

        let changed_ids: HashSet<_> = changed.iter().map(|m| m.id.as_str()).collect();
        // failed 必须能被取消，否则重启后仍以 failed 重新出现并被重传拉起
        assert!(changed_ids.contains("failed-one"));
        assert!(changed_ids.contains("sending-one"));
        // 已完成的文件不能被取消状态覆盖
        assert!(!changed_ids.contains("done-one"));

        assert_eq!(history.get("failed-one").unwrap().status, "canceled");
        assert_eq!(history.get("sending-one").unwrap().status, "canceled");
        assert_eq!(history.get("done-one").unwrap().status, "done");
    }

    #[test]
    fn canceled_file_is_not_a_retry_target() {
        let history = history_with(vec![out_file("canceled-one", "canceled")]);
        history.set_transfer_status_many(&["canceled-one".to_string()], "canceled");
        // 重传只筛 status == "failed"；canceled 不会被再次入队。
        let failed: Vec<_> = history
            .batch_messages("batch-1", "out")
            .into_iter()
            .filter(|message| message.status == "failed")
            .collect();
        assert!(failed.is_empty());
    }

    #[test]
    fn late_progress_does_not_revive_canceled_file() {
        // 根因回归：取消后在途分片的迟到进度回写曾把 canceled 覆盖回 sending，
        // 导致刷新后卡片以“传输中”复活，表现为无法取消。
        let history = history_with(vec![out_file("canceled-one", "canceled")]);
        let stored = history
            .update_transfer("canceled-one", 99, "sending")
            .expect("消息应存在");
        assert_eq!(stored.status, "canceled");

        let message = history.get("canceled-one").unwrap();
        assert_eq!(message.status, "canceled", "已取消文件不得被迟到进度改回 sending");
        assert_eq!(message.transferred, 0, "已取消文件的进度也不得被回写");
    }

    #[test]
    fn late_upsert_does_not_revive_canceled_file() {
        // 根因回归：重启复发的真正原因是 worker 的 Paused/Failed 分支走 upsert 回写，
        // 而 upsert 此前没有终态保护，把落盘的 canceled 覆盖成 paused/failed。
        let history = history_with(vec![out_file("canceled-one", "canceled")]);
        let mut revived = out_file("canceled-one", "paused");
        revived.transferred = 99;
        let stored = history.upsert(revived);
        assert_eq!(stored.status, "canceled");
        assert_eq!(history.get("canceled-one").unwrap().status, "canceled");
        assert_eq!(history.get("canceled-one").unwrap().transferred, 0);
    }

    #[test]
    fn late_upsert_many_does_not_revive_canceled_file() {
        let history = history_with(vec![
            out_file("canceled-one", "canceled"),
            out_file("active-one", "sending"),
        ]);
        let mut revived = out_file("canceled-one", "failed");
        revived.transferred = 50;
        let mut normal = out_file("active-one", "paused");
        normal.transferred = 30;
        history.upsert_many(vec![revived, normal]);

        let canceled = history.get("canceled-one").unwrap();
        assert_eq!(canceled.status, "canceled");
        assert_eq!(canceled.transferred, 0);
        // 未取消的文件仍正常更新，守卫不误伤合法状态流转
        let active = history.get("active-one").unwrap();
        assert_eq!(active.status, "paused");
        assert_eq!(active.transferred, 30);
    }

    #[test]
    fn late_set_status_does_not_revive_canceled_file() {
        let history = history_with(vec![out_file("canceled-one", "canceled")]);
        let stored = history
            .set_status("canceled-one", "failed")
            .expect("消息应存在");
        assert_eq!(stored.status, "canceled");
        assert_eq!(history.get("canceled-one").unwrap().status, "canceled");
    }
}
