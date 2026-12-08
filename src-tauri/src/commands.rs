use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::Arc;

use futures_util::StreamExt;
use tauri::{AppHandle, Emitter, State};
use tokio::io::AsyncWriteExt;

use crate::access::{
    AccessDownloadCancelPayload, AccessEndedPayload, AccessGrant, AccessRequestPayload,
    AccessRespondPayload, AccessRevokePayload, AccessSession, AccessSharedEvent,
    OutgoingAccessRequest, RemoteDownloadEvent, RemoteEntry, RemoteListing,
};
use crate::model::{
    ChatMessage, HistoryPage, MessageAction, MessagesCleared, Note, PcUpdateInfo, Peer, SelfInfo,
    TrustCancelPayload, TrustPairingInfo, TrustRequestPayload, TrustRespondPayload, TrustedPeer,
};
use crate::state::{AppState, RemoteDownloadTask};
use crate::trust::OutgoingTrustRequest;
use crate::util::{self, ConfigOut};
use crate::{discovery, sender, server, t};

#[tauri::command]
pub fn get_config(state: State<'_, Arc<AppState>>) -> ConfigOut {
    ConfigOut {
        self_id: state.self_id.clone(),
        nickname: state.nickname(),
        download_dir: state.download_dir.read().unwrap().to_string_lossy().to_string(),
        context_menu_enabled: state.context_menu.load(Ordering::SeqCst),
    }
}

/// 开启/关闭文件右键菜单中的「分享到其他设备」
#[tauri::command]
pub fn set_context_menu(
    state: State<'_, Arc<AppState>>,
    enabled: bool,
) -> Result<(), String> {
    let inner = state.inner().clone();
    inner.context_menu.store(enabled, Ordering::SeqCst);
    util::save_config(&inner, &inner.nickname());
    if enabled {
        crate::shell_menu::sync(&inner);
    } else {
        crate::shell_menu::disable();
    }
    Ok(())
}

/// 取出右键菜单「选择设备」发起的待处理分享，交给前端弹出设备选择器
#[tauri::command]
pub fn take_pending_share(
    state: State<'_, Arc<AppState>>,
) -> Option<crate::shell_menu::ShareRequest> {
    crate::shell_menu::take_orphan(state.inner())
}

/// 修改接收目录，新传输立即生效并写入配置
#[tauri::command]
pub fn set_download_dir(
    path: String,
    state: State<'_, Arc<AppState>>,
) -> Result<SelfInfo, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err(t!("backend.commands.receiveDirRequired"));
    }
    let target = PathBuf::from(trimmed);
    if target.exists() && !target.is_dir() {
        return Err(t!("backend.commands.notFolder"));
    }
    std::fs::create_dir_all(&target)
        .map_err(|err| t!("backend.commands.createFolderFailed", err = err))?;
    let canonical = util::clean_windows_path(target.canonicalize().unwrap_or(target));

    let inner = state.inner().clone();
    let nickname = inner.nickname();
    *inner.download_dir.write().unwrap() = canonical;
    util::save_config(&inner, &nickname);
    Ok(util::self_info(&inner))
}

/// 将文件复制到可分享目录，返回手机可访问的局域网 URL
#[tauri::command]
pub fn prepare_file_share(
    path: String,
    state: State<'_, Arc<AppState>>,
) -> Result<String, String> {
    let source = PathBuf::from(&path);
    if !source.is_file() {
        return Err(t!("backend.commands.fileGone"));
    }
    let inner = state.inner().clone();
    let share_dir = inner.data_dir.join("share");
    std::fs::create_dir_all(&share_dir)
        .map_err(|err| t!("backend.commands.createShareDirFailed", err = err))?;

    let original = source
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| "file".to_string());
    let safe: String = original
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_') {
                ch
            } else {
                '_'
            }
        })
        .collect();
    let token = format!("{}-{}", uuid::Uuid::new_v4().simple(), safe);
    let target = share_dir.join(&token);
    std::fs::copy(&source, &target)
        .map_err(|err| t!("backend.commands.prepareShareFailed", err = err))?;

    let port = inner.http_port.load(Ordering::SeqCst);
    Ok(format!(
        "http://{}:{}/api/share/{}",
        util::primary_ip(),
        port,
        urlencoding::encode(&token)
    ))
}

/// 检查聊天中的文件是否仍然存在，失效文件由界面提示“文件已失效”
#[tauri::command]
pub fn file_exists(path: String) -> bool {
    PathBuf::from(path).is_file()
}

#[tauri::command]
pub fn file_size(path: String) -> Option<u64> {
    PathBuf::from(path)
        .metadata()
        .ok()
        .and_then(|m| if m.is_file() { Some(m.len()) } else { None })
}

/// 读取纯文本文件头部内容，供聊天文件卡展示正文预览
#[tauri::command]
pub fn read_text_preview(path: String, max_bytes: u32) -> Option<String> {
    use std::io::Read;

    let path = PathBuf::from(path);
    if !path.is_file() {
        return None;
    }
    let file = std::fs::File::open(path).ok()?;
    let limit = u64::from(max_bytes.clamp(1, 64 * 1024));
    let mut buffer = Vec::new();
    file.take(limit).read_to_end(&mut buffer).ok()?;
    let text = String::from_utf8_lossy(&buffer);
    Some(text.trim_start_matches('\u{feff}').to_string())
}

/// 从界面退出整个应用
#[tauri::command]
pub fn exit_app(app: AppHandle) {
    app.exit(0);
}

/// 重置应用：清除本地配置、聊天记录与临时文件，然后重启应用加载全新默认配置
#[tauri::command]
pub fn reset_app(app: AppHandle, state: State<'_, Arc<AppState>>) {
    let inner = state.inner().clone();
    let data_dir = inner.data_dir.clone();
    for name in ["config.json", "history.json", "trust.json"] {
        let _ = std::fs::remove_file(data_dir.join(name));
    }
    let _ = std::fs::remove_dir_all(data_dir.join("share"));
    let _ = std::fs::remove_dir_all(data_dir.join("long-text"));
    app.restart();
}

/// 修改昵称并立即广播给局域网内的其他设备
#[tauri::command]
pub async fn set_nickname(
    nickname: String,
    state: State<'_, Arc<AppState>>,
) -> Result<SelfInfo, String> {
    let nickname = nickname.trim().to_string();
    if nickname.is_empty() {
        return Err(t!("backend.commands.nicknameRequired"));
    }
    if nickname.chars().count() > 16 {
        return Err(t!("backend.commands.nicknameTooLong"));
    }

    let inner = state.inner().clone();
    *inner.nickname.write().unwrap() = nickname.clone();
    util::save_config(&inner, &nickname);
    discovery::announce_now(&inner).await;
    Ok(util::self_info(&inner))
}

/// 删除本地消息；recall 时同时通知对方删除对应消息
#[tauri::command]
pub async fn delete_message(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
    peer_id: String,
    recall: bool,
) -> Result<(), String> {
    let inner = state.inner().clone();
    if inner
        .history
        .all()
        .iter()
        .any(|message| message.id == id && message.favorited)
    {
        return Err(t!("backend.commands.favoritedCannotDelete"));
    }
    if recall {
        let peer = inner.peers.lock().unwrap().get(&peer_id).cloned();
        if let Some(peer) = peer {
            let action = MessageAction {
                id: id.clone(),
                from: inner.self_id.clone(),
                from_name: inner.nickname(),
                from_ip: util::primary_ip(),
                ts: util::now_ms(),
            };
            let url = format!("http://{}:{}/api/message/remove", peer.ip, peer.port);
            let _ = inner.client.post(url).json(&action).send().await;
        }
    }
    inner.history.remove(&id);
    let _ = app.emit("message-removed", &id);
    Ok(())
}

/// 收藏或取消收藏消息
#[tauri::command]
pub fn set_message_favorite(
    state: State<'_, Arc<AppState>>,
    id: String,
    favorited: bool,
) -> Option<ChatMessage> {
    let inner = state.inner().clone();
    if !inner.history.set_favorited(&id, favorited) {
        return None;
    }
    inner.history.all().into_iter().find(|item| item.id == id)
}

