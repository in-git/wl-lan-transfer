use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Instant;

use tauri::{AppHandle, Emitter};

use crate::core::state::AppState;

mod model;
mod state;

pub(crate) use model::{
    new_group_id, UploadFileItem, UploadJob, UploadLane, UploadQueueGroup, UploadQueueSnapshot,
    WorkerOutcomeKind,
};
use model::{EVENT_INTERVAL, JobState, LARGE_SLOTS, MEDIUM_SLOTS, SMALL_SLOTS};
use state::{pick_next, Group, Inner, Job};

/// 全局上传调度器：队列是唯一事实来源，worker 数量受槽位限制。
/// 所有入队/暂停/取消/恢复都经由这里，不再为每个文件预建 tokio task。
pub struct UploadScheduler {
    inner: Mutex<Inner>,
}

impl UploadScheduler {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(Inner {
                free: [SMALL_SLOTS, MEDIUM_SLOTS, LARGE_SLOTS],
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
                            medium: VecDeque::new(),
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
                let resume_offset = job.resume_offset;
                if let Some(group) = inner.groups.get_mut(&group_id) {
                    group.paused.remove(&id);
                }
                let existing = inner.jobs.get(&id).map(|job| (job.state, job.lane));
                if let Some((old_state, old_lane)) = existing {
                    // 仍在途的任务（暂停后恢复）：只更新控制句柄，避免重复派发
                    if inner.running.contains(&id) {
                        if let Some(payload) = inner.payloads.get_mut(&id) {
                            payload.control = control;
                            payload.resume_offset |= resume_offset;
                        }
                        continue;
                    }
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
                        payload.resume_offset |= resume_offset;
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
            let mut inner = self.lock_inner();
            // 先标记批次暂停：即使存在竞态新入队的任务，pick_next 也不再派发该组
            inner.paused_groups.insert(group_id.to_string());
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
                    // 暂停中的任务恢复前必须解除旧控制句柄的暂停；已结束的句柄换新
                    Some(existing) if existing.set_paused(false).is_ok() => existing,
                    _ => {
                        state.remove_send_control(id);
                        state.register_send_control(id)
                    }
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
        {
            let mut inner = self.lock_inner();
            inner.paused_groups.remove(group_id);
        }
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
        // 暂停期间已有排队任务（尚未标记 Paused）时只需解除组级暂停并重新派发
        self.pump(app, state);
        self.emit(app, true);
    }

    /// 定时驱动调度器：解冻到期的冻结组并继续派发，
    /// 避免冻结组在没有任何新事件时永久停滞
    pub fn spawn_ticker(self: &Arc<Self>, app: AppHandle, state: Arc<AppState>) {
        let scheduler = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut tick = tokio::time::interval(std::time::Duration::from_secs(1));
            tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                tick.tick().await;
                if scheduler.pump(&app, &state) {
                    scheduler.emit(&app, false);
                }
            }
        });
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
        {
            let mut inner = self.lock_inner();
            inner.paused_groups.remove(group_id);
        }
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

