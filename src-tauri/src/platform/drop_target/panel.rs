use std::mem::size_of;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use windows::core::IUnknown;
use windows::Win32::Foundation::{HWND, POINT};
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromPoint, ScreenToClient, MONITORINFO, MONITOR_DEFAULTTONEAREST,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED,
};
use windows::Win32::UI::Accessibility::{
    IUIAutomation, CUIAutomation, UIA_DataItemControlTypeId, UIA_ListItemControlTypeId,
    UIA_TreeItemControlTypeId,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
use windows::Win32::UI::WindowsAndMessaging::{
    GetAncestor, GetClassNameW, GetCursorPos, GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos,
    ShowWindow, WindowFromPoint, GA_ROOT, GWL_EXSTYLE, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE,
    SWP_NOSIZE, SWP_SHOWWINDOW, SW_HIDE, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
};

use crate::platform::{DragPanelItemRect, DragPanelRect};

use super::log::drag_log;

pub(crate) const PANEL_LABEL: &str = "drag-panel";
const PANEL_WIDTH: f64 = 372.0;
const PANEL_HEIGHT: f64 = 300.0;
const PANEL_MARGIN: f64 = 14.0;
/// 鼠标按在文件窗口上并拖动超过该距离后才显示面板，避免普通点击误触
const DRAG_THRESHOLD: i32 = 8;
const POLL_INTERVAL_MS: u64 = 40;
/// 设备网格底部触发自动滚动的感应区高度（逻辑像素）
const SCROLL_ZONE: f64 = 44.0;

#[derive(Clone)]
struct PanelLayout {
    list: Option<DragPanelRect>,
    items: Vec<DragPanelItemRect>,
    scale: f64,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PanelOverPayload {
    x: i32,
    y: i32,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PanelHoverPayload {
    peer_id: Option<String>,
}

static PANEL_LAYOUT: Mutex<Option<PanelLayout>> = Mutex::new(None);
static PANEL_HOVER: Mutex<Option<String>> = Mutex::new(None);
static PANEL_OPEN: AtomicBool = AtomicBool::new(false);
static PANEL_SCROLLING: AtomicBool = AtomicBool::new(false);
/// 鼠标进入底部滚动区前需先经过非滚动区，避免进入面板瞬间即误滚
static SCROLL_ARMED: AtomicBool = AtomicBool::new(false);
static PANEL_SHOWN: AtomicBool = AtomicBool::new(false);
static SHOW_GENERATION: AtomicU64 = AtomicU64::new(0);
static LAST_OVER_MS: AtomicU64 = AtomicU64::new(0);
static LAST_LAYOUT_LOG: Mutex<String> = Mutex::new(String::new());

/// 面板前端上报 tabbar、设备列表视口、设备项矩形与缩放系数
pub(crate) fn set_layout(
    tabbar: Option<DragPanelRect>,
    list: Option<DragPanelRect>,
    items: Vec<DragPanelItemRect>,
    scale: f64,
) {
    let rect_desc = |rect: &DragPanelRect| {
        format!(
            "[{:.0},{:.0},{:.0},{:.0}]",
            rect.left, rect.top, rect.right, rect.bottom
        )
    };
    let tabbar_desc = tabbar.as_ref().map(rect_desc).unwrap_or_else(|| "none".into());
    let list_desc = list.as_ref().map(rect_desc).unwrap_or_else(|| "none".into());
    let items_desc: Vec<String> = items
        .iter()
        .take(4)
        .map(|item| {
            format!(
                "{}:[{:.0},{:.0},{:.0},{:.0}]",
                item.id, item.left, item.top, item.right, item.bottom
            )
        })
        .collect();
    // 滚动时设备项矩形每帧都会变化，只在实际切换 tab / 展开状态 / 设备集合时记录布局日志
    let key = format!(
        "{tabbar_desc}|{list_desc}|{}|{}",
        items.len(),
        items.first().map(|item| item.id.as_str()).unwrap_or("")
    );
    let changed = {
        let mut last = LAST_LAYOUT_LOG.lock().unwrap();
        if *last == key {
            false
        } else {
            *last = key;
            true
        }
    };
    if changed {
        drag_log(&format!(
            "panel layout tabbar={tabbar_desc} list={list_desc} items={} scale={scale} first=[{}]",
            items.len(),
            items_desc.join(", ")
        ));
    }
    *PANEL_LAYOUT.lock().unwrap() = Some(PanelLayout {
        list,
        items,
        scale,
    });
}

pub(super) fn install(app: &AppHandle) {
    let _ = ensure_window(app);
    spawn_drag_watcher(app.clone());
}

fn ensure_window(app: &AppHandle) -> Option<WebviewWindow> {
    if let Some(window) = app.get_webview_window(PANEL_LABEL) {
        return Some(window);
    }
    let result = WebviewWindowBuilder::new(app, PANEL_LABEL, WebviewUrl::App("index.html".into()))
        .title("文龙文件传输")
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .visible(false)
        .focused(false)
        .transparent(true)
        .background_color(tauri::window::Color(0, 0, 0, 0))
        .no_redirection_bitmap(true)
        .inner_size(PANEL_WIDTH, PANEL_HEIGHT)
        .build();
    match result {
        Ok(window) => {
            apply_no_activate(&window);
            // 原生窗口保持隐藏，仅预热 WebView 首帧，拖拽时显示无需等待
            let _ = window.as_ref().show();
            drag_log("panel window created");
            Some(window)
        }
        Err(err) => {
            drag_log(&format!("panel window create FAILED: {err:?}"));
            None
        }
    }
}

fn apply_no_activate(window: &WebviewWindow) {
    let Ok(hwnd) = window.hwnd() else {
        return;
    };
    let style = WS_EX_NOACTIVATE.0 as isize | WS_EX_TOOLWINDOW.0 as isize;
    unsafe {
        let current = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, current | style);
    }
}

/// 轮询全局左键拖动：从资源管理器 / 桌面文件图标上开始拖动时才显示右下角面板，
/// 空白处拖动（框选）不显示
fn spawn_drag_watcher(app: AppHandle) {
    std::thread::spawn(move || {
        if unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_err() {
            drag_log("panel watcher CoInitializeEx FAILED");
        }
        let automation: Option<IUIAutomation> = unsafe {
            CoCreateInstance(&CUIAutomation, None::<&IUnknown>, CLSCTX_INPROC_SERVER).ok()
        };
        if automation.is_none() {
            drag_log("panel watcher UI Automation unavailable");
        }
        let mut was_pressed = false;
        let mut eligible = false;
        let mut shown = false;
        let mut start = POINT::default();
        loop {
            std::thread::sleep(Duration::from_millis(POLL_INTERVAL_MS));
            let pressed = unsafe {
                (GetAsyncKeyState(VK_LBUTTON.0 as i32) as u16) & 0x8000 != 0
            };
            if pressed && !was_pressed {
                eligible = false;
                shown = false;
                let mut point = POINT::default();
                if unsafe { GetCursorPos(&mut point) }.is_ok() {
                    start = point;
                    eligible = cursor_on_file_window(point)
                        && cursor_on_file_item(automation.as_ref(), point);
                }
            } else if pressed && eligible && !shown {
                let mut point = POINT::default();
                if unsafe { GetCursorPos(&mut point) }.is_ok() {
                    let moved = (point.x - start.x).abs() + (point.y - start.y).abs();
                    if moved >= DRAG_THRESHOLD {
                        shown = true;
                        let generation = SHOW_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
                        let app_for_main = app.clone();
                        let _ = app.run_on_main_thread(move || {
                            show_panel(&app_for_main, generation);
                        });
                    }
                }
            }
            if !pressed && was_pressed {
                eligible = false;
                if shown || PANEL_SHOWN.load(Ordering::SeqCst) {
                    shown = false;
                    let generation = SHOW_GENERATION.load(Ordering::SeqCst);
                    let app_for_hide = app.clone();
                    std::thread::spawn(move || {
                        // 等 OLE Drop 回调完成后再隐藏，避免快速松手时面板先消失
                        std::thread::sleep(Duration::from_millis(100));
                        if SHOW_GENERATION.load(Ordering::SeqCst) != generation {
                            return;
                        }
                        let app_for_main = app_for_hide.clone();
                        let _ = app_for_hide.run_on_main_thread(move || {
                            hide_panel(&app_for_main);
                        });
                    });
                }
            }
            was_pressed = pressed;
        }
    });
}

/// 光标所在窗口是否属于资源管理器 / 桌面文件区域
fn cursor_on_file_window(point: POINT) -> bool {
    let hwnd = unsafe { WindowFromPoint(point) };
    if hwnd.0.is_null() {
        return false;
    }
    let class = window_class(hwnd);
    if matches!(
        class.as_str(),
        "SysListView32" | "DirectUIHWND" | "SHELLDLL_DefView" | "Progman" | "WorkerW"
    ) {
        return true;
    }
    let root = unsafe { GetAncestor(hwnd, GA_ROOT) };
    if root.0.is_null() {
        return false;
    }
    matches!(
        window_class(root).as_str(),
        "CabinetWClass" | "ExploreWClass" | "Progman" | "WorkerW"
    )
}

/// 光标下方是否是可拖拽的文件项（图标 / 文件名）；空白区域返回 false。
/// 只通过跨进程 UIA 查询，不能向其他进程窗口发送带本地指针的 LVM_* 消息。
fn cursor_on_file_item(automation: Option<&IUIAutomation>, point: POINT) -> bool {
    let Some(automation) = automation else {
        return false;
    };
    let Ok(element) = (unsafe { automation.ElementFromPoint(point) }) else {
        return false;
    };
    let Ok(walker) = (unsafe { automation.ControlViewWalker() }) else {
        return false;
    };
    let mut current = Some(element);
    for _ in 0..6 {
        let Some(element) = current else {
            break;
        };
        let Ok(control_type) = (unsafe { element.CurrentControlType() }) else {
            break;
        };
        if is_file_item_control(control_type.0) {
            return true;
        }
        current = unsafe { walker.GetParentElement(&element) }.ok();
    }
    false
}

fn is_file_item_control(control_type: i32) -> bool {
    control_type == UIA_ListItemControlTypeId.0
        || control_type == UIA_DataItemControlTypeId.0
        || control_type == UIA_TreeItemControlTypeId.0
}

fn window_class(hwnd: HWND) -> String {
    let mut buffer = [0u16; 128];
    let length = unsafe { GetClassNameW(hwnd, &mut buffer) } as usize;
    String::from_utf16_lossy(&buffer[..length.min(buffer.len())])
}

fn panel_hwnd(app: &AppHandle) -> Option<HWND> {
    app.get_webview_window(PANEL_LABEL)?.hwnd().ok()
}

/// 把拖拽屏幕坐标转换为面板客户区坐标（物理像素）
fn client_point(app: &AppHandle, screen_x: i32, screen_y: i32) -> Option<POINT> {
    let hwnd = panel_hwnd(app)?;
    let mut point = POINT {
        x: screen_x,
        y: screen_y,
    };
    unsafe {
        let _ = ScreenToClient(hwnd, &mut point);
    }
    Some(point)
}

fn in_rect(point: POINT, rect: &DragPanelRect) -> bool {
    let x = point.x as f64;
    let y = point.y as f64;
    x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
}

fn in_item(point: POINT, item: &DragPanelItemRect) -> bool {
    let x = point.x as f64;
    let y = point.y as f64;
    x >= item.left && x <= item.right && y >= item.top && y <= item.bottom
}

fn set_hover(app: &AppHandle, peer_id: Option<String>) {
    let mut hover = PANEL_HOVER.lock().unwrap();
    if *hover == peer_id {
        return;
    }
    *hover = peer_id.clone();
    drop(hover);
    drag_log(&format!(
        "panel hover peer={}",
        peer_id.as_deref().unwrap_or("-")
    ));
    let _ = app.emit("drag-panel-hover", PanelHoverPayload { peer_id });
}

fn set_scrolling(app: &AppHandle, scrolling: bool) {
    if PANEL_SCROLLING.swap(scrolling, Ordering::SeqCst) != scrolling {
        drag_log(&format!("panel scroll={scrolling}"));
        let _ = app.emit("drag-panel-scroll", scrolling);
    }
}

fn reset_interaction(app: &AppHandle) {
    SCROLL_ARMED.store(false, Ordering::SeqCst);
    set_hover(app, None);
    set_scrolling(app, false);
}

pub(super) fn handle_drag_enter(app: &AppHandle) {
    LAST_OVER_MS.store(0, Ordering::Relaxed);
    reset_interaction(app);
}

pub(super) fn handle_drag_over(app: &AppHandle, screen_x: i32, screen_y: i32) {
    let Some(point) = client_point(app, screen_x, screen_y) else {
        return;
    };
    let now = crate::common::util::now_ms().max(0) as u64;
    if now.saturating_sub(LAST_OVER_MS.load(Ordering::Relaxed)) >= 40 {
        LAST_OVER_MS.store(now, Ordering::Relaxed);
        let _ = app.emit(
            "drag-panel-over",
            PanelOverPayload {
                x: point.x,
                y: point.y,
            },
        );
    }
    let layout = PANEL_LAYOUT.lock().unwrap().clone();
    let mut hover = None;
    let mut scrolling = false;
    if let Some(layout) = layout.as_ref() {
        if let Some(list) = layout.list.as_ref() {
            if in_rect(point, list) {
                for item in &layout.items {
                    if in_item(point, item) {
                        hover = Some(item.id.clone());
                        break;
                    }
                }
                let zone = SCROLL_ZONE * layout.scale.max(1.0);
                let in_scroll_zone = (point.y as f64) >= list.bottom - zone;
                if !in_scroll_zone {
                    SCROLL_ARMED.store(true, Ordering::SeqCst);
                } else if SCROLL_ARMED.load(Ordering::SeqCst) {
                    scrolling = true;
                }
            } else {
                SCROLL_ARMED.store(true, Ordering::SeqCst);
            }
        }
    }
    set_hover(app, hover);
    set_scrolling(app, scrolling);
}

pub(super) fn handle_drag_leave(app: &AppHandle) {
    LAST_OVER_MS.store(0, Ordering::Relaxed);
    reset_interaction(app);
}

/// 放置瞬间按最新设备矩形命中目标设备；未命中设备时回退到当前会话
pub(super) fn drop_target_peer(app: &AppHandle, screen_x: i32, screen_y: i32) -> Option<String> {
    if !PANEL_OPEN.load(Ordering::SeqCst) {
        return None;
    }
    let point = client_point(app, screen_x, screen_y)?;
    let layout = PANEL_LAYOUT.lock().unwrap();
    let layout = layout.as_ref()?;
    let list = layout.list.as_ref()?;
    if !in_rect(point, list) {
        return None;
    }
    layout.items.iter().find_map(|item| {
        if in_item(point, item) {
            Some(item.id.clone())
        } else {
            None
        }
    })
}

fn show_panel(app: &AppHandle, generation: u64) {
    if SHOW_GENERATION.load(Ordering::SeqCst) != generation {
        return;
    }
    if !app
        .state::<std::sync::Arc<crate::core::state::AppState>>()
        .drag_panel_enabled
        .load(Ordering::SeqCst)
    {
        hide_panel(app);
        return;
    }
    let Some(window) = ensure_window(app) else {
        return;
    };
    let _ = super::runtime::ensure_registered(app);
    position_bottom_right(&window);
    apply_no_activate(&window);
    if let Ok(hwnd) = window.hwnd() {
        let _ = unsafe {
            SetWindowPos(
                hwnd,
                Some(HWND_TOPMOST),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
            )
        };
    }
    reset_interaction(app);
    PANEL_SHOWN.store(true, Ordering::SeqCst);
    PANEL_OPEN.store(true, Ordering::SeqCst);
    drag_log("panel shown");
    let _ = app.emit("drag-panel-show", generation);
}

pub(crate) fn hide_panel(app: &AppHandle) {
    let was_shown = PANEL_SHOWN.swap(false, Ordering::SeqCst);
    PANEL_OPEN.store(false, Ordering::SeqCst);
    reset_interaction(app);
    if let Some(window) = app.get_webview_window(PANEL_LABEL) {
        if let Ok(hwnd) = window.hwnd() {
            let _ = unsafe { ShowWindow(hwnd, SW_HIDE) };
        }
    }
    if was_shown {
        drag_log("panel hidden");
    }
}

fn position_bottom_right(window: &WebviewWindow) {
    let mut cursor = POINT::default();
    if unsafe { GetCursorPos(&mut cursor) }.is_err() {
        return;
    }
    let monitor = unsafe { MonitorFromPoint(cursor, MONITOR_DEFAULTTONEAREST) };
    let mut info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if !unsafe { GetMonitorInfoW(monitor, &mut info) }.as_bool() {
        return;
    }
    let scale = window.scale_factor().unwrap_or(1.0);
    let size = window.outer_size().unwrap_or_else(|_| {
        PhysicalSize::new(
            (PANEL_WIDTH * scale).round() as u32,
            (PANEL_HEIGHT * scale).round() as u32,
        )
    });
    let margin = (PANEL_MARGIN * scale).round() as i32;
    let x = (info.rcWork.right - size.width as i32 - margin).max(info.rcWork.left);
    let y = (info.rcWork.bottom - size.height as i32 - margin).max(info.rcWork.top);
    let _ = window.set_position(PhysicalPosition::new(x, y));
}
