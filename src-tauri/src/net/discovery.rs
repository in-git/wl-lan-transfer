use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use tauri::{AppHandle, Emitter};
use tokio::net::UdpSocket;
use tokio::time::sleep;

use crate::core::model::{Announce, Peer, APP_TAG};
use crate::core::state::AppState;
use crate::common::util::{broadcast_addrs, now_ms, primary_ip};

/// 启动 UDP 设备发现：定时广播自身 + 接收其他设备广播 + 清理离线设备
pub async fn start(app: AppHandle, state: Arc<AppState>) {
    let socket = match UdpSocket::bind(("0.0.0.0", state.udp_port)).await {
        Ok(socket) => Arc::new(socket),
        Err(err) => {
            eprintln!("[lanlink] UDP 端口 {} 监听失败: {err}", state.udp_port);
            return;
        }
    };
    let _ = socket.set_broadcast(true);

    // 本机网络恢复（网卡/IP 变化）：清空熔断标记并广播，随即尝试续传断线暂停的文件
    {
        let app = app.clone();
        let state = state.clone();
        tokio::spawn(async move {
            let mut last_ip = primary_ip();
            loop {
                sleep(Duration::from_secs(5)).await;
                let current = primary_ip();
                if current == last_ip || current.is_empty() {
                    continue;
                }
                last_ip = current;
                state.clear_all_peer_unreachable();
                announce_now(&state).await;
                let peers: Vec<Peer> = state.peers.lock().unwrap().values().cloned().collect();
                for peer in peers {
                    crate::net::sender::resume_network_paused(&app, &state, &peer).await;
                }
            }
        });
    }

    // 定时广播自身信息
    {
        let socket = socket.clone();
        let state = state.clone();
        tokio::spawn(async move {
            loop {
                if state.is_started() {
                    let nickname = state.nickname();
                    if !nickname.is_empty() {
                        let announce = announcement(&state);
                        if let Ok(buf) = serde_json::to_vec(&announce) {
                            for addr in broadcast_addrs() {
                                let _ = socket.send_to(&buf, (addr, state.udp_port)).await;
                            }
                        }
                    }
                }
                sleep(Duration::from_secs(2)).await;
            }
        });
    }

    // 清理超时设备
    {
        let app = app.clone();
        let state = state.clone();
        tokio::spawn(async move {
            loop {
                sleep(Duration::from_secs(1)).await;
                let removed: Vec<String> = {
                    let mut peers = state.peers.lock().unwrap();
                    let now = now_ms();
                    let before: std::collections::HashSet<String> =
                        peers.keys().cloned().collect();
                    peers.retain(|_, peer| now - peer.last_seen < 12_000);
                    before
                        .into_iter()
                        .filter(|id| !peers.contains_key(id))
                        .collect()
                };
                if !removed.is_empty() {
                    emit_peers(&app, &state);
                    // 对端掉线：立即暂停发往该设备的传输，等待重新上线后继续
                    for peer_id in &removed {
                        super::uploader::pause_outgoing_to_peer(&app, &state, peer_id);
                    }
                }
            }
        });
    }

    let mut buf = [0u8; 4096];
    loop {
        match socket.recv_from(&mut buf).await {
            Ok((len, src)) => {
                let Ok(announce) = serde_json::from_slice::<Announce>(&buf[..len]) else {
                    continue;
                };
                if announce.app != APP_TAG || announce.id == state.self_id {
                    continue;
                }
                let peer_id = announce.id.clone();

                let ip = if announce.ip.trim().is_empty() {
                    src.ip().to_string()
                } else {
                    announce.ip.clone()
                };

                let changed = {
                    let mut peers = state.peers.lock().unwrap();
                    let now = now_ms();
                    match peers.get_mut(&announce.id) {
                        Some(peer) => {
                            let mut changed = false;
                            if peer.nickname != announce.nickname {
                                peer.nickname = announce.nickname.clone();
                                changed = true;
                            }
                            if peer.ip != ip {
                                peer.ip = ip;
                                changed = true;
                            }
                            if peer.port != announce.port {
                                peer.port = announce.port;
                                changed = true;
                            }
                            if peer.platform != announce.platform {
                                peer.platform = announce.platform.clone();
                                changed = true;
                            }
                            peer.last_seen = now;
                            changed
                        }
                        None => {
                            peers.insert(
                                peer_id.clone(),
                                Peer {
                                    id: peer_id.clone(),
                                    nickname: announce.nickname,
                                    ip,
                                    port: announce.port,
                                    last_seen: now,
                                    platform: announce.platform,
                                },
                            );
                            true
                        }
                    }
                };

                if changed {
                    emit_peers(&app, &state);
                }

                // 对方离线时未送达的取消信任，上线后补发
                if state.has_pending_trust_removal(&peer_id) {
                    let peer = state.peers.lock().unwrap().get(&peer_id).cloned();
                    if let Some(peer) = peer.filter(|item| item.port > 0) {
                        let state = state.clone();
                        tauri::async_runtime::spawn(async move {
                            if crate::core::trust::send_trust_removal(&state, &peer).await {
                                state.clear_pending_trust_removal(&peer.id);
                            }
                        });
                    }
                }

                // 设备重新上线：清除熔断标记
                state.clear_peer_unreachable(&peer_id);

                // 设备重新上线后自动补发离线期间积压的消息
                if state.history.has_pending(&peer_id) {
                    let peer = state.peers.lock().unwrap().get(&peer_id).cloned();
                    if let Some(peer) = peer {
                        let app = app.clone();
                        let state = state.clone();
                        tauri::async_runtime::spawn(async move {
                            crate::net::sender::flush_pending(&app, &state, &peer).await;
                        });
                    }
                }

                // 断线自动暂停的批量文件：对端上线后整批从断点续传
                if state.history.has_network_paused(&peer_id) {
                    let peer = state.peers.lock().unwrap().get(&peer_id).cloned();
                    if let Some(peer) = peer {
                        let app = app.clone();
                        let state = state.clone();
                        tauri::async_runtime::spawn(async move {
                            crate::net::sender::resume_network_paused(&app, &state, &peer).await;
                        });
                    }
                }
            }
            Err(_) => sleep(Duration::from_millis(500)).await,
        }
    }
}

fn announcement(state: &Arc<AppState>) -> Announce {
    Announce {
        app: APP_TAG.to_string(),
        v: 1,
        id: state.self_id.clone(),
        nickname: state.nickname(),
        ip: primary_ip(),
        port: state.http_port.load(Ordering::SeqCst),
        ts: now_ms(),
        platform: "windows".to_string(),
    }
}

/// 昵称变化后立即广播一次，其他设备无需等待下一轮
pub async fn announce_now(state: &Arc<AppState>) {
    let Ok(socket) = UdpSocket::bind(("0.0.0.0", 0)).await else {
        return;
    };
    let _ = socket.set_broadcast(true);
    if let Ok(buf) = serde_json::to_vec(&announcement(state)) {
        for addr in broadcast_addrs() {
            let _ = socket.send_to(&buf, (addr, state.udp_port)).await;
        }
    }
}

pub fn emit_peers(app: &AppHandle, state: &Arc<AppState>) {
    let mut list: Vec<Peer> = state.peers.lock().unwrap().values().cloned().collect();
    list.sort_by(|a, b| a.nickname.cmp(&b.nickname));
    let _ = app.emit("peers-updated", list);
}
