use std::collections::HashMap;
use std::time::Duration;

use tauri::Emitter;

use crate::common::util::now_ms;
use crate::net::access::{AccessRevokePayload, AccessSession, AccessStateEvent};
use crate::t;

use super::common::record_shared_activity;
use super::super::ctx::Ctx;
use super::session::revoke_peer_access;

/// 控制方会话统一结束：删本地会话、取消在途下载、通知前端，并尽力通知共享方回收授权。
/// 非用户主动断开的结束路径都必须走这里，否则共享方会留下永不失效的孤儿授权。
fn end_controller_session(ctx: &Ctx, peer_id: &str, session: &AccessSession, message: String) {
    ctx.state.access_sessions.lock().unwrap().remove(peer_id);
    for task in ctx.state.remote_downloads.lock().unwrap().values() {
        if task.peer_id == peer_id {
            task.cancel();
        }
    }
    let _ = ctx.app.emit(
        "access-state",
        AccessStateEvent {
            peer_id: peer_id.to_string(),
            peer_name: session.peer_name.clone(),
            status: "revoked".to_string(),
            roots: Vec::new(),
            message: Some(message),
        },
    );
    // 对方可能已不可达：撤销通知只做一次短超时尝试，不阻塞探测循环
    let payload = AccessRevokePayload {
        from: ctx.state.self_id.clone(),
        token: session.token.clone(),
    };
    let url = format!(
        "http://{}:{}/api/access/revoke",
        session.peer_ip, session.peer_port
    );
    let client = ctx.state.client.clone();
    tauri::async_runtime::spawn(async move {
        let _ = client
            .post(url)
            .json(&payload)
            .timeout(Duration::from_secs(3))
            .send()
            .await;
    });
}

/// 共享方看门狗：仅在控制方真正离线（连续多个周期都从局域网发现中消失，
/// 或长期不再携带 token 访问）时收回授权，短暂心跳丢失或网络波动不结束共享会话
pub(in crate::net::server) fn spawn_grant_watchdog(ctx: Ctx) {
    tokio::spawn(async move {
        /// 连续多少个检测周期不在发现列表才判定离线
        const OFFLINE_STRIKES: u32 = 3;
        /// 多久没有携带 token 的请求就判定控制方已静默退出
        const GRANT_IDLE_MS: i64 = 60_000;
        /// 心跳新鲜窗口：控制方每 4 秒心跳一次，窗口内到达过即视为在线
        const GRANT_HEARTBEAT_FRESH_MS: i64 = 15_000;
        let mut misses: HashMap<String, u32> = HashMap::new();
        loop {
            tokio::time::sleep(Duration::from_secs(3)).await;
            let online: Vec<String> = {
                ctx.state.peers.lock().unwrap().keys().cloned().collect()
            };
            let grants: Vec<(String, String, i64)> = {
                ctx.state.access_grants.lock().unwrap().iter().map(|(peer_id, grant)| {
                    (peer_id.clone(), grant.peer_name.clone(), grant.last_seen)
                }).collect()
            };
            let now = now_ms();
            let mut expired: Vec<(String, String)> = Vec::new();
            for (peer_id, peer_name, last_seen) in grants {
                // 控制方心跳会持续刷新 last_seen，长期静默说明会话已断开
                if now - last_seen > GRANT_IDLE_MS {
                    misses.remove(&peer_id);
                    expired.push((peer_id, peer_name));
                    continue;
                }
                // 带 token 的请求仍在到达就证明控制方在线：发现表只靠 UDP 广播维护，
                // 短暂丢包不能推翻心跳，否则会话会被误判离线而收回
                if now - last_seen <= GRANT_HEARTBEAT_FRESH_MS {
                    misses.remove(&peer_id);
                    continue;
                }
                if online.contains(&peer_id) {
                    misses.remove(&peer_id);
                    continue;
                }
                let strikes = misses.entry(peer_id.clone()).or_insert(0);
                *strikes += 1;
                if *strikes >= OFFLINE_STRIKES {
                    expired.push((peer_id, peer_name));
                }
            }
            // 只保留仍存在的授权对应的计数，避免残留
            let grant_ids: Vec<String> = {
                ctx.state.access_grants.lock().unwrap().keys().cloned().collect()
            };
            misses.retain(|peer_id, _| grant_ids.contains(peer_id));
            for (peer_id, peer_name) in expired {
                misses.remove(&peer_id);
                record_shared_activity(
                    &ctx.app,
                    &ctx.state,
                    &peer_id,
                    &peer_name,
                    "revoke",
                    t!("backend.server.peerOfflineSessionEnded"),
                );
                revoke_peer_access(&ctx.app, &ctx.state, &peer_id, &t!("backend.server.peerWentOffline"));
            }
        }
    });
}

