use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Position, Size, State,
    WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

use crate::core::state::AppState;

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
static CAPTURE_ORIGIN: OnceLock<Mutex<(i32, i32)>> = OnceLock::new();

fn capture_slot() -> &'static Mutex<Option<CaptureInfo>> {
    CAPTURE.get_or_init(|| Mutex::new(None))
}

fn overlay_lock() -> &'static Mutex<()> {
    OVERLAY_LOCK.get_or_init(|| Mutex::new(()))
}

fn hover_slot() -> &'static Mutex<Option<Arc<AtomicBool>>> {
    HOVER_STOP.get_or_init(|| Mutex::new(None))
}

fn capture_origin() -> &'static Mutex<(i32, i32)> {
    CAPTURE_ORIGIN.get_or_init(|| Mutex::new((0, 0)))
}

fn stop_hover_tracker() {
    if let Some(stop) = hover_slot().lock().unwrap().take() {
        stop.store(true, Ordering::Relaxed);
    }
}

/// 复用常驻的框选窗口，首次创建或后续直接返回
pub(crate) fn ensure_overlay(app: &AppHandle) -> Result<WebviewWindow, String> {
    let _guard = overlay_lock().lock().unwrap();
    if let Some(window) = app.get_webview_window("screenshot") {
        return Ok(window);
    }
    WebviewWindowBuilder::new(app, "screenshot", WebviewUrl::App("index.html".into()))
        .title("截图")
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .visible(false)
        .focused(false)
        .background_color(tauri::window::Color(0, 0, 0, 255))
        .build()
        .map_err(|err| crate::t!("backend.screenshot.windowFailed", err = err))
}

