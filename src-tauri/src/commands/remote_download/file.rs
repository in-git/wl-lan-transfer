use std::sync::Arc;

use futures_util::StreamExt;
use tauri::State;
use tokio::io::AsyncWriteExt;

use crate::common::util;
use crate::core::state::AppState;
use crate::t;

use super::common::remote_file_name;

/// 控制方下载授权目录内的文件到本机接收目录；open 为真时对方仅记录「查看」轨迹
#[tauri::command]
pub async fn download_remote_access_file(
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    path: String,
    name: Option<String>,
    open: Option<bool>,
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
        .query(&[("open", if open.unwrap_or(false) { "1" } else { "0" })])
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
