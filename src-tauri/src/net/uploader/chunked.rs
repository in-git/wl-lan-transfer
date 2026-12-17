use std::path::PathBuf;
use std::sync::Arc;

use futures_util::future::try_join_all;
use tauri::AppHandle;
use tokio::io::{AsyncReadExt, AsyncSeekExt};

use crate::common::util::primary_ip;
use crate::core::model::{ChatMessage, Peer, TransferEvent, UploadMeta};
use crate::core::state::{AppState, SendControl};
use crate::t;

use super::{
    emit_progress, encode_header_value, transfer_error, upload_log, CHUNK_SIZE, UploadOutcome,
};

const MIN_NEGOTIATED_CHUNK: usize = 1024 * 1024;
const MAX_NEGOTIATED_CHUNK: usize = 32 * 1024 * 1024;

fn negotiated_chunk_size(value: Option<u64>) -> usize {
    value
        .map(|size| size as usize)
        .unwrap_or(CHUNK_SIZE)
        .clamp(MIN_NEGOTIATED_CHUNK, MAX_NEGOTIATED_CHUNK)
}

fn negotiated_window(value: Option<u64>) -> usize {
    value.map(|window| window as usize).unwrap_or(1).clamp(1, 4)
}

/// 一批分片并发发出；接收端按 x-chunk-index 偏移写入，旧端仍只收 index==expectedIndex 的单片。
async fn send_batch(
    state: &Arc<AppState>,
    base: &str,
    meta: &UploadMeta,
    encoded_file_name: &str,
    encoded_sender_name: &str,
    total_chunks: &str,
    batch: &[(u32, bytes::Bytes)],
) -> Result<(), String> {
    let requests = batch
        .iter()
        .map(|(index, data)| async move {
            state
                .transfer_client
                .post(format!("{base}/chunk"))
                .timeout(std::time::Duration::from_secs(30))
                .header("content-length", data.len().to_string())
                .header("x-lan-upload-id", &meta.id)
                .header("x-lan-chunk-index", index.to_string())
                .header("x-file-id", &meta.id)
                .header("x-file-name", encoded_file_name)
                .header("x-total-size", meta.size.to_string())
                .header("x-chunk-index", index.to_string())
                .header("x-total-chunks", total_chunks)
                .header("x-chunk-size", data.len().to_string())
                .header("x-message-id", meta.id.as_str())
                .header("x-sender-code", meta.from.as_str())
                .header("x-sender-name", encoded_sender_name)
                .header("x-sender-platform", "windows")
                .header("content-type", "application/octet-stream")
                .body(bytes::Bytes::clone(data))
                .send()
                .await
        })
        .collect::<Vec<_>>();
    let responses = try_join_all(requests)
        .await
        .map_err(|err| transfer_error("backend.sender.chunkUploadInterrupted", err))?;
    for response in responses {
        if !response.status().is_success() {
            return Err(t!(
                "backend.sender.chunkUploadFailedStatus",
                status = response.status()
            ));
        }
    }
    Ok(())
}

