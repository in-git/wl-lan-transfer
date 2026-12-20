use std::collections::HashMap;
use std::sync::{Mutex as StdMutex, OnceLock};

use crate::common::util::{now_ms, PEER_SUBDIR_CACHE};
use crate::core::state::AppState;

use super::super::common::{
    legacy_upload_meta_path, sanitize_file_id, upload_meta_path,
};
use super::super::super::ctx::{Ctx, UploadSession};
use super::lock::lock_chunk_write;

/// 断点元数据节流：每 8MB 分片都重写一份 JSON 在大批量传输时是纯 I/O 浪费。
/// 完成、中止、中断、取消等终态仍会强制写入或删除，不影响续传正确性。
const META_SAVE_INTERVAL_MS: i64 = 1_000;
static META_SAVED_AT: OnceLock<StdMutex<HashMap<String, i64>>> = OnceLock::new();

fn meta_saved_at() -> &'static StdMutex<HashMap<String, i64>> {
    META_SAVED_AT.get_or_init(|| StdMutex::new(HashMap::new()))
}

fn should_save_upload_meta(id: &str) -> bool {
    let mut saved = meta_saved_at()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let now = now_ms();
    match saved.get(id) {
        Some(last) if now.saturating_sub(*last) < META_SAVE_INTERVAL_MS => false,
        _ => {
            saved.insert(id.to_string(), now);
            true
        }
    }
}

pub(super) fn clear_upload_meta_throttle(id: &str) {
    let mut saved = meta_saved_at()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    saved.remove(id);
}

pub(super) async fn maybe_save_upload_meta(ctx: &Ctx, id: &str, session: &UploadSession) {
    if should_save_upload_meta(id) {
        save_upload_meta(ctx, id, session).await;
    }
}

pub(in crate::net::server) async fn save_upload_meta_now(
    ctx: &Ctx,
    id: &str,
    session: &UploadSession,
) {
    save_upload_meta(ctx, id, session).await;
    clear_upload_meta_throttle(id);
}

pub(super) async fn save_upload_meta(ctx: &Ctx, id: &str, session: &UploadSession) {
    let root = ctx.state.download_dir.read().unwrap().clone();
    let path = upload_meta_path(
        &root,
        &session.message.peer_id,
        &session.message.peer_name,
        id,
    );
    if let Some(parent) = path.parent() {
        let _ = tokio::fs::create_dir_all(parent).await;
    }
    if let Ok(raw) = serde_json::to_vec_pretty(session) {
        let _ = tokio::fs::write(path, raw).await;
    }
}

pub(in crate::net::server) async fn remove_upload_meta(
    ctx: &Ctx,
    id: &str,
    session: &UploadSession,
) {
    let root = ctx.state.download_dir.read().unwrap().clone();
    let _ = tokio::fs::remove_file(upload_meta_path(
        &root,
        &session.message.peer_id,
        &session.message.peer_name,
        id,
    ))
    .await;
    let _ = tokio::fs::remove_file(legacy_upload_meta_path(&ctx.state.data_dir, id)).await;
    clear_upload_meta_throttle(id);
}

/// 回复临时文件兜底清理：除分片会话临时文件外，也清理按 id 固定的单文件断点 .part
async fn remove_upload_meta_anywhere(state: &AppState, id: &str) {
    let file_name = format!("{}.json", sanitize_file_id(id));
    let part_name = format!("{}.part", sanitize_file_id(id));
    let root = state.download_dir.read().unwrap().clone();
    if let Ok(mut entries) = tokio::fs::read_dir(&root).await {
        while let Ok(Some(entry)) = entries.next_entry().await {
            let dir = entry.path().join(PEER_SUBDIR_CACHE).join("uploads");
            let _ = tokio::fs::remove_file(dir.join(&file_name)).await;
            let _ = tokio::fs::remove_file(dir.join(&part_name)).await;
        }
    }
    let _ = tokio::fs::remove_file(legacy_upload_meta_path(&state.data_dir, id)).await;
}

/// 丢弃接收会话与断点续传临时文件：接收方取消接收、双方取消发送时立即清理
pub(crate) async fn discard_upload_session(state: &AppState, id: &str) {
    let _write_guard = lock_chunk_write(id).await;
    let session = state.uploads.lock().await.remove(id);
    if let Some(session) = session {
        let _ = tokio::fs::remove_file(&session.temp_path).await;
        let root = state.download_dir.read().unwrap().clone();
        let _ = tokio::fs::remove_file(upload_meta_path(
            &root,
            &session.message.peer_id,
            &session.message.peer_name,
            id,
        ))
        .await;
        let _ = tokio::fs::remove_file(legacy_upload_meta_path(&state.data_dir, id)).await;
        // 单文件断点 .part 按 id 固定存放，取消 / 删除时一并清理
        let part_name = format!("{}.part", sanitize_file_id(id));
        let root = state.download_dir.read().unwrap().clone();
        if let Ok(mut entries) = tokio::fs::read_dir(&root).await {
            while let Ok(Some(entry)) = entries.next_entry().await {
                let _ = tokio::fs::remove_file(
                    entry.path().join(PEER_SUBDIR_CACHE).join("uploads").join(&part_name),
                )
                .await;
            }
        }
    } else {
        remove_upload_meta_anywhere(state, id).await;
    }
    clear_upload_meta_throttle(id);
}
