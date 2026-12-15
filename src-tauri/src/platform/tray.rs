use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

static FLASH_TOKEN: AtomicU64 = AtomicU64::new(0);
static FLASHING: AtomicBool = AtomicBool::new(false);
static STOP_FLASH: AtomicBool = AtomicBool::new(false);

/// 上一次处理托盘点击的时间，用于合并按下/抬起、双击产生的多条消息。
static LAST_CLICK_MS: AtomicU64 = AtomicU64::new(0);
const CLICK_DEBOUNCE_MS: u64 = 400;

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

fn build_menu(app: &AppHandle) -> Option<Menu<tauri::Wry>> {
    let show = MenuItem::with_id(
        app,
        "tray-show",
        crate::common::i18n::tr("tray.show"),
        true,
        None::<&str>,
    )
    .ok()?;
    let quit = MenuItem::with_id(
        app,
        "tray-quit",
        crate::common::i18n::tr("tray.quit"),
        true,
        None::<&str>,
    )
    .ok()?;
    Menu::with_items(app, &[&show, &quit]).ok()
}

/// 语言切换后重建托盘菜单与提示
pub fn refresh(app: &AppHandle) {
    let Some(menu) = build_menu(app) else {
        return;
    };
    if let Some(tray) = app.tray_by_id("main-tray") {
        let _ = tray.set_menu(Some(menu));
        let _ = tray.set_tooltip(Some(crate::common::i18n::tr("app.name")));
    }
}

pub fn setup(app: &AppHandle) {
    let Some(menu) = build_menu(app) else {
        return;
    };

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .tooltip(crate::common::i18n::tr("app.name"))
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            // Windows 的 `^` 溢出弹层是一个独立窗口，点击图标后弹层关闭时可能只送达
            // 按下消息而丢失抬起消息，因此按下/抬起都要接；再用时间去抖把一次点击
            // 产生的多条消息（含双击）合并成一次动作。
            match event {
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    ..
                }
                | TrayIconEvent::DoubleClick {
                    button: MouseButton::Left,
                    ..
                } => handle_tray_click(tray.app_handle()),
                _ => {}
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

fn handle_tray_click(app: &AppHandle) {
    let now = crate::common::util::now_ms().max(0) as u64;
    let last = LAST_CLICK_MS.load(Ordering::SeqCst);
    if now.saturating_sub(last) < CLICK_DEBOUNCE_MS {
        return;
    }
    LAST_CLICK_MS.store(now, Ordering::SeqCst);
    toggle_window(app);
}

pub fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        // 先恢复最小化再显示：最小化状态下直接 show() 只会显示成最小化，窗口仍看不见。
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        let _ = window.request_user_attention(None);
        crate::platform::window::set_main_visible(true);
    }
    stop_flash(app);
}

pub fn toggle_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        // 最小化时 is_visible() 仍返回 true，不能用它判断用户是否真的看得到窗口，
        // 否则点托盘会执行 hide()，表现为"点了没反应"。只有可见、未最小化且已
        // 聚焦时才隐藏，其余情况一律恢复显示。
        let visible = window.is_visible().unwrap_or(false);
        let minimized = window.is_minimized().unwrap_or(false);
        let focused = window.is_focused().unwrap_or(false);
        if visible && !minimized && focused {
            let _ = window.hide();
            crate::platform::window::set_main_visible(false);
            return;
        }
    }
    show_window(app);
}
