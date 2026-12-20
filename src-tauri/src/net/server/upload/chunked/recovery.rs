use std::path::PathBuf;

use tauri::Emitter;

use crate::common::util::{now_ms, PEER_SUBDIR_CACHE};
use crate::core::model::TransferEvent;
use crate::t;

use super::super::common::{emit_receive_update, upload_meta_path};
use super::super::super::ctx::{Ctx, UploadSession};
use super::lock::lock_chunk_write;
use super::meta::{discard_upload_session, save_upload_meta_now};
use super::negotiate::{chunk_count, contiguous_expected_index};
use super::session::truncate_temp;

pub(in crate::net::server) async fn restore_uploads(ctx: &Ctx) {
    let root = ctx.state.download_dir.read().unwrap().clone();
    let mut files: Vec<PathBuf> = Vec::new();
    if let Ok(mut entries) = tokio::fs::read_dir(&root).await {
        while let Ok(Some(entry)) = entries.next_entry().await {
            let dir = entry.path().join(PEER_SUBDIR_CACHE).join("uploads");
            let Ok(mut items) = tokio::fs::read_dir(dir).await else {
                continue;
            };
            while let Ok(Some(item)) = items.next_entry().await {
                let path = item.path();
                if path.extension().and_then(|value| value.to_str()) == Some("json") {
                    files.push(path);
                }
            }
        }
    }
    // 兼容旧版本 AppData/uploads 下的续传元数据
    let legacy_dir = ctx.state.data_dir.join("uploads");
    if let Ok(mut items) = tokio::fs::read_dir(&legacy_dir).await {
        while let Ok(Some(item)) = items.next_entry().await {
            let path = item.path();
            if path.extension().and_then(|value| value.to_str()) == Some("json") {
                files.push(path);
            }
        }
    }
    let mut uploads = ctx.uploads.lock().await;
    for path in files {
        let Ok(raw) = tokio::fs::read_to_string(&path).await else {
            continue;
        };
        let Ok(mut session) = serde_json::from_str::<UploadSession>(&raw) else {
            continue;
        };
        if !session.temp_path.exists() || session.received >= session.size {
            let _ = tokio::fs::remove_file(&path).await;
            continue;
        }
        if session.parallel {
            session.expected_index = contiguous_expected_index(
                &session.received_chunks,
                chunk_count(session.size, session.chunk_size),
            );
            truncate_temp(&session.temp_path, session.size).await;
        }
        session.interrupted = true;
        session.message.status = "paused".to_string();
        session.message.pause_reason = Some("network".to_string());
        session.message.error_message = Some(t!("common.transferInterrupted"));
        let stored = ctx.state.history.upsert(session.message.clone());
        session.message = stored.clone();
        emit_receive_update(
            &ctx.app,
            &ctx.state,
            &stored,
            TransferEvent {
                id: stored.id.clone(),
                peer_id: stored.peer_id.clone(),
                direction: "in".to_string(),
                file_name: stored.file_name.clone().unwrap_or_default(),
                size: session.size,
                transferred: session.received,
                status: "paused".to_string(),
            },
        );
        // 旧位置元数据迁移到设备 cache/uploads，避免继续散落在 AppData
        let target = upload_meta_path(
            &root,
            &session.message.peer_id,
            &session.message.peer_name,
            &session.message.id,
        );
        if path != target {
            if let Some(parent) = target.parent() {
                let _ = tokio::fs::create_dir_all(parent).await;
            }
            if let Ok(raw) = serde_json::to_vec_pretty(&session) {
                if tokio::fs::write(&target, raw).await.is_ok() {
                    let _ = tokio::fs::remove_file(&path).await;
                }
            }
        }
        uploads.insert(session.message.id.clone(), session);
    }
}

pub(in crate::net::server) fn spawn_upload_watchdog(ctx: Ctx) {
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(std::time::Duration::from_secs(5));
        loop {
            ticker.tick().await;
            let now = now_ms();
            let mut interrupted = Vec::new();
            let mut cancelled = Vec::new();
            {
                let mut uploads = ctx.uploads.lock().await;
                for (id, session) in uploads.iter_mut() {
                    // 已取消的会话直接丢弃：清理断点临时文件，避免取消后卡片被看门狗改写为暂停
                    if ctx.state.is_upload_cancelled(id) {
                        cancelled.push(id.clone());
                        continue;
                    }
                    if session.interrupted
                        || session.sender_paused
                        || session.received >= session.size
                    {
                        continue;
                    }
                    // 接收方主动暂停期间不判定为传输中断
                    if ctx.state.is_upload_paused(id) {
                        continue;
                    }
                    if now - session.last_chunk_ts > 15_000 {
                        session.interrupted = true;
                        session.message.status = "paused".to_string();
                        session.message.pause_reason = Some("network".to_string());
                        session.message.error_message = Some(t!("common.transferInterrupted"));
                        interrupted.push((id.clone(), session.clone()));
                    }
                }
            }
            for id in cancelled {
                discard_upload_session(&ctx.state, &id).await;
            }
            for (id, _) in interrupted {
                // 判定中断到写回之间数据可能仍在落盘：等待该 id 的分片写完，以最新会话为准
                let _write_guard = lock_chunk_write(&id).await;
                let latest = ctx.uploads.lock().await.get(&id).cloned();
                let Some(session) = latest else { continue };
                if !session.interrupted {
                    continue;
                }
                let stored = ctx.state.history.upsert(session.message.clone());
                emit_receive_update(
                    &ctx.app,
                    &ctx.state,
                    &stored,
                    TransferEvent {
                        id: stored.id.clone(),
                        peer_id: stored.peer_id.clone(),
                        direction: "in".to_string(),
                        file_name: stored.file_name.clone().unwrap_or_default(),
                        size: session.size,
                        transferred: session.received,
                        status: "paused".to_string(),
                    },
                );
                // 批量文件的断线提示由批次卡片汇总，避免整批中断时逐文件刷 toast
                if session.message.batch_id.as_deref().unwrap_or_default().is_empty() {
                    let _ = ctx.app.emit("notice", t!("common.transferInterrupted"));
                }
                save_upload_meta_now(&ctx, &id, &session).await;
            }
        }
    });
}
