use std::collections::{HashMap, HashSet, VecDeque};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::core::state::{AppState, SendControl};

/// 小文件通道并发槽：单个文件开销远大于 payload，提高并发才能跑满局域网
const SMALL_SLOTS: usize = 32;
/// 大文件通道并发槽：分片上传，按量子让出槽位，避免长期独占
const LARGE_SLOTS: usize = 2;
/// 队列快照事件最小间隔，避免上万文件逐个结束时打爆 WebView
const EVENT_INTERVAL: Duration = Duration::from_millis(300);
/// 对端冻结后的自动重试间隔：与 AppState 的不可达标记（10s）对齐，
/// 广播丢失导致 peer_online 未到达时也能恢复传输
const FREEZE_RETRY_INTERVAL: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum UploadLane {
    Small,
    Large,
}

impl UploadLane {
    pub fn for_size(size: u64) -> Self {
        if size >= super::SINGLE_UPLOAD_LIMIT {
            Self::Large
        } else {
            Self::Small
        }
    }

    fn index(self) -> usize {
        match self {
            Self::Small => 0,
            Self::Large => 1,
        }
    }

    fn slots(self) -> usize {
        match self {
            Self::Small => SMALL_SLOTS,
            Self::Large => LARGE_SLOTS,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum JobState {
    Queued,
    Running,
    Paused,
    Canceled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum WorkerOutcomeKind {
    /// 终态：释放槽位并移除队列项
    Finished,
    /// 大文件传完一个分片量子：让出槽位，放回队尾继续
    Requeue,
}

/// bulk 小文件组内的单个文件：不依赖历史明细，直接参与合批上传
#[derive(Clone)]
pub(crate) struct UploadFileItem {
    pub id: String,
    pub path: PathBuf,
    pub size: u64,
    pub file_name: String,
    pub rel_path: Option<String>,
}

#[derive(Clone)]
pub(crate) struct UploadJob {
    pub message_id: String,
    pub group_id: String,
    pub peer_id: String,
    pub batch_id: Option<String>,
    pub path: PathBuf,
    pub size: u64,
    pub lane: UploadLane,
    pub control: Arc<SendControl>,
    /// Some 表示 bulk 小文件组任务：调度器不再查历史，worker 直接用组内文件构造请求
    pub group_files: Option<Vec<UploadFileItem>>,
}

impl UploadJob {
    pub fn new(
        message_id: String,
        peer_id: String,
        batch_id: Option<String>,
        path: PathBuf,
        size: u64,
        control: Arc<SendControl>,
        lane: UploadLane,
    ) -> Self {
        Self {
            group_id: batch_id.clone().unwrap_or_else(new_group_id),
            message_id,
            peer_id,
            batch_id,
            path,
            size,
            lane,
            control,
            group_files: None,
        }
    }

    pub fn new_group(
        peer_id: String,
        batch_id: String,
        files: Vec<UploadFileItem>,
        control: Arc<SendControl>,
    ) -> Self {
        let first = &files[0];
        Self {
            group_id: batch_id.clone(),
            message_id: first.id.clone(),
            peer_id,
            batch_id: Some(batch_id),
            path: first.path.clone(),
            size: first.size,
            lane: UploadLane::Small,
            control,
            group_files: Some(files),
        }
    }

    pub fn file_count(&self) -> usize {
        self.group_files
            .as_ref()
            .map(|files| files.len())
            .unwrap_or(1)
    }
}

pub(crate) fn new_group_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

struct Job {
    group_id: String,
    lane: UploadLane,
    state: JobState,
    control: Arc<SendControl>,
}

struct Group {
    peer_id: String,
    batch_id: Option<String>,
    small: VecDeque<String>,
    large: VecDeque<String>,
    paused: HashSet<String>,
    frozen: bool,
    /// 冻结时刻，用于对端广播丢失后超时自动解冻重试
    frozen_at: Option<Instant>,
}

impl Group {
    fn lane_mut(&mut self, lane: UploadLane) -> &mut VecDeque<String> {
        match lane {
            UploadLane::Small => &mut self.small,
            UploadLane::Large => &mut self.large,
        }
    }

    /// 冻结是否已超过自动重试间隔（对端广播丢失时恢复）
    fn freeze_expired(&self, now: Instant) -> bool {
        self.frozen
            && self
                .frozen_at
                .map(|at| now.duration_since(at) >= FREEZE_RETRY_INTERVAL)
                .unwrap_or(false)
    }
}

#[derive(Default)]
struct Inner {
    groups: HashMap<String, Group>,
    /// 提交顺序，组间轮询的固定序列
    order: Vec<String>,
    jobs: HashMap<String, Job>,
    /// 在途任务（含已暂停但仍占槽的单个大文件）
    running: HashSet<String>,
    /// 派发用的完整任务参数，与轻量队列状态分离
    payloads: HashMap<String, UploadJob>,
    free: [usize; 2],
    /// 各通道的轮询游标
    cursor: [usize; 2],
    last_event: Option<Instant>,
}

impl Inner {
    fn gc(&mut self) {
        // 一次遍历收集仍有任务的组，替代此前对每个组都扫描全部 jobs 的 O(组×任务)
        let active_groups: HashSet<&str> = self.jobs.values().map(|job| job.group_id.as_str()).collect();
        self.order.retain(|id| {
            let queue_empty = self
                .groups
                .get(id)
                .map(|group| group.small.is_empty() && group.large.is_empty() && group.paused.is_empty())
                .unwrap_or(false);
            // 在途任务已从 deque 移出，仍要保留组直到 worker 收尾
            !queue_empty || active_groups.contains(id.as_str())
        });
        let keep: HashSet<&str> = self.order.iter().map(|id| id.as_str()).collect();
        self.groups.retain(|id, _| keep.contains(id.as_str()));
        if self.order.is_empty() {
            self.cursor = [0, 0];
        } else {
            self.cursor[0] %= self.order.len();
            self.cursor[1] %= self.order.len();
        }
    }
}

/// 上传队列快照：按批聚合，避免逐文件 IPC
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadQueueGroup {
    pub group_id: String,
    pub batch_id: Option<String>,
    pub peer_id: String,
    pub frozen: bool,
    pub running: usize,
    pub queued: usize,
    pub paused: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadQueueSnapshot {
    pub groups: Vec<UploadQueueGroup>,
    pub small_slots: usize,
    pub small_used: usize,
    pub large_slots: usize,
    pub large_used: usize,
    pub queued_files: usize,
    pub running_files: usize,
}

/// 全局上传调度器：队列是唯一事实来源，worker 数量受槽位限制。
/// 所有入队/暂停/取消/恢复都经由这里，不再为每个文件预建 tokio task。
pub struct UploadScheduler {
    inner: Mutex<Inner>,
}

impl UploadScheduler {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(Inner {
                free: [SMALL_SLOTS, LARGE_SLOTS],
                ..Inner::default()
            }),
        }
    }

    /// 锁中毒时继续用原有数据：单个任务 panic 不应让整个上传队列永久失效。
    fn lock_inner(&self) -> MutexGuard<'_, Inner> {
        self.inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// 批量入队。已存在的 message_id 视为恢复，直接插回队首，避免重复任务。
    pub fn enqueue(
        &self,
        app: &AppHandle,
        state: &Arc<AppState>,
        group_id: String,
        jobs: Vec<UploadJob>,
        front: bool,
    ) {
        {
            let mut inner = self.lock_inner();
            if !inner.groups.contains_key(&group_id) {
                if let Some(first) = jobs.first() {
                    inner.groups.insert(
                        group_id.clone(),
                        Group {
                            peer_id: first.peer_id.clone(),
                            batch_id: first.batch_id.clone(),
                            small: VecDeque::new(),
                            large: VecDeque::new(),
                            paused: HashSet::new(),
                            frozen: false,
                            frozen_at: None,
                        },
                    );
                }
            }
            if !jobs.is_empty() && !inner.order.contains(&group_id) {
                inner.order.push(group_id.clone());
            }
            for job in jobs {
                let id = job.message_id.clone();
                let lane = job.lane;
                let control = job.control.clone();
                if let Some(group) = inner.groups.get_mut(&group_id) {
                    group.paused.remove(&id);
                }
                let existing = inner.jobs.get(&id).map(|job| (job.state, job.lane));
                if let Some((old_state, old_lane)) = existing {
                    if old_state != JobState::Running {
                        if let Some(job) = inner.jobs.get_mut(&id) {
                            job.state = JobState::Queued;
                            job.control = control.clone();
                        }
                        if let Some(group) = inner.groups.get_mut(&group_id) {
                            let deque = group.lane_mut(old_lane);
                            if !deque.contains(&id) {
                                if front {
                                    deque.push_front(id.clone());
                                } else {
                                    deque.push_back(id.clone());
                                }
                            }
                        }
                    }
                    if let Some(payload) = inner.payloads.get_mut(&id) {
                        payload.control = control;
                    }
                    continue;
                }
                if let Some(group) = inner.groups.get_mut(&group_id) {
                    let deque = group.lane_mut(lane);
                    if front {
                        deque.push_front(id.clone());
                    } else {
                        deque.push_back(id.clone());
                    }
                }
                inner.jobs.insert(
                    id.clone(),
                    Job {
                        group_id: group_id.clone(),
                        lane,
                        state: JobState::Queued,
                        control: control.clone(),
                    },
                );
                inner.payloads.insert(id, job);
            }
            inner.gc();
        }
        self.pump(app, state);
        self.emit(app, true);
    }

    pub fn pause_ids(&self, app: &AppHandle, ids: &[String]) {
        {
            let mut inner = self.lock_inner();
            for id in ids {
                let info = inner.jobs.get(id).map(|job| (job.group_id.clone(), job.lane, job.state, job.control.clone()));
                let Some((group_id, lane, state, control)) = info else { continue };
                match state {
                    JobState::Running => {
                        let _ = control.set_paused(true);
                        if let Some(job) = inner.jobs.get_mut(id) {
                            job.state = JobState::Paused;
                        }
                    }
                    JobState::Queued => {
                        if let Some(job) = inner.jobs.get_mut(id) {
                            job.state = JobState::Paused;
                        }
                        if let Some(group) = inner.groups.get_mut(&group_id) {
                            group.lane_mut(lane).retain(|item| item != id);
                            group.paused.insert(id.clone());
                        }
                    }
                    _ => {}
                }
            }
        }
        self.emit(app, true);
    }

    pub fn pause_group(&self, app: &AppHandle, group_id: &str) {
        let ids: Vec<String> = {
            let inner = self.lock_inner();
            inner
                .jobs
                .iter()
                .filter(|(_, job)| job.group_id == group_id)
                .map(|(id, _)| id.clone())
                .collect()
        };
        self.pause_ids(app, &ids);
    }

    pub fn resume_ids(&self, app: &AppHandle, state: &Arc<AppState>, ids: &[String]) {
        {
            let mut inner = self.lock_inner();
            for id in ids {
                let info = inner.jobs.get(id).map(|job| (job.group_id.clone(), job.lane, job.state));
                let Some((group_id, lane, state_of_job)) = info else { continue };
                if state_of_job != JobState::Paused {
                    continue;
                }
                if inner.running.contains(id) {
                    let control = inner.jobs.get(id).map(|job| job.control.clone()).unwrap();
                    let _ = control.set_paused(false);
                    inner.jobs.get_mut(id).unwrap().state = JobState::Running;
                    continue;
                }
                let control = match state.send_control(id) {
                    Some(control) => control,
                    None => state.register_send_control(id),
                };
                if let Some(job) = inner.jobs.get_mut(id) {
                    job.control = control.clone();
                    job.state = JobState::Queued;
                }
                if let Some(group) = inner.groups.get_mut(&group_id) {
                    group.paused.remove(id);
                    let deque = group.lane_mut(lane);
                    if !deque.contains(id) {
                        deque.push_front(id.clone());
                    }
                }
                if let Some(payload) = inner.payloads.get_mut(id) {
                    payload.control = control;
                }
            }
        }
        self.pump(app, state);
        self.emit(app, true);
    }

    pub fn resume_group(&self, app: &AppHandle, state: &Arc<AppState>, group_id: &str) {
        let ids: Vec<String> = {
            let inner = self.lock_inner();
            inner
                .jobs
                .iter()
                .filter(|(_, job)| job.group_id == group_id && job.state == JobState::Paused)
                .map(|(id, _)| id.clone())
                .collect()
        };
        self.resume_ids(app, state, &ids);
    }

    /// 取消：排队项立即摘除；在途项交给 worker 自行退出后释放槽位。
    pub fn cancel_ids(&self, app: &AppHandle, ids: &[String]) {
        {
            let mut inner = self.lock_inner();
            for id in ids {
                let Some(job) = inner.jobs.get(id) else { continue };
                let group_id = job.group_id.clone();
                let lane = job.lane;
                let running = inner.running.contains(id);
                if running {
                    if let Some(job) = inner.jobs.get_mut(id) {
                        job.state = JobState::Canceled;
                        let _ = job.control.set_paused(false);
                    }
                } else {
                    inner.jobs.remove(id);
                    inner.payloads.remove(id);
                    if let Some(group) = inner.groups.get_mut(&group_id) {
                        group.lane_mut(lane).retain(|item| item != id);
                        group.paused.remove(id);
                    }
                }
            }
            inner.gc();
        }
        self.emit(app, true);
    }

    pub fn cancel_group(&self, app: &AppHandle, group_id: &str) {
        let ids: Vec<String> = {
            let inner = self.lock_inner();
            inner
                .jobs
                .iter()
                .filter(|(_, job)| job.group_id == group_id)
                .map(|(id, _)| id.clone())
                .collect()
        };
        self.cancel_ids(app, &ids);
    }

    /// 对端不可达：整组冻结，不占槽、不发起请求
    pub fn peer_blocked(&self, app: &AppHandle, peer_id: &str) {
        {
            let mut inner = self.lock_inner();
            for group in inner.groups.values_mut() {
                if group.peer_id == peer_id {
                    group.frozen = true;
                    group.frozen_at = Some(Instant::now());
                }
            }
        }
        self.emit(app, true);
    }

    /// 注：上线自动续传已改为手动，保留供将来手动恢复整批上传时复用
    #[allow(dead_code)]
    pub fn peer_online(&self, app: &AppHandle, state: &Arc<AppState>, peer_id: &str) {
        {
            let mut inner = self.lock_inner();
            for group in inner.groups.values_mut() {
                if group.peer_id == peer_id {
                    group.frozen = false;
                    group.frozen_at = None;
                }
            }
        }
        self.pump(app, state);
        self.emit(app, true);
    }

    /// worker 结束：释放槽位；Requeue 表示大文件让出量子、放回队尾继续。
    pub fn worker_finished(
        &self,
        app: &AppHandle,
        state: &Arc<AppState>,
        message_id: &str,
        lane: UploadLane,
        outcome: WorkerOutcomeKind,
    ) {
        {
            let mut inner = self.lock_inner();
            // 只有真的占过槽的 worker 才还槽，避免重复/过期收尾把 free 加到超过槽位数。
            if inner.running.remove(message_id) {
                let idx = lane.index();
                inner.free[idx] = inner.free[idx].saturating_add(1).min(lane.slots());
            }
            if let Some(group_id) = inner.jobs.get(message_id).map(|job| job.group_id.clone()) {
                if outcome == WorkerOutcomeKind::Requeue {
                    if let Some(job) = inner.jobs.get_mut(message_id) {
                        job.state = JobState::Queued;
                    }
                    if let Some(group) = inner.groups.get_mut(&group_id) {
                        group.lane_mut(lane).push_back(message_id.to_string());
                    }
                } else {
                    inner.jobs.remove(message_id);
                    inner.payloads.remove(message_id);
                    if let Some(group) = inner.groups.get_mut(&group_id) {
                        group.lane_mut(lane).retain(|item| item != message_id);
                        group.paused.remove(message_id);
                    }
                }
            }
            inner.gc();
        }
        self.pump(app, state);
        self.emit(app, false);
    }

    pub fn snapshot(&self) -> UploadQueueSnapshot {
        let inner = self.lock_inner();
        let file_count = |id: &String| -> usize {
            inner
                .payloads
                .get(id)
                .map(|job| job.file_count())
                .unwrap_or(1)
        };
        let mut running_by_group: HashMap<String, usize> = HashMap::new();
        let mut running_files = 0usize;
        for id in &inner.running {
            if let Some(job) = inner.jobs.get(id) {
                *running_by_group.entry(job.group_id.clone()).or_insert(0) += 1;
                running_files += file_count(id);
            }
        }
        let mut groups = Vec::new();
        let mut queued_files = 0usize;
        for (id, group) in &inner.groups {
            // 队列与暂停集合始终与 jobs 同步：直接读长度，避免每次快照遍历整组排队任务
            let queued = group.small.len() + group.large.len();
            let paused = group.paused.len();
            let running = running_by_group.get(id).copied().unwrap_or(0);
            queued_files += group
                .small
                .iter()
                .chain(group.large.iter())
                .map(file_count)
                .sum::<usize>();
            groups.push(UploadQueueGroup {
                group_id: id.clone(),
                batch_id: group.batch_id.clone(),
                peer_id: group.peer_id.clone(),
                frozen: group.frozen,
                running,
                queued,
                paused,
            });
        }
        // 一次建位置索引，替代对每个组都 order.iter().position 的 O(组²)
        let order_pos: HashMap<&str, usize> = inner
            .order
            .iter()
            .enumerate()
            .map(|(index, id)| (id.as_str(), index))
            .collect();
        groups.sort_by_key(|group| order_pos.get(group.group_id.as_str()).copied().unwrap_or(usize::MAX));
        UploadQueueSnapshot {
            groups,
            small_slots: SMALL_SLOTS,
            small_used: SMALL_SLOTS.saturating_sub(inner.free[0]),
            large_slots: LARGE_SLOTS,
            large_used: LARGE_SLOTS.saturating_sub(inner.free[1]),
            queued_files,
            running_files,
        }
    }

    fn pump(&self, app: &AppHandle, state: &Arc<AppState>) {
        // 槽位检查、取任务、扣槽必须在同一把锁内完成：
        // 分段加锁会让并发的 pump 同时看到同一个空闲槽，重复扣减导致下溢并毒化 Mutex。
        let mut dispatch = Vec::new();
        {
            let mut inner = self.lock_inner();
            // 冻结超时的组自动解冻重试：对端广播丢失时不会永久卡死整批任务。
            // 仅解冻仍显示在 peers 表里的对端，避免已移除设备反复尝试。
            let now = Instant::now();
            for group in inner.groups.values_mut() {
                if group.freeze_expired(now) {
                    group.frozen = false;
                    group.frozen_at = None;
                }
            }
            for lane in [UploadLane::Small, UploadLane::Large] {
                loop {
                    if inner.free[lane.index()] == 0 {
                        break;
                    }
                    let Some((group_id, message_id)) = pick_next(&mut inner, lane) else {
                        break;
                    };
                    // payload 常驻直到终态才移除（见 worker_finished）。
                    // Requeue 的 id 回到队尾时 payload 必须还在，否则大文件让槽后永久卡死。
                    let Some(payload) = inner.payloads.get(&message_id).cloned() else {
                        // 同一把锁内取 id 与读 payload，缺 payload 只可能是数据不一致。
                        // 不能回填队首：否则下一轮又取到它，pump 会在此死循环并占住锁。
                        // 清掉失配的 job，让它不再被 pick_next 选中。
                        inner.jobs.remove(&message_id);
                        continue;
                    };
                    let peer = {
                        let peers = state
                            .peers
                            .lock()
                            .unwrap_or_else(|poisoned| poisoned.into_inner());
                        peers
                            .get(&payload.peer_id)
                            .filter(|peer| peer.port > 0 && !state.is_peer_unreachable(&peer.id))
                            .cloned()
                    };
                    let Some(peer) = peer else {
                        if let Some(group) = inner.groups.get_mut(&group_id) {
                            group.frozen = true;
                            group.frozen_at = Some(now);
                            group.lane_mut(lane).push_front(message_id.clone());
                        }
                        if let Some(job) = inner.jobs.get_mut(&message_id) {
                            job.state = JobState::Queued;
                        }
                        inner.payloads.insert(message_id, payload);
                        continue;
                    };
                    // bulk 小文件组任务自带文件列表，不需要查历史；
                    // 单文件任务派发时从历史取消息，避免几十万文件常驻整份 ChatMessage
                    let message = if payload.group_files.is_some() {
                        None
                    } else {
                        match state.history.get(&message_id) {
                            Some(message) => Some(message),
                            None => {
                                inner.jobs.remove(&message_id);
                                inner.payloads.remove(&message_id);
                                if let Some(group) = inner.groups.get_mut(&group_id) {
                                    group.paused.remove(&message_id);
                                }
                                continue;
                            }
                        }
                    };
                    if let Some(job) = inner.jobs.get_mut(&message_id) {
                        job.state = JobState::Running;
                    }
                    inner.running.insert(message_id);
                    inner.free[lane.index()] -= 1;
                    dispatch.push((peer, payload, message));
                }
            }
        }
        // 状态已提交，实际 spawn 放到锁外，避免持锁做 IPC/调度。
        for (peer, payload, message) in dispatch {
            crate::net::uploader::spawn_upload(app.clone(), state.clone(), peer, payload, message);
        }
    }

    fn emit(&self, app: &AppHandle, force: bool) {
        // 先判断是否要发，再构造快照：snapshot 是 O(N) 遍历，
        // 此前每个 worker 完成都会先算一遍再被节流丢弃，上万文件时是主要 CPU 浪费。
        let now = Instant::now();
        let should = {
            let mut inner = self.lock_inner();
            let send = force
                || inner
                    .last_event
                    .map(|at| now.duration_since(at) >= EVENT_INTERVAL)
                    .unwrap_or(true);
            if send {
                inner.last_event = Some(now);
            }
            send
        };
        if should {
            let _ = app.emit("upload-queue", self.snapshot());
        }
    }
}

/// 组间轮询：每个通道独立游标，保证新批次不会被先提交的大批任务饿死。
fn pick_next(inner: &mut Inner, lane: UploadLane) -> Option<(String, String)> {
    let total = inner.order.len();
    if total == 0 {
        return None;
    }
    for step in 0..total {
        let index = (inner.cursor[lane.index()] + step) % total;
        let group_id = inner.order[index].clone();
        let Some(group) = inner.groups.get_mut(&group_id) else { continue };
        if group.frozen {
            continue;
        }
        let deque = group.lane_mut(lane);
        while let Some(id) = deque.pop_front() {
            let active = inner
                .jobs
                .get(&id)
                .map(|job| job.state == JobState::Queued)
                .unwrap_or(false);
            if active {
                inner.cursor[lane.index()] = (index + 1) % total;
                return Some((group_id, id));
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state(id: &str, lane: UploadLane) -> (String, Job) {
        (
            id.to_string(),
            Job {
                group_id: "g".to_string(),
                lane,
                state: JobState::Queued,
                control: Arc::new(SendControl::new()),
            },
        )
    }

    #[test]
    fn round_robin_between_groups() {
        let mut inner = Inner {
            free: [2, 2],
            ..Inner::default()
        };
        inner.order = vec!["a".into(), "b".into()];
        for (id, job) in [
            state("a1", UploadLane::Small),
            state("a2", UploadLane::Small),
            state("b1", UploadLane::Small),
            state("b2", UploadLane::Small),
        ] {
            inner.jobs.insert(id, job);
        }
        inner.groups.insert("a".into(), Group {
            peer_id: "p".into(),
            batch_id: None,
            small: VecDeque::from(vec!["a1".into(), "a2".into()]),
            large: VecDeque::new(),
            paused: HashSet::new(),
            frozen: false,
            frozen_at: None,
        });
        inner.groups.insert("b".into(), Group {
            peer_id: "p".into(),
            batch_id: None,
            small: VecDeque::from(vec!["b1".into(), "b2".into()]),
            large: VecDeque::new(),
            paused: HashSet::new(),
            frozen: false,
            frozen_at: None,
        });
        let mut order = Vec::new();
        for _ in 0..4 {
            if let Some((_, id)) = pick_next(&mut inner, UploadLane::Small) {
                order.push(id);
            }
        }
        assert_eq!(order, vec!["a1", "b1", "a2", "b2"]);
    }

    #[test]
    fn paused_jobs_are_not_dispatched() {
        let mut inner = Inner {
            free: [2, 2],
            ..Inner::default()
        };
        inner.order = vec!["a".into()];
        let (paused_id, paused_job) = state("paused", UploadLane::Small);
        let (queued_id, queued_job) = state("queued", UploadLane::Small);
        inner.jobs.insert(paused_id.clone(), Job { state: JobState::Paused, ..paused_job });
        inner.jobs.insert(queued_id.clone(), Job { state: JobState::Queued, ..queued_job });
        inner.groups.insert("a".into(), Group {
            peer_id: "p".into(),
            batch_id: None,
            small: VecDeque::from(vec![paused_id, queued_id.clone()]),
            large: VecDeque::new(),
            paused: HashSet::new(),
            frozen: false,
            frozen_at: None,
        });
        assert_eq!(pick_next(&mut inner, UploadLane::Small).map(|(_, id)| id), Some(queued_id));
        assert!(pick_next(&mut inner, UploadLane::Small).is_none());
    }

    #[test]
    fn lanes_are_independent() {
        let mut inner = Inner {
            free: [1, 1],
            ..Inner::default()
        };
        inner.order = vec!["a".into()];
        inner.jobs.insert("small".into(), state("small", UploadLane::Small).1);
        inner.jobs.insert("large".into(), state("large", UploadLane::Large).1);
        inner.groups.insert("a".into(), Group {
            peer_id: "p".into(),
            batch_id: None,
            small: VecDeque::from(vec!["small".into()]),
            large: VecDeque::from(vec!["large".into()]),
            paused: HashSet::new(),
            frozen: false,
            frozen_at: None,
        });
        assert_eq!(pick_next(&mut inner, UploadLane::Small).map(|(_, id)| id), Some("small".into()));
        assert_eq!(pick_next(&mut inner, UploadLane::Large).map(|(_, id)| id), Some("large".into()));
    }

    #[test]
    fn frozen_group_is_skipped() {
        let mut inner = Inner {
            free: [1, 1],
            ..Inner::default()
        };
        inner.order = vec!["a".into(), "b".into()];
        inner.jobs.insert("a1".into(), state("a1", UploadLane::Small).1);
        inner.jobs.insert("b1".into(), state("b1", UploadLane::Small).1);
        inner.groups.insert("a".into(), Group {
            peer_id: "p".into(),
            batch_id: None,
            small: VecDeque::from(vec!["a1".into()]),
            large: VecDeque::new(),
            paused: HashSet::new(),
            frozen: true,
            frozen_at: None,
        });
        inner.groups.insert("b".into(), Group {
            peer_id: "p".into(),
            batch_id: None,
            small: VecDeque::from(vec!["b1".into()]),
            large: VecDeque::new(),
            paused: HashSet::new(),
            frozen: false,
            frozen_at: None,
        });
        assert_eq!(pick_next(&mut inner, UploadLane::Small).map(|(_, id)| id), Some("b1".into()));
    }

    #[test]
    fn poisoned_mutex_does_not_break_scheduler() {
        let scheduler = Arc::new(UploadScheduler::new());
        let clone = scheduler.clone();
        let _ = std::thread::spawn(move || {
            let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                let _guard = clone.inner.lock().unwrap();
                panic!("simulate a panic while holding the queue lock");
            }));
        })
        .join();
        assert!(scheduler.inner.is_poisoned());
        assert_eq!(scheduler.lock_inner().free, [SMALL_SLOTS, LARGE_SLOTS]);
    }

    #[test]
    fn frozen_group_expires_for_retry() {
        let now = Instant::now();
        let mut group = Group {
            peer_id: "p".into(),
            batch_id: None,
            small: VecDeque::new(),
            large: VecDeque::new(),
            paused: HashSet::new(),
            frozen: true,
            frozen_at: Some(now),
        };
        // 刚冻结时不超时；未冻结的组永不超时
        assert!(!group.freeze_expired(now));
        assert!(!group.freeze_expired(now + FREEZE_RETRY_INTERVAL - Duration::from_millis(1)));
        assert!(group.freeze_expired(now + FREEZE_RETRY_INTERVAL));
        group.frozen = false;
        assert!(!group.freeze_expired(now + FREEZE_RETRY_INTERVAL * 2));
    }
}