    /// 对端掉线：先暂停该设备全部在途 / 排队任务，再冻结整组阻止后续取槽
    pub fn pause_peer(&self, app: &AppHandle, peer_id: &str) {
        let ids: Vec<String> = {
            let inner = self.lock_inner();
            let groups: HashSet<String> = inner
                .groups
                .iter()
                .filter(|(_, group)| group.peer_id == peer_id)
                .map(|(id, _)| id.clone())
                .collect();
            inner
                .jobs
                .iter()
                .filter(|(_, job)| groups.contains(&job.group_id))
                .map(|(id, _)| id.clone())
                .collect()
        };
        self.pause_ids(app, &ids);
        self.peer_blocked(app, peer_id);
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
                let canceled = inner
                    .jobs
                    .get(message_id)
                    .map(|job| job.state == JobState::Canceled)
                    .unwrap_or(false);
                let outcome = if canceled && outcome == WorkerOutcomeKind::Paused {
                    WorkerOutcomeKind::Finished
                } else {
                    outcome
                };
                match outcome {
                    WorkerOutcomeKind::Requeue => {
                        if let Some(job) = inner.jobs.get_mut(message_id) {
                            job.state = JobState::Queued;
                        }
                        if let Some(group) = inner.groups.get_mut(&group_id) {
                            if !group.lane_mut(lane).iter().any(|id| id == message_id) {
                                group.lane_mut(lane).push_back(message_id.to_string());
                            }
                        }
                    }
                    WorkerOutcomeKind::Paused => {
                        // 暂停让出槽位：保持 payload 与任务，移入暂停集合，恢复时重新派发。
                        // 若收尾竞态期间恢复指令已到达（控制已解除且批次不再暂停），直接重新排队。
                        let still_paused = inner
                            .jobs
                            .get(message_id)
                            .map(|job| {
                                job.control.is_paused()
                                    || inner
                                        .groups
                                        .get(&job.group_id)
                                        .and_then(|group| group.batch_id.as_deref())
                                        .map(|batch_id| state.history.is_bulk_user_paused(batch_id))
                                        .unwrap_or(false)
                            })
                            .unwrap_or(false);
                        if still_paused {
                            if let Some(job) = inner.jobs.get_mut(message_id) {
                                job.state = JobState::Paused;
                            }
                            if let Some(group) = inner.groups.get_mut(&group_id) {
                                group.lane_mut(lane).retain(|item| item != message_id);
                                group.paused.insert(message_id.to_string());
                            }
                        } else {
                            if let Some(job) = inner.jobs.get_mut(message_id) {
                                job.state = JobState::Queued;
                            }
                            if let Some(group) = inner.groups.get_mut(&group_id) {
                                group.paused.remove(message_id);
                                let deque = group.lane_mut(lane);
                                if !deque.iter().any(|id| id == message_id) {
                                    deque.push_front(message_id.to_string());
                                }
                            }
                        }
                    }
                    WorkerOutcomeKind::Finished => {
                        inner.jobs.remove(message_id);
                        inner.payloads.remove(message_id);
                        if let Some(group) = inner.groups.get_mut(&group_id) {
                            group.lane_mut(lane).retain(|item| item != message_id);
                            group.paused.remove(message_id);
                        }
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
            let queued = group.small.len() + group.medium.len() + group.large.len();
            let paused = group.paused.len();
            let running = running_by_group.get(id).copied().unwrap_or(0);
            queued_files += group
                .small
                .iter()
                .chain(group.medium.iter())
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
        groups.sort_by_key(|group| {
            order_pos
                .get(group.group_id.as_str())
                .copied()
                .unwrap_or(usize::MAX)
        });
        UploadQueueSnapshot {
            groups,
            small_slots: SMALL_SLOTS,
            small_used: SMALL_SLOTS.saturating_sub(inner.free[0]),
            large_slots: LARGE_SLOTS + MEDIUM_SLOTS,
            large_used: (LARGE_SLOTS + MEDIUM_SLOTS)
                .saturating_sub(inner.free[1].saturating_add(inner.free[2])),
            queued_files,
            running_files,
        }
    }

    fn pump(&self, app: &AppHandle, state: &Arc<AppState>) -> bool {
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
            for lane in [UploadLane::Small, UploadLane::Medium, UploadLane::Large] {
                loop {
                    if inner.free[lane.index()] == 0 {
                        break;
                    }
                    let Some((group_id, message_id)) =
                        pick_next(&mut inner, lane, |batch_id| {
                            state.history.is_bulk_user_paused(batch_id)
                        })
                    else {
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
        let dispatched = !dispatch.is_empty();
        for (peer, payload, message) in dispatch {
            crate::net::uploader::spawn_upload(app.clone(), state.clone(), peer, payload, message);
        }
        dispatched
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

#[cfg(test)]
mod tests {
    use super::*;
    use super::model::JobState;
    use super::state::{Group, Job};

    fn queued_job(
        id: &str,
        batch_id: &str,
        lane: UploadLane,
        files: Option<usize>,
    ) -> UploadJob {
        let path = std::path::PathBuf::from(format!("C:/src/{id}"));
        let control = Arc::new(crate::core::state::SendControl::new());
        let mut job = UploadJob::new(
            id.to_string(),
            "peer-1".to_string(),
            Some(batch_id.to_string()),
            path.clone(),
            10,
            control,
            lane,
        );
        if let Some(count) = files {
            let group_files = (0..count)
                .map(|index| UploadFileItem {
                    id: format!("{id}-{index}"),
                    path: path.clone(),
                    size: 10,
                    file_name: format!("f{index}.txt"),
                    rel_path: None,
                })
                .collect();
            job.group_files = Some(group_files);
        }
        job
    }

    #[test]
    fn snapshot_counts_medium_lane_queued_files() {
        let scheduler = UploadScheduler::new();
        {
            let mut inner = scheduler.lock_inner();
            inner.groups.insert(
                "batch-1".to_string(),
                Group {
                    peer_id: "peer-1".to_string(),
                    batch_id: Some("batch-1".to_string()),
                    small: VecDeque::from(vec!["s1".to_string()]),
                    medium: VecDeque::from(vec!["m1".to_string(), "m2".to_string()]),
                    large: VecDeque::from(vec!["l1".to_string()]),
                    paused: HashSet::new(),
                    frozen: false,
                    frozen_at: None,
                },
            );
            inner.order.push("batch-1".to_string());
            for (id, lane, files) in [
                ("s1", UploadLane::Small, None),
                ("m1", UploadLane::Medium, Some(3)),
                ("m2", UploadLane::Medium, None),
                ("l1", UploadLane::Large, None),
            ] {
                let job = queued_job(id, "batch-1", lane, files);
                inner.jobs.insert(
                    id.to_string(),
                    Job {
                        group_id: "batch-1".to_string(),
                        lane,
                        state: JobState::Queued,
                        control: job.control.clone(),
                    },
                );
                inner.payloads.insert(id.to_string(), job);
            }
        }
        let snapshot = scheduler.snapshot();
        assert_eq!(snapshot.groups.len(), 1);
        let group = &snapshot.groups[0];
        assert_eq!(group.group_id, "batch-1");
        assert_eq!(group.batch_id.as_deref(), Some("batch-1"));
        // Small 1 + Medium 2 + Large 1：队列项与文件数都要覆盖 Medium 通道
        assert_eq!(group.queued, 4);
        assert_eq!(group.paused, 0);
        assert_eq!(snapshot.queued_files, 6);
        assert_eq!(snapshot.running_files, 0);
    }

    #[test]
    fn pick_next_skips_paused_group_until_resumed() {
        let mut inner = Inner::default();
        inner.groups.insert(
            "batch-1".to_string(),
            Group {
                peer_id: "peer-1".to_string(),
                batch_id: Some("batch-1".to_string()),
                small: VecDeque::new(),
                medium: VecDeque::from(vec!["m1".to_string()]),
                large: VecDeque::new(),
                paused: HashSet::new(),
                frozen: false,
                frozen_at: None,
            },
        );
        inner.order.push("batch-1".to_string());
        let job = queued_job("m1", "batch-1", UploadLane::Medium, None);
        inner.jobs.insert(
            "m1".to_string(),
            Job {
                group_id: "batch-1".to_string(),
                lane: UploadLane::Medium,
                state: JobState::Queued,
                control: job.control.clone(),
            },
        );
        inner.payloads.insert("m1".to_string(), job);

        // 批次级用户暂停：不派发，排队项保留
        assert!(pick_next(&mut inner, UploadLane::Medium, |_| true).is_none());
        assert_eq!(
            inner.groups.get("batch-1").unwrap().medium,
            VecDeque::from(vec!["m1".to_string()])
        );
        // 继续后恢复派发
        assert_eq!(
            pick_next(&mut inner, UploadLane::Medium, |_| false),
            Some(("batch-1".to_string(), "m1".to_string()))
        );

        // 组级暂停集合同样阻止派发，解除后恢复
        inner
            .groups
            .get_mut("batch-1")
            .unwrap()
            .medium
            .push_front("m1".to_string());
        inner.paused_groups.insert("batch-1".to_string());
        assert!(pick_next(&mut inner, UploadLane::Medium, |_| false).is_none());
        assert_eq!(
            inner.groups.get("batch-1").unwrap().medium,
            VecDeque::from(vec!["m1".to_string()])
        );
        inner.paused_groups.remove("batch-1");
        assert_eq!(
            pick_next(&mut inner, UploadLane::Medium, |_| false),
            Some(("batch-1".to_string(), "m1".to_string()))
        );
    }
}
