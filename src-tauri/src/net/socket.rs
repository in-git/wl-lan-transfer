use std::sync::Arc;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde_json::json;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::Message as WsMessage;

use crate::core::model::Peer;
use crate::core::state::AppState;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
const PING_INTERVAL: Duration = Duration::from_secs(20);

fn hub_key(ip: &str, port: u16) -> String {
    format!("{ip}:{port}")
}

/// 向对端推送传输控制消息（pause / resume / cancel），连接按需建立并复用。
/// 失败时重建连接重试一次，仍失败则交给接收端看门狗兜底。
pub(crate) async fn notify_transfer_control(
    state: &Arc<AppState>,
    ip: &str,
    port: u16,
    action: &str,
    id: &str,
) -> Result<(), String> {
    if port == 0 {
        return Err("对端端口未知".to_string());
    }
    let key = hub_key(ip, port);
    let payload = json!({
        "type": "transfer-control",
        "action": action,
        "id": id,
        "from": state.self_id,
    })
    .to_string();
    for _ in 0..2 {
        let tx = get_or_connect(state, &key, ip, port).await?;
        match tx.send(payload.clone()).await {
            Ok(()) => return Ok(()),
            Err(_) => {
                let mut guard = state.socket_hub.lock().unwrap();
                if guard
                    .get(&key)
                    .map(|conn| conn.same_channel(&tx))
                    .unwrap_or(false)
                {
                    guard.remove(&key);
                }
            }
        }
    }
    Err(format!("socket 发送失败: {key}"))
}

/// 同步命令中使用的封装：后台执行，失败仅写日志，不影响本地状态
pub(crate) fn spawn_transfer_control(state: &Arc<AppState>, peer: &Peer, action: &str, id: &str) {
    if peer.port == 0 {
        return;
    }
    let state = state.clone();
    let ip = peer.ip.clone();
    let port = peer.port;
    let action = action.to_string();
    let id = id.to_string();
    tauri::async_runtime::spawn(async move {
        if let Err(err) = notify_transfer_control(&state, &ip, port, &action, &id).await {
            eprintln!("[lanlink] 传输控制推送失败 action={action} id={id}: {err}");
        }
    });
}

async fn get_or_connect(
    state: &Arc<AppState>,
    key: &str,
    ip: &str,
    port: u16,
) -> Result<mpsc::Sender<String>, String> {
    if let Some(tx) = state.socket_hub.lock().unwrap().get(key).cloned() {
        return Ok(tx);
    }
    let url = format!("ws://{ip}:{port}/api/socket");
    let stream = tokio::time::timeout(CONNECT_TIMEOUT, tokio_tungstenite::connect_async(&url))
        .await
        .map_err(|_| format!("socket 连接超时: {url}"))?
        .map_err(|err| format!("socket 连接失败: {url}: {err}"))?;
    let (ws, _response) = stream;
    let (sink, source) = ws.split();
    let (tx, mut rx) = mpsc::channel::<String>(64);
    state
        .socket_hub
        .lock()
        .unwrap()
        .insert(key.to_string(), tx.clone());

    // 写端：转发控制消息，定时心跳保活
    tokio::spawn(async move {
        let mut sink = sink;
        let mut ping = tokio::time::interval(PING_INTERVAL);
        ping.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        ping.tick().await;
        loop {
            tokio::select! {
                message = rx.recv() => {
                    let Some(text) = message else {
                        let _ = sink.close().await;
                        break;
                    };
                    if sink.send(WsMessage::text(text)).await.is_err() {
                        break;
                    }
                }
                _ = ping.tick() => {
                    if sink.send(WsMessage::Ping(Default::default())).await.is_err() {
                        break;
                    }
                }
            }
        }
    });

    // 读端：维持连接；断开时按通道一致性清理连接池
    let reader_state = state.clone();
    let reader_key = key.to_string();
    let reader_tx = tx.clone();
    tokio::spawn(async move {
        let mut source = source;
        while let Some(result) = source.next().await {
            match result {
                Ok(WsMessage::Close(_)) => break,
                Ok(_) => continue,
                Err(_) => break,
            }
        }
        let mut guard = reader_state.socket_hub.lock().unwrap();
        if guard
            .get(&reader_key)
            .map(|conn| conn.same_channel(&reader_tx))
            .unwrap_or(false)
        {
            guard.remove(&reader_key);
        }
    });

    Ok(tx)
}

/// 仅在测试中确认连接池 key 规则
#[cfg(test)]
mod tests {
    use super::hub_key;

    #[test]
    fn hub_key_contains_ip_and_port() {
        assert_eq!(hub_key("192.168.1.5", 1780), "192.168.1.5:1780");
    }
}