/// 截取整个虚拟桌面（含多显示器），并打开全屏框选窗口
/// 点击截图按钮或按下快捷键后启动截图
#[tauri::command]
pub async fn start_screenshot(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<CaptureInfo, String> {
    begin_capture(app, state.data_dir.clone()).await
}

/// 启动截图核心逻辑：截屏、复用浮层并展示
pub async fn begin_capture(app: AppHandle, data_dir: PathBuf) -> Result<CaptureInfo, String> {
    if let Some(old) = capture_slot().lock().unwrap().take() {
        let _ = std::fs::remove_file(old.path);
    }
    stop_hover_tracker();

    // 截屏与窗口创建并行，临时图用 BMP 避免 PNG 编码耗时
    let capture = tauri::async_runtime::spawn_blocking(move || {
        let (image, x, y) = capture_virtual_screen()?;
        let dir = data_dir.join("screenshots");
        std::fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
        let full_path = dir.join(format!("full-{}.bmp", timestamp()));
        image
            .save(&full_path)
            .map_err(|err| crate::t!("backend.screenshot.saveFailed", err = err))?;
        Ok::<_, String>((
            CaptureInfo {
                path: full_path.to_string_lossy().to_string(),
                width: image.width(),
                height: image.height(),
            },
            x,
            y,
        ))
    });

    let overlay = match ensure_overlay(&app) {
        Ok(window) => window,
        Err(err) => {
            if let Ok(Ok((info, _, _))) = capture.await {
                let _ = std::fs::remove_file(&info.path);
            }
            return Err(err);
        }
    };

    let (info, x, y) = capture.await.map_err(|err| err.to_string())??;
    if let Some(old) = capture_slot().lock().unwrap().replace(info.clone()) {
        let _ = std::fs::remove_file(old.path);
    }
    *capture_origin().lock().unwrap() = (x, y);

    overlay
        .set_position(Position::Physical(PhysicalPosition::new(x, y)))
        .map_err(|err| err.to_string())?;
    overlay
        .set_size(Size::Physical(PhysicalSize::new(info.width, info.height)))
        .map_err(|err| err.to_string())?;
    let _ = app.emit_to("screenshot", "screenshot-refresh", info.clone());
    overlay.show().map_err(|err| err.to_string())?;
    overlay.set_focus().map_err(|err| err.to_string())?;
    // 窗口显示后再推送一次，确保隐藏期间丢失的事件被补发
    let _ = app.emit_to("screenshot", "screenshot-refresh", info.clone());
    start_hover_tracker(&app);

    Ok(info)
}

/// 轮询鼠标下的窗口并推送给浮层，用于高亮吸附
#[cfg(target_os = "windows")]
fn start_hover_tracker(app: &AppHandle) {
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
        let mut tick = 0u32;
        let mut last: Option<HoverRect> = None;
        while !stop.load(Ordering::Relaxed) {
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

#[cfg(not(target_os = "windows"))]
fn start_hover_tracker(_app: &AppHandle) {}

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

/// 快捷键修饰键位
const HK_ALT: u32 = 0x0001;
const HK_CTRL: u32 = 0x0002;
const HK_SHIFT: u32 = 0x0004;
const HK_WIN: u32 = 0x0008;

const HK_RELOAD_MSG: u32 = 0x8001;

pub const DEFAULT_HOTKEY: &str = "F3";
/// 最多支持三键组合
const MAX_HOTKEY_KEYS: usize = 3;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct HotkeySpec {
    pub mods: u32,
    pub vk: u32,
}

struct HotkeyChange {
    spec: HotkeySpec,
    enabled: bool,
    reply: std::sync::mpsc::Sender<Result<(), String>>,
}

static HOTKEY_TID: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
static HOTKEY_CHANGE: OnceLock<Mutex<Option<HotkeyChange>>> = OnceLock::new();

fn hotkey_change() -> &'static Mutex<Option<HotkeyChange>> {
    HOTKEY_CHANGE.get_or_init(|| Mutex::new(None))
}

fn key_code(token: &str) -> Option<u32> {
    let upper = token.trim().to_ascii_uppercase();
    if upper.len() == 1 {
        let ch = upper.as_bytes()[0];
        if ch.is_ascii_uppercase() || ch.is_ascii_digit() {
            return Some(ch as u32);
        }
    }
    if let Some(num) = upper.strip_prefix('F') {
        if let Ok(n) = num.parse::<u32>() {
            if (1..=24).contains(&n) {
                return Some(0x70 + n - 1);
            }
        }
    }
    let code = match upper.as_str() {
        "SPACE" => 0x20,
        "TAB" => 0x09,
        "ENTER" | "RETURN" => 0x0D,
        "PRINTSCREEN" | "PRTSC" | "SNAPSHOT" => 0x2C,
        "INSERT" => 0x2D,
        "DELETE" | "DEL" => 0x2E,
        "HOME" => 0x24,
        "END" => 0x23,
        "PAGEUP" | "PGUP" => 0x21,
        "PAGEDOWN" | "PGDN" => 0x22,
        "UP" => 0x26,
        "DOWN" => 0x28,
        "LEFT" => 0x25,
        "RIGHT" => 0x27,
        "BACKQUOTE" | "`" => 0xC0,
        "MINUS" | "-" => 0xBD,
        "EQUAL" | "=" => 0xBB,
        "BRACKETLEFT" | "[" => 0xDB,
        "BRACKETRIGHT" | "]" => 0xDD,
        "BACKSLASH" | "\\" => 0xDC,
        "SEMICOLON" | ";" => 0xBA,
        "QUOTE" | "'" => 0xDE,
        "COMMA" | "," => 0xBC,
        "PERIOD" | "." => 0xBE,
        "SLASH" | "/" => 0xBF,
        _ => return None,
    };
    Some(code)
}

fn key_name(vk: u32) -> String {
    if (0x41..=0x5A).contains(&vk) || (0x30..=0x39).contains(&vk) {
        return char::from_u32(vk).unwrap_or('?').to_string();
    }
    if (0x70..=0x87).contains(&vk) {
        return format!("F{}", vk - 0x70 + 1);
    }
    let name = match vk {
        0x20 => "Space",
        0x09 => "Tab",
        0x0D => "Enter",
        0x2C => "PrintScreen",
        0x2D => "Insert",
        0x2E => "Delete",
        0x24 => "Home",
        0x23 => "End",
        0x21 => "PageUp",
        0x22 => "PageDown",
        0x26 => "Up",
        0x28 => "Down",
        0x25 => "Left",
        0x27 => "Right",
        0xC0 => "`",
        0xBD => "-",
        0xBB => "=",
        0xDB => "[",
        0xDD => "]",
        0xDC => "\\",
        0xBA => ";",
        0xDE => "'",
        0xBC => ",",
        0xBE => ".",
        0xBF => "/",
        _ => "?",
    };
    name.to_string()
}

fn parse_hotkey(input: &str) -> Result<HotkeySpec, String> {
    let mut mods = 0u32;
    let mut vk: Option<u32> = None;
    let mut count = 0usize;
    for raw in input.split('+') {
        let token = raw.trim();
        if token.is_empty() {
            continue;
        }
        count += 1;
        if count > MAX_HOTKEY_KEYS {
            return Err(crate::t!("backend.hotkey.tooManyKeys"));
        }
        match token.to_ascii_lowercase().as_str() {
            "ctrl" | "control" => mods |= HK_CTRL,
            "alt" => mods |= HK_ALT,
            "shift" => mods |= HK_SHIFT,
            "win" | "meta" | "super" | "cmd" | "command" => mods |= HK_WIN,
            _ => {
                if vk.is_some() {
                    return Err(crate::t!("backend.hotkey.invalid"));
                }
                vk = Some(key_code(token).ok_or_else(|| crate::t!("backend.hotkey.invalid"))?);
            }
        }
    }
    let vk = vk.ok_or_else(|| crate::t!("backend.hotkey.invalid"))?;
    Ok(HotkeySpec { mods, vk })
}

fn format_hotkey(spec: HotkeySpec) -> String {
    let mut parts: Vec<String> = Vec::new();
    if spec.mods & HK_CTRL != 0 {
        parts.push("Ctrl".to_string());
    }
    if spec.mods & HK_ALT != 0 {
        parts.push("Alt".to_string());
    }
    if spec.mods & HK_SHIFT != 0 {
        parts.push("Shift".to_string());
    }
    if spec.mods & HK_WIN != 0 {
        parts.push("Win".to_string());
    }
    parts.push(key_name(spec.vk));
    parts.join("+")
}

/// 解析并规范化快捷键文本
pub fn normalize_hotkey(input: &str) -> Result<String, String> {
    parse_hotkey(input).map(format_hotkey)
}

/// 把快捷键与启用状态提交给热键线程重新注册
#[cfg(target_os = "windows")]
pub fn apply_hotkey(spec: HotkeySpec, enabled: bool) -> Result<(), String> {
    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::PostThreadMessageW;

    let tid = HOTKEY_TID.load(Ordering::SeqCst);
    if tid == 0 {
        return Err(crate::t!("backend.hotkey.notReady"));
    }
    let (reply, wait) = std::sync::mpsc::channel();
    *hotkey_change().lock().unwrap() = Some(HotkeyChange {
        spec,
        enabled,
        reply,
    });
    if unsafe { PostThreadMessageW(tid, HK_RELOAD_MSG, WPARAM(0), LPARAM(0)) }.is_err() {
        hotkey_change().lock().unwrap().take();
        return Err(crate::t!("backend.hotkey.notReady"));
    }
    match wait.recv_timeout(std::time::Duration::from_secs(2)) {
        Ok(result) => result,
        Err(_) => {
            hotkey_change().lock().unwrap().take();
            Err(crate::t!("backend.hotkey.notReady"))
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn apply_hotkey(_spec: HotkeySpec, _enabled: bool) -> Result<(), String> {
    Ok(())
}

/// 注册全局截图快捷键，并在设置变更时动态换绑或启停
#[cfg(target_os = "windows")]
pub fn spawn_screenshot_hotkey(
    app: AppHandle,
    data_dir: PathBuf,
    initial: String,
    enabled: bool,
) {
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        RegisterHotKey, UnregisterHotKey, HOT_KEY_MODIFIERS, MOD_NOREPEAT,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetMessageW, PeekMessageW, MSG, PM_NOREMOVE, WM_HOTKEY,
    };

    let initial = parse_hotkey(&initial)
        .or_else(|_| parse_hotkey(DEFAULT_HOTKEY))
        .unwrap_or(HotkeySpec { mods: 0, vk: 0x72 });

    std::thread::spawn(move || unsafe {
        const HOTKEY_ID: i32 = 0x4C33;
        let mut current = initial;
        // 先创建消息队列，避免命令线程 PostThreadMessage 因线程尚未就绪而失败
        let mut message = MSG::default();
        let _ = PeekMessageW(&mut message, None, 0, 0, PM_NOREMOVE);
        HOTKEY_TID.store(GetCurrentThreadId(), Ordering::SeqCst);

        let mut registered = enabled
            && RegisterHotKey(
                None,
                HOTKEY_ID,
                HOT_KEY_MODIFIERS(current.mods | MOD_NOREPEAT.0),
                current.vk,
            )
            .is_ok();

        while GetMessageW(&mut message, None, 0, 0).as_bool() {
            if message.message == WM_HOTKEY {
                if let Some(window) = app.get_webview_window("screenshot") {
                    if window.is_visible().unwrap_or(false) {
                        continue;
                    }
                }
                let app = app.clone();
                let dir = data_dir.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = begin_capture(app, dir).await;
                });
            } else if message.message == HK_RELOAD_MSG {
                let Some(change) = hotkey_change().lock().unwrap().take() else {
                    continue;
                };
                if registered {
                    let _ = UnregisterHotKey(None, HOTKEY_ID);
                    registered = false;
                }
                let result = if !change.enabled {
                    Ok(())
                } else {
                    match RegisterHotKey(
                        None,
                        HOTKEY_ID,
                        HOT_KEY_MODIFIERS(change.spec.mods | MOD_NOREPEAT.0),
                        change.spec.vk,
                    ) {
                        Ok(()) => {
                            current = change.spec;
                            registered = true;
                            Ok(())
                        }
                        Err(_) => {
                            // 新组合不可用，回退到原来的绑定
                            registered = RegisterHotKey(
                                None,
                                HOTKEY_ID,
                                HOT_KEY_MODIFIERS(current.mods | MOD_NOREPEAT.0),
                                current.vk,
                            )
                            .is_ok();
                            Err(crate::t!("backend.hotkey.registerFailed"))
                        }
                    }
                };
                let _ = change.reply.send(result);
            }
        }
        let _ = UnregisterHotKey(None, HOTKEY_ID);
    });
}

#[cfg(not(target_os = "windows"))]
pub fn spawn_screenshot_hotkey(
    _app: AppHandle,
    _data_dir: PathBuf,
    _initial: String,
    _enabled: bool,
) {
}

/// 更新全局截图快捷键并写入配置
#[tauri::command]
pub fn set_screenshot_hotkey(
    state: State<'_, Arc<AppState>>,
    hotkey: String,
) -> Result<(), String> {
    let normalized = normalize_hotkey(&hotkey)?;
    let spec = parse_hotkey(&normalized)?;
    let inner = state.inner().clone();
    let enabled = inner.screenshot_enabled.load(Ordering::SeqCst);
    apply_hotkey(spec, enabled)?;
    *inner.screenshot_hotkey.write().unwrap() = normalized;
    crate::common::util::save_config(&inner, &inner.nickname());
    Ok(())
}

/// 开启/关闭全局截图快捷键
#[tauri::command]
pub fn set_screenshot_enabled(
    state: State<'_, Arc<AppState>>,
    enabled: bool,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let current = inner.screenshot_hotkey.read().unwrap().clone();
    let spec = parse_hotkey(&current)?;
    apply_hotkey(spec, enabled)?;
    inner.screenshot_enabled.store(enabled, Ordering::SeqCst);
    crate::common::util::save_config(&inner, &inner.nickname());
    Ok(())
}

/// 录制快捷键期间临时挂起全局热键，避免按下当前快捷键直接触发截图
#[tauri::command]
pub fn set_screenshot_hotkey_recording(
    state: State<'_, Arc<AppState>>,
    recording: bool,
) -> Result<(), String> {
    let inner = state.inner().clone();
    let current = inner.screenshot_hotkey.read().unwrap().clone();
    let spec = parse_hotkey(&current)?;
    let enabled = inner.screenshot_enabled.load(Ordering::SeqCst);
    apply_hotkey(spec, enabled && !recording)
}

/// 框选窗口读取当前截图信息
#[tauri::command]
pub fn screenshot_capture() -> Option<CaptureInfo> {
    capture_slot().lock().unwrap().clone()
}

/// 按框选区域裁剪并保存截图，完成后通知主窗口插入待发送预览
#[tauri::command]
pub async fn finish_screenshot(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    rect: CropRect,
) -> Result<String, String> {
    let info = capture_slot()
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| crate::t!("backend.screenshot.expired"))?;
    let data_dir = state.data_dir.clone();

    // 裁剪、编码与剪贴板写入均为阻塞操作，放到后台线程避免卡住主线程
    let task = tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        use image::ImageEncoder;
        use image::codecs::png::{CompressionType, FilterType, PngEncoder};

        let image = image::open(&info.path)
            .map_err(|err| crate::t!("backend.screenshot.readFailed", err = err))?;

        let x = rect.x.min(image.width().saturating_sub(1));
        let y = rect.y.min(image.height().saturating_sub(1));
        let width = rect.width.min(image.width() - x).max(1);
        let height = rect.height.min(image.height() - y).max(1);

        let dir = data_dir.join("screenshots");
        std::fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
        let target = dir.join(format!("screenshot-{}.png", timestamp()));
        let cropped = image.crop_imm(x, y, width, height);
        {
            let file = std::fs::File::create(&target)
                .map_err(|err| crate::t!("backend.screenshot.saveFailed", err = err))?;
            let writer = std::io::BufWriter::new(file);
            PngEncoder::new_with_quality(writer, CompressionType::Fast, FilterType::Sub)
                .write_image(
                    cropped.as_bytes(),
                    cropped.width(),
                    cropped.height(),
                    cropped.color().into(),
                )
                .map_err(|err| crate::t!("backend.screenshot.saveFailed", err = err))?;
        }
        let _ = copy_image_to_clipboard(&cropped);

        let _ = std::fs::remove_file(&info.path);
        *capture_slot().lock().unwrap() = None;
        Ok(target.to_string_lossy().to_string())
    });

    // 立即收起浮层并恢复主窗口焦点，不必等待编码完成
    hide_overlay(&app);
    restore_main_focus(&app);

    let path = task.await.map_err(|err| err.to_string())??;
    let _ = app.emit_to("main", "screenshot-captured", serde_json::json!({ "path": path }));
    Ok(path)
}

