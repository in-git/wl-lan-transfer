use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

static FLASH_TOKEN: AtomicU64 = AtomicU64::new(0);
static FLASHING: AtomicBool = AtomicBool::new(false);
static STOP_FLASH: AtomicBool = AtomicBool::new(false);

fn blank_icon() -> Image<'static> {
    Image::new_owned(vec![0u8; 32 * 32 * 4], 32, 32)
}

fn set_flash_icon(app: &AppHandle, blank: bool) {
    if let Some(tray) = app.tray_by_id("main-tray") {
        if blank {
            let _ = tray.set_icon(Some(blank_icon()));
        } else if let Some(icon) = app.default_window_icon().cloned() {
            let _ = tray.set_icon(Some(icon));
        }
    }
    if let Some(window) = app.get_webview_window("main") {
        if blank {
            let _ = window.set_icon(blank_icon());
        } else if let Some(icon) = app.default_window_icon().cloned() {
            let _ = window.set_icon(icon);
        }
    }
}

pub fn setup(app: &AppHandle) {
    let show = MenuItem::with_id(app, "tray-show", "显示窗口", true, None::<&str>);
    let quit = MenuItem::with_id(app, "tray-quit", "退出程序", true, None::<&str>);
    let (Ok(show), Ok(quit)) = (show, quit) else {
        return;
    };
    let Ok(menu) = Menu::with_items(app, &[&show, &quit]) else {
        return;
    };

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .tooltip("文龙局域网传输")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_window(tray.app_handle());
            }
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray-show" => show_window(app),
            "tray-quit" => app.exit(0),
            _ => {}
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }
    let _ = builder.build(app);
}

/// 收到新消息时闪烁托盘图标与窗口/任务栏图标，用户查看窗口后自动停止
pub fn flash(app: &AppHandle) {
    STOP_FLASH.store(false, Ordering::SeqCst);
    let token = FLASH_TOKEN.fetch_add(1, Ordering::SeqCst) + 1;
    if FLASHING.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let mut last_token = token;
        let mut deadline = std::time::Instant::now() + std::time::Duration::from_secs(8);
        let mut blank = false;
        loop {
            let current = FLASH_TOKEN.load(Ordering::SeqCst);
            if current != last_token {
                last_token = current;
                deadline = std::time::Instant::now() + std::time::Duration::from_secs(8);
            }
            if STOP_FLASH.load(Ordering::SeqCst) || std::time::Instant::now() >= deadline {
                break;
            }
            if let Some(window) = app.get_webview_window("main") {
                if window.is_focused().unwrap_or(false) {
                    break;
                }
            }
            set_flash_icon(&app, blank);
            blank = !blank;
            std::thread::sleep(std::time::Duration::from_millis(450));
        }
        set_flash_icon(&app, false);
        FLASHING.store(false, Ordering::SeqCst);
    });
}

/// 窗口被用户主动显示时立即停止闪烁
fn stop_flash(app: &AppHandle) {
    STOP_FLASH.store(true, Ordering::SeqCst);
    set_flash_icon(app, false);
}

pub fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        let _ = window.request_user_attention(None);
    }
    stop_flash(app);
}

pub fn toggle_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        if window.is_visible().unwrap_or(false) {
            let _ = window.hide();
        } else {
            show_window(app);
        }
    }
}
