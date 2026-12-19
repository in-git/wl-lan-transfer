use serde::Deserialize;
use tauri::{AppHandle, Emitter};

use crate::common::util::now_ms;
use crate::core::state::AppState;
use crate::net::access::{self, SharedActivityEvent};

use super::super::ctx::Ctx;

/// 远程文件访问的查询参数
#[derive(Deserialize)]
pub(in crate::net::server) struct AccessQuery {
    pub(in crate::net::server) token: String,
    #[serde(default)]
    pub(in crate::net::server) path: String,
    /// 控制方生成的下载任务 ID，双方共用以便互相取消
    #[serde(default)]
    pub(in crate::net::server) download_id: String,
    /// 预览请求：不记录下载任务与活动轨迹
    #[serde(default)]
    pub(in crate::net::server) preview: Option<u8>,
    /// 静默请求：不记录浏览活动
    #[serde(default)]
    pub(in crate::net::server) silent: Option<u8>,
    /// 主动下载：进入下载队列并记录操作轨迹
    #[serde(default)]
    pub(in crate::net::server) track: Option<u8>,
    /// 打开文件：仅记录操作轨迹，不进入下载队列
    #[serde(default)]
    pub(in crate::net::server) open: Option<u8>,
    /// 双击进入文件夹：仅该操作记录浏览轨迹
    #[serde(default)]
    pub(in crate::net::server) enter: Option<u8>,
}

pub(in crate::net::server) fn grant_for_token(ctx: &Ctx, token: &str) -> Option<(String, access::AccessGrant)> {
    if token.trim().is_empty() {
        return None;
    }
    let now = now_ms();
    ctx.state
        .access_grants
        .lock()
        .unwrap()
        .iter_mut()
        .find(|(_, grant)| grant.token == token)
        .map(|(peer_id, grant)| {
            // 任何携带有效 token 的请求都视为控制方在线，孤儿授权靠它维持
            grant.last_seen = now;
            (peer_id.clone(), grant.clone())
        })
}

/// 共享授权结束时清理迁入会话：后续新授权会生成新的卡片消息
pub(crate) fn finish_remote_import_session(state: &AppState, token: &str) {
    if token.trim().is_empty() {
        return;
    }
    state.remote_import_sessions.lock().unwrap().remove(token);
}

/// 记录共享方操作轨迹并推送给前端
pub(crate) fn record_shared_activity(
    app: &AppHandle,
    state: &AppState,
    peer_id: &str,
    peer_name: &str,
    kind: &str,
    detail: String,
) {
    let entry = SharedActivityEvent {
        id: uuid::Uuid::new_v4().to_string(),
        peer_id: peer_id.to_string(),
        peer_name: peer_name.to_string(),
        kind: kind.to_string(),
        detail,
        ts: now_ms(),
    };
    {
        let mut list = state.shared_activity.lock().unwrap();
        if let Some(last) = list.back() {
            if last.peer_id == entry.peer_id
                && last.kind == entry.kind
                && last.detail == entry.detail
                && entry.ts - last.ts < 1500
            {
                return;
            }
        }
        list.push_back(entry.clone());
        while list.len() > 300 {
            list.pop_front();
        }
    }
    let _ = app.emit("shared-activity", entry);
}