/// 把框选区域压缩后收藏为富文本便签
#[tauri::command]
pub fn favorite_screenshot(
    state: State<'_, Arc<AppState>>,
    rect: CropRect,
    title: String,
) -> Result<(), String> {
    use base64::Engine;
    use image::codecs::jpeg::JpegEncoder;
    use image::ImageEncoder;

    let info = capture_slot()
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| crate::t!("backend.screenshot.expired"))?;
    let image = image::open(&info.path)
        .map_err(|err| crate::t!("backend.screenshot.readFailed", err = err))?;
    let x = rect.x.min(image.width().saturating_sub(1));
    let y = rect.y.min(image.height().saturating_sub(1));
    let width = rect.width.min(image.width() - x).max(1);
    let height = rect.height.min(image.height() - y).max(1);
    let cropped = image.crop_imm(x, y, width, height);

    let max = 1600u32;
    let (crop_w, crop_h) = (cropped.width(), cropped.height());
    let resized = if crop_w > max || crop_h > max {
        let scale = max as f32 / crop_w.max(crop_h) as f32;
        let new_w = ((crop_w as f32 * scale).round() as u32).max(1);
        let new_h = ((crop_h as f32 * scale).round() as u32).max(1);
        image::DynamicImage::ImageRgba8(image::imageops::resize(
            &cropped.to_rgba8(),
            new_w,
            new_h,
            image::imageops::FilterType::Lanczos3,
        ))
    } else {
        cropped
    };
    let rgb = resized.to_rgb8();

    let mut bytes = Vec::new();
    JpegEncoder::new_with_quality(&mut bytes, 82)
        .write_image(rgb.as_raw(), rgb.width(), rgb.height(), image::ExtendedColorType::Rgb8)
        .map_err(|err| crate::t!("backend.screenshot.saveFailed", err = err))?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    let content = format!(
        "<div data-lanlink-rich=\"1\"><span class=\"composer-image-item\"><img class=\"composer-image\" src=\"data:image/jpeg;base64,{encoded}\" alt=\"\" /></span></div>"
    );
    state.notes.create(
        title,
        content,
        "#8e8e93".to_string(),
        "screenshot".to_string(),
        None,
        String::new(),
    );
    Ok(())
}

