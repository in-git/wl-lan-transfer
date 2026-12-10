use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex, OnceLock};

use tauri::{AppHandle, Manager, State};

use crate::core::state::AppState;

use super::capture::begin_capture;

/// 快捷键修饰键位
const HK_ALT: u32 = 0x0001;
const HK_CTRL: u32 = 0x0002;
const HK_SHIFT: u32 = 0x0004;
const HK_WIN: u32 = 0x0008;

const HK_RELOAD_MSG: u32 = 0x8001;

const DEFAULT_HOTKEY: &str = "F3";
/// 最多支持三键组合
const MAX_HOTKEY_KEYS: usize = 3;

#[derive(Clone, Copy, Debug, PartialEq)]
struct HotkeySpec {
    mods: u32,
    vk: u32,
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
fn normalize_hotkey(input: &str) -> Result<String, String> {
    parse_hotkey(input).map(format_hotkey)
}

/// 把快捷键与启用状态提交给热键线程重新注册
#[cfg(target_os = "windows")]
fn apply_hotkey(spec: HotkeySpec, enabled: bool) -> Result<(), String> {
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
fn apply_hotkey(_spec: HotkeySpec, _enabled: bool) -> Result<(), String> {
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
