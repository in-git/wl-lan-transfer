use std::path::PathBuf;
use std::sync::Mutex;

use crate::core::model::{Peer, TrustRevokePayload, TrustedPeer};
use crate::core::state::AppState;
use crate::common::util::now_ms;

/// 收到的绝对信任配对请求（等待本机用户输入验证码）
#[derive(Clone)]
pub struct IncomingTrustRequest {
    pub request_id: String,
    pub code: String,
    pub from: String,
    pub from_name: String,
    pub from_ip: String,
    pub from_port: u16,
    pub received_at: i64,
}

/// 本机发起的绝对信任配对请求（等待对方确认）
#[derive(Clone)]
pub struct OutgoingTrustRequest {
    pub request_id: String,
    pub peer_id: String,
    pub peer_name: String,
    pub peer_ip: String,
    pub peer_port: u16,
}

/// 信任设备列表，持久化到 app_data/trust.json
pub struct TrustStore {
    path: PathBuf,
    peers: Mutex<Vec<TrustedPeer>>,
}

impl TrustStore {
    pub fn load(path: PathBuf) -> Self {
        let peers = std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Vec<TrustedPeer>>(&raw).ok())
            .unwrap_or_default();
        Self {
            path,
            peers: Mutex::new(peers),
        }
    }

    pub fn all(&self) -> Vec<TrustedPeer> {
        let mut list = self.peers.lock().unwrap().clone();
        list.sort_by(|a, b| a.nickname.cmp(&b.nickname));
        list
    }

    /// 信任设备数量，供启动摘要计数，避免克隆整个列表
    pub fn len(&self) -> usize {
        self.peers.lock().unwrap().len()
    }

    /// 设置信任级别；level 为 0 时移除记录。返回更新后的完整列表。
    pub fn set_level(&self, peer_id: &str, nickname: &str, level: u8) -> Vec<TrustedPeer> {
        let mut peers = self.peers.lock().unwrap();
        if level == 0 {
            peers.retain(|peer| peer.id != peer_id);
        } else if let Some(peer) = peers.iter_mut().find(|peer| peer.id == peer_id) {
            peer.level = level;
            if !nickname.is_empty() {
                peer.nickname = nickname.to_string();
            }
        } else {
            peers.push(TrustedPeer {
                id: peer_id.to_string(),
                nickname: nickname.to_string(),
                level,
                since: now_ms(),
            });
        }
        self.save(&peers);
        let mut list = peers.clone();
        list.sort_by(|a, b| a.nickname.cmp(&b.nickname));
        list
    }

    fn save(&self, peers: &[TrustedPeer]) {
        let Ok(raw) = serde_json::to_string_pretty(peers) else {
            return;
        };
        let tmp = self.path.with_extension("json.tmp");
        if std::fs::write(&tmp, raw).is_ok() {
            let _ = std::fs::rename(&tmp, &self.path);
        }
    }
}

/// 通知对方本机已取消信任；对方收到后立即移除，无需确认
pub async fn send_trust_removal(state: &AppState, peer: &Peer) -> bool {
    if peer.port == 0 || peer.ip.trim().is_empty() {
        return false;
    }
    let payload = TrustRevokePayload {
        from: state.self_id.clone(),
        from_name: state.nickname(),
        ts: now_ms(),
    };
    let url = format!("http://{}:{}/api/trust/revoke", peer.ip, peer.port);
    match state.client.post(url).json(&payload).send().await {
        Ok(response) => response.status().is_success(),
        Err(_) => false,
    }
}
