use std::path::PathBuf;
use std::time::{Duration, Instant};

use crate::core::model::{BatchFilesPage, BatchPageMeta, BatchSummary, ChatMessage};

use super::{History, BATCH_RETRY_TTL_SECS};

impl History {
    /// 指定方向与批次的文件消息：只克隆匹配项，避免为了一个批次复制整份历史
    pub fn batch_messages(&self, batch_id: &str, direction: &str) -> Vec<ChatMessage> {
        self.messages
            .lock()
            .unwrap()
            .iter()
            .filter(|message| {
                message.direction == direction && message.batch_id.as_deref() == Some(batch_id)
            })
            .cloned()
            .collect()
    }

    /// 标记批次正在自动重传：两端批次卡片据此保持传输态，不提前落九宫格
    pub fn set_batch_retrying(&self, batch_id: &str, retrying: bool) {
        let mut batches = self.retrying_batches.lock().unwrap();
        if retrying {
            batches.insert(
                batch_id.to_string(),
                Instant::now() + Duration::from_secs(BATCH_RETRY_TTL_SECS),
            );
        } else {
            batches.remove(batch_id);
        }
    }

    /// 批次是否仍在自动重传；超过兜底时限视为已结束，避免对端异常退出后卡片永久卡住
    pub fn is_batch_retrying(&self, batch_id: &str) -> bool {
        let mut batches = self.retrying_batches.lock().unwrap();
        match batches.get(batch_id) {
            Some(until) if Instant::now() < *until => true,
            Some(_) => {
                batches.remove(batch_id);
                false
            }
            None => false,
        }
    }

    /// 指定批次的当前摘要：传输期间前端按批号向后端对账，避免漏事件后卡片一直停在未完成
    pub fn batch_summaries(&self, batch_ids: &[String]) -> Vec<BatchSummary> {
        let messages = self.messages.lock().unwrap();
        batch_ids
            .iter()
            .filter_map(|batch_id| {
                batch_summary(&messages, batch_id, self.is_batch_retrying(batch_id))
            })
            .collect()
    }

    /// 按批次分页读取文件，并附带当前页文件是否存在
    pub fn batch_page(&self, batch_id: &str, offset: usize, limit: usize) -> BatchFilesPage {
        let mut all: Vec<ChatMessage> = self
            .messages
            .lock()
            .unwrap()
            .iter()
            .filter(|message| message.batch_id.as_deref() == Some(batch_id))
            .cloned()
            .collect();
        all.sort_by_key(|message| (message.seq, message.ts));

        let total = all.len();
        let start = offset.min(total);
        let end = (offset.saturating_add(limit)).min(total);
        let files = if start < end {
            all[start..end].to_vec()
        } else {
            Vec::new()
        };
        let metas = files
            .iter()
            .map(|message| {
                let path = message.file_path.clone().unwrap_or_default();
                let exists = !path.is_empty() && PathBuf::from(&path).is_file();
                BatchPageMeta { path, exists }
            })
            .collect();

        BatchFilesPage {
            files,
            metas,
            total,
            has_more: end < total,
        }
    }
}

/// 汇总单个批次：只带预览文件，完整列表由批次分页接口按需拉取。
/// 一次遍历完成计数与预览收集，不克隆、不排序整批，避免上万文件批次在每次轮询时全量拷贝
pub(super) fn batch_summary(messages: &[ChatMessage], batch_id: &str, retrying: bool) -> Option<BatchSummary> {
    let mut count = 0usize;
    let mut done = 0usize;
    let mut failed = 0usize;
    let mut missing = 0usize;
    let mut abandoned = 0usize;
    let mut canceled = 0usize;
    let mut paused = 0usize;
    let mut network_paused = 0usize;
    let mut pending = 0usize;
    let mut transferred = 0u64;
    let mut total_bytes = 0u64;
    let mut announced = 0u32;
    let mut incoming = false;
    let mut active = false;
    let mut batch_name: Option<String> = None;
    let mut preview_files: Vec<ChatMessage> = Vec::with_capacity(40);
    // messages 全程按 (seq, ts) 有序，顺序遍历即可保持预览文件的原始顺序
    for message in messages {
        if message.batch_id.as_deref() != Some(batch_id) {
            continue;
        }
        count += 1;
        if message.direction == "in" {
            incoming = true;
        }
        match message.status.as_str() {
            "done" => done += 1,
            "failed" => failed += 1,
            "missing" => missing += 1,
            "abandoned" => abandoned += 1,
            "canceled" => canceled += 1,
            "paused" => {
                if message.pause_reason.as_deref() == Some("network") {
                    network_paused += 1;
                } else {
                    paused += 1;
                }
            }
            "pending" => pending += 1,
            // sending / receiving / confirm 等仍算进行中，后续完成 / 恢复事件会更新
            "sending" | "receiving" | "confirm" => active = true,
            _ => {}
        }
        transferred += message.transferred.min(message.file_size.unwrap_or(0));
        total_bytes += message.file_size.unwrap_or(0);
        if let Some(total) = message.batch_total {
            announced = announced.max(total);
        }
        if batch_name.is_none() {
            batch_name = message
                .batch_name
                .clone()
                .filter(|name| !name.trim().is_empty());
        }
        if preview_files.len() < 40 {
            preview_files.push(message.clone());
        }
    }
    // 发送端会把批次总数随文件带过来：收齐之前总数也保持准确。
    // 整批都结束了（完成 / 失败）就回落到实际条数，避免删掉个别文件后仍显示在传；
    // 自动重传期间除外：此时还没收齐，不能提前把总数缩小导致接收端落九宫格；
    // 入站批次始终保留下发总数：文件没收齐就不能算传完，只能继续显示状态卡片
    let announced = if incoming || active || retrying {
        announced as usize
    } else {
        0
    };
    let total = count.max(announced);
    if total <= 1 {
        return None;
    }
    Some(BatchSummary {
        batch_id: batch_id.to_string(),
        batch_name,
        total,
        done,
        failed,
        missing,
        abandoned,
        canceled,
        paused,
        network_paused,
        transferred,
        total_bytes,
        pending,
        retrying,
        preview_files,
    })
}
