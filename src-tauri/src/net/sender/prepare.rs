use std::path::PathBuf;

use crate::common::util::{batch_name_and_rels, now_ms, BATCH_FILE_COUNT_THRESHOLD};
use crate::core::model::{ChatMessage, Peer};
use crate::t;

use super::emit::PrepareProgress;

/// 一次遍历完成有效性过滤并读取大小，避免逐文件重复 stat
/// （此前 is_file / is_batch_small_file / metadata 每文件最多 4 次，上万文件时是数万次阻塞系统调用）
pub(super) fn valid_sources_with_sizes(
    sources: Vec<(PathBuf, Option<String>)>,
    progress: Option<&PrepareProgress>,
) -> Vec<(PathBuf, Option<String>, u64)> {
    valid_sources_with_sizes_checked(sources, progress, &|| false).unwrap_or_default()
}

fn valid_sources_with_sizes_checked(
    sources: Vec<(PathBuf, Option<String>)>,
    progress: Option<&PrepareProgress>,
    cancelled: &dyn Fn() -> bool,
) -> Result<Vec<(PathBuf, Option<String>, u64)>, ()> {
    let total = sources.len();
    let mut processed = 0usize;
    let mut bytes = 0u64;
    let mut result = Vec::with_capacity(total);
    for (path, rel) in sources {
        if processed % 500 == 0 && cancelled() {
            return Err(());
        }
        if let Ok(meta) = std::fs::metadata(&path) {
            if meta.is_file() {
                let size = meta.len();
                bytes += size;
                result.push((path, rel, size));
            }
        }
        processed += 1;
        if let Some(progress) = progress {
            progress(processed, total, bytes);
        }
    }
    Ok(result)
}

/// 用已 stat 的源文件构建文件消息：批次名 / 相对路径 / 批次总数统一在此填充
pub(super) fn build_file_messages(
    peer_id: &str,
    peer_name: &str,
    sources: &[(PathBuf, Option<String>, u64)],
    batch_id: Option<String>,
    status: &str,
    cancelled: &dyn Fn() -> bool,
) -> Result<Vec<ChatMessage>, ()> {
    if sources.is_empty() {
        return Ok(Vec::new());
    }
    // 超过阈值才算批量：小 / 中 / 大文件同属一个批次，接收端只显示一张卡片
    let share_batch = sources.len() > BATCH_FILE_COUNT_THRESHOLD;
    let batch_id = if share_batch {
        batch_id.or_else(|| Some(uuid::Uuid::new_v4().to_string()))
    } else {
        None
    };
    // 拖入单个文件夹时批次名取文件夹名、相对路径去掉首段，接收端在批次目录下镜像子目录
    let (batch_name, rels) = batch_name_and_rels(sources);
    // 批次总数随文件一起下发，接收端据此在收齐前显示批次占位卡片
    let batch_total = if share_batch {
        sources.len() as u32
    } else {
        0
    };
    // 同一批消息复用同一个 ts，减少十万次时间读取与排序抖动
    let ts = now_ms();
    let mut messages = Vec::with_capacity(sources.len());
    for (index, (path, _, size)) in sources.iter().enumerate() {
        // bulk 建批时每 500 条检查一次取消，几十万条构建也能立刻中止
        if index > 0 && index % 500 == 0 && cancelled() {
            return Err(());
        }
        let file_name = path
            .file_name()
            .and_then(|name| name.to_str())
            .map(|name| name.to_string())
            .unwrap_or_else(|| t!("common.unnamedFile"));
        messages.push(ChatMessage {
            id: uuid::Uuid::new_v4().to_string(),
            peer_id: peer_id.to_string(),
            peer_name: peer_name.to_string(),
            direction: "out".to_string(),
            kind: "file".to_string(),
            text: None,
            file_name: Some(file_name),
            file_size: Some(*size),
            file_path: Some(path.to_string_lossy().to_string()),
            status: status.to_string(),
            ts,
            seq: 0,
            sender_ts: ts,
            error_message: None,
            favorited: false,
            rich: false,
            transferred: 0,
            duration_ms: 0,
            batch_id: if share_batch { batch_id.clone() } else { None },
            // 文件夹整体拖入时批次名统一挂到每条消息，接收端落到同一接收目录
            batch_name: batch_name.clone(),
            batch_total: if share_batch { Some(batch_total) } else { None },
            rel_path: rels.get(index).cloned().flatten(),
            pause_reason: None,
            retry_count: 0,
        });
    }
    Ok(messages)
}

/// 批量消息准备：过滤无效路径、构建消息卡片并填好批次信息（立即发送 / 延迟发送共用）
pub(super) fn prepare_batch_messages(
    peer: &Peer,
    sources: Vec<(PathBuf, Option<String>)>,
    batch_id: Option<String>,
    status: &str,
    progress: Option<&PrepareProgress>,
) -> Result<Vec<ChatMessage>, String> {
    if peer.port == 0 {
        return Err(t!("common.peerPortPending"));
    }
    // 一次遍历完成有效性过滤并读取大小，避免每文件多次重复 stat
    let sources = valid_sources_with_sizes(sources, progress);
    if sources.is_empty() {
        return Err(t!("backend.sender.filesOnly"));
    }
    let prepared = build_file_messages(
        &peer.id,
        &peer.nickname,
        &sources,
        batch_id,
        status,
        &|| false,
    )
    .map_err(|_| t!("backend.sender.filesOnly"))?;
    if let Some(progress) = progress {
        let bytes = prepared.iter().map(|item| item.file_size.unwrap_or(0)).sum();
        progress(prepared.len(), prepared.len(), bytes);
    }
    Ok(prepared)
}
