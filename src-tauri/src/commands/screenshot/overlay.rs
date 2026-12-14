use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use super::state::{capture_slot, overlay_lock, stop_hover_tracker};

/// 复用常驻的框选窗口，首次创建或后续直接返回
pub(crate) fn ensure_overlay(app: &AppHandle) -> Result<WebviewWindow, String> {
    let _guard = overlay_lock().lock().unwrap();
    if let Some(window) = app.get_webview_window("screenshot") {
        disable_transitions(&window);
        return Ok(window);
    }
    let window = WebviewWindowBuilder::new(app, "screenshot", WebviewUrl::App("index.html".into()))
        .title("截图")
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .visible(false)
        .focused(false)
        // 透明背景：显示瞬间先露出真实桌面（与截图画面一致），
        // 截图位图与压暗层在前端淡入，避免首帧黑屏闪烁
        .transparent(true)
        .background_color(tauri::window::Color(0, 0, 0, 0))
        .build()
        .map_err(|err| crate::t!("backend.screenshot.windowFailed", err = err))?;
    disable_transitions(&window);
    Ok(window)
}

/// 关闭窗口的 DWM 过渡，避免浮层隐藏时出现系统缩放/淡出动效
#[cfg(target_os = "windows")]
pub(crate) fn disable_transitions(window: &WebviewWindow) {
    use windows::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_TRANSITIONS_FORCEDISABLED,
    };

    let Ok(hwnd) = window.hwnd() else {
        return;
    };
    let disabled: i32 = 1;
    unsafe {
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_TRANSITIONS_FORCEDISABLED,
            &disabled as *const _ as *const core::ffi::c_void,
            std::mem::size_of::<i32>() as u32,
        );
    }
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn disable_transitions(_window: &WebviewWindow) {}


pub(super) fn hide_overlay(app: &AppHandle) {
    stop_hover_tracker();
    if let Some(window) = app.get_webview_window("screenshot") {
        let _ = window.hide();
    }
}

/// 框选窗口被系统关闭（如 Alt+F4）时清理临时截图并恢复主窗口
pub(crate) fn handle_overlay_closed(app: &AppHandle) {
    stop_hover_tracker();
    if let Some(info) = capture_slot().lock().unwrap().take() {
        let _ = std::fs::remove_file(std::path::PathBuf::from(info.path));
    }
    restore_main_focus(app);
}

pub(super) fn restore_main_focus(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.set_focus();
    }
}
