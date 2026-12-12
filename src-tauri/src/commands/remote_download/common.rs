use std::path::{Path, PathBuf};
use std::sync::Arc;

use futures_util::StreamExt;
use tauri::AppHandle;
use tokio::io::AsyncWriteExt;

use crate::core::state::AppState;
use crate::net::access::{AccessSession, RemoteEntry, RemoteListing};
use crate::net::server;
use crate::t;

/// 前端传入的远程选择项
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteSelectionItem {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
}

/// 待打包的远程文件：远程路径 + zip 内相对路径
pub(super) struct RemoteZipFile {
    pub remote_path: String,
    pub zip_name: String,
}

/// 远程文件的本机保存名：优先使用对方给出的显示名（兼容安卓 content URI）
pub(super) fn remote_file_name(path: &str, name: Option<String>) -> String {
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

/// 清理 zip 路径片段，替换非法字符
pub(super) fn sanitize_zip_segment(name: &str) -> String {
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

/// 拉取远程目录列表，兼容 { entries } 与直接数组两种返回格式
pub(super) async fn fetch_remote_entries(
    app: &AppHandle,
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
        // 授权已失效：统一走 revoke 流程清理会话并广播事件
        server::revoke_peer_access(app, inner, peer_id, &t!("common.accessRevoked"));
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

/// 下载单个远程文件到本地目标路径；track 为真时对方计入下载队列与操作轨迹
pub(super) async fn fetch_remote_file(
    app: &AppHandle,
    inner: &Arc<AppState>,
    session: &AccessSession,
    peer_id: &str,
    remote_path: &str,
    target: &Path,
    track: bool,
) -> Result<(), String> {
    let url = format!(
        "http://{}:{}/api/access/download",
        session.peer_ip, session.peer_port
    );
    let mut request = inner.client.get(url).query(&[
        ("token", session.token.as_str()),
        ("path", remote_path),
    ]);
    if track {
        request = request.query(&[("track", "1")]);
    }
    let response = request
        .send()
        .await
        .map_err(|_| t!("common.peerUnreachable"))?;
    if response.status().as_u16() == 403 {
        // 授权已失效：统一走 revoke 流程清理会话并广播事件
        server::revoke_peer_access(app, inner, peer_id, &t!("common.accessRevoked"));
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

/// 把已下载的临时文件按 zip 内路径打包成压缩包
pub(super) async fn zip_local_files(
    local_files: Vec<(String, PathBuf)>,
    zip_path: &Path,
) -> Result<(), String> {
    let zip_target = zip_path.to_path_buf();
    tokio::task::spawn_blocking(move || {
        let mut zip = crate::core::zip_store::StoreZip::create(&zip_target)?;
        for (name, path) in local_files {
            zip.add_file(&name, &path)?;
        }
        zip.finish()
    })
    .await
    .map_err(|err| t!("backend.commands.packageFailed", err = err))?
}