/// 控制方后台心跳：会话存续期间持续通知共享方，进程掉线后共享方自动收回授权
pub(super) fn spawn_session_keepalive(ctx: Ctx, peer_id: String) {
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(4)).await;
            // 等待重新授权期间也要持续心跳：旧 token 仍然有效，
            // 长时间不发心跳会让共享方按空闲规则收回授权
            let session = ctx
                .state
                .access_sessions
                .lock()
                .unwrap()
                .get(&peer_id)
                .cloned();
            let Some(session) = session else {
                break;
            };
            let url = format!(
                "http://{}:{}/api/access/list",
                session.peer_ip, session.peer_port
            );
            let request = ctx
                .state
                .client
                .get(url.clone())
                .query(&[
                    ("token", session.token.as_str()),
                    ("path", ""),
                    ("silent", "1"),
                ])
                .timeout(Duration::from_secs(5))
                .send()
                .await;
            match request {
                Ok(response) if response.status().as_u16() == 403 => {
                    // 首次 403 不立即收权：短暂等待后复查一次，确认授权确实被撤销，
                    // 避免瞬时抖动导致会话被误判
                    tokio::time::sleep(Duration::from_secs(3)).await;
                    // 等待期间会话可能已被重新授权换发新 token，换成最新会话再复查，
                    // 否则旧 token 的 403 会把等待重新授权的会话提前结束
                    let latest = ctx
                        .state
                        .access_sessions
                        .lock()
                        .unwrap()
                        .get(&peer_id)
                        .cloned();
                    let Some(latest) = latest else {
                        break;
                    };
                    if latest.token != session.token {
                        continue;
                    }
                    let confirm = ctx
                        .state
                        .client
                        .get(format!(
                            "http://{}:{}/api/access/list",
                            latest.peer_ip, latest.peer_port
                        ))
                        .query(&[
                            ("token", latest.token.as_str()),
                            ("path", ""),
                            ("silent", "1"),
                        ])
                        .timeout(Duration::from_secs(5))
                        .send()
                        .await;
                    if !matches!(confirm, Ok(resp) if resp.status().as_u16() == 403) {
                        continue;
                    }
                    end_controller_session(
                        &ctx,
                        &peer_id,
                        &latest,
                        t!("backend.server.peerRevokedAccess"),
                    );
                    break;
                }
                Ok(_) => {}
                Err(_) => {
                    // 单次探测失败可能只是对端繁忙：再等一个周期复查，
                    // 两次都失败且对端已从发现列表消失才结束会话
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    let retry = ctx
                        .state
                        .client
                        .get(format!(
                            "http://{}:{}/api/access/list",
                            session.peer_ip, session.peer_port
                        ))
                        .query(&[
                            ("token", session.token.as_str()),
                            ("path", ""),
                            ("silent", "1"),
                        ])
                        .timeout(Duration::from_secs(5))
                        .send()
                        .await;
                    if retry.is_ok() {
                        continue;
                    }
                    let online = ctx.state.peers.lock().unwrap().contains_key(&peer_id);
                    if !online {
                        end_controller_session(
                            &ctx,
                            &peer_id,
                            &session,
                            t!("backend.server.peerWentOffline"),
                        );
                        break;
                    }
                }
            }
        }
    });
}
