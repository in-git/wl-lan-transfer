use std::path::{Path, PathBuf};
#[cfg(target_os = "windows")]
use std::sync::RwLock;

use crate::core::state::AppState;

#[cfg(target_os = "windows")]
use serde::{Deserialize, Serialize};
#[cfg(target_os = "windows")]
use tauri::utils::config::{AppDirectoriesOverride, AppDirectoryOverrides};

#[cfg(target_os = "windows")]
use super::util;

/// 接收目录下额外存放应用数据与临时文件的固定子文件夹
pub const DATA_FOLDER: &str = "AppData";
pub const TEMP_FOLDER: &str = "TempFiles";
#[cfg(target_os = "windows")]
const POINTER_FILE: &str = "location.json";

#[cfg(target_os = "windows")]
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct LocationPointer {
    download_dir: Option<String>,
}

#[cfg(target_os = "windows")]
static APP_TEMP_DIR: RwLock<Option<PathBuf>> = RwLock::new(None);

/// 应用临时文件根目录：位于接收目录下的 `TempFiles` 子文件夹
pub fn app_temp_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        return APP_TEMP_DIR
            .read()
            .ok()
            .and_then(|dir| dir.clone())
            .unwrap_or_else(std::env::temp_dir);
    }
    #[cfg(not(target_os = "windows"))]
    {
        std::env::temp_dir()
    }
}

#[cfg(target_os = "windows")]
fn set_app_temp_dir(dir: PathBuf) {
    if let Ok(mut slot) = APP_TEMP_DIR.write() {
        *slot = Some(dir);
    }
}

#[cfg(target_os = "windows")]
fn pointer_path() -> Option<PathBuf> {
    dirs::home_dir().map(|home| home.join(".lanlink").join(POINTER_FILE))
}

#[cfg(target_os = "windows")]
fn read_pointer() -> Option<PathBuf> {
    let path = pointer_path()?;
    let raw = std::fs::read_to_string(path).ok()?;
    let pointer: LocationPointer = serde_json::from_str(&raw).ok()?;
    pointer
        .download_dir
        .filter(|dir| !dir.trim().is_empty())
        .map(PathBuf::from)
}

#[cfg(target_os = "windows")]
fn write_pointer(download_dir: &Path) -> Result<(), String> {
    let Some(path) = pointer_path() else {
        return Ok(());
    };
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }
    let raw = serde_json::to_string_pretty(&LocationPointer {
        download_dir: Some(download_dir.to_string_lossy().to_string()),
    })
    .map_err(|err| err.to_string())?;
    std::fs::write(path, raw).map_err(|err| err.to_string())
}

/// 升级前旧版本保存在应用数据目录里的配置：只用来读取已设置的接收目录
#[cfg(target_os = "windows")]
fn legacy_download_dir(identifier: &str) -> Option<PathBuf> {
    let data_dir = dirs::data_dir()?.join(identifier);
    let raw = std::fs::read_to_string(data_dir.join("config.json")).ok()?;
    let value: serde_json::Value = serde_json::from_str(&raw).ok()?;
    value
        .get("downloadDir")
        .and_then(|dir| dir.as_str())
        .filter(|dir| !dir.trim().is_empty())
        .map(PathBuf::from)
}

#[cfg(target_os = "windows")]
fn default_download_dir(identifier: &str) -> PathBuf {
    dirs::download_dir()
        .or_else(|| dirs::data_dir().map(|dir| dir.join(identifier)))
        .unwrap_or_else(|| PathBuf::from("."))
        .join("文龙文件传输")
}

/// 启动时按接收目录设置应用数据与临时文件位置（不迁移旧文件）
pub fn prepare<R: tauri::Runtime>(context: &mut tauri::Context<R>) -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        let identifier = context.config().identifier.clone();
        let mut download_dir = read_pointer()
            .or_else(|| legacy_download_dir(&identifier))
            .unwrap_or_else(|| default_download_dir(&identifier));
        download_dir = util::clean_windows_path(download_dir);
        if std::fs::create_dir_all(&download_dir).is_err() {
            download_dir = util::clean_windows_path(default_download_dir(&identifier));
            let _ = std::fs::create_dir_all(&download_dir);
        }
        let data_dir = download_dir.join(DATA_FOLDER);
        let temp_dir = download_dir.join(TEMP_FOLDER);
        let _ = std::fs::create_dir_all(&data_dir);
        let _ = std::fs::create_dir_all(&temp_dir);
        set_app_temp_dir(temp_dir);
        let _ = write_pointer(&download_dir);
        context.config_mut().app.app_directories_override = Some(AppDirectoriesOverride::Directories(
            AppDirectoryOverrides {
                data: Some(data_dir),
                ..Default::default()
            },
        ));
        Some(download_dir)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = context;
        None
    }
}

/// 接收目录变化后把配置快照与位置指针写到新目录，重启后在新的 `AppData` 下生效（不迁移旧文件）
pub fn relocate_download_dir(
    state: &AppState,
    nickname: &str,
    download_dir: &Path,
) -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        let data_dir = download_dir.join(DATA_FOLDER);
        let temp_dir = download_dir.join(TEMP_FOLDER);
        std::fs::create_dir_all(&data_dir).map_err(|err| err.to_string())?;
        std::fs::create_dir_all(&temp_dir).map_err(|err| err.to_string())?;
        util::save_config_to(&data_dir, state, nickname);
        write_pointer(download_dir)?;
        set_app_temp_dir(temp_dir);
        Ok(true)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (state, nickname, download_dir);
        Ok(false)
    }
}