/// 把截图写入系统剪贴板（同时提供 CF_DIB 与 PNG 格式）
#[cfg(target_os = "windows")]
fn copy_image_to_clipboard(image: &image::DynamicImage) -> Result<(), String> {
    use image::ImageEncoder;
    use windows::core::HSTRING;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
    };
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
    use windows::Win32::System::Ole::CF_DIB;

    fn put(format: u32, bytes: &[u8]) -> Result<(), String> {
        unsafe {
            let hmem = GlobalAlloc(GMEM_MOVEABLE, bytes.len()).map_err(|err| err.to_string())?;
            let ptr = GlobalLock(hmem);
            if ptr.is_null() {
                return Err(String::from("GlobalLock failed"));
            }
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr as *mut u8, bytes.len());
            let _ = GlobalUnlock(hmem);
            SetClipboardData(format, Some(HANDLE(hmem.0))).map_err(|err| err.to_string())?;
        }
        Ok(())
    }

    let rgba = image.to_rgba8();
    let (width, height) = rgba.dimensions();
    let stride = width as usize * 4;
    let mut dib = vec![0u8; 40 + stride * height as usize];
    dib[0..4].copy_from_slice(&40u32.to_le_bytes());
    dib[4..8].copy_from_slice(&(width as i32).to_le_bytes());
    dib[8..12].copy_from_slice(&(height as i32).to_le_bytes());
    dib[12..14].copy_from_slice(&1u16.to_le_bytes());
    dib[14..16].copy_from_slice(&32u16.to_le_bytes());
    dib[20..24].copy_from_slice(&((stride * height as usize) as u32).to_le_bytes());
    let raw = rgba.as_raw();
    for row in 0..height as usize {
        let src = &raw[row * stride..(row + 1) * stride];
        let dst = 40 + (height as usize - 1 - row) * stride;
        dib[dst..dst + stride].copy_from_slice(src);
    }

    let mut png = Vec::new();
    image::codecs::png::PngEncoder::new(&mut png)
        .write_image(raw, width, height, image::ExtendedColorType::Rgba8)
        .map_err(|err| err.to_string())?;

    unsafe {
        let mut opened = false;
        for _ in 0..10 {
            if OpenClipboard(None).is_ok() {
                opened = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(30));
        }
        if !opened {
            return Err(String::from("OpenClipboard failed"));
        }
        let result = (|| {
            EmptyClipboard().map_err(|err| err.to_string())?;
            put(CF_DIB.0 as u32, &dib)?;
            let png_format = RegisterClipboardFormatW(&HSTRING::from("PNG"));
            if png_format != 0 {
                let _ = put(png_format, &png);
            }
            Ok::<(), String>(())
        })();
        let _ = CloseClipboard();
        result
    }
}

