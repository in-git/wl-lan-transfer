use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Arc;

use sha2::Digest;
use tauri::{AppHandle, Emitter};

use crate::core::model::{PcUpdateInfo, PcUpdateManifest, Peer};
use crate::core::state::AppState;
use crate::t;
use crate::common::util::app_version;

const MANIFEST_NAME: &str = "pc-update.json";
const UPDATE_EVENT: &str = "update-progress";

/// MSIX 商店版运行在 WindowsApps 下，更新由 Microsoft Store 负责，
/// 不能在应用内下载并替换包内 exe。
pub(crate) fn is_store_packaged() -> bool {
    std::env::current_exe()
        .map(|path| path.to_string_lossy().to_ascii_lowercase().contains("\\windowsapps\\"))
        .unwrap_or(false)
}

/// 从在线的局域网 PC 中查找更新清单，返回比当前版本更新的信息
/// 如果扫不到其他 peer，回退从本机 127.0.0.1 拉取（支持单台 PC 自更新）
pub async fn check_for_updates(state: &Arc<AppState>) -> Result<Option<PcUpdateInfo>, String> {
    if is_store_packaged() {
        return Ok(None);
    }

    let peers: Vec<Peer> = {
        let guard = state
            .peers
            .lock()
            .map_err(|_| t!("backend.updater.deviceListUnavailable"))?;
        guard.values().cloned().collect()
    };

    let mut seen = HashSet::new();
    let mut last_error: Option<String> = None;
    let mut saw_manifest = false;
    let mut best: Option<PcUpdateInfo> = None;

    for peer in peers {
        if peer.port == 0 || peer.id == state.self_id || !seen.insert(peer.ip.clone()) {
            continue;
        }
        if !is_pc(&peer.platform) {
            continue;
        }

        let manifest_url = format!(
            "http://{}:{}/api/share/{}",
            peer.ip, peer.port, MANIFEST_NAME
        );
        match fetch_manifest(state, &manifest_url).await {
            Ok((found, Some(info))) => {
                saw_manifest |= found;
                if best
                    .as_ref()
                    .map(|current| is_newer(&info.version, &current.version))
                    .unwrap_or(true)
                {
                    best = Some(info);
                }
            }
            // 该设备没有清单，或清单里的版本不比当前新：继续检查其他设备
            Ok((found, None)) => saw_manifest |= found,
            Err(err) => last_error = Some(err),
        }
    }

    // 无论是否发现其他电脑，最后都回退到本机 HTTP server。
    // 本机也在 share 目录放了 pc-update.json + exe，自己能给自己提供更新。
    let port = state.http_port.load(std::sync::atomic::Ordering::Relaxed);
    if port > 0 {
        let self_url = format!("http://127.0.0.1:{}/api/share/{}", port, MANIFEST_NAME);
        match fetch_manifest(state, &self_url).await {
            Ok((found, Some(info))) => {
                saw_manifest |= found;
                if best
                    .as_ref()
                    .map(|current| is_newer(&info.version, &current.version))
                    .unwrap_or(true)
                {
                    best = Some(info);
                }
            }
            Ok((found, None)) => saw_manifest |= found,
            Err(err) => last_error = Some(err),
        }
    }

    if let Some(info) = best {
        return Ok(Some(info));
    }
    // 只有真正读取到清单（即使版本不更新）才能判定为最新；
    // 全部 404 时说明更新文件没有发布，不能误报“已是最新版本”。
    if saw_manifest {
        Ok(None)
    } else {
        Err(last_error.unwrap_or_else(|| t!("backend.updater.updateManifestMissing")))
    }
}

/// 下载更新包、校验哈希，并安排退出后替换当前 exe 再自动重启
pub async fn install_update(
    app: &AppHandle,
    state: &Arc<AppState>,
    info: PcUpdateInfo,
) -> Result<(), String> {
    if is_store_packaged() {
        return Err("Microsoft Store 版本由商店更新，应用内不再安装更新。".to_string());
    }
    let parsed = reqwest::Url::parse(&info.download_url)
        .map_err(|_| t!("backend.updater.installerUrlInvalid"))?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return Err(t!("backend.updater.installerUrlHttpOnly"));
    }
    if !is_sha256(&info.sha256) {
        return Err(t!("backend.updater.installerHashInvalid"));
    }

    emit_progress(app, 0, 0, "downloading");

    let response = state
        .client
        .get(parsed)
        .send()
        .await
        .map_err(|err| t!("backend.updater.updateDownloadFailed", err = err))?;
    if !response.status().is_success() {
        return Err(t!("backend.updater.updateDownloadFailedHttp", status = response.status()));
    }

    let total = response.content_length().unwrap_or(0);
    let mut bytes = Vec::with_capacity(total.min(64 * 1024 * 1024) as usize);
    let mut stream = response.bytes_stream();
    use futures_util::StreamExt;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|err| t!("backend.commands.downloadInterrupted", err = err))?;
        bytes.extend_from_slice(&chunk);
        emit_progress(app, bytes.len() as u64, total, "downloading");
    }

    if bytes.is_empty() {
        return Err(t!("backend.updater.downloadEmpty"));
    }
    let actual = hex::encode(sha2::Sha256::digest(&bytes));
    if !actual.eq_ignore_ascii_case(&info.sha256) {
        return Err(t!("backend.updater.installerHashMismatch"));
    }

    let current_exe = std::env::current_exe()
        .map_err(|err| t!("backend.updater.locateExeFailed", err = err))?;
    let update_dir = state.data_dir.join("updates");
    std::fs::create_dir_all(&update_dir)
        .map_err(|err| t!("backend.updater.createUpdateDirFailed", err = err))?;

    let safe_version: String = info
        .version
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_') {
                ch
            } else {
                '_'
            }
        })
        .collect();
    let new_exe = update_dir.join(format!("lanlink-{safe_version}.exe"));
    std::fs::write(&new_exe, &bytes)
        .map_err(|err| t!("backend.updater.saveInstallerFailed", err = err))?;

    emit_progress(app, bytes.len() as u64, total, "restarting");

    spawn_replacer(&current_exe, &new_exe)?;
    app.exit(0);
    Ok(())
}