pub(super) async fn chunked_upload(
    app: AppHandle,
    state: &Arc<AppState>,
    peer: &Peer,
    path: &PathBuf,
    message: &ChatMessage,
    size: u64,
    control: Arc<SendControl>,
    chunk_budget: usize,
) -> Result<UploadOutcome, String> {
    let base = format!("http://{}:{}/api/upload", peer.ip, peer.port);
    let meta = UploadMeta {
        id: message.id.clone(),
        file_name: message.file_name.clone().unwrap_or_default(),
        size,
        from: state.self_id.clone(),
        from_name: state.nickname(),
        from_ip: primary_ip(),
        ts: message.ts,
        batch_id: message.batch_id.clone(),
        batch_name: message.batch_name.clone(),
        batch_total: message.batch_total,
        rel_path: message.rel_path.clone(),
    };

    let init_started = std::time::Instant::now();
    // 协商只走 HTTP 头和响应 JSON 的可选字段：旧端与 Android 忽略这些头/字段即可。
    let init = state
        .transfer_client
        .post(format!("{base}/init"))
        .timeout(std::time::Duration::from_secs(15))
        .header("x-lan-chunk-size", CHUNK_SIZE.to_string())
        .header("x-lan-window", "4")
        .json(&meta)
        .send()
        .await
        .map_err(|err| t!("backend.sender.initChunkUploadFailed", err = err))?;
    upload_log(
        &app,
        format!(
            "chunked id={} init -> {}/init resp={} in {}ms",
            message.id,
            base,
            init.status(),
            init_started.elapsed().as_millis()
        ),
    );
    if !init.status().is_success() {
        return Err(t!("backend.sender.receiverRejectedStatus", status = init.status()));
    }

    let init_body = init
        .json::<serde_json::Value>()
        .await
        .map_err(|err| t!("backend.sender.parseResumeFailed", err = err))?;
    // 接收端已落盘完成（上次确认包丢失）：直接判定成功，避免重复传输与重复文件
    if init_body
        .get("complete")
        .and_then(|value| value.as_bool())
        .unwrap_or(false)
    {
        upload_log(
            &app,
            format!("chunked id={} receiver already completed", message.id),
        );
        return Ok(UploadOutcome::Done);
    }
    let chunk_size = negotiated_chunk_size(
        init_body
            .get("chunkSize")
            .and_then(|value| value.as_u64()),
    );
    let window = negotiated_window(init_body.get("window").and_then(|value| value.as_u64()));
    let received = init_body
        .get("received")
        .and_then(|value| value.as_u64())
        .unwrap_or(0)
        .min(size);
    let mut index = init_body
        .get("expectedIndex")
        .and_then(|value| value.as_u64())
        .and_then(|value| u32::try_from(value).ok())
        .unwrap_or_else(|| (received / chunk_size as u64) as u32);
    upload_log(
        &app,
        format!(
            "chunked id={} resume received={} expected_index={} chunk_size={} window={}",
            message.id, received, index, chunk_size, window
        ),
    );

    let mut file = tokio::fs::File::open(path)
        .await
        .map_err(|err| t!("backend.sender.openFileFailed", err = err))?;
    // 并行接收端按 index*chunk_size 落盘，不能按已收字节数 seek；
    // 顺序模式下 received == index*chunk_size，行为与原来一致。
    let seek_offset = index as u64 * chunk_size as u64;
    if seek_offset > 0 {
        file.seek(std::io::SeekFrom::Start(seek_offset))
            .await
            .map_err(|err| t!("backend.sender.seekResumeFailed", err = err))?;
        upload_log(
            &app,
            format!("chunked id={} seek file to {}", message.id, seek_offset),
        );
    }
    if received > 0 {
        emit_progress(
            &app,
            state,
            TransferEvent {
                id: message.id.clone(),
                peer_id: message.peer_id.clone(),
                direction: "out".to_string(),
                file_name: message.file_name.clone().unwrap_or_default(),
                size,
                transferred: received,
                status: "sending".to_string(),
            },
        );
    }

    let total_chunks = size.div_ceil(chunk_size as u64).to_string();
    let encoded_file_name = encode_header_value(&meta.file_name);
    let encoded_sender_name = encode_header_value(&meta.from_name);

    let result: Result<UploadOutcome, String> = async {
        let mut reader = file;
        let mut buf = vec![0u8; chunk_size];
        let mut sent: u64 = received;
        let mut sent_chunks = 0usize;
        let mut batch: Vec<(u32, bytes::Bytes)> = Vec::with_capacity(window);

        loop {
            if control.is_paused() {
                return Ok(UploadOutcome::Paused);
            }
            if state.is_upload_cancelled(&message.id) {
                return Err(t!("common.receiverCancelled"));
            }
            let budget_left = chunk_budget.saturating_sub(sent_chunks);
            if budget_left == 0 {
                return Ok(UploadOutcome::Requeue);
            }
            if batch.len() >= window || batch.len() >= budget_left {
                let batch_len = batch.len();
                send_batch(
                    state,
                    &base,
                    &meta,
                    &encoded_file_name,
                    &encoded_sender_name,
                    &total_chunks,
                    &batch,
                )
                .await?;
                for (_, data) in batch.drain(..) {
                    sent += data.len() as u64;
                }
                sent_chunks += batch_len;
                emit_progress(
                    &app,
                    state,
                    TransferEvent {
                        id: message.id.clone(),
                        peer_id: message.peer_id.clone(),
                        direction: "out".to_string(),
                        file_name: message.file_name.clone().unwrap_or_default(),
                        size,
                        transferred: sent.min(size),
                        status: "sending".to_string(),
                    },
                );
                upload_log(
                    &app,
                    format!(
                        "chunked id={} batch ok chunks={} sent={}/{} window={}",
                        message.id, batch_len, sent, size, window
                    ),
                );
                if sent >= size {
                    break;
                }
                continue;
            }

            // tokio::fs::File 单次 read 最多返回 2MB，必须填满一个分片再发送，
            // 否则实际分片数与 x-total-chunks 不一致，安卓端会提前合并出损坏文件。
            let mut filled = 0usize;
            while filled < chunk_size {
                if control.is_paused() {
                    return Ok(UploadOutcome::Paused);
                }
                if state.is_upload_cancelled(&message.id) {
                    return Err(t!("common.receiverCancelled"));
                }
                let read = reader
                    .read(&mut buf[filled..])
                    .await
                    .map_err(|err| t!("backend.sender.readFileChunkFailed", err = err))?;
                if read == 0 {
                    break;
                }
                filled += read;
            }
            if filled == 0 {
                break;
            }
            batch.push((index, bytes::Bytes::copy_from_slice(&buf[..filled])));
            index += 1;
        }

        if !batch.is_empty() {
            send_batch(
                state,
                &base,
                &meta,
                &encoded_file_name,
                &encoded_sender_name,
                &total_chunks,
                &batch,
            )
            .await?;
            for (_, data) in batch.drain(..) {
                sent += data.len() as u64;
            }
        }

        if control.is_paused() {
            return Ok(UploadOutcome::Paused);
        }
        if state.is_upload_cancelled(&message.id) {
            return Err(t!("common.receiverCancelled"));
        }
        if sent >= size {
            let complete = state
                .transfer_client
                .post(format!("{base}/complete"))
                .timeout(std::time::Duration::from_secs(30))
                .header("x-lan-upload-id", &message.id)
                .send()
                .await
                .map_err(|err| t!("backend.sender.finishUploadFailed", err = err))?;
            upload_log(
                &app,
                format!(
                    "chunked id={} complete resp={}",
                    message.id,
                    complete.status()
                ),
            );
            if !complete.status().is_success() {
                return Err(t!("backend.sender.receiverConfirmFailed", status = complete.status()));
            }
            Ok(UploadOutcome::Done)
        } else {
            Ok(UploadOutcome::Requeue)
        }
    }
    .await;

    if result.is_err() && !state.is_upload_cancelled(&message.id) {
        // 网络中断时保留接收方已落盘分片；只有用户显式取消才清理。
        upload_log(
            &app,
            format!("chunked id={} abort reason=interrupted", message.id),
        );
        let _ = state
            .transfer_client
            .post(format!("{base}/abort"))
            .timeout(std::time::Duration::from_secs(5))
            .header("x-lan-upload-id", &message.id)
            .header("x-lan-reason", "interrupted")
            .send()
            .await;
    }

    result
}