#[cfg(not(target_os = "windows"))]
fn copy_image_to_clipboard(_image: &image::DynamicImage) -> Result<(), String> {
    Ok(())
}

/// 取消截图：删除临时文件并隐藏框选窗口
#[tauri::command]
pub fn cancel_screenshot(app: AppHandle) {
    if let Some(info) = capture_slot().lock().unwrap().take() {
        let _ = std::fs::remove_file(PathBuf::from(info.path));
    }
    hide_overlay(&app);
    restore_main_focus(&app);
}

fn hide_overlay(app: &AppHandle) {
    stop_hover_tracker();
    if let Some(window) = app.get_webview_window("screenshot") {
        let _ = window.hide();
    }
}

/// 框选窗口被系统关闭（如 Alt+F4）时清理临时截图并恢复主窗口
pub fn handle_overlay_closed(app: &AppHandle) {
    stop_hover_tracker();
    if let Some(info) = capture_slot().lock().unwrap().take() {
        let _ = std::fs::remove_file(PathBuf::from(info.path));
    }
    restore_main_focus(app);
}

fn restore_main_focus(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.set_focus();
    }
}

fn timestamp() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0)
}

#[cfg(target_os = "windows")]
fn capture_virtual_screen() -> Result<(image::RgbaImage, i32, i32), String> {
    use windows::core::{w, PCWSTR};
    use windows::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, CreateDCW, DeleteDC, DeleteObject,
        GetDIBits, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, SRCCOPY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN,
        SM_YVIRTUALSCREEN,
    };

    unsafe {
        let x = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let y = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let width = GetSystemMetrics(SM_CXVIRTUALSCREEN);
        let height = GetSystemMetrics(SM_CYVIRTUALSCREEN);
        if width <= 0 || height <= 0 {
            return Err(crate::t!("backend.screenshot.captureFailed"));
        }

        let screen = CreateDCW(w!("DISPLAY"), PCWSTR::null(), PCWSTR::null(), None);
        if screen.is_invalid() {
            return Err(crate::t!("backend.screenshot.captureFailed"));
        }
        let mem = CreateCompatibleDC(Some(screen));
        let bitmap = CreateCompatibleBitmap(screen, width, height);
        let previous = SelectObject(mem, bitmap.into());

        let mut result: Result<image::RgbaImage, String> =
            Err(crate::t!("backend.screenshot.captureFailed"));
        if BitBlt(mem, 0, 0, width, height, Some(screen), x, y, SRCCOPY).is_ok() {
            let mut info = BITMAPINFO::default();
            info.bmiHeader = BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            };
            let mut buffer = vec![0u8; (width as usize) * (height as usize) * 4];
            let lines = GetDIBits(
                mem,
                bitmap,
                0,
                height as u32,
                Some(buffer.as_mut_ptr() as *mut _),
                &mut info,
                DIB_RGB_COLORS,
            );
            if lines != 0 {
                for pixel in buffer.chunks_exact_mut(4) {
                    pixel.swap(0, 2);
                    pixel[3] = 255;
                }
                if let Some(image) =
                    image::RgbaImage::from_raw(width as u32, height as u32, buffer)
                {
                    result = Ok(image);
                }
            }
        }

        SelectObject(mem, previous);
        let _ = DeleteObject(bitmap.into());
        let _ = DeleteDC(mem);
        let _ = DeleteDC(screen);
        result.map(|image| (image, x, y))
    }
}

#[cfg(not(target_os = "windows"))]
fn capture_virtual_screen() -> Result<(image::RgbaImage, i32, i32), String> {
    Err("screenshot is only supported on windows".to_string())
}
