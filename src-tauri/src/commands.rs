use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;

use tauri::{AppHandle, State};

use crate::model::{ChatMessage, Peer, SelfInfo};
use crate::state::AppState;
use crate::util::{self, ConfigOut};
use crate::{discovery, sender, server};

#[tauri::command]
pub fn get_config(state: State<'_, Arc<AppState>>) -> ConfigOut {
    ConfigOut {
        self_id: state.self_id.clone(),
        nickname: state.nickname(),
    }
}

/// 填写昵称后进入主界面，并启动设备发现与 HTTP 服务
#[tauri::command]
pub async fn start_app(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    nickname: String,
) -> Result<SelfInfo, String> {
    let nickname = nickname.trim().to_string();
    if nickname.is_empty() {
        return Err("昵称不能为空".to_string());
    }
    if nickname.chars().count() > 16 {
        return Err("昵称最多 16 个字符".to_string());
    }

    let inner = state.inner().clone();
    *inner.nickname.write().unwrap() = nickname.clone();
    util::save_config(&inner, &nickname);

    if !inner.started.swap(true, Ordering::SeqCst) {
        if let Err(err) = server::start(app.clone(), inner.clone()).await {
            inner.started.store(false, Ordering::SeqCst);
            return Err(err);
        }
        tauri::async_runtime::spawn(discovery::start(app.clone(), inner.clone()));
    }

    Ok(util::self_info(&inner))
}

#[tauri::command]
pub fn get_self(state: State<'_, Arc<AppState>>) -> SelfInfo {
    util::self_info(&state)
}

#[tauri::command]
pub fn get_peers(state: State<'_, Arc<AppState>>) -> Vec<Peer> {
    let mut list: Vec<Peer> = state.peers.lock().unwrap().values().cloned().collect();
    list.sort_by(|a, b| a.nickname.cmp(&b.nickname));
    list
}

#[tauri::command]
pub fn get_history(state: State<'_, Arc<AppState>>) -> Vec<ChatMessage> {
    state.history.all()
}

#[tauri::command]
pub async fn send_text(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    text: String,
) -> Result<ChatMessage, String> {
    let inner = state.inner().clone();
    let peer = {
        let peers = inner.peers.lock().unwrap();
        peers.get(&peer_id).cloned()
    }
    .ok_or_else(|| "目标设备不在线".to_string())?;

    if text.trim().is_empty() {
        return Err("消息不能为空".to_string());
    }

    sender::send_text(&app, &inner, &peer, text).await
}

#[tauri::command]
pub fn send_files(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    paths: Vec<String>,
) -> Result<Vec<ChatMessage>, String> {
    let inner = state.inner().clone();
    let peer = {
        let peers = inner.peers.lock().unwrap();
        peers.get(&peer_id).cloned()
    }
    .ok_or_else(|| "目标设备不在线".to_string())?;

    let mut messages = Vec::new();
    for path in paths {
        messages.push(sender::start_send_file(
            &app,
            &inner,
            &peer,
            PathBuf::from(path),
        )?);
    }
    Ok(messages)
}

#[tauri::command]
pub fn reveal_in_folder(path: String) {
    util::reveal_in_folder(&path);
}

#[tauri::command]
pub fn open_path(path: String) {
    util::open_path(&path);
}
