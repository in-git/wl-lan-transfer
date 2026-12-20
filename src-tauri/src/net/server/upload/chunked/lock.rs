use std::collections::HashMap;
use std::sync::{Arc, Mutex as StdMutex, OnceLock};

use tokio::sync::{Mutex as AsyncMutex, OwnedMutexGuard};

/// 按上传 ID 串行化分片写盘，不同文件仍可并行写入。
/// 之前全局 uploads 锁覆盖文件写入，两个大文件分片会在写盘阶段互相排队。
static CHUNK_LOCKS: OnceLock<StdMutex<HashMap<String, Arc<AsyncMutex<()>>>>> = OnceLock::new();

fn chunk_locks() -> &'static StdMutex<HashMap<String, Arc<AsyncMutex<()>>>> {
    CHUNK_LOCKS.get_or_init(|| StdMutex::new(HashMap::new()))
}

pub(crate) struct ChunkWriteGuard {
    id: String,
    inner: Arc<AsyncMutex<()>>,
    _guard: OwnedMutexGuard<()>,
}

pub(crate) async fn lock_chunk_write(id: &str) -> ChunkWriteGuard {
    let inner = {
        let mut locks = chunk_locks()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        locks
            .entry(id.to_string())
            .or_insert_with(|| Arc::new(AsyncMutex::new(())))
            .clone()
    };
    let guard = Arc::clone(&inner).lock_owned().await;
    ChunkWriteGuard {
        id: id.to_string(),
        inner,
        _guard: guard,
    }
}

impl Drop for ChunkWriteGuard {
    fn drop(&mut self) {
        // 正常只有 map、guard 自身、OwnedMutexGuard 三个引用。
        // 引用计数检查必须在 std map 锁内完成：否则等待者可能刚 clone 旧锁，
        // 此处却移除了 map 项，后来者会创建新锁并与它并发写同一文件。
        let mut locks = chunk_locks()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if Arc::strong_count(&self.inner) != 3 {
            return;
        }
        if locks
            .get(&self.id)
            .map(|lock| Arc::ptr_eq(lock, &self.inner))
            .unwrap_or(false)
        {
            locks.remove(&self.id);
        }
    }
}
