use std::collections::{HashMap, HashSet};
use std::sync::{Mutex as StdMutex, OnceLock};

/// bulk 小文件合批在接收端不保留逐文件明细；仅用内存记录已落盘 id，
/// 供发送端断线重发同一批时跳过已成功文件。只增不减的内存成本很小且不写盘。
static BATCH_DONE_IDS: OnceLock<StdMutex<HashMap<String, HashSet<String>>>> = OnceLock::new();

fn batch_done_ids() -> &'static StdMutex<HashMap<String, HashSet<String>>> {
    BATCH_DONE_IDS.get_or_init(|| StdMutex::new(HashMap::new()))
}

pub(super) fn batch_file_done(batch_id: &str, id: &str) -> bool {
    batch_done_ids()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .get(batch_id)
        .map(|ids| ids.contains(id))
        .unwrap_or(false)
}

pub(super) fn mark_batch_files_done(batch_id: &str, ids: &[String]) {
    if ids.is_empty() {
        return;
    }
    let mut map = batch_done_ids()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    map.entry(batch_id.to_string())
        .or_default()
        .extend(ids.iter().cloned());
}

pub(super) fn clear_batch_files_done(batch_id: &str) {
    batch_done_ids()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .remove(batch_id);
}