/// 获取全部收藏消息
#[tauri::command]
pub fn get_favorite_files(state: State<'_, Arc<AppState>>) -> Vec<ChatMessage> {
    state.history.favorite_messages()
}

/// 获取全部收藏便签，按 sortIndex 升序
#[tauri::command]
pub fn get_notes(state: State<'_, Arc<AppState>>) -> Vec<Note> {
    state.notes.all()
}

/// 新增便签；来源为消息时按 sourceMessageId 去重
#[tauri::command]
pub fn create_note(
    state: State<'_, Arc<AppState>>,
    title: String,
    content: String,
    color: String,
    source: String,
    source_message_id: Option<String>,
) -> Option<Note> {
    if content.trim().is_empty() {
        return None;
    }
    state
        .notes
        .create(title, content, color, source, source_message_id)
}

/// 删除便签，返回被删除的记录
#[tauri::command]
pub fn delete_note(state: State<'_, Arc<AppState>>, id: String) -> Option<Note> {
    state.notes.delete(&id)
}

/// 删除由指定消息生成的便签，用于取消收藏时同步
#[tauri::command]
pub fn delete_note_by_message(
    state: State<'_, Arc<AppState>>,
    message_id: String,
) -> Option<Note> {
    state.notes.delete_by_message(&message_id)
}

/// 修改便签颜色
#[tauri::command]
pub fn set_note_color(
    state: State<'_, Arc<AppState>>,
    id: String,
    color: String,
) -> Option<Note> {
    state.notes.set_color(&id, color)
}

/// 编辑便签标题、正文与颜色
#[tauri::command]
pub fn update_note(
    state: State<'_, Arc<AppState>>,
    id: String,
    title: String,
    content: String,
    color: Option<String>,
) -> Option<Note> {
    if content.trim().is_empty() {
        return None;
    }
    state.notes.update(&id, title, content, color)
}

/// 持久化便签拖拽后的顺序
#[tauri::command]
pub fn reorder_notes(state: State<'_, Arc<AppState>>, ids: Vec<String>) {
    state.notes.reorder(ids);
}

/// 获取信任设备列表
#[tauri::command]
pub fn get_trusted_peers(state: State<'_, Arc<AppState>>) -> Vec<TrustedPeer> {
    state.trust.all()
}

/// 设置设备信任级别：0 取消信任，1 普通信任（暂不支持绝对信任）
#[tauri::command]
pub async fn set_trust_level(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    nickname: String,
    level: u8,
) -> Result<Vec<TrustedPeer>, String> {
    if peer_id.trim().is_empty() {
        return Err(t!("backend.commands.invalidDeviceInfo"));
    }
    if level > 1 {
        return Err(t!("backend.commands.trustLevelUnsupported"));
    }
    let inner = state.inner().clone();
    let id = peer_id.trim().to_string();
    let list = inner.trust.set_level(&id, nickname.trim(), level);
    if level == 0 {
        let peer = inner.peers.lock().unwrap().get(&id).cloned();
        match peer {
            Some(peer) => {
                let state_inner = inner.clone();
                tauri::async_runtime::spawn(async move {
                    if !crate::trust::send_trust_removal(&state_inner, &peer).await {
                        state_inner.mark_trust_removal_pending(&peer.id);
                    }
                });
            }
            None => inner.mark_trust_removal_pending(&id),
        }
        server::revoke_peer_access(&app, &inner, &id, &t!("backend.commands.trustRevoked"));
    }
    Ok(list)
}

/// 发起绝对信任配对：生成 4 位验证码并通知对方设备确认
#[tauri::command]
pub async fn start_trust_pairing(
    state: State<'_, Arc<AppState>>,
    peer_id: String,
) -> Result<TrustPairingInfo, String> {
    let inner = state.inner().clone();
    let peer = inner
        .peers
        .lock()
        .unwrap()
        .get(&peer_id)
        .cloned()
        .ok_or_else(|| t!("common.peerOffline"))?;
    if peer.port == 0 {
        return Err(t!("common.peerPortPending"));
    }

    let request_id = uuid::Uuid::new_v4().to_string();
    let code = format!("{:04}", (uuid::Uuid::new_v4().as_u128() % 10_000) as u32);
    let payload = TrustRequestPayload {
        request_id: request_id.clone(),
        code: code.clone(),
        from: inner.self_id.clone(),
        from_name: inner.nickname(),
        from_ip: util::primary_ip(),
        from_port: inner.http_port.load(Ordering::SeqCst),
        ts: util::now_ms(),
    };

    *inner.trust_outgoing.lock().unwrap() = Some(OutgoingTrustRequest {
        request_id: request_id.clone(),
        peer_id: peer.id.clone(),
        peer_name: peer.nickname.clone(),
        peer_ip: peer.ip.clone(),
        peer_port: peer.port,
    });

    let url = format!("http://{}:{}/api/trust/request", peer.ip, peer.port);
    let response = inner.client.post(url).json(&payload).send().await;
    match response {
        Ok(resp) if resp.status().is_success() => Ok(TrustPairingInfo {
            request_id,
            code,
            peer_id: peer.id,
            peer_name: peer.nickname,
            peer_port: peer.port,
        }),
        Ok(resp) => {
            let mut outgoing = inner.trust_outgoing.lock().unwrap();
            if outgoing.as_ref().map(|item| item.request_id.as_str()) == Some(request_id.as_str()) {
                *outgoing = None;
            }
            Err(t!("backend.commands.peerNoResponse", code = resp.status()))
        }
        Err(_) => {
            let mut outgoing = inner.trust_outgoing.lock().unwrap();
            if outgoing.as_ref().map(|item| item.request_id.as_str()) == Some(request_id.as_str()) {
                *outgoing = None;
            }
            Err(t!("common.peerUnreachable"))
        }
    }
}

/// 取消本机发起的绝对信任配对
#[tauri::command]
pub async fn cancel_trust_pairing(
    state: State<'_, Arc<AppState>>,
    request_id: String,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let pending = {
        let mut outgoing = inner.trust_outgoing.lock().unwrap();
        let matches = outgoing
            .as_ref()
            .map(|item| item.request_id == request_id)
            .unwrap_or(false);
        if matches {
            outgoing.take()
        } else {
            None
        }
    };
    if let Some(pending) = pending {
        let payload = TrustCancelPayload {
            request_id: pending.request_id,
            from: inner.self_id.clone(),
        };
        let url = format!(
            "http://{}:{}/api/trust/cancel",
            pending.peer_ip, pending.peer_port
        );
        let _ = inner.client.post(url).json(&payload).send().await;
    }
    Ok(())
}

