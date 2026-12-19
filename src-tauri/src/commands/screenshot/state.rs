use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureInfo {
    pub path: String,
    pub width: u32,
    pub height: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct HoverRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct CropRect {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

#[derive(Clone)]
struct CropCache {
    source_path: String,
    rect: CropRect,
    output_path: PathBuf,
}

static CAPTURE: OnceLock<Mutex<Option<CaptureInfo>>> = OnceLock::new();
static OVERLAY_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static HOVER_STOP: OnceLock<Mutex<Option<Arc<AtomicBool>>>> = OnceLock::new();
static COLOR_STOP: OnceLock<Mutex<Option<Arc<AtomicBool>>>> = OnceLock::new();
static CAPTURE_ORIGIN: OnceLock<Mutex<(i32, i32)>> = OnceLock::new();
static CROP_CACHE: OnceLock<Mutex<Option<CropCache>>> = OnceLock::new();

pub(super) fn capture_slot() -> &'static Mutex<Option<CaptureInfo>> {
    CAPTURE.get_or_init(|| Mutex::new(None))
}

pub(super) fn overlay_lock() -> &'static Mutex<()> {
    OVERLAY_LOCK.get_or_init(|| Mutex::new(()))
}

pub(super) fn hover_slot() -> &'static Mutex<Option<Arc<AtomicBool>>> {
    HOVER_STOP.get_or_init(|| Mutex::new(None))
}

pub(super) fn color_slot() -> &'static Mutex<Option<Arc<AtomicBool>>> {
    COLOR_STOP.get_or_init(|| Mutex::new(None))
}

pub(super) fn capture_origin() -> &'static Mutex<(i32, i32)> {
    CAPTURE_ORIGIN.get_or_init(|| Mutex::new((0, 0)))
}

fn crop_cache_slot() -> &'static Mutex<Option<CropCache>> {
    CROP_CACHE.get_or_init(|| Mutex::new(None))
}

/// 同一选区已生成过成品时复用该文件，避免确认/钉图/收藏各写一份
pub(super) fn cached_crop_path(source_path: &str, rect: &CropRect) -> Option<PathBuf> {
    let cache = crop_cache_slot().lock().unwrap();
    let entry = cache.as_ref()?;
    if entry.source_path == source_path && entry.rect == *rect && entry.output_path.is_file() {
        Some(entry.output_path.clone())
    } else {
        None
    }
}

pub(super) fn remember_crop_path(source_path: &str, rect: &CropRect, output_path: &Path) {
    *crop_cache_slot().lock().unwrap() = Some(CropCache {
        source_path: source_path.to_string(),
        rect: rect.clone(),
        output_path: output_path.to_path_buf(),
    });
}

pub(super) fn clear_crop_cache() {
    *crop_cache_slot().lock().unwrap() = None;
}

/// 清理框选阶段残留的全屏临时图；不触碰正式截图记录
pub(crate) fn cleanup_stale_temp_files(legacy_data_dir: &Path) {
    fn remove_full_bmps(dir: &Path) {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if name.starts_with("full-") && name.ends_with(".bmp") {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
    remove_full_bmps(&crate::common::storage::app_temp_dir().join("screenshots"));
    remove_full_bmps(&legacy_data_dir.join("screenshots"));
}

pub(super) fn stop_hover_tracker() {
    if let Some(stop) = hover_slot().lock().unwrap().take() {
        stop.store(true, Ordering::Relaxed);
    }
}

pub(super) fn stop_color_tracker() {
    if let Some(stop) = color_slot().lock().unwrap().take() {
        stop.store(true, Ordering::Relaxed);
    }
}

pub(super) fn timestamp() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0)
}
