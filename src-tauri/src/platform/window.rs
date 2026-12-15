use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{AppHandle, Manager, Window};

/// 打开外部程序前临时摘除的置顶标记，主窗口重新获得焦点后恢复
static TOPMOST_PARKED: AtomicBool = AtomicBool::new(false);

/// 主窗口是否可见：隐藏到托盘期间跳过高频进度事件，避免 WebView 积压后再一次性处理
static MAIN_VISIBLE: AtomicBool = AtomicBool::new(true);

pub fn main_visible() -> bool {
    MAIN_VISIBLE.load(Ordering::Relaxed)
}

pub fn set_main_visible(visible: bool) {
    MAIN_VISIBLE.store(visible, Ordering::Relaxed);
}

/// 打开外部程序期间临时取消主窗口置顶：
/// 否则置顶的本应用窗口会盖住图片查看器等外部窗口。
pub fn open_external(app: &AppHandle, open: impl FnOnce()) {
    if let Some(main) = app.get_webview_window("main") {
        if main.is_always_on_top().unwrap_or(false) && main.set_always_on_top(false).is_ok() {
            TOPMOST_PARKED.store(true, Ordering::SeqCst);
        }
    }
    open();
}

/// 主窗口回到前台时恢复因打开外部程序临时取消的置顶
pub fn restore_parked_topmost(window: &Window) {
    if TOPMOST_PARKED.swap(false, Ordering::SeqCst) {
        let _ = window.set_always_on_top(true);
    }
}
