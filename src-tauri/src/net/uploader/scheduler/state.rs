use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::Arc;
use std::time::Instant;

use super::model::{FREEZE_RETRY_INTERVAL, JobState, UploadJob, UploadLane};
use crate::core::state::SendControl;

pub(super) struct Job {
    pub group_id: String,
    pub lane: UploadLane,
    pub state: JobState,
    pub control: Arc<SendControl>,
}

pub(super) struct Group {
    pub peer_id: String,
    pub batch_id: Option<String>,
    pub small: VecDeque<String>,
    pub medium: VecDeque<String>,
    pub large: VecDeque<String>,
    pub paused: HashSet<String>,
    pub frozen: bool,
    /// 冻结时刻，用于对端广播丢失后超时自动解冻重试
    pub frozen_at: Option<Instant>,
}

impl Group {
    pub(super) fn lane_mut(&mut self, lane: UploadLane) -> &mut VecDeque<String> {
        match lane {
            UploadLane::Small => &mut self.small,
            UploadLane::Medium => &mut self.medium,
            UploadLane::Large => &mut self.large,
        }
    }

    /// 冻结是否已超过自动重试间隔（对端广播丢失时恢复）
    pub(super) fn freeze_expired(&self, now: Instant) -> bool {
        self.frozen
            && self
                .frozen_at
                .map(|at| now.duration_since(at) >= FREEZE_RETRY_INTERVAL)
                .unwrap_or(false)
    }
}

#[derive(Default)]
pub(super) struct Inner {
    pub groups: HashMap<String, Group>,
    /// 用户暂停的批次（group_id）：暂停期间不派发该批次任何任务
    pub paused_groups: HashSet<String>,
    /// 提交顺序，组间轮询的固定序列
    pub order: Vec<String>,
    pub jobs: HashMap<String, Job>,
    /// 在途任务（含已暂停但仍占槽的单个大文件）
    pub running: HashSet<String>,
    /// 派发用的完整任务参数，与轻量队列状态分离
    pub payloads: HashMap<String, UploadJob>,
    pub free: [usize; 3],
    /// 各通道的轮询游标
    pub cursor: [usize; 3],
    pub last_event: Option<Instant>,
}

impl Inner {
    pub(super) fn gc(&mut self) {
        // 一次遍历收集仍有任务的组，替代此前对每个组都扫描全部 jobs 的 O(组×任务)
        let active_groups: HashSet<&str> =
            self.jobs.values().map(|job| job.group_id.as_str()).collect();
        self.order.retain(|id| {
            let queue_empty = self
                .groups
                .get(id)
                .map(|group| {
                    group.small.is_empty()
                        && group.medium.is_empty()
                        && group.large.is_empty()
                        && group.paused.is_empty()
                })
                .unwrap_or(false);
            // 在途任务已从 deque 移出，仍要保留组直到 worker 收尾
            !queue_empty || active_groups.contains(id.as_str())
        });
        let keep: HashSet<&str> = self.order.iter().map(|id| id.as_str()).collect();
        self.groups.retain(|id, _| keep.contains(id.as_str()));
        if self.order.is_empty() {
            self.cursor = [0, 0, 0];
        } else {
            for cursor in &mut self.cursor {
                *cursor %= self.order.len();
            }
        }
    }
}

/// 组间轮询：每个通道独立游标，保证新批次不会被先提交的大批任务饿死。
pub(super) fn pick_next(
    inner: &mut Inner,
    lane: UploadLane,
    batch_paused: impl Fn(&str) -> bool,
) -> Option<(String, String)> {
    let total = inner.order.len();
    if total == 0 {
        return None;
    }
    for step in 0..total {
        let index = (inner.cursor[lane.index()] + step) % total;
        let group_id = inner.order[index].clone();
        if inner.paused_groups.contains(&group_id) {
            continue;
        }
        let Some(group) = inner.groups.get(&group_id) else {
            continue;
        };
        if group.frozen {
            continue;
        }
        // 即使组级暂停集合未命中，批次级用户暂停也不得继续派发（含暂停期间新入队的任务）
        if let Some(batch_id) = group.batch_id.as_deref() {
            if batch_paused(batch_id) {
                continue;
            }
        }
        let Some(group) = inner.groups.get_mut(&group_id) else {
            continue;
        };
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
