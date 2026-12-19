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

#[derive(Deserialize)]
pub struct CropRect {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

static CAPTURE: OnceLock<Mutex<Option<CaptureInfo>>> = OnceLock::new();
static OVERLAY_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static HOVER_STOP: OnceLock<Mutex<Option<Arc<AtomicBool>>>> = OnceLock::new();
static COLOR_STOP: OnceLock<Mutex<Option<Arc<AtomicBool>>>> = OnceLock::new();
static CAPTURE_ORIGIN: OnceLock<Mutex<(i32, i32)>> = OnceLock::new();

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
