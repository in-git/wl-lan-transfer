use std::sync::Arc;

use serde::Serialize;
use tauri::State;

use crate::core::model::ChatMessage;
use crate::core::state::AppState;

/// 接收中超过该时长没有收到数据，视为中断
const RECEIVE_STALE_MS: u128 = 20_000;

/// 应用级计数摘要：启动时只传标量，不序列化任何列表
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSummary {
    /// 收藏文件数：排除纯文本消息与富文本卡片
    pub favorite_files: usize,
    /// 收藏条目总数（文件 + 消息）
    pub favorite_items: usize,
    /// 便签数，界面上的"收藏消息"数量
    pub notes: usize,
    /// 信任设备数
    pub trusted_peers: usize,
    /// 中断或卡住、可被 scan_file_statuses 修复的传输数
    pub stale_transfers: usize,
    /// 回收站条目数
    pub trash: usize,
}

/// 富文本卡片的文件名判定，需与前端 src/lib/richHtml.ts 的 RICH_FILE_NAME 保持一致
fn is_rich_text_file(name: Option<&str>) -> bool {
    let Some(name) = name else { return false };
    let lower = name.trim().to_lowercase();
    let stem = lower
        .strip_suffix(".html")
        .or_else(|| lower.strip_suffix(".htm"));
    let Some(stem) = stem else { return false };
    let rest = stem
        .strip_prefix("富文本-")
        .or_else(|| stem.strip_prefix("rich text-"));
    let Some(rest) = rest else { return false };
    // 末尾只允许 "1" 或 "1 (2)" 两种副本编号
    let mut parts = rest.splitn(2, " (");
    let head = parts.next().unwrap_or("");
    if head.is_empty() || !head.chars().all(|c| c.is_ascii_digit()) {
        return false;
    }
    if let Some(tail) = parts.next() {
        let Some(num) = tail.strip_suffix(')') else {
            return false;
        };
        if num.is_empty() || !num.chars().all(|c| c.is_ascii_digit()) {
            return false;
        }
    }
    true
}

/// 与 scan_file_statuses 的失败判定保持一致，这里只做只读判断，不修改状态
fn is_stale(inner: &AppState, message: &ChatMessage) -> bool {
    if message.kind != "file" {
        return false;
    }
    let interrupted = message
        .error_message
        .as_deref()
        .map(|value| !value.trim().is_empty())
        .unwrap_or(false);
    match message.status.as_str() {
        // 接收中但长时间没有收到任何数据
        "receiving" => inner
            .receive_idle(&message.id)
            .map(|idle| idle.as_millis() > RECEIVE_STALE_MS)
            .unwrap_or(true),
        // 与 scan_file_statuses 一致：断线暂停不算失败
        "paused" => interrupted && message.pause_reason.as_deref() != Some("network"),
        // 发送中但已没有上传任务
        "sending" => message.direction == "out" && inner.send_control(&message.id).is_none(),
        _ => false,
    }
}

/// 应用级计数：收藏、便签、信任设备与卡住的传输
#[tauri::command]
pub async fn get_app_summary(state: State<'_, Arc<AppState>>) -> Result<AppSummary, String> {
    let inner = state.inner().clone();
    // 迁移 + 全量克隆历史消息并遍历，放到阻塞线程，避免同步命令占住主线程
    tauri::async_runtime::spawn_blocking(move || {
        // 旧数据先迁移成批次收藏，避免逐条与整批重复计数
        inner.batch_favorites.migrate(&inner.history);
        let (mut favorite_files, mut favorite_items, transfer_candidates) =
            inner.history.with_all(|messages| {
                let mut favorite_files = 0;
                let mut favorite_items = 0;
                let mut candidates: Vec<ChatMessage> = Vec::new();
                for message in messages {
                    if message.favorited {
                        favorite_items += 1;
                        if message.kind == "file"
                            && !is_rich_text_file(message.file_name.as_deref())
                        {
                            favorite_files += 1;
                        }
                    }
                    // 只克隆在途传输，避免持历史锁时再去拿传输状态锁
                    if message.kind == "file"
                        && matches!(message.status.as_str(), "receiving" | "paused" | "sending")
                    {
                        candidates.push(message.clone());
                    }
                }
                (favorite_files, favorite_items, candidates)
            });
        let stale_transfers = transfer_candidates
            .iter()
            .filter(|message| is_stale(inner.as_ref(), message))
            .count();
        // 批次收藏按一个收藏项计入，文件数按批次总数计入
        for batch in inner.batch_favorites.all() {
            favorite_items += 1;
            favorite_files += batch.total as usize;
        }
        AppSummary {
            favorite_files,
            favorite_items,
            notes: inner.notes.len(),
            trusted_peers: inner.trust.len(),
            stale_transfers,
            trash: inner.trash.len(),
        }
    })
    .await
    .map_err(|err| err.to_string())
}