async fn fetch_manifest(
    state: &Arc<AppState>,
    url: &str,
) -> Result<(bool, Option<PcUpdateInfo>), String> {
    let response = state
        .client
        .get(url)
        .send()
        .await
        .map_err(|err| t!("backend.updater.readManifestFailed", err = err))?;
    let status = response.status();
    if status == reqwest::StatusCode::NOT_FOUND {
        // 对端没有发布更新清单，不能当作“已是最新版本”
        return Ok((false, None));
    }
    if !status.is_success() {
        return Err(t!("backend.updater.manifestHttpError", status = status));
    }
    let body = response
        .text()
        .await
        .map_err(|err| t!("backend.updater.parseManifestFailed", err = err))?;
    let manifest: PcUpdateManifest = serde_json::from_str(&body)
        .map_err(|err| t!("backend.updater.manifestFormatInvalid", err = err))?;

    if manifest.version.trim().is_empty() || manifest.exe_url.trim().is_empty() {
        return Err(t!("backend.updater.manifestMissingFields"));
    }
    if !is_sha256(&manifest.sha256) {
        return Err(t!("backend.updater.manifestHashInvalid"));
    }
    if !is_newer(&manifest.version, app_version()) {
        return Ok((true, None));
    }

    let base = reqwest::Url::parse(url)
        .map_err(|_| t!("backend.updater.manifestUrlInvalid"))?;
    let download_url = base
        .join(manifest.exe_url.trim())
        .map_err(|_| t!("backend.updater.installerUrlInvalid"))?;
    if !matches!(download_url.scheme(), "http" | "https") || download_url.host_str().is_none() {
        return Err(t!("backend.updater.installerUrlHttpOnly"));
    }

    Ok((
        true,
        Some(PcUpdateInfo {
            version: manifest.version,
            download_url: download_url.to_string(),
            sha256: manifest.sha256,
            release_notes: manifest.release_notes,
        }),
    ))
}

/// 比较 x.y.z 形式的版本号，仅比较数字段，忽略后缀
pub(crate) fn is_newer(remote: &str, current: &str) -> bool {
    let parse = |value: &str| -> Vec<u64> {
        value
            .trim()
            .trim_start_matches('v')
            .split(|ch: char| ch == '.' || ch == '-' || ch == '+')
            .map(|part| part.parse::<u64>().unwrap_or(0))
            .collect()
    };
    let remote = parse(remote);
    let current = parse(current);
    let len = remote.len().max(current.len());
    for index in 0..len {
        let left = *remote.get(index).unwrap_or(&0);
        let right = *current.get(index).unwrap_or(&0);
        if left != right {
            return left > right;
        }
    }
    false
}

fn is_sha256(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn is_pc(platform: &str) -> bool {
    let platform = platform.to_ascii_lowercase();
    platform.contains("win") || platform.contains("desktop") || platform.contains("pc")
}

fn emit_progress(app: &AppHandle, transferred: u64, total: u64, stage: &str) {
    let _ = app.emit(
        UPDATE_EVENT,
        serde_json::json!({
            "transferred": transferred,
            "total": total,
            "stage": stage,
        }),
    );
}

/// 生成独立的替换脚本：等本进程退出后覆盖 exe 并重新启动，随后删除脚本自身
fn spawn_replacer(current_exe: &PathBuf, new_exe: &PathBuf) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let pid = std::process::id();
        let script_dir = current_exe
            .parent()
            .ok_or_else(|| t!("backend.updater.exeDirUnknown"))?;
        let script = script_dir.join("lanlink-update.bat");
        let current = current_exe.to_string_lossy();
        let incoming = new_exe.to_string_lossy();
        let content = format!(
            "@echo off\r\n\
             chcp 65001 >nul\r\n\
             :wait\r\n\
             tasklist /FI \"PID eq {pid}\" 2>NUL | find /I \"{pid}\" >NUL\r\n\
             if not errorlevel 1 (\r\n\
               ping -n 2 127.0.0.1 >NUL\r\n\
               goto wait\r\n\
             )\r\n\
             copy /Y \"{incoming}\" \"{current}\" >NUL\r\n\
             if errorlevel 1 goto fail\r\n\
             start \"\" \"{current}\"\r\n\
             del \"%~f0\"\r\n\
             exit /b 0\r\n\
             :fail\r\n\
             del \"%~f0\"\r\n\
             exit /b 1\r\n"
        );
        std::fs::write(&script, content)
            .map_err(|err| t!("backend.updater.createUpdateScriptFailed", err = err))?;
        std::process::Command::new("cmd")
            .args(["/C", "start", "", "/MIN"])
            .arg(&script)
            .spawn()
            .map_err(|err| t!("backend.updater.startUpdaterFailed", err = err))?;
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (current_exe, new_exe);
        Err(t!("backend.updater.autoReplaceWindowsOnly"))
    }
}

#[cfg(test)]
mod tests {
    use super::is_newer;

    #[test]
    fn compares_versions() {
        assert!(is_newer("0.1.47", "0.1.46"));
        assert!(is_newer("1.0.0", "0.9.9"));
        assert!(!is_newer("0.1.46", "0.1.46"));
        assert!(!is_newer("0.1.45", "0.1.46"));
        assert!(is_newer("v0.1.47", "0.1.46"));
    }
}
