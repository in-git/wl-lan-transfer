use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter};

use crate::core::model::TrashCleanupEvent;

/// 活跃任务快照，按入队顺序保存；既供 worker 更新进度，也供前端拉取队列现状。
struct ActiveTask {
    task_id: String,
    phase: String,
    total: usize,
    deleted: usize,
    failed: usize,
    canceled: Arc<AtomicBool>,
}

/// 单 worker 后台清理器：把待删文件排队，串行删除，不阻塞命令线程与前端。
/// 元数据（trash.json）已在入队前同步移除并落盘，这里只负责磁盘文件。
pub struct TrashCleaner {
    queue: Mutex<VecDeque<CleanupJob>>,
    wake: Condvar,
    /// 未完成的任务（含排队中与删除中），按入队顺序
    active: Mutex<Vec<ActiveTask>>,
    /// 启动时注入，供入队时发 queued 事件；单测不启动 worker 时为 None
    app: OnceLock<AppHandle>,
}

struct CleanupJob {
    task_id: String,
    files: Vec<PathBuf>,
    canceled: Arc<AtomicBool>,
}

impl TrashCleaner {
    pub fn new() -> Self {
        Self {
            queue: Mutex::new(VecDeque::new()),
            wake: Condvar::new(),
            active: Mutex::new(Vec::new()),
            app: OnceLock::new(),
        }
    }

    /// 入队一批文件删除，立即返回 task_id；一次调用只建一个任务，批量文件不拆开。
    /// queued 事件在唤醒 worker 之前发出，保证前端先看到「排队中」再看到「删除中」。
    pub fn enqueue(&self, files: Vec<PathBuf>) -> String {
        let task_id = uuid::Uuid::new_v4().to_string();
        let canceled = Arc::new(AtomicBool::new(false));
        let total = files.len();
        self.active.lock().unwrap().push(ActiveTask {
            task_id: task_id.clone(),
            phase: "queued".to_string(),
            total,
            deleted: 0,
            failed: 0,
            canceled: canceled.clone(),
        });
        self.queue.lock().unwrap().push_back(CleanupJob {
            task_id: task_id.clone(),
            files,
            canceled,
        });
        if let Some(app) = self.app.get() {
            emit(
                app,
                TrashCleanupEvent {
                    task_id: task_id.clone(),
                    phase: "queued".to_string(),
                    total,
                    deleted: 0,
                    failed: 0,
                },
            );
        }
        self.wake.notify_one();
        task_id
    }

    /// 未完成队列快照，供前端重新进入回收站时还原「排队中/删除中」列表。
    pub fn snapshot(&self) -> Vec<TrashCleanupEvent> {
        self.active
            .lock()
            .unwrap()
            .iter()
            .map(|task| TrashCleanupEvent {
                task_id: task.task_id.clone(),
                phase: task.phase.clone(),
                total: task.total,
                deleted: task.deleted,
                failed: task.failed,
            })
            .collect()
    }

    /// 标记任务取消：worker 在下一个文件前检查，已删文件不回滚。
    pub fn cancel(&self, task_id: &str) {
        if let Some(task) = self
            .active
            .lock()
            .unwrap()
            .iter()
            .find(|task| task.task_id == task_id)
        {
            task.canceled.store(true, Ordering::SeqCst);
        }
    }

    /// 启动常驻 worker：一次只处理一个任务，避免大量文件并发删除造成磁盘抖动。
    pub fn start(self: Arc<Self>, app: AppHandle) {
        let _ = self.app.set(app.clone());
        std::thread::Builder::new()
            .name("trash-cleanup".to_string())
            .spawn(move || self.run(app))
            .expect("spawn trash cleanup worker");
    }

    fn set_progress(&self, task_id: &str, phase: &str, deleted: usize, failed: usize) {
        if let Some(task) = self
            .active
            .lock()
            .unwrap()
            .iter_mut()
            .find(|task| task.task_id == task_id)
        {
            task.phase = phase.to_string();
            task.deleted = deleted;
            task.failed = failed;
        }
    }

    fn finish(&self, task_id: &str) {
        self.active.lock().unwrap().retain(|task| task.task_id != task_id);
    }

