use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tauri::{AppHandle, Emitter, Manager};

use super::state::{capture_origin, hover_slot, stop_hover_tracker, HoverRect};

/// 轮询鼠标下的窗口并推送给浮层，用于高亮吸附
#[cfg(target_os = "windows")]
pub(super) fn start_hover_tracker(app: &AppHandle) {
    stop_hover_tracker();
    let stop = Arc::new(AtomicBool::new(false));
    *hover_slot().lock().unwrap() = Some(stop.clone());
    let origin = *capture_origin().lock().unwrap();
    let overlay = app
        .get_webview_window("screenshot")
        .and_then(|window| window.hwnd().ok())
        .map(|hwnd| hwnd.0 as isize)
        .unwrap_or(0);
    let app = app.clone();
    std::thread::spawn(move || {
        // 截图刚完成时不要立即锁定光标下的窗口；先记住初始位置，
        // 等用户真正移动鼠标后再开始检测与推送 hover 高亮。
        let start_pos = cursor_pos();
        let mut armed = start_pos.is_none();
        let mut tick = 0u32;
        let mut last: Option<HoverRect> = None;
        while !stop.load(Ordering::Relaxed) {
            if !armed {
                if cursor_pos() == start_pos {
                    std::thread::sleep(std::time::Duration::from_millis(45));
                    continue;
                }
                armed = true;
            }
            let current = window_under_cursor(overlay).map(|(x, y, width, height)| HoverRect {
                x: x - origin.0,
                y: y - origin.1,
                width,
                height,
            });
            tick += 1;
            if current != last {
                last = current.clone();
                let _ = app.emit_to("screenshot", "screenshot-hover", current);
            } else if tick % 12 == 0 {
                // 心跳重发，避免刷新事件晚到导致当前高亮丢失
                let _ = app.emit_to("screenshot", "screenshot-hover", current);
            }
            std::thread::sleep(std::time::Duration::from_millis(45));
        }
    });
}

/// 读取当前光标物理坐标，用于判断鼠标是否已移动
#[cfg(target_os = "windows")]
fn cursor_pos() -> Option<(i32, i32)> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;
    let mut point = POINT::default();
    if unsafe { GetCursorPos(&mut point) }.is_err() {
        return None;
    }
    Some((point.x, point.y))
}

#[cfg(not(target_os = "windows"))]
pub(super) fn start_hover_tracker(_app: &AppHandle) {}

/// 获取鼠标下最上层的应用窗口（排除截图浮层、桌面与任务栏）
#[cfg(target_os = "windows")]
fn window_under_cursor(overlay: isize) -> Option<(i32, i32, i32, i32)> {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM, POINT, RECT};
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetCursorPos, GetWindowRect, IsIconic, IsWindowVisible,
    };

    struct Ctx {
        point: POINT,
        overlay: isize,
        result: Option<(i32, i32, i32, i32)>,
    }

    unsafe extern "system" fn callback(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut Ctx);
        if hwnd.0 as isize == ctx.overlay
            || !IsWindowVisible(hwnd).as_bool()
            || IsIconic(hwnd).as_bool()
        {
            return BOOL(1);
        }
        let mut class = [0u16; 128];
        let len = GetClassNameW(hwnd, &mut class);
        let name = String::from_utf16_lossy(&class[..len.max(0) as usize]);
        if matches!(
            name.as_str(),
            "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd"
        ) {
            return BOOL(1);
        }
        let mut rect = RECT::default();
        let bounds = DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            &mut rect as *mut _ as *mut _,
            std::mem::size_of::<RECT>() as u32,
        )
        .is_ok()
            || GetWindowRect(hwnd, &mut rect).is_ok();
        if !bounds || rect.right <= rect.left || rect.bottom <= rect.top {
            return BOOL(1);
        }
        if ctx.point.x < rect.left
            || ctx.point.x >= rect.right
            || ctx.point.y < rect.top
            || ctx.point.y >= rect.bottom
        {
            return BOOL(1);
        }
        ctx.result = Some((rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top));
        BOOL(0)
    }

    let mut point = POINT::default();
    if unsafe { GetCursorPos(&mut point) }.is_err() {
        return None;
    }
    let mut ctx = Ctx {
        point,
        overlay,
        result: None,
    };
    unsafe {
        let _ = EnumWindows(Some(callback), LPARAM(&mut ctx as *mut _ as isize));
    }
    ctx.result
}