/// 被请求方输入验证码：匹配后建立双向绝对信任
#[tauri::command]
pub async fn respond_trust_request(
    state: State<'_, Arc<AppState>>,
    request_id: String,
    code: String,
    accept: bool,
) -> Result<Vec<TrustedPeer>, String> {
    let inner = state.inner().clone();
    let pending = inner
        .trust_incoming
        .lock()
        .unwrap()
        .get(&request_id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.pairExpired"))?;

    if accept && pending.code != code.trim() {
        return Err(t!("backend.commands.codeMismatch"));
    }

    let payload = TrustRespondPayload {
        request_id: pending.request_id.clone(),
        approved: accept,
        from: inner.self_id.clone(),
        from_name: inner.nickname(),
        from_ip: util::primary_ip(),
        ts: util::now_ms(),
    };

    if accept {
        if pending.from_port == 0 {
            return Err(t!("backend.commands.peerAddressUnknownTrust"));
        }
        let url = format!(
            "http://{}:{}/api/trust/respond",
            pending.from_ip, pending.from_port
        );
        let ok = inner
            .client
            .post(url)
            .json(&payload)
            .send()
            .await
            .map(|resp| resp.status().is_success())
            .unwrap_or(false);
        if !ok {
            return Err(t!("backend.commands.notifyPeerFailed"));
        }
    } else if pending.from_port > 0 {
        let url = format!(
            "http://{}:{}/api/trust/respond",
            pending.from_ip, pending.from_port
        );
        let _ = inner.client.post(url).json(&payload).send().await;
    }

    inner.trust_incoming.lock().unwrap().remove(&request_id);
    if accept {
        Ok(inner.trust.set_level(&pending.from, &pending.from_name, 2))
    } else {
        Ok(inner.trust.all())
    }
}

/// 控制方发起远程访问：仅绝对信任设备可用，对方需选择共享目录
#[tauri::command]
pub async fn start_remote_access(
    state: State<'_, Arc<AppState>>,
    peer_id: String,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let trusted = inner
        .trust
        .all()
        .iter()
        .any(|peer| peer.id == peer_id && peer.level >= 2);
    if !trusted {
        return Err(t!("backend.commands.remoteTrustRequired"));
    }
    let peer = inner
        .peers
        .lock()
        .unwrap()
        .get(&peer_id)
        .cloned()
        .ok_or_else(|| t!("common.peerOffline"))?;
    if peer.port == 0 {
        return Err(t!("common.peerPortPending"));
    }

    let request_id = uuid::Uuid::new_v4().to_string();
    inner.access_outgoing.lock().unwrap().insert(
        request_id.clone(),
        OutgoingAccessRequest {
            peer_id: peer.id.clone(),
            peer_name: peer.nickname.clone(),
            peer_ip: peer.ip.clone(),
            peer_port: peer.port,
        },
    );

    let payload = AccessRequestPayload {
        request_id: request_id.clone(),
        from: inner.self_id.clone(),
        from_name: inner.nickname(),
        from_ip: util::primary_ip(),
        from_port: inner.http_port.load(Ordering::SeqCst),
        ts: util::now_ms(),
        reselect: false,
    };
    let url = format!("http://{}:{}/api/access/request", peer.ip, peer.port);
    let response = inner.client.post(url).json(&payload).send().await;
    let response = match response {
        Ok(response) => response,
        Err(err) => {
            inner.access_outgoing.lock().unwrap().remove(&request_id);
            return Err(t!("backend.commands.peerUnreachableDetail", err = err));
        }
    };
    let status = response.status();
    if !status.is_success() {
        inner.access_outgoing.lock().unwrap().remove(&request_id);
        return Err(match status.as_u16() {
            404 => t!("common.peerUnreachable"),
            403 => t!("backend.commands.remoteRejected"),
            code => t!("backend.commands.peerHttpError", code = code),
        });
    }
    Ok(())
}

/// 控制方请求对方重新选择共享目录：保留当前会话，等待对方重新授权
#[tauri::command]
pub async fn request_remote_reselect(
    state: State<'_, Arc<AppState>>,
    peer_id: String,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let session = inner
        .access_sessions
        .lock()
        .unwrap()
        .get(&peer_id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.remoteNotAuthorized"))?;

    let request_id = uuid::Uuid::new_v4().to_string();
    inner.access_outgoing.lock().unwrap().insert(
        request_id.clone(),
        OutgoingAccessRequest {
            peer_id: peer_id.clone(),
            peer_name: session.peer_name.clone(),
            peer_ip: session.peer_ip.clone(),
            peer_port: session.peer_port,
        },
    );

    let payload = AccessRequestPayload {
        request_id: request_id.clone(),
        from: inner.self_id.clone(),
        from_name: inner.nickname(),
        from_ip: util::primary_ip(),
        from_port: inner.http_port.load(Ordering::SeqCst),
        ts: util::now_ms(),
        reselect: true,
    };
    let url = format!(
        "http://{}:{}/api/access/request",
        session.peer_ip, session.peer_port
    );
    let response = inner.client.post(url).json(&payload).send().await;
    let response = match response {
        Ok(response) => response,
        Err(err) => {
            inner.access_outgoing.lock().unwrap().remove(&request_id);
            return Err(t!("backend.commands.peerUnreachableDetail", err = err));
        }
    };
    let status = response.status();
    if !status.is_success() {
        inner.access_outgoing.lock().unwrap().remove(&request_id);
        return Err(match status.as_u16() {
            404 => t!("common.peerUnreachable"),
            403 => t!("backend.commands.remoteRejected"),
            code => t!("backend.commands.peerHttpError", code = code),
        });
    }
    Ok(())
}

/// 共享方授权或拒绝远程访问；approved 时 roots 为选中的文件夹
#[tauri::command]
pub async fn respond_remote_access(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    request_id: String,
    approved: bool,
    roots: Vec<String>,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let pending = inner
        .access_requests
        .lock()
        .unwrap()
        .get(&request_id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.accessRequestExpired"))?;
    if pending.from_port == 0 {
        return Err(t!("backend.commands.peerAddressUnknownAuth"));
    }

    let mut normalized: Vec<PathBuf> = Vec::new();
    if approved {
        if roots.is_empty() {
            return Err(t!("backend.commands.selectFolderRequired"));
        }
        for raw in &roots {
            let root = crate::access::normalize_root(raw)
                .ok_or_else(|| t!("backend.commands.folderUnavailable", path = raw))?;
            normalized.push(root);
        }
        normalized = crate::access::dedupe_roots(normalized);
        if normalized.is_empty() {
            return Err(t!("backend.commands.selectValidFolder"));
        }
    }

    let token = if approved {
        uuid::Uuid::new_v4().to_string()
    } else {
        String::new()
    };
    let display_roots: Vec<String> = normalized
        .iter()
        .map(|path| crate::access::display_path(path))
        .collect();

    if approved {
        inner.access_grants.lock().unwrap().insert(
            pending.from.clone(),
            AccessGrant {
                token: token.clone(),
                peer_name: pending.from_name.clone(),
                peer_ip: pending.from_ip.clone(),
                peer_port: pending.from_port,
                roots: normalized,
            },
        );
    }

    let payload = AccessRespondPayload {
        request_id: request_id.clone(),
        approved,
        from: inner.self_id.clone(),
        from_name: inner.nickname(),
        from_ip: util::primary_ip(),
        token: token.clone(),
        roots: display_roots.clone(),
        ts: util::now_ms(),
    };
    let url = format!(
        "http://{}:{}/api/access/respond",
        pending.from_ip, pending.from_port
    );
    let ok = inner
        .client
        .post(url)
        .json(&payload)
        .send()
        .await
        .map(|resp| resp.status().is_success())
        .unwrap_or(false);
    if !ok {
        if approved {
            inner.access_grants.lock().unwrap().remove(&pending.from);
        }
        return Err(t!("backend.commands.notifyPeerFailed"));
    }

    inner.access_requests.lock().unwrap().remove(&request_id);
    if approved {
        server::record_shared_activity(
            &app,
            &inner,
            &pending.from,
            &pending.from_name,
            "grant",
            t!("backend.commands.shareGranted", count = display_roots.len()),
        );
        let _ = app.emit(
            "access-shared",
            AccessSharedEvent {
                peer_id: pending.from.clone(),
                peer_name: pending.from_name.clone(),
                status: "active".to_string(),
                roots: display_roots,
            },
        );
    } else {
        // 重新选择目录被拒绝时，同步撤销此前的共享授权
        if pending.reselect {
            if let Some(grant) = inner.access_grants.lock().unwrap().remove(&pending.from) {
                let roots: Vec<String> = grant
                    .roots
                    .iter()
                    .map(|path| crate::access::display_path(path))
                    .collect();
                let _ = app.emit(
                    "access-shared",
                    AccessSharedEvent {
                        peer_id: pending.from.clone(),
                        peer_name: grant.peer_name,
                        status: "ended".to_string(),
                        roots,
                    },
                );
            }
        }
        server::record_shared_activity(
            &app,
            &inner,
            &pending.from,
            &pending.from_name,
            "deny",
            t!("backend.commands.accessRejected"),
        );
    }
    Ok(())
}

/// 共享方主动断开正在访问本机的设备
#[tauri::command]
pub async fn disconnect_remote_access(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    peer_id: String,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let grant = inner
        .access_grants
        .lock()
        .unwrap()
        .remove(&peer_id)
        .ok_or_else(|| t!("backend.commands.deviceNotInSession"))?;
    let roots: Vec<String> = grant
        .roots
        .iter()
        .map(|path| crate::access::display_path(path))
        .collect();
    server::record_shared_activity(
        &app,
        &inner,
        &peer_id,
        &grant.peer_name,
        "ended",
        t!("backend.commands.accessDisconnected"),
    );
    let _ = app.emit(
        "access-shared",
        AccessSharedEvent {
            peer_id: peer_id.clone(),
            peer_name: grant.peer_name.clone(),
            status: "ended".to_string(),
            roots,
        },
    );
    let payload = AccessEndedPayload {
        from: inner.self_id.clone(),
        token: grant.token.clone(),
    };
    let url = format!(
        "http://{}:{}/api/access/ended",
        grant.peer_ip, grant.peer_port
    );
    let _ = inner.client.post(url).json(&payload).send().await;
    Ok(())
}

/// 控制方结束远程访问：撤销对方授权并清理本地会话
#[tauri::command]
pub async fn stop_remote_access(
    state: State<'_, Arc<AppState>>,
    peer_id: String,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let session = inner.access_sessions.lock().unwrap().remove(&peer_id);
    if let Some(session) = session {
        let payload = AccessRevokePayload {
            from: inner.self_id.clone(),
            token: session.token,
        };
        let url = format!(
            "http://{}:{}/api/access/revoke",
            session.peer_ip, session.peer_port
        );
        let _ = inner.client.post(url).json(&payload).send().await;
    }
    inner
        .access_outgoing
        .lock()
        .unwrap()
        .retain(|_, item| item.peer_id != peer_id);
    Ok(())
}

/// 控制方浏览对方的授权目录；path 为空时返回授权根目录
#[tauri::command]
pub async fn list_remote_access(
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    path: Option<String>,
) -> Result<RemoteListing, String> {
    let inner = state.inner().clone();
    let session = inner
        .access_sessions
        .lock()
        .unwrap()
        .get(&peer_id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.remoteNotAuthorized"))?;
    let target = path.unwrap_or_default();
    let url = format!(
        "http://{}:{}/api/access/list",
        session.peer_ip, session.peer_port
    );
    let response = inner
        .client
        .get(url)
        .query(&[("token", session.token.as_str()), ("path", target.as_str())])
        .send()
        .await
        .map_err(|_| t!("common.peerUnreachable"))?;
    let status = response.status();
    if status.as_u16() == 403 {
        inner.access_sessions.lock().unwrap().remove(&peer_id);
        return Err(t!("common.accessRevoked"));
    }
    if !status.is_success() {
        return Err(t!("backend.commands.peerResponseError", code = status));
    }
    let body = response
        .text()
        .await
        .map_err(|_| t!("backend.commands.readPeerDirFailed"))?;
    if let Ok(listing) = serde_json::from_str::<RemoteListing>(&body) {
        return Ok(listing);
    }
    if let Ok(entries) = serde_json::from_str::<Vec<RemoteEntry>>(&body) {
        return Ok(RemoteListing {
            path: target,
            entries,
        });
    }
    Err(t!("backend.commands.parsePeerDirFailed"))
}

/// 控制方本机预览地址：图片/视频通过本地代理加载，避免暴露 token
#[tauri::command]
pub fn remote_access_preview_url(
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    path: String,
) -> Result<String, String> {
    if !state
        .access_sessions
        .lock()
        .unwrap()
        .contains_key(&peer_id)
    {
        return Err(t!("backend.commands.remoteNotAuthorized"));
    }
    let port = state.http_port.load(std::sync::atomic::Ordering::SeqCst);
    let mut url = reqwest::Url::parse(&format!("http://127.0.0.1:{}/api/remote-preview", port))
        .map_err(|_| t!("backend.commands.previewUrlFailed"))?;
    url.query_pairs_mut()
        .append_pair("peer", &peer_id)
        .append_pair("path", &path);
    Ok(url.to_string())
}

/// 控制方定时检查远程会话是否仍然有效；对方停止共享后返回 false
#[tauri::command]
pub async fn remote_access_alive(
    state: State<'_, Arc<AppState>>,
    peer_id: String,
) -> Result<bool, String> {
    let inner = state.inner().clone();
    let session = inner
        .access_sessions
        .lock()
        .unwrap()
        .get(&peer_id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.remoteNotAuthorized"))?;
    let url = format!(
        "http://{}:{}/api/access/list",
        session.peer_ip, session.peer_port
    );
    let response = inner
        .client
        .get(url)
        .query(&[
            ("token", session.token.as_str()),
            ("path", ""),
            ("silent", "1"),
        ])
        .send()
        .await
        .map_err(|_| t!("common.peerUnreachable"))?;
    if response.status().as_u16() == 403 {
        inner.access_sessions.lock().unwrap().remove(&peer_id);
        return Ok(false);
    }
    if response.status().is_success() {
        Ok(true)
    } else {
        Err(t!("backend.commands.peerResponseError", code = response.status()))
    }
}

/// 远程文件的本机保存名：优先使用对方给出的显示名（兼容安卓 content URI）
fn remote_file_name(path: &str, name: Option<String>) -> String {
    let raw = name
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .or_else(|| {
            Path::new(path)
                .file_name()
                .map(|value| value.to_string_lossy().to_string())
        })
        .unwrap_or_else(|| "remote-file".to_string());
    let cleaned: String = raw
        .chars()
        .map(|ch| {
            if matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
                || ch.is_control()
            {
                '_'
            } else {
                ch
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').trim();
    if trimmed.is_empty() {
        "remote-file".to_string()
    } else {
        trimmed.to_string()
    }
}

/// 控制方下载授权目录内的文件到本机接收目录
#[tauri::command]
pub async fn download_remote_access_file(
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    path: String,
    name: Option<String>,
) -> Result<String, String> {
    let inner = state.inner().clone();
    let session = inner
        .access_sessions
        .lock()
        .unwrap()
        .get(&peer_id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.remoteNotAuthorized"))?;

    let file_name = remote_file_name(&path, name);
    let download_dir = inner.download_dir.read().unwrap().clone();
    let target = util::unique_path(download_dir.as_path(), &file_name);

    let url = format!(
        "http://{}:{}/api/access/download",
        session.peer_ip, session.peer_port
    );
    let response = inner
        .client
        .get(url)
        .query(&[("token", session.token.as_str()), ("path", path.as_str())])
        .send()
        .await
        .map_err(|_| t!("common.peerUnreachable"))?;
    let status = response.status();
    if status.as_u16() == 403 {
        inner.access_sessions.lock().unwrap().remove(&peer_id);
        return Err(t!("common.accessRevoked"));
    }
    if !status.is_success() {
        return Err(t!("backend.commands.downloadFailedHttp", code = status));
    }

    let mut file = tokio::fs::File::create(&target)
        .await
        .map_err(|err| t!("backend.commands.writeReceiveDirFailed", err = err))?;
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|err| t!("backend.commands.downloadInterrupted", err = err))?;
        file.write_all(&chunk)
            .await
            .map_err(|err| t!("backend.commands.writeFailed", err = err))?;
    }
    file.flush()
        .await
        .map_err(|err| t!("backend.commands.writeFailed", err = err))?;
    Ok(target.to_string_lossy().to_string())
}

fn emit_remote_download(
    app: &AppHandle,
    task: &RemoteDownloadTask,
    status: &str,
    target: Option<String>,
    error: Option<String>,
) {
    let _ = app.emit(
        "remote-download",
        RemoteDownloadEvent {
            id: task.id.clone(),
            peer_id: task.peer_id.clone(),
            peer_name: task.peer_name.clone(),
            file_name: task.file_name.clone(),
            total: task.total(),
            received: task.received(),
            status: status.to_string(),
            target,
            error,
        },
    );
}

/// 执行任务化下载：读取流期间支持暂停、继续与取消
async fn run_remote_download(
    app: AppHandle,
    inner: Arc<AppState>,
    session: AccessSession,
    task: Arc<RemoteDownloadTask>,
    remote_path: String,
) {
    let id = task.id.clone();
    let url = format!(
        "http://{}:{}/api/access/download",
        session.peer_ip, session.peer_port
    );
    let response = inner
        .client
        .get(url)
        .query(&[
            ("token", session.token.as_str()),
            ("path", remote_path.as_str()),
            ("download_id", task.id.as_str()),
        ])
        .send()
        .await;
    let response = match response {
        Ok(response) => response,
        Err(_) => {
            emit_remote_download(&app, &task, "failed", None, Some(t!("common.peerUnreachable")));
            inner.remote_downloads.lock().unwrap().remove(&id);
            return;
        }
    };
    let status = response.status();
    if status.as_u16() == 403 {
        inner.access_sessions.lock().unwrap().remove(&task.peer_id);
        emit_remote_download(&app, &task, "failed", None, Some(t!("common.accessRevoked")));
        inner.remote_downloads.lock().unwrap().remove(&id);
        return;
    }
    if !status.is_success() {
        emit_remote_download(
            &app,
            &task,
            "failed",
            None,
            Some(t!("backend.commands.downloadFailedHttp", code = status)),
        );
        inner.remote_downloads.lock().unwrap().remove(&id);
        return;
    }

    task.set_total(response.content_length().unwrap_or(0));
    let mut file = match tokio::fs::File::create(&task.target).await {
        Ok(file) => file,
        Err(err) => {
            emit_remote_download(
                &app,
                &task,
                "failed",
                None,
                Some(t!("backend.commands.writeReceiveDirFailed", err = err)),
            );
            inner.remote_downloads.lock().unwrap().remove(&id);
            return;
        }
    };

    emit_remote_download(&app, &task, "downloading", None, None);
    let mut stream = response.bytes_stream();
    let mut last_emit = std::time::Instant::now();
    let mut paused_emitted = false;
    loop {
        if task.is_canceled() {
            drop(file);
            let _ = tokio::fs::remove_file(&task.target).await;
            emit_remote_download(&app, &task, "canceled", None, None);
            inner.remote_downloads.lock().unwrap().remove(&id);
            return;
        }
        if task.is_paused() {
            if !paused_emitted {
                emit_remote_download(&app, &task, "paused", None, None);
                paused_emitted = true;
            }
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
            continue;
        }
        paused_emitted = false;
        let next = tokio::time::timeout(
            std::time::Duration::from_millis(500),
            stream.next(),
        )
        .await;
        let chunk = match next {
            Err(_) => continue,
            Ok(None) => break,
            Ok(Some(Ok(chunk))) => chunk,
            Ok(Some(Err(err))) => {
                drop(file);
                let _ = tokio::fs::remove_file(&task.target).await;
                emit_remote_download(
                    &app,
                    &task,
                    "failed",
                    None,
                    Some(t!("backend.commands.downloadInterrupted", err = err)),
                );
                inner.remote_downloads.lock().unwrap().remove(&id);
                return;
            }
        };
        if let Err(err) = file.write_all(&chunk).await {
            drop(file);
            let _ = tokio::fs::remove_file(&task.target).await;
            emit_remote_download(&app, &task, "failed", None, Some(t!("backend.commands.writeFailed", err = err)));
            inner.remote_downloads.lock().unwrap().remove(&id);
            return;
        }
        task.add_received(chunk.len() as u64);
        if last_emit.elapsed() >= std::time::Duration::from_millis(120) {
            emit_remote_download(&app, &task, "downloading", None, None);
            last_emit = std::time::Instant::now();
        }
    }

    if let Err(err) = file.flush().await {
        let _ = tokio::fs::remove_file(&task.target).await;
        emit_remote_download(&app, &task, "failed", None, Some(t!("backend.commands.writeFailed", err = err)));
        inner.remote_downloads.lock().unwrap().remove(&id);
        return;
    }
    let total = task.total();
    if total > 0 && task.received() < total {
        let _ = tokio::fs::remove_file(&task.target).await;
        emit_remote_download(&app, &task, "failed", None, Some(t!("backend.commands.downloadCancelledByPeer")));
        inner.remote_downloads.lock().unwrap().remove(&id);
        return;
    }
    let target = task.target.to_string_lossy().to_string();
    emit_remote_download(&app, &task, "done", Some(target), None);
    inner.remote_downloads.lock().unwrap().remove(&id);
}

/// 控制方开始下载远程文件，立即返回任务 ID，进度通过 remote-download 事件推送
#[tauri::command]
pub async fn start_remote_download(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    path: String,
    name: Option<String>,
) -> Result<String, String> {
    let inner = state.inner().clone();
    let session = inner
        .access_sessions
        .lock()
        .unwrap()
        .get(&peer_id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.remoteNotAuthorized"))?;
    let file_name = remote_file_name(&path, name);
    let download_dir = inner.download_dir.read().unwrap().clone();
    let target = util::unique_path(download_dir.as_path(), &file_name);
    let id = uuid::Uuid::new_v4().to_string();
    let task = Arc::new(RemoteDownloadTask::new(
        id.clone(),
        peer_id,
        session.peer_name.clone(),
        file_name,
        target,
    ));
    inner
        .remote_downloads
        .lock()
        .unwrap()
        .insert(id.clone(), task.clone());

    let app_handle = app.clone();
    let state_inner = inner.clone();
    tokio::spawn(async move {
        run_remote_download(app_handle, state_inner, session, task, path).await;
    });
    Ok(id)
}

#[tauri::command]
pub async fn pause_remote_download(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    let task = state
        .inner()
        .remote_downloads
        .lock()
        .unwrap()
        .get(&id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.downloadTaskMissing"))?;
    task.set_paused(true);
    Ok(())
}

#[tauri::command]
pub async fn resume_remote_download(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    let task = state
        .inner()
        .remote_downloads
        .lock()
        .unwrap()
        .get(&id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.downloadTaskMissing"))?;
    task.set_paused(false);
    Ok(())
}

#[tauri::command]
pub async fn cancel_remote_download(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let task = inner
        .remote_downloads
        .lock()
        .unwrap()
        .get(&id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.downloadTaskMissing"))?;
    task.cancel();
    let session = inner
        .access_sessions
        .lock()
        .unwrap()
        .get(&task.peer_id)
        .cloned();
    if let Some(session) = session {
        let url = format!(
            "http://{}:{}/api/access/download/cancel",
            session.peer_ip, session.peer_port
        );
        let payload = AccessDownloadCancelPayload {
            token: session.token,
            download_id: task.id.clone(),
        };
        let _ = inner.client.post(url).json(&payload).send().await;
    }
    Ok(())
}

#[tauri::command]
pub async fn pause_shared_download(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    let task = state
        .inner()
        .shared_downloads
        .lock()
        .unwrap()
        .get(&id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.downloadTaskMissing"))?;
    task.set_paused(true);
    Ok(())
}

#[tauri::command]
pub async fn resume_shared_download(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    let task = state
        .inner()
        .shared_downloads
        .lock()
        .unwrap()
        .get(&id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.downloadTaskMissing"))?;
    task.set_paused(false);
    Ok(())
}

/// 共享方取消对方正在下载的任务，并通知控制方
#[tauri::command]
pub async fn cancel_shared_download(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let task = inner
        .shared_downloads
        .lock()
        .unwrap()
        .get(&id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.downloadTaskMissing"))?;
    task.cancel();
    server::record_shared_activity(
        &app,
        &inner,
        &task.peer_id,
        &task.peer_name,
        "ended",
        t!("backend.commands.downloadCancelledTrace", name = task.file_name),
    );
    let grant = inner
        .access_grants
        .lock()
        .unwrap()
        .get(&task.peer_id)
        .cloned();
    if let Some(grant) = grant {
        let url = format!(
            "http://{}:{}/api/access/download/cancel",
            grant.peer_ip, grant.peer_port
        );
        let payload = AccessDownloadCancelPayload {
            token: grant.token,
            download_id: task.id.clone(),
        };
        let _ = inner.client.post(url).json(&payload).send().await;
    }
    Ok(())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteSelectionItem {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
}

struct RemoteZipFile {
    remote_path: String,
    zip_name: String,
}

fn sanitize_zip_segment(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|ch| match ch {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            ch if ch.is_control() => '_',
            ch => ch,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').trim();
    if trimmed.is_empty() {
        t!("common.unnamed")
    } else {
        trimmed.to_string()
    }
}

async fn fetch_remote_entries(
    inner: &Arc<AppState>,
    session: &AccessSession,
    peer_id: &str,
    path: &str,
) -> Result<Vec<RemoteEntry>, String> {
    let url = format!(
        "http://{}:{}/api/access/list",
        session.peer_ip, session.peer_port
    );
    let response = inner
        .client
        .get(url)
        .query(&[("token", session.token.as_str()), ("path", path)])
        .send()
        .await
        .map_err(|_| t!("common.peerUnreachable"))?;
    if response.status().as_u16() == 403 {
        inner.access_sessions.lock().unwrap().remove(peer_id);
        return Err(t!("common.accessRevoked"));
    }
    if !response.status().is_success() {
        return Err(t!("backend.commands.readDirFailedHttp", code = response.status()));
    }
    let body = response
        .text()
        .await
        .map_err(|_| t!("backend.commands.readPeerDirFailed"))?;
    if let Ok(listing) = serde_json::from_str::<RemoteListing>(&body) {
        return Ok(listing.entries);
    }
    if let Ok(entries) = serde_json::from_str::<Vec<RemoteEntry>>(&body) {
        return Ok(entries);
    }
    Err(t!("backend.commands.parsePeerDirFailed"))
}

async fn fetch_remote_file(
    inner: &Arc<AppState>,
    session: &AccessSession,
    peer_id: &str,
    remote_path: &str,
    target: &Path,
) -> Result<(), String> {
    let url = format!(
        "http://{}:{}/api/access/download",
        session.peer_ip, session.peer_port
    );
    let response = inner
        .client
        .get(url)
        .query(&[
            ("token", session.token.as_str()),
            ("path", remote_path),
        ])
        .send()
        .await
        .map_err(|_| t!("common.peerUnreachable"))?;
    if response.status().as_u16() == 403 {
        inner.access_sessions.lock().unwrap().remove(peer_id);
        return Err(t!("common.accessRevoked"));
    }
    if !response.status().is_success() {
        return Err(t!("backend.commands.downloadFailedHttp", code = response.status()));
    }

    let mut file = tokio::fs::File::create(target)
        .await
        .map_err(|err| t!("backend.commands.writeTempFailed", err = err))?;
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|err| t!("backend.commands.downloadInterrupted", err = err))?;
        file.write_all(&chunk)
            .await
            .map_err(|err| t!("backend.commands.writeFailed", err = err))?;
    }
    file.flush()
        .await
        .map_err(|err| t!("backend.commands.writeFailed", err = err))?;
    Ok(())
}

/// 控制方打包下载多个远程文件/文件夹
#[tauri::command]
pub async fn download_remote_access_selection(
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    items: Vec<RemoteSelectionItem>,
) -> Result<String, String> {
    if items.is_empty() {
        return Err(t!("backend.commands.selectDownloadFile"));
    }
    let inner = state.inner().clone();
    let session = inner
        .access_sessions
        .lock()
        .unwrap()
        .get(&peer_id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.remoteNotAuthorized"))?;

    let mut files: Vec<RemoteZipFile> = Vec::new();
    let mut pending: Vec<(String, String, usize)> = Vec::new();
    for item in &items {
        let name = sanitize_zip_segment(&item.name);
        if item.is_dir {
            pending.push((item.path.clone(), format!("{name}/"), 0));
        } else {
            files.push(RemoteZipFile {
                remote_path: item.path.clone(),
                zip_name: name,
            });
        }
    }

    let mut visited: HashSet<String> = HashSet::new();
    while let Some((dir, prefix, depth)) = pending.pop() {
        if depth > 32 {
            return Err(t!("backend.commands.folderTooDeep"));
        }
        if !visited.insert(dir.clone()) {
            continue;
        }
        let entries = fetch_remote_entries(&inner, &session, &peer_id, &dir).await?;
        for entry in entries {
            let name = sanitize_zip_segment(&entry.name);
            if entry.is_dir {
                pending.push((entry.path, format!("{prefix}{name}/"), depth + 1));
            } else {
                files.push(RemoteZipFile {
                    remote_path: entry.path,
                    zip_name: format!("{prefix}{name}"),
                });
            }
        }
    }

    if files.is_empty() {
        return Err(t!("backend.commands.selectedFolderEmpty"));
    }

    let download_dir = inner.download_dir.read().unwrap().clone();
    let temp_dir = download_dir.join(format!(".lanlink-remote-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&temp_dir)
        .await
        .map_err(|err| t!("backend.commands.createTempDirFailed", err = err))?;

    let mut local_files: Vec<(String, PathBuf)> = Vec::new();
    for (index, file) in files.iter().enumerate() {
        let local = temp_dir.join(format!("{index}.part"));
        if let Err(err) =
            fetch_remote_file(&inner, &session, &peer_id, &file.remote_path, &local).await
        {
            let _ = tokio::fs::remove_dir_all(&temp_dir).await;
            return Err(err);
        }
        local_files.push((file.zip_name.clone(), local));
    }

    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let zip_name = format!(
        "{}-{}.zip",
        sanitize_zip_segment(&session.peer_name),
        stamp
    );
    let zip_path = util::unique_path(&download_dir, &zip_name);
    let zip_target = zip_path.clone();
    let zip_result = tokio::task::spawn_blocking(move || {
        let mut zip = crate::zip_store::StoreZip::create(&zip_target)?;
        for (name, path) in local_files {
            zip.add_file(&name, &path)?;
        }
        zip.finish()
    })
    .await
    .map_err(|err| t!("backend.commands.packageFailed", err = err))?;

    let _ = tokio::fs::remove_dir_all(&temp_dir).await;
    if let Err(err) = zip_result {
        let _ = tokio::fs::remove_file(&zip_path).await;
        return Err(err);
    }
    Ok(zip_path.to_string_lossy().to_string())
}

/// 拖出远程文件/文件夹到系统前，先准备到临时目录，拖放时由系统复制到目标位置。
/// 多选时逐个下载文件、逐个打包文件夹，返回全部本地路径。
#[tauri::command]
pub async fn prepare_remote_drag(
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    items: Vec<RemoteSelectionItem>,
) -> Result<Vec<String>, String> {
    if items.is_empty() {
        return Err(t!("backend.commands.noExportFiles"));
    }
    let inner = state.inner().clone();
    let session = inner
        .access_sessions
        .lock()
        .unwrap()
        .get(&peer_id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.remoteNotAuthorized"))?;

    let drag_dir = inner.data_dir.join("drag-export");
    tokio::fs::create_dir_all(&drag_dir)
        .await
        .map_err(|err| t!("backend.commands.createTempDirFailed", err = err))?;

    let mut results: Vec<String> = Vec::new();
    for item in &items {
        // 普通文件：直接下载到临时目录
        if !item.is_dir {
            let name = remote_file_name(&item.path, Some(item.name.clone()));
            let target = util::unique_path(&drag_dir, &name);
            fetch_remote_file(&inner, &session, &peer_id, &item.path, &target).await?;
            results.push(target.to_string_lossy().to_string());
            continue;
        }

        // 文件夹：单独打包为 zip
        let base = sanitize_zip_segment(&item.name);
        let mut files: Vec<RemoteZipFile> = Vec::new();
        let mut pending: Vec<(String, String, usize)> =
            vec![(item.path.clone(), format!("{base}/"), 0)];
        let mut visited: HashSet<String> = HashSet::new();
        while let Some((dir, prefix, depth)) = pending.pop() {
            if depth > 32 {
                return Err(t!("backend.commands.folderTooDeep"));
            }
            if !visited.insert(dir.clone()) {
                continue;
            }
            let entries = fetch_remote_entries(&inner, &session, &peer_id, &dir).await?;
            for entry in entries {
                let name = sanitize_zip_segment(&entry.name);
                if entry.is_dir {
                    pending.push((entry.path, format!("{prefix}{name}/"), depth + 1));
                } else {
                    files.push(RemoteZipFile {
                        remote_path: entry.path,
                        zip_name: format!("{prefix}{name}"),
                    });
                }
            }
        }
        // 空文件夹跳过
        if files.is_empty() {
            continue;
        }

        let parts_dir = drag_dir.join(format!(".parts-{}", uuid::Uuid::new_v4()));
        tokio::fs::create_dir_all(&parts_dir)
            .await
            .map_err(|err| t!("backend.commands.createTempDirFailed", err = err))?;

        let mut local_files: Vec<(String, PathBuf)> = Vec::new();
        for (index, file) in files.iter().enumerate() {
            let local = parts_dir.join(format!("{index}.part"));
            if let Err(err) =
                fetch_remote_file(&inner, &session, &peer_id, &file.remote_path, &local).await
            {
                let _ = tokio::fs::remove_dir_all(&parts_dir).await;
                return Err(err);
            }
            local_files.push((file.zip_name.clone(), local));
        }

        let zip_path = util::unique_path(&drag_dir, &format!("{base}.zip"));
        let zip_target = zip_path.clone();
        let zip_result = tokio::task::spawn_blocking(move || {
            let mut zip = crate::zip_store::StoreZip::create(&zip_target)?;
            for (name, path) in local_files {
                zip.add_file(&name, &path)?;
            }
            zip.finish()
        })
        .await
        .map_err(|err| t!("backend.commands.packageFailed", err = err))?;

        let _ = tokio::fs::remove_dir_all(&parts_dir).await;
        if let Err(err) = zip_result {
            let _ = tokio::fs::remove_file(&zip_path).await;
            return Err(err);
        }
        results.push(zip_path.to_string_lossy().to_string());
    }

    if results.is_empty() {
        return Err(t!("backend.commands.selectedFolderEmpty"));
    }
    Ok(results)
}

/// 共享方目录树：path 为空返回磁盘根目录，只列文件夹
#[tauri::command]
pub fn list_local_folders(path: Option<String>) -> Result<Vec<RemoteEntry>, String> {
    match path {
        Some(raw) if !raw.trim().is_empty() => {
            let target = PathBuf::from(raw.trim())
                .canonicalize()
                .map_err(|_| t!("backend.commands.folderInaccessible"))?;
            if !target.is_dir() {
                return Err(t!("backend.commands.notAFolder"));
            }
            Ok(crate::access::list_dir(&target)
                .into_iter()
                .filter(|entry| entry.is_dir)
                .collect())
        }
        _ => Ok(crate::access::list_roots()),
    }
}

/// 清空当前设备的聊天记录；keep_favorite 为 true 时保留收藏文件
#[tauri::command]
pub fn clear_messages(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    keep_favorite: bool,
) -> Vec<ChatMessage> {
    let inner = state.inner().clone();
    inner.history.clear_peer(&peer_id, keep_favorite);
    let remaining: Vec<ChatMessage> = inner
        .history
        .all()
        .into_iter()
        .filter(|message| message.peer_id == peer_id)
        .collect();
    let _ = app.emit(
        "messages-cleared",
        MessagesCleared {
            peer_id,
            messages: remaining.clone(),
        },
    );
    remaining
}

/// 接收方取消正在接收的文件：通知发送方、清理本地消息与临时文件
#[tauri::command]
pub async fn cancel_receive(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
    peer_id: String,
) -> Result<(), String> {
    let inner = state.inner().clone();
    inner.mark_upload_cancelled(&id);

    let peer = inner.peers.lock().unwrap().get(&peer_id).cloned();
    if let Some(peer) = peer {
        let action = MessageAction {
            id: id.clone(),
            from: inner.self_id.clone(),
            from_name: inner.nickname(),
            from_ip: util::primary_ip(),
            ts: util::now_ms(),
        };
        let url = format!("http://{}:{}/api/upload/cancel", peer.ip, peer.port);
        let _ = inner.client.post(url).json(&action).send().await;
    }

    inner.history.remove(&id);
    let _ = app.emit("message-removed", &id);
    let notice_id = format!("{id}-notice");
    inner.history.remove(&notice_id);
    let _ = app.emit("message-removed", &notice_id);
    let _ = app.emit(
        "transfer",
        crate::model::TransferEvent {
            id: id.clone(),
            peer_id,
            direction: "in".to_string(),
            file_name: String::new(),
            size: 0,
            transferred: 0,
            status: "failed".to_string(),
        },
    );
    Ok(())
}

/// 把聊天中的文件保存到接收目录
#[tauri::command]
pub fn download_file(
    state: State<'_, Arc<AppState>>,
    path: String,
) -> Result<String, String> {
    let source = PathBuf::from(&path);
    if !source.is_file() {
        return Err(t!("backend.commands.fileGone"));
    }
    let dir = state.download_dir.read().unwrap().clone();
    std::fs::create_dir_all(&dir).map_err(|err| t!("backend.commands.createReceiveDirFailed", err = err))?;
    let file_name = source
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| "downloaded-file".to_string());
    let target = util::unique_path(&dir, &file_name);
    std::fs::copy(&source, &target).map_err(|err| t!("backend.commands.saveFileFailed", err = err))?;
    Ok(target.to_string_lossy().to_string())
}

/// 把聊天文件另存到用户选择的路径
#[tauri::command]
pub fn save_file_as(source: String, target: String) -> Result<String, String> {
    let source = PathBuf::from(&source);
    if !source.is_file() {
        return Err(t!("backend.commands.fileGone"));
    }
    let target = PathBuf::from(&target);
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)
        .map_err(|err| t!("backend.commands.createDirFailed", err = err))?;
    }
    std::fs::copy(&source, &target).map_err(|err| t!("backend.commands.saveFileFailed", err = err))?;
    Ok(target.to_string_lossy().to_string())
}

/// 打开 http/https 链接的系统浏览器
#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    let parsed = reqwest::Url::parse(&url).map_err(|_| t!("backend.commands.invalidUrl"))?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return Err(t!("backend.commands.httpOnly"));
    }
    util::open_url(parsed.as_str());
    Ok(())
}

/// 检查局域网内其他电脑是否提供了更新版本
#[tauri::command]
pub async fn check_update(state: State<'_, Arc<AppState>>) -> Result<Option<PcUpdateInfo>, String> {
    crate::updater::check_for_updates(state.inner()).await
}

/// 下载更新包并在退出后自动替换重启
#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    info: PcUpdateInfo,
) -> Result<(), String> {
    crate::updater::install_update(&app, state.inner(), info).await
}

/// 填写昵称后进入主界面，并启动设备发现与 HTTP 服务
#[tauri::command]
pub async fn start_app(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    nickname: String,
    download_dir: Option<String>,
) -> Result<SelfInfo, String> {
    let nickname = nickname.trim().to_string();
    if nickname.is_empty() {
        return Err(t!("backend.commands.nicknameRequired"));
    }
    if nickname.chars().count() > 16 {
        return Err(t!("backend.commands.nicknameTooLong"));
    }

    let inner = state.inner().clone();
    *inner.nickname.write().unwrap() = nickname.clone();

    if let Some(path) = download_dir.filter(|path| !path.trim().is_empty()) {
        let target = PathBuf::from(path.trim());
        if target.exists() && !target.is_dir() {
            return Err(t!("backend.commands.notFolder"));
        }
        std::fs::create_dir_all(&target)
        .map_err(|err| t!("backend.commands.createFolderFailed", err = err))?;
        let canonical = util::clean_windows_path(target.canonicalize().unwrap_or(target));
        *inner.download_dir.write().unwrap() = canonical;
    }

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

/// 仅返回每个设备的最新一条消息，用于会话列表
#[tauri::command]
pub fn get_history_summaries(state: State<'_, Arc<AppState>>) -> Vec<ChatMessage> {
    state.history.summaries()
}

/// 按游标分页读取单个会话的历史记录
#[tauri::command]
pub fn get_history_page(
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    before_id: Option<String>,
    limit: usize,
) -> HistoryPage {
    state
        .history
        .page(&peer_id, before_id.as_deref(), limit)
}

#[tauri::command]
pub async fn send_text(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    text: String,
    rich: Option<bool>,
) -> Result<ChatMessage, String> {
    let inner = state.inner().clone();
    let is_rich = rich.unwrap_or(false);

    if text.trim().is_empty() {
        return Err(t!("backend.commands.messageRequired"));
    }

    let peer = {
        let peers = inner.peers.lock().unwrap();
        peers.get(&peer_id).cloned()
    };

    let Some(peer) = peer else {
        // 对方离线：先落库为待发消息，等其上线后自动补发
        return sender::queue_text(&app, &inner, &peer_id, text, is_rich);
    };

    // 富文本消息可能内嵌图片 data URL，不能按普通长文本转成文件。
    let long_text_chars = if is_rich { 10 * 1024 * 1024 } else { 2000 };
    if text.chars().count() > long_text_chars {
        let dir = inner.data_dir.join("long-text");
        std::fs::create_dir_all(&dir).map_err(|err| t!("backend.commands.createTextDirFailed", err = err))?;
        let file_name = t!("backend.commands.longTextFile", ts = util::now_ms());
        let path = dir.join(&file_name);
        std::fs::write(&path, text.as_bytes())
            .map_err(|err| t!("backend.commands.saveLongTextFailed", err = err))?;
        return sender::start_send_file(&app, &inner, &peer, path);
    }

    sender::send_text(&app, &inner, &peer, text, is_rich).await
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
    .ok_or_else(|| t!("backend.commands.targetOffline"))?;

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
pub fn set_send_paused(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
    paused: bool,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let mut message = inner
        .history
        .all()
        .into_iter()
        .find(|message| message.id == id)
        .ok_or_else(|| t!("backend.commands.sendTaskMissing"))?;
    if message.direction != "out" || message.kind == "text" {
        return Err(t!("backend.commands.notFileTask"));
    }
    if message.status != "sending" && message.status != "paused" {
        return Err(t!("common.transferEnded"));
    }
    let control = inner
        .send_control(&id)
        .ok_or_else(|| t!("common.transferEnded"))?;
    control.set_paused(paused)?;
    message.status = if paused { "paused" } else { "sending" }.to_string();
    let stored = inner.history.upsert(message.clone());
    let _ = app.emit("chat-message", &stored);
    Ok(())
}

#[tauri::command]
pub fn reveal_in_folder(path: String) {
    util::reveal_in_folder(&path);
}

#[tauri::command]
pub fn open_path(path: String) {
    util::open_path(&path);
}

#[tauri::command]
pub fn open_images(paths: Vec<String>, start: String) {
    util::open_images(&paths, &start);
}

/// 启动 Windows 原生拖放，把文件拖出到资源管理器等外部程序；
/// 同时显示透明拖放窗口，让应用自身窗口也能接收这次拖放（拖到输入框加入待发送区）
#[tauri::command]
pub fn start_native_drag(app: AppHandle, path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        crate::native_drag::start_native_drag(app, vec![PathBuf::from(&path)])
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, path);
        Ok(())
    }
}

/// 读取系统剪贴板中的文件路径列表
/// Windows: 调 PowerShell `Get-Clipboard -Format FileDropList`
/// macOS/Linux: 暂返回空
#[tauri::command]
pub fn clipboard_files() -> Vec<String> {
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;

        // PowerShell: 拿到 FileDropList → 输出为 JSON 数组，每项是路径字符串
        let output = Command::new("powershell")
            .arg("-NoProfile")
            .arg("-Command")
            .arg("$items = Get-Clipboard -Format FileDropList 2>$null; if ($items) { $items | ForEach-Object { if ($_ -is [System.IO.FileInfo] -or $_ -is [System.IO.DirectoryInfo]) { $_.FullName } else { $_ } } | ConvertTo-Json -Compress }")
            .output();

        match output {
            Ok(o) if o.status.success() => {
                let stdout = String::from_utf8_lossy(&o.stdout).trim().to_string();
                if stdout.is_empty() {
                    return Vec::new();
                }
                // PowerShell 可能输出单个字符串（无引号）或 JSON 数组
                // 尝试 JSON 解析
                if let Ok(arr) = serde_json::from_str::<Vec<String>>(&stdout) {
                    return arr;
                }
                // 尝试一行一个路径
                return stdout
                    .lines()
                    .map(|l| l.trim().trim_matches('"').to_string())
                    .filter(|l| !l.is_empty() && (l.contains('\\') || l.contains('/')))
                    .collect();
            }
            _ => Vec::new(),
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        Vec::new()
    }
}

/// 将前端粘贴的图片（data URL）保存到应用数据目录，返回可直接用于发送的文件路径。
/// 不走 PowerShell 读剪贴板，避免剪贴板中是图片时读 FileDropList 阻塞窗口。
#[tauri::command]
pub fn save_clipboard_image(
    data_url: String,
    state: State<'_, Arc<AppState>>,
) -> Result<String, String> {
    use base64::Engine;

    let (header, payload) = data_url
        .split_once(',')
        .ok_or_else(|| t!("backend.commands.imageFormatInvalid"))?;
    let raw_ext = header
        .strip_prefix("data:image/")
        .and_then(|rest| rest.split(';').next())
        .unwrap_or("png")
        .to_ascii_lowercase();
    let ext = match raw_ext.as_str() {
        "jpeg" => "jpg",
        "svg+xml" => "svg",
        "x-icon" => "ico",
        "png" | "jpg" | "gif" | "webp" | "bmp" | "svg" | "heic" | "heif" | "ico" => raw_ext.as_str(),
        _ => "png",
    };

    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .map_err(|err| t!("backend.commands.imageDecodeFailed", err = err))?;
    if bytes.is_empty() {
        return Err(t!("backend.commands.imageEmpty"));
    }

    let dir = state.data_dir.join("paste");
    std::fs::create_dir_all(&dir).map_err(|err| t!("backend.commands.createImageDirFailed", err = err))?;
    let file_name = format!("paste-{}.{}", util::now_ms(), ext);
    let target = util::unique_path(&dir, &file_name);
    std::fs::write(&target, &bytes).map_err(|err| t!("backend.commands.saveImageFailed", err = err))?;

    Ok(target.to_string_lossy().to_string())
}

/// 将富文本消息保存为独立 HTML 文件，复用普通文件发送链路传给对端。
#[tauri::command]
pub fn save_rich_html_file(
    html: String,
    state: State<'_, Arc<AppState>>,
) -> Result<String, String> {
    if html.trim().is_empty() {
        return Err(t!("backend.commands.richTextEmpty"));
    }
    let dir = state.data_dir.join("rich");
    std::fs::create_dir_all(&dir).map_err(|err| t!("backend.commands.createRichDirFailed", err = err))?;
    let file_name = t!("backend.commands.richTextFile", ts = util::now_ms());
    let target = util::unique_path(&dir, &file_name);
    std::fs::write(&target, html.as_bytes()).map_err(|err| t!("backend.commands.saveRichFailed", err = err))?;
    Ok(target.to_string_lossy().to_string())
}

/// 把收藏便签保存为 txt 文件到接收目录。
#[tauri::command]
pub fn save_text_note(
    text: String,
    state: State<'_, Arc<AppState>>,
) -> Result<String, String> {
    if text.trim().is_empty() {
        return Err(t!("backend.commands.noteEmpty"));
    }
    let dir = state.download_dir.read().unwrap().clone();
    std::fs::create_dir_all(&dir).map_err(|err| t!("backend.commands.createReceiveDirFailed", err = err))?;
    let file_name = t!("backend.commands.noteFile", ts = util::now_ms());
    let target = util::unique_path(&dir, &file_name);
    std::fs::write(&target, text.as_bytes()).map_err(|err| t!("backend.commands.saveNoteFailed", err = err))?;
    Ok(target.to_string_lossy().to_string())
}