    fn run(self: Arc<Self>, app: AppHandle) {
        loop {
            let job = {
                let mut queue = self.queue.lock().unwrap();
                while queue.is_empty() {
                    queue = self.wake.wait(queue).unwrap();
                }
                queue.pop_front().unwrap()
            };

            let total = job.files.len();
            let mut deleted = 0usize;
            let mut failed = 0usize;
            let mut last_emit = Instant::now();
            self.set_progress(&job.task_id, "running", 0, 0);
            emit(
                &app,
                TrashCleanupEvent {
                    task_id: job.task_id.clone(),
                    phase: "running".to_string(),
                    total,
                    deleted,
                    failed,
                },
            );

            let mut canceled = false;
            for path in &job.files {
                if job.canceled.load(Ordering::SeqCst) {
                    canceled = true;
                    break;
                }
                match std::fs::remove_file(path) {
                    Ok(()) => deleted += 1,
                    // 文件可能已被移动或本就不存在，与旧行为一致：失败只计数不中断
                    Err(_) => failed += 1,
                }
                // 进度节流：最多每 80ms 一次，避免海量文件下事件洪泛
                if last_emit.elapsed() >= Duration::from_millis(80) {
                    last_emit = Instant::now();
                    self.set_progress(&job.task_id, "running", deleted, failed);
                    emit(
                        &app,
                        TrashCleanupEvent {
                            task_id: job.task_id.clone(),
                            phase: "running".to_string(),
                            total,
                            deleted,
                            failed,
                        },
                    );
                }
            }

            let phase = if canceled { "canceled" } else { "done" };
            self.finish(&job.task_id);
            emit(
                &app,
                TrashCleanupEvent {
                    task_id: job.task_id.clone(),
                    phase: phase.to_string(),
                    total,
                    deleted,
                    failed,
                },
            );
        }
    }
}

fn emit(app: &AppHandle, event: TrashCleanupEvent) {
    // 该事件不在桥接白名单里：只有回收站面板关心，前端单独订阅，避免所有 lan-event 订阅者被惊动
    let _ = app.emit("trash-cleanup", event);
}

#[cfg(test)]
mod tests {
    use super::TrashCleaner;

    #[test]
    fn enqueue_registers_cancel_flag_and_fifo_order() {
        let cleaner = TrashCleaner::new();
        let first = cleaner.enqueue(vec![std::path::PathBuf::from("a")]);
        let second = cleaner.enqueue(vec![std::path::PathBuf::from("b")]);
        assert_ne!(first, second, "两个任务必须有不同 id");

        let queue = cleaner.queue.lock().unwrap();
        assert_eq!(queue.len(), 2);
        assert_eq!(queue[0].task_id, first, "先入队的任务排在前面");
        assert_eq!(queue[1].task_id, second);
        drop(queue);

        let active = cleaner.active.lock().unwrap();
        assert_eq!(active.len(), 2);
        assert_eq!(active[0].phase, "queued");
        assert_eq!(active[0].total, 1);
        cleaner.cancel(&first);
        assert!(active[0].canceled.load(std::sync::atomic::Ordering::SeqCst));
        assert!(!active[1].canceled.load(std::sync::atomic::Ordering::SeqCst));
    }

    #[test]
    fn snapshot_is_in_enqueue_order_and_reflects_progress() {
        let cleaner = TrashCleaner::new();
        let first = cleaner.enqueue(vec![std::path::PathBuf::from("a"), std::path::PathBuf::from("b")]);
        let second = cleaner.enqueue(vec![std::path::PathBuf::from("c")]);
        cleaner.set_progress(&first, "running", 1, 0);

        let snapshot = cleaner.snapshot();
        assert_eq!(snapshot.len(), 2);
        assert_eq!(snapshot[0].task_id, first);
        assert_eq!(snapshot[0].phase, "running");
        assert_eq!(snapshot[0].total, 2);
        assert_eq!(snapshot[0].deleted, 1);
        assert_eq!(snapshot[1].task_id, second);
        assert_eq!(snapshot[1].phase, "queued");

        cleaner.finish(&first);
        let snapshot = cleaner.snapshot();
        assert_eq!(snapshot.len(), 1);
        assert_eq!(snapshot[0].task_id, second);
    }

    #[test]
    fn cancel_unknown_task_is_a_noop() {
        let cleaner = TrashCleaner::new();
        // 任务完成后 active 表已清空，此时取消不应 panic
        cleaner.cancel("missing-task");
    }
}
