use crate::common::util::now_ms;
use crate::core::model::Peer;
use crate::core::state::AppState;
use crate::net::discovery;

use super::ctx::Ctx;

/// 按设备 ID / 昵称 / IP 解析目标设备
pub(crate) fn resolve_peer(state: &AppState, to: &str) -> Option<Peer> {
    let to = to.trim();
    if to.is_empty() {
        return None;
    }
    let peers = state.peers.lock().unwrap();
    if let Some(peer) = peers.get(to) {
        return Some(peer.clone());
    }
    peers
        .values()
        .find(|peer| peer.nickname == to || peer.ip == to)
        .cloned()
}

/// 收到外部请求时刷新或补录对端设备
pub(crate) fn ensure_peer(ctx: &Ctx, id: &str, nickname: &str, ip: &str) {
    if id.is_empty() {
        return;
    }
    let changed = {
        let mut peers = ctx.state.peers.lock().unwrap();
        match peers.get_mut(id) {
            Some(peer) => {
                let mut changed = false;
                if peer.nickname != nickname {
                    peer.nickname = nickname.to_string();
                    changed = true;
                }
                peer.last_seen = now_ms();
                changed
            }
            None => {
                peers.insert(
                    id.to_string(),
                    Peer {
                        id: id.to_string(),
                        nickname: nickname.to_string(),
                        ip: ip.to_string(),
                        port: 0,
                        last_seen: now_ms(),
                        platform: "windows".to_string(),
                    },
                );
                true
            }
        }
    };
    if changed {
        discovery::emit_peers(&ctx.app, &ctx.state);
    }
}
