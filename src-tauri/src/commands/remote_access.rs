use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::net::access::{
    AccessEndedPayload, AccessGrant, AccessInfo, AccessRequestCancelPayload, AccessRequestPayload,
    AccessRespondPayload, AccessRevokePayload, AccessSharedEvent, AccessSnapshot,
    OutgoingAccessRequest, RemoteEntry, RemoteListing,
};
use crate::core::state::AppState;
use crate::common::util;
use crate::net::server;use crate::t;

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
            let root = crate::net::access::normalize_root(raw)
                .ok_or_else(|| t!("backend.commands.folderUnavailable", path = raw))?;
            normalized.push(root);
        }
        normalized = crate::net::access::dedupe_roots(normalized);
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
        .map(|path| crate::net::access::display_path(path))
        .collect();

    if approved {
        let replaced = inner.access_grants.lock().unwrap().insert(
            pending.from.clone(),
            AccessGrant {
                token: token.clone(),
                peer_name: pending.from_name.clone(),
                peer_ip: pending.from_ip.clone(),
                peer_port: pending.from_port,
                roots: normalized,
                last_seen: util::now_ms(),
            },
        );
        if let Some(old) = replaced {
            server::finish_remote_import_session(&inner, &old.token);
        }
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
    // 除 HTTP 状态外还需校验响应体的 ok 字段：对方可能返回 200 + ok:false（如申请已过期）
    let notify_ok = match inner.client.post(&url).json(&payload).send().await {
        Ok(resp) if resp.status().is_success() => resp
            .json::<serde_json::Value>()
            .await
            .map(|body| body.get("ok").and_then(|v| v.as_bool()).unwrap_or(false))
            .unwrap_or(false),
        _ => false,
    };
    if !notify_ok {
        if approved {
            inner.access_grants.lock().unwrap().remove(&pending.from);
            server::finish_remote_import_session(&inner, &token);
        }
        // 通知失败即申请作废：清理本地记录并放行，
        // 避免共享方前端弹窗因等不到结果而无法关闭
        inner.access_requests.lock().unwrap().remove(&request_id);
        return Ok(());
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
                server::finish_remote_import_session(&inner, &grant.token);
                let roots: Vec<String> = grant
                    .roots
                    .iter()
                    .map(|path| crate::net::access::display_path(path))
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
    server::finish_remote_import_session(&inner, &grant.token);
    let roots: Vec<String> = grant
        .roots
        .iter()
        .map(|path| crate::net::access::display_path(path))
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
    // 等待授权中的申请：通知对方关闭授权弹窗
    let cancelled: Vec<(String, OutgoingAccessRequest)> = {
        let mut outgoing = inner.access_outgoing.lock().unwrap();
        let ids: Vec<String> = outgoing
            .iter()
            .filter(|(_, item)| item.peer_id == peer_id)
            .map(|(key, _)| key.clone())
            .collect();
        ids.into_iter()
            .filter_map(|key| outgoing.remove(&key).map(|item| (key, item)))
            .collect()
    };
    for (request_id, item) in cancelled {
        let payload = AccessRequestCancelPayload {
            request_id,
            from: inner.self_id.clone(),
        };
        let url = format!(
            "http://{}:{}/api/access/request-cancel",
            item.peer_ip, item.peer_port
        );
        // 取消通知失败会让对方的授权弹窗悬挂，短暂重试以提高送达率
        for _ in 0..3 {
            match inner.client.post(&url).json(&payload).send().await {
                Ok(resp) if resp.status().is_success() => break,
                _ => tokio::time::sleep(std::time::Duration::from_millis(300)).await,
            }
        }
    }
    Ok(())
}

/// 控制方浏览对方的授权目录；enter 为真表示双击进入文件夹，会记录浏览轨迹
#[tauri::command]
pub async fn list_remote_access(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    path: Option<String>,
    enter: Option<bool>,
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
    let mut request = inner.client.get(url).query(&[
        ("token", session.token.as_str()),
        ("path", target.as_str()),
    ]);
    if enter.unwrap_or(false) {
        request = request.query(&[("enter", "1")]);
    }
    let response = request
        .send()
        .await
        .map_err(|_| t!("common.peerUnreachable"))?;
    let status = response.status();
    if status.as_u16() == 403 {
        // 授权已失效：统一走 revoke 流程清理会话并广播事件，
        // 避免前端仍停留在已授权界面反复报「远程访问未授权」
        server::revoke_peer_access(&app, &inner, &peer_id, &t!("common.accessRevoked"));
        return Err(t!("common.accessRevoked"));
    }
    if status.as_u16() == 404 {
        return Err(t!("backend.commands.readPeerDirFailed"));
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

/// 直接把本地文件写入控制方正在浏览的远端目录，不产生聊天消息
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteUploadSummary {
    pub uploaded: usize,
    pub failed: Vec<String>,
}

/// 远端目录上传进度：每完成一个文件推送一次，整批结束时 done=true
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteUploadProgressEvent {
    pub id: String,
    pub peer_id: String,
    pub path: String,
    pub uploaded: usize,
    pub total: usize,
    pub failed: usize,
    pub done: bool,
}

fn emit_remote_upload_progress(
    app: &AppHandle,
    id: &str,
    peer_id: &str,
    path: &str,
    uploaded: usize,
    total: usize,
    failed: usize,
    done: bool,
) {
    let _ = app.emit(
        "remote-upload-progress",
        RemoteUploadProgressEvent {
            id: id.to_string(),
            peer_id: peer_id.to_string(),
            path: path.to_string(),
            uploaded,
            total,
            failed,
            done,
        },
    );
}

async fn upload_files_to_remote_dir(
    app: &AppHandle,
    inner: &Arc<AppState>,
    peer_id: &str,
    path: &str,
    files: &[String],
) -> Result<RemoteUploadSummary, String> {
    let session = inner
        .access_sessions
        .lock()
        .unwrap()
        .get(peer_id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.remoteNotAuthorized"))?;
    let url = format!(
        "http://{}:{}/api/access/upload",
        session.peer_ip, session.peer_port
    );
    let mut uploaded = 0usize;
    let mut failed = Vec::new();
    let mut targets: Vec<PathBuf> = Vec::new();
    for input in files {
        let path = PathBuf::from(input);
        match tokio::fs::metadata(&path).await {
            Ok(meta) if meta.is_dir() => {
                let expanded = tauri::async_runtime::spawn_blocking(move || {
                    crate::common::util::expand_paths_with_rels(vec![path])
                })
                .await
                .unwrap_or_default();
                targets.extend(expanded.into_iter().map(|(file, _)| file));
            }
            _ => targets.push(path),
        }
    }
    let upload_id = uuid::Uuid::new_v4().to_string();
    let total = targets.len();
    if total == 0 {
        return Ok(RemoteUploadSummary { uploaded, failed });
    }
    let mut last_emit = std::time::Instant::now();
    emit_remote_upload_progress(app, &upload_id, peer_id, path, 0, total, 0, false);
    for file_path in targets {
        let name = file_path
            .file_name()
            .map(|value| value.to_string_lossy().into_owned())
            .unwrap_or_else(|| "file".to_string());
        let size = tokio::fs::metadata(&file_path)
            .await
            .map(|meta| meta.len())
            .unwrap_or(0);
        let Ok(mut file) = tokio::fs::File::open(&file_path).await else {
            failed.push(name);
            emit_remote_upload_progress(app, &upload_id, peer_id, path, uploaded, total, failed.len(), false);
            continue;
        };
        let stream = async_stream::stream! {
            let mut buf = vec![0u8; 64 * 1024];
            loop {
                match tokio::io::AsyncReadExt::read(&mut file, &mut buf).await {
                    Ok(0) => break,
                    Ok(n) => yield Ok::<bytes::Bytes, std::io::Error>(bytes::Bytes::copy_from_slice(&buf[..n])),
                    Err(err) => { yield Err(err); break; }
                }
            }
        };
        let response = inner
            .client
            .post(&url)
            .query(&[("token", session.token.as_str()), ("path", path)])
            .header("content-length", size.to_string())
            .header("x-file-name", urlencoding::encode(&name).into_owned())
            .header("content-type", "application/octet-stream")
            .body(reqwest::Body::wrap_stream(stream))
            .send()
            .await;
        match response {
            Ok(response) if response.status().is_success() => uploaded += 1,
            Ok(response) if response.status().as_u16() == 403 => {
                server::revoke_peer_access(app, inner, peer_id, &t!("common.accessRevoked"));
                emit_remote_upload_progress(app, &upload_id, peer_id, path, uploaded, total, failed.len(), true);
                return Err(t!("common.accessRevoked"));
            }
            _ => failed.push(name),
        }
        let now = std::time::Instant::now();
        if now.duration_since(last_emit).as_millis() >= 80 {
            last_emit = now;
            emit_remote_upload_progress(app, &upload_id, peer_id, path, uploaded, total, failed.len(), false);
        }
    }
    emit_remote_upload_progress(app, &upload_id, peer_id, path, uploaded, total, failed.len(), true);
    Ok(RemoteUploadSummary { uploaded, failed })
}

#[tauri::command]
pub async fn upload_remote_access_files(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    path: String,
    files: Vec<String>,
) -> Result<RemoteUploadSummary, String> {
    let inner = state.inner().clone();
    upload_files_to_remote_dir(&app, &inner, &peer_id, &path, &files).await
}

/// 大批量拖入：路径留在后端，直接把该批次写进控制方正在浏览的远端目录
#[tauri::command]
pub async fn upload_remote_access_drop_batch(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    path: String,
    token: String,
) -> Result<RemoteUploadSummary, String> {
    let inner = state.inner().clone();
    let (files, _rels) = inner
        .take_dropped_batch(&token)
        .ok_or_else(|| "drop batch expired".to_string())?;
    upload_files_to_remote_dir(&app, &inner, &peer_id, &path, &files).await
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

/// 当前远程访问关系快照：界面启动/对账时用它纠正丢失事件导致的错误状态
#[tauri::command]
pub fn get_access_state(state: State<'_, Arc<AppState>>) -> AccessSnapshot {
    let sessions = state
        .access_sessions
        .lock()
        .unwrap()
        .iter()
        .map(|(peer_id, session)| AccessInfo {
            peer_id: peer_id.clone(),
            peer_name: session.peer_name.clone(),
            roots: session.roots.clone(),
        })
        .collect();
    let shared = state
        .access_grants
        .lock()
        .unwrap()
        .iter()
        .map(|(peer_id, grant)| AccessInfo {
            peer_id: peer_id.clone(),
            peer_name: grant.peer_name.clone(),
            roots: grant
                .roots
                .iter()
                .map(|path| crate::net::access::display_path(path))
                .collect(),
        })
        .collect();
    AccessSnapshot { sessions, shared }
}

/// 控制方本地目录树：path 为空返回磁盘根目录，列出目录下的文件夹和文件
#[tauri::command]
pub fn list_local_entries(path: Option<String>) -> Result<Vec<RemoteEntry>, String> {
    match path {
        Some(raw) if !raw.trim().is_empty() => {
            let target = PathBuf::from(raw.trim())
                .canonicalize()
                .map_err(|_| t!("backend.commands.folderInaccessible"))?;
            if !target.is_dir() {
                return Err(t!("backend.commands.notAFolder"));
            }
            Ok(crate::net::access::list_dir(&target))
        }
        _ => Ok(crate::net::access::list_roots()),
    }
}

/// 把单个本机文件按相对路径上传到远端目录，供反向迁移使用
#[tauri::command]
pub async fn upload_local_file_to_remote(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    target_dir: String,
    local_path: String,
    rel_path: String,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let session = inner
        .access_sessions
        .lock()
        .unwrap()
        .get(&peer_id)
        .cloned()
        .ok_or_else(|| t!("backend.commands.remoteNotAuthorized"))?;
    let url = format!(
        "http://{}:{}/api/access/upload",
        session.peer_ip, session.peer_port
    );
    let path = PathBuf::from(&local_path);
    let meta = tokio::fs::metadata(&path)
        .await
        .map_err(|err| err.to_string())?;
    let size = meta.len();
    let mut file = tokio::fs::File::open(&path)
        .await
        .map_err(|err| err.to_string())?;
    let stream = async_stream::stream! {
        let mut buf = vec![0u8; 64 * 1024];
        loop {
            match tokio::io::AsyncReadExt::read(&mut file, &mut buf).await {
                Ok(0) => break,
                Ok(n) => yield Ok::<bytes::Bytes, std::io::Error>(bytes::Bytes::copy_from_slice(&buf[..n])),
                Err(err) => { yield Err(err); break; }
            }
        }
    };
    let response = inner
        .client
        .post(&url)
        .query(&[("token", session.token.as_str()), ("path", target_dir.as_str())])
        .header("content-length", size.to_string())
        .header("x-file-rel-path", urlencoding::encode(&rel_path).into_owned())
        .header("content-type", "application/octet-stream")
        .body(reqwest::Body::wrap_stream(stream))
        .send()
        .await
        .map_err(|_| t!("common.peerUnreachable"))?;
    let status = response.status();
    if status.as_u16() == 403 {
        server::revoke_peer_access(&app, &inner, &peer_id, &t!("common.accessRevoked"));
        return Err(t!("common.accessRevoked"));
    }
    if !status.is_success() {
        return Err(format!("upload failed: HTTP {}", status.as_u16()));
    }
    Ok(())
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
            Ok(crate::net::access::list_dir(&target)
                .into_iter()
                .filter(|entry| entry.is_dir)
                .collect())
        }
        _ => Ok(crate::net::access::list_roots()),
    }
}
