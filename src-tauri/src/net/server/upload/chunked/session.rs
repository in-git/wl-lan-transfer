use std::path::PathBuf;

use axum::http::StatusCode;
use tauri::Emitter;

use crate::common::util::{
    ensure_peer_subdirs, notify_incoming, now_ms, sanitize_file_name,
};
use crate::core::model::{ChatMessage, TransferEvent, UploadMeta};
use crate::t;

use super::super::common::{
    emit_receive_update, is_bulk_total, legacy_upload_meta_path, receive_paths, upload_meta_path,
};
use super::super::super::ctx::{Ctx, UploadSession};
use super::super::super::peer::ensure_peer;
use super::meta::save_upload_meta;
use super::negotiate::{chunk_count, contiguous_expected_index, DEFAULT_CHUNK_SIZE};

/// 续传前把临时文件截断到已确认接收的字节数，丢弃上次半写分片留下的多余数据
pub(super) async fn truncate_temp(path: &PathBuf, len: u64) {
    if let Ok(file) = tokio::fs::OpenOptions::new().write(true).open(path).await {
        let _ = file.set_len(len).await;
    }
}

/// 创建分片上传会话；安卓端不调用 /init，收到首片时按明文头自动创建
pub(super) async fn begin_upload(
    ctx: &Ctx,
    meta: &UploadMeta,
    auto_complete: bool,
) -> Result<String, (StatusCode, String)> {
    if meta.size == 0 {
        return Err((StatusCode::BAD_REQUEST, t!("backend.server.invalidFileSize")));
    }
    ensure_peer(ctx, &meta.from, &meta.from_name, &meta.from_ip);

    let file_name = if meta.file_name.trim().is_empty() {
        t!("common.unnamedFile")
    } else {
        meta.file_name.clone()
    };
    let id = if meta.id.is_empty() {
        uuid::Uuid::new_v4().to_string()
    } else {
        meta.id.clone()
    };
    ctx.state.set_upload_paused(&id, false);
    ctx.state.set_sender_paused(&id, false);

    {
        let mut uploads = ctx.uploads.lock().await;
        if let Some(existing) = uploads.get_mut(&id) {
            if existing.temp_path.exists() && existing.received < existing.size {
                existing.sender_paused = false;
                if existing.parallel {
                    // 并行模式文件按最终大小预分配，不能截断到已收字节数
                    existing.expected_index = contiguous_expected_index(
                        &existing.received_chunks,
                        chunk_count(existing.size, existing.chunk_size),
                    );
                }
                let snapshot = existing.clone();
                drop(uploads);
                let keep_len = if snapshot.parallel {
                    snapshot.size
                } else {
                    snapshot.received
                };
                truncate_temp(&snapshot.temp_path, keep_len).await;
                return Ok(id);
            }
        }
    }
    let root = ctx.state.download_dir.read().unwrap().clone();
    let target_meta = upload_meta_path(&root, &meta.from, &meta.from_name, &id);
    let mut restored: Option<(PathBuf, UploadSession)> = None;
    for candidate in [
        target_meta.clone(),
        legacy_upload_meta_path(&ctx.state.data_dir, &id),
    ] {
        let Ok(raw) = tokio::fs::read_to_string(&candidate).await else {
            continue;
        };
        let Ok(session) = serde_json::from_str::<UploadSession>(&raw) else {
            continue;
        };
        if session.temp_path.exists() && session.received < session.size {
            restored = Some((candidate, session));
            break;
        }
    }
    if let Some((found_path, mut session)) = restored {
        if session.parallel {
            session.expected_index = contiguous_expected_index(
                &session.received_chunks,
                chunk_count(session.size, session.chunk_size),
            );
        }
        let keep_len = if session.parallel {
            session.size
        } else {
            session.received
        };
        truncate_temp(&session.temp_path, keep_len).await;
        session.message.status = "paused".to_string();
        session.message.error_message = Some(t!("common.transferInterrupted"));
        session.interrupted = true;
        let stored = ctx.state.history.upsert(session.message.clone());
        session.message = stored;
        // 旧位置元数据迁移到设备 cache/uploads
        if found_path != target_meta {
            if let Some(parent) = target_meta.parent() {
                let _ = tokio::fs::create_dir_all(parent).await;
            }
            if let Ok(raw) = serde_json::to_vec_pretty(&session) {
                if tokio::fs::write(&target_meta, raw).await.is_ok() {
                    let _ = tokio::fs::remove_file(&found_path).await;
                }
            }
        }
        ctx.uploads.lock().await.insert(id.clone(), session);
        return Ok(id);
    }

    let device_dir = ensure_peer_subdirs(
        &root,
        &meta.from_name,
        &meta.from,
    )
    .map_err(|err| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            t!("backend.commands.createReceiveDirFailed", err = err),
        )
    })?;
    let (target_dir, temp_path) = receive_paths(&device_dir, meta, &file_name)
        .await
        .map_err(|err| (StatusCode::INTERNAL_SERVER_ERROR, err))?;
    tokio::fs::File::create(&temp_path)
        .await
        .map_err(|err| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                t!("backend.server.createTempFileFailed", err = err),
            )
        })?;
    let ts = now_ms();
    let sender_ts = if meta.ts > 0 { meta.ts } else { ts };
    // 暂停通知早于 /api/upload/init 或首片到达时，会话直接以暂停态建立
    let paused_at_start = ctx.state.is_sender_paused(&id)
        || ctx.state.is_upload_paused(&id)
        || ctx.state.is_batch_sender_paused(&meta.from, meta.batch_id.as_deref())
        || ctx.state.is_batch_upload_paused(&meta.from, meta.batch_id.as_deref());
    let message = ChatMessage {
        id: id.clone(),
        peer_id: meta.from.clone(),
        peer_name: meta.from_name.clone(),
        direction: "in".to_string(),
        kind: "file".to_string(),
        text: None,
        file_name: Some(file_name.clone()),
        file_size: Some(meta.size),
        file_path: None,
        status: if paused_at_start { "paused" } else { "receiving" }.to_string(),
        ts,
        seq: 0,
        sender_ts,
        error_message: None,
        favorited: false,
        rich: false,
        transferred: 0,
        duration_ms: 0,
        batch_id: meta.batch_id.clone(),
        batch_name: meta.batch_name.clone(),
        batch_total: meta.batch_total,
        rel_path: meta.rel_path.clone(),
        pause_reason: if paused_at_start {
            Some("user".to_string())
        } else {
            None
        },
        retry_count: 0,
    };

    let bulk = is_bulk_total(meta.batch_total);
    let first_bulk = bulk
        && meta
            .batch_id
            .as_deref()
            .map(|batch_id| !ctx.state.history.batch_exists(batch_id))
            .unwrap_or(true);
    let stored = ctx.state.history.upsert(message.clone());
    if bulk && paused_at_start {
        if let Some(batch_id) = meta.batch_id.as_deref() {
            ctx.state.history.set_bulk_user_paused(batch_id, true);
        }
    }
    if bulk && first_bulk {
        let _ = ctx.app.emit("chat-message", &stored);
    }
    ctx.state.mark_receive_activity(&message.id);
    if ctx.state.take_batch_notice(meta.batch_id.as_deref()) {
        notify_incoming(&ctx.app);
    }
    emit_receive_update(
        &ctx.app,
        &ctx.state,
        &stored,
        TransferEvent {
            id: message.id.clone(),
            peer_id: message.peer_id.clone(),
            direction: "in".to_string(),
            file_name: file_name.clone(),
            size: meta.size,
            transferred: 0,
            status: if paused_at_start { "paused" } else { "receiving" }.to_string(),
        },
    );

    let session = UploadSession {
        temp_path,
        // 仅用于记录落盘目录；正式路径在收齐时原子占用，避免会话创建时就抢占同名文件
        final_path: target_dir.join(sanitize_file_name(&file_name)),
        size: meta.size,
        received: 0,
        expected_index: 0,
        message,
        auto_complete,
        last_chunk_ts: now_ms(),
        interrupted: false,
        sender_paused: paused_at_start && !ctx.state.is_upload_paused(&id),
        sender_paused_at: if paused_at_start { now_ms() } else { 0 },
        chunk_size: DEFAULT_CHUNK_SIZE,
        parallel: false,
        received_chunks: Vec::new(),
    };
    {
        let mut uploads = ctx.uploads.lock().await;
        if let Some(old) = uploads.remove(&id) {
            let _ = tokio::fs::remove_file(&old.temp_path).await;
        }
        uploads.insert(id.clone(), session.clone());
    }
    save_upload_meta(ctx, &id, &session).await;

    Ok(id)
}
