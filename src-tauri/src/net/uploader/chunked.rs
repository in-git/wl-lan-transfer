use std::path::PathBuf;
use std::sync::Arc;

use tauri::AppHandle;
use tokio::io::{AsyncReadExt, AsyncSeekExt};

use crate::common::util::primary_ip;
use crate::core::model::{ChatMessage, Peer, TransferEvent, UploadMeta};
use crate::core::state::{AppState, SendControl};
use crate::t;

use super::{emit_progress, encode_header_value, transfer_error, upload_log, CHUNK_SIZE, UploadOutcome};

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
    let init = state
        .transfer_client
        .post(format!("{base}/init"))
        .timeout(std::time::Duration::from_secs(15))
        .json(&meta)
        .send()
        .await
        .map_err(|err| t!("backend.sender.initChunkUploadFailed", err = err))?;
    upload_log(
        &app,
        format!(
            "chunked id={} init -> {}/init resp={} in {}ms total_chunks={}",
            message.id,
            base,
            init.status(),
            init_started.elapsed().as_millis(),
            size.div_ceil(CHUNK_SIZE as u64)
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
    let received = init_body
        .get("received")
        .and_then(|value| value.as_u64())
        .unwrap_or(0)
        .min(size);
    let mut index = init_body
        .get("expectedIndex")
        .and_then(|value| value.as_u64())
        .and_then(|value| u32::try_from(value).ok())
        .unwrap_or_else(|| (received / CHUNK_SIZE as u64) as u32);
    upload_log(
        &app,
        format!(
            "chunked id={} resume received={} expected_index={}",
            message.id, received, index
        ),
    );

    let mut file = tokio::fs::File::open(path)
        .await
        .map_err(|err| t!("backend.sender.openFileFailed", err = err))?;
    if received > 0 {
        file.seek(std::io::SeekFrom::Start(received))
            .await
            .map_err(|err| t!("backend.sender.seekResumeFailed", err = err))?;
        upload_log(
            &app,
            format!("chunked id={} seek file to {}", message.id, received),
        );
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

    let total_chunks = size.div_ceil(CHUNK_SIZE as u64).to_string();
    let encoded_file_name = encode_header_value(&meta.file_name);
    let encoded_sender_name = encode_header_value(&meta.from_name);

    let result: Result<UploadOutcome, String> = async {
        let mut reader = file;
        let mut buf = vec![0u8; CHUNK_SIZE];
        let mut sent: u64 = received;
        let mut sent_chunks = 0usize;

        loop {
            if control.is_paused() {
                return Ok(UploadOutcome::Paused);
            }
            if state.is_upload_cancelled(&message.id) {
                return Err(t!("common.receiverCancelled"));
            }
            // tokio::fs::File 单次 read 最多返回 2MB，必须填满一个 8MB 分片再发送，
            // 否则实际分片数与 x-total-chunks 不一致，安卓端会提前合并出损坏文件。
            let mut filled = 0usize;
            while filled < CHUNK_SIZE {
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
            if control.is_paused() {
                return Ok(UploadOutcome::Paused);
            }
            if state.is_upload_cancelled(&message.id) {
                return Err(t!("common.receiverCancelled"));
            }
            let chunk = bytes::Bytes::copy_from_slice(&buf[..filled]);
            let resp = state
                .transfer_client
                .post(format!("{base}/chunk"))
                .timeout(std::time::Duration::from_secs(30))
                .header("content-length", filled.to_string())
                .header("x-lan-upload-id", &message.id)
                .header("x-lan-chunk-index", index.to_string())
                .header("x-file-id", &message.id)
                .header("x-file-name", &encoded_file_name)
                .header("x-total-size", meta.size.to_string())
                .header("x-chunk-index", index.to_string())
                .header("x-total-chunks", total_chunks.as_str())
                .header("x-message-id", meta.id.as_str())
                .header("x-sender-code", meta.from.as_str())
                .header("x-sender-name", &encoded_sender_name)
                .header("x-sender-platform", "windows")
                .header("content-type", "application/octet-stream")
                .body(chunk)
                .send()
                .await
                .map_err(|err| transfer_error("backend.sender.chunkUploadInterrupted", err))?;
            if !resp.status().is_success() {
                return Err(t!("backend.sender.chunkUploadFailedStatus", status = resp.status()));
            }
            index += 1;
            sent += filled as u64;
            sent_chunks += 1;
            upload_log(
                &app,
                format!(
                    "chunked id={} chunk #{} ok bytes={} sent={}/{}",
                    message.id, index - 1, filled, sent, size
                ),
            );
            emit_progress(
                &app,
                state,
                TransferEvent {
                    id: message.id.clone(),
                    peer_id: message.peer_id.clone(),
                    direction: "out".to_string(),
                    file_name: message.file_name.clone().unwrap_or_default(),
                    size,
                    transferred: sent,
                    status: "sending".to_string(),
                },
            );
            // 一个量子传完就让出槽位：接收端按分片序号续传，协议不变
            if sent_chunks >= chunk_budget {
                return Ok(UploadOutcome::Requeue);
            }
        }

        if control.is_paused() {
            return Ok(UploadOutcome::Paused);
        }
        if state.is_upload_cancelled(&message.id) {
            return Err(t!("common.receiverCancelled"));
        }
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
