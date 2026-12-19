use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
use std::ffi::c_void;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime};

use tauri::{AppHandle, Emitter, Manager};
use windows::core::{implement, w, Interface, Ref};
use windows::Win32::Foundation::{HWND, POINTL};
use windows::Win32::System::Com::IDataObject;
use windows::Win32::System::Ole::{
    DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_NONE, IDropTarget, IDropTarget_Impl, RegisterDragDrop,
    RevokeDragDrop,
};
use windows::Win32::System::SystemServices::MODIFIERKEYS_FLAGS;
use windows::Win32::UI::Accessibility::{SetWinEventHook, HWINEVENTHOOK};
use windows::Win32::UI::WindowsAndMessaging::{
    GetClassNameW, GetPropW, GetWindow, IsWindow, EVENT_OBJECT_CREATE, EVENT_OBJECT_PARENTCHANGE,
    GW_CHILD, GW_HWNDNEXT, WINEVENT_OUTOFCONTEXT,
};

use crate::core::state::AppState;

use super::extract::extract_files;
use super::hdrop::{drop_hint, parse_hdrop_wide, read_hdrop_bytes, HdropHeader};
use super::log::drag_log;
use super::panel;
use super::probe::{can_accept, should_show_drop_panel};

/// 展开完成后的轻量通知：真实路径按 token 存在 AppState 里，前端分片拉取
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DropReadyPayload {
    token: String,
    /// 展开后的真实文件数；顶层可能只是一个文件夹，前端据此补建批量会话
    count: usize,
    x: i32,
    y: i32,
    surface: &'static str,
    /// 桌面拖拽面板落点命中的设备 ID；未命中设备时缺省
    #[serde(skip_serializing_if = "Option::is_none")]
    peer_id: Option<String>,
}

/// 拖入瞬间上报的轻量事件：在后台展开海量文件之前发出，让前端可以立刻预建会话、弹出进度模态框
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DropStartedPayload {
    /// 顶层拖入项数量（文件夹尚未展开），前端据此判断是否进入批量预览
    count: usize,
    /// 顶层项里是否含文件夹：单个文件夹可能展开成几十万个文件，不能只看顶层数量
    has_dir: bool,
    x: i32,
    y: i32,
    surface: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    peer_id: Option<String>,
}

#[derive(Clone, serde::Serialize)]
struct DragPos {
    x: i32,
    y: i32,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DragStatePayload {
    state: &'static str,
    has_image: bool,
    surface: &'static str,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Surface {
    Main,
    Panel,
}

impl Surface {
    fn as_str(self) -> &'static str {
        match self {
            Self::Main => "main",
            Self::Panel => "panel",
        }
    }
}

/// WebView2 自带外部拖放是否已关闭：关闭后手动注册的 IDropTarget 才不会被覆盖
static WEBVIEW_DROP_DISABLED: AtomicBool = AtomicBool::new(false);
static WEBVIEW_DROP_INIT: AtomicBool = AtomicBool::new(false);

#[implement(IDropTarget)]
struct DropTarget {
    app: AppHandle,
    surface: Surface,
    accepted: AtomicBool,
    /// 上次上报拖拽位置的时间，用于节流
    last_over_ms: AtomicU64,
}

impl IDropTarget_Impl for DropTarget_Impl {
    fn DragEnter(
        &self,
        pdataobj: Ref<'_, IDataObject>,
        _grfkeystate: MODIFIERKEYS_FLAGS,
        _pt: &POINTL,
        pdweffect: *mut DROPEFFECT,
    ) -> windows::core::Result<()> {
        let data = pdataobj.as_ref();
        let accepted = data.map(can_accept).unwrap_or(false);
        let has_image = accepted && data.map(should_show_drop_panel).unwrap_or(false);
        drag_log(&format!(
            "DragEnter surface={} hasData={} accepted={accepted} hasImage={has_image}",
            self.surface.as_str(),
            data.is_some()
        ));
        self.accepted.store(accepted, Ordering::SeqCst);
        self.last_over_ms.store(0, Ordering::SeqCst);
        unsafe {
            *pdweffect = if accepted {
                DROPEFFECT_COPY
            } else {
                DROPEFFECT_NONE
            };
        }
        if accepted && self.surface == Surface::Main {
            let _ = self.app.emit(
                "external-drag",
                DragStatePayload {
                    state: "enter",
                    has_image,
                    surface: self.surface.as_str(),
                },
            );
        }
        if accepted && self.surface == Surface::Panel {
            panel::handle_drag_enter(&self.app);
        }
        Ok(())
    }

    fn DragOver(
        &self,
        _grfkeystate: MODIFIERKEYS_FLAGS,
        pt: &POINTL,
        pdweffect: *mut DROPEFFECT,
    ) -> windows::core::Result<()> {
        let accepted = self.accepted.load(Ordering::SeqCst);
        unsafe {
            *pdweffect = if accepted {
                DROPEFFECT_COPY
            } else {
                DROPEFFECT_NONE
            };
        }
        if accepted {
            match self.surface {
                Surface::Main => {
                    // 节流上报拖拽位置，供前端判断是否悬停在输入框区域并显示拖放提示
                    let now = crate::common::util::now_ms().max(0) as u64;
                    let last = self.last_over_ms.load(Ordering::SeqCst);
                    if last == 0 {
                        drag_log(&format!(
                            "DragOver main first x={} y={} accepted={accepted}",
                            pt.x, pt.y
                        ));
                    }
                    if now.saturating_sub(last) >= 50 {
                        self.last_over_ms.store(now, Ordering::SeqCst);
                        let _ =
                            self.app
                                .emit("external-drag-over", DragPos { x: pt.x, y: pt.y });
                    }
                }
                Surface::Panel => {
                    panel::handle_drag_over(&self.app, pt.x, pt.y);
                }
            }
        }
        Ok(())
    }

    fn DragLeave(&self) -> windows::core::Result<()> {
        drag_log(&format!("DragLeave surface={}", self.surface.as_str()));
        self.accepted.store(false, Ordering::SeqCst);
        self.last_over_ms.store(0, Ordering::SeqCst);
        match self.surface {
            Surface::Main => {
                let _ = self.app.emit(
                    "external-drag",
                    DragStatePayload {
                        state: "leave",
                        has_image: false,
                        surface: self.surface.as_str(),
                    },
                );
            }
            Surface::Panel => {
                panel::handle_drag_leave(&self.app);
            }
        }
        Ok(())
    }

    fn Drop(
        &self,
        pdataobj: Ref<'_, IDataObject>,
        _grfkeystate: MODIFIERKEYS_FLAGS,
        pt: &POINTL,
        _pdweffect: *mut DROPEFFECT,
    ) -> windows::core::Result<()> {
        let accepted = self.accepted.swap(false, Ordering::SeqCst);
        drag_log(&format!(
            "Drop surface={} accepted={accepted} x={} y={}",
            self.surface.as_str(),
            pt.x,
            pt.y
        ));
        if !accepted {
            return Ok(());
        }

        let x = pt.x;
        let y = pt.y;
        let surface = self.surface.as_str();
        // 面板打开时按落点命中的设备决定发送目标；主窗口沿用原有落点逻辑
        let peer_id = if self.surface == Surface::Panel {
            panel::drop_target_peer(&self.app, x, y)
        } else {
            None
        };
        drag_log(&format!(
            "Drop target surface={surface} peer={}",
            peer_id.as_deref().unwrap_or("-")
        ));
        // 落到桌面悬浮面板后把主窗口带到前台，沿用当前会话发送
        if self.surface == Surface::Panel {
            let app = self.app.clone();
            let app_for_show = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(80));
                let _ = app.run_on_main_thread(move || {
                    crate::platform::tray::show_window(&app_for_show);
                });
            });
        }
        let mut handled = false;

        // 必须早于 extract_files / 文件夹展开上报：几十万文件时这些操作会把 COM 回调线程
        // 阻塞很久，等展开完再报"已收到"就失去了意义。这里只做一次计数和少量路径探测。
        if let Some(bytes) = pdataobj.as_ref().and_then(read_hdrop_bytes) {
            if let Some(header) = HdropHeader::parse(&bytes) {
                let data = &bytes[header.p_files..];
                if header.count > crate::common::util::BULK_BATCH_THRESHOLD {
                    // 顶层项本身就是海量路径：UI 线程只拷贝缓冲，解析与展开全部交给后台线程
                    let has_dir = parse_hdrop_wide(data, 8).iter().any(|path| path.is_dir());
                    let _ = self.app.emit(
                        "external-drop-started",
                        DropStartedPayload {
                            count: header.count,
                            has_dir,
                            x,
                            y,
                            surface,
                            peer_id: peer_id.clone(),
                        },
                    );
                    let app = self.app.clone();
                    let target = peer_id.clone();
                    let all_files = !has_dir;
                    std::thread::spawn(move || {
                        let paths = parse_hdrop_wide(&bytes[header.p_files..], usize::MAX);
                        run_drop(app, paths, x, y, all_files, surface, target);
                    });
                    handled = true;
                } else {
                    // 小拖入同步解析，保证即时反馈
                    let paths = parse_hdrop_wide(data, usize::MAX);
                    if !paths.is_empty() {
                        let has_dir = paths.iter().take(8).any(|path| path.is_dir());
                        let _ = self.app.emit(
                            "external-drop-started",
                            DropStartedPayload {
                                count: paths.len(),
                                has_dir,
                                x,
                                y,
                                surface,
                                peer_id: peer_id.clone(),
                            },
                        );
                        let app = self.app.clone();
                        let target = peer_id.clone();
                        std::thread::spawn(move || {
                            run_drop(app, paths, x, y, false, surface, target)
                        });
                        handled = true;
                    }
                }
            }
        }

        if !handled {
            // 非宽字符 HDROP 或虚拟文件 / 位图走原有提取路径（数量有限，不会阻塞）
            let (count, has_dir) = pdataobj.as_ref().map(drop_hint).unwrap_or((0, false));
            let _ = self.app.emit(
                "external-drop-started",
                DropStartedPayload {
                    count,
                    has_dir,
                    x,
                    y,
                    surface,
                    peer_id: peer_id.clone(),
                },
            );
            let paths = match pdataobj.as_ref() {
                Some(data) => extract_files(data, &inbox_dir(&self.app)),
                None => Vec::new(),
            };
            let app = self.app.clone();
            std::thread::spawn(move || run_drop(app, paths, x, y, false, surface, peer_id));
        }
        Ok(())
    }
}

/// 后台展开拖入路径并通知前端；all_files 表示顶层全是文件，跳过逐项 stat
fn run_drop(
    app: AppHandle,
    paths: Vec<PathBuf>,
    x: i32,
    y: i32,
    all_files: bool,
    surface: &'static str,
    peer_id: Option<String>,
) {
    let expanded = if all_files {
        crate::common::util::expand_files_with_rels(paths)
    } else {
        crate::common::util::expand_paths_with_rels(paths)
    };
    drag_log(&format!("run_drop expanded={}", expanded.len()));
    if expanded.is_empty() {
        let _ = app.emit("notice", crate::common::i18n::tr("backend.drag.dropUnsupported"));
    } else {
        let (files, rels): (Vec<PathBuf>, Vec<String>) = expanded.into_iter().unzip();
        let paths: Vec<String> = files
            .iter()
            .map(|path| path.to_string_lossy().to_string())
            .collect();
        let count = paths.len();
        // 只把 token 放进事件；前端按 token 分片拉取，避免几十万路径的一次性 IPC
        let token = app.state::<Arc<AppState>>().save_dropped_batch(paths, rels);
        let _ = app.emit(
            "external-drop",
            DropReadyPayload {
                token,
                count,
                x,
                y,
                surface,
                peer_id,
            },
        );
    }
    let _ = app.emit(
        "external-drag",
        DragStatePayload {
            state: "leave",
            has_image: false,
            surface,
        },
    );
}

/// 安装 drop target：把主窗口 WebView 子窗口上的 drop target 替换为支持虚拟文件 /
/// 位图的实现。主窗口保持 H5 拖拽可用，不需要透明捕获窗口。注册必须在带消息循环的主线程完成。
/// 关闭 WebView2 自带的外部文件拖放，否则它会覆盖手动注册的 IDropTarget，
/// 导致我们的 DragEnter / DragOver / Drop 始终收不到回调。
fn disable_webview_for(app: &AppHandle, label: &str) -> u32 {
    let Some(window) = app.get_webview_window(label) else {
        drag_log(&format!("disable webview external drop: {label} unavailable"));
        return 0;
    };
    let label_owned = label.to_string();
    let pid_slot = Arc::new(std::sync::atomic::AtomicU32::new(0));
    let pid_for_callback = pid_slot.clone();
    let result = window.with_webview(move |webview| {
        let controller = webview.controller();
        let label = label_owned.as_str();
        match controller.cast::<webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller4>() {
            Ok(controller4) => {
                let set = unsafe { controller4.SetAllowExternalDrop(false) };
                drag_log(&format!("SetAllowExternalDrop({label}, false) -> {set:?}"));
            }
            Err(err) => {
                drag_log(&format!("cast ICoreWebView2Controller4 failed ({label}): {err:?}"));
            }
        }
        let mut browser_pid = 0u32;
        match unsafe { controller.CoreWebView2() } {
            Ok(core) => match unsafe { core.BrowserProcessId(&mut browser_pid) } {
                Ok(()) => {}
                Err(err) => drag_log(&format!("BrowserProcessId failed ({label}): {err:?}")),
            },
            Err(err) => drag_log(&format!("CoreWebView2 failed ({label}): {err:?}")),
        }
        pid_for_callback.store(browser_pid, Ordering::SeqCst);
        drag_log(&format!("webview {label} browserPid={browser_pid}"));
    });
    if let Err(err) = result {
        drag_log(&format!("with_webview failed ({label}): {err:?}"));
    }
    pid_slot.load(Ordering::SeqCst)
}

/// 关闭 WebView2 自带的外部文件拖放，否则它会覆盖手动注册的 IDropTarget，
/// 导致我们的 DragEnter / DragOver / Drop 始终收不到回调。主窗口与桌面面板都要处理。
fn disable_webview_external_drop(app: &AppHandle) {
    if WEBVIEW_DROP_INIT.swap(true, Ordering::SeqCst) {
        return;
    }
    for label in ["main", panel::PANEL_LABEL] {
        let pid = disable_webview_for(app, label);
        install_win_event_hook(pid);
    }
    WEBVIEW_DROP_DISABLED.store(true, Ordering::SeqCst);
}

pub fn install(app: AppHandle) {
    let data_dir = app.state::<Arc<AppState>>().data_dir.clone();
    cleanup_old_files(&data_dir);
    let _ = fs::write(
        crate::common::storage::app_temp_dir().join("lanlink-drag.log"),
        "",
    );
    drag_log("install start");
    APP_HANDLE.with(|slot| {
        *slot.borrow_mut() = Some(app.clone());
    });
    panel::install(&app);
    disable_webview_external_drop(&app);

    std::thread::spawn(move || loop {
        let app_for_task = app.clone();
        let (tx, rx) = std::sync::mpsc::channel::<()>();
        if app
            .run_on_main_thread(move || {
                let _ = inject(&app_for_task);
                let _ = tx.send(());
            })
            .is_err()
        {
            return;
        }
        let _ = rx.recv_timeout(Duration::from_secs(3));
        // WebView2 浏览器进程的子窗口会在启动后重挂载甚至重建；持续校验，目标丢失时补注册。
        std::thread::sleep(Duration::from_millis(300));
    });
}

struct TargetEntry {
    _target: IDropTarget,
    raw: isize,
}

thread_local! {
    static APP_HANDLE: RefCell<Option<AppHandle>> = const { RefCell::new(None) };
    static TARGETS: RefCell<HashMap<isize, TargetEntry>> = RefCell::new(HashMap::new());
    static WIN_EVENT_HOOK_PIDS: RefCell<HashSet<u32>> = RefCell::new(HashSet::new());
    static SCANNING: Cell<bool> = const { Cell::new(false) };
}

/// 注册/撤销窗口的 drop target 会泵消息，期间可能再次触发 WinEvent 回调，必须防重入。
struct ScanGuard;

impl Drop for ScanGuard {
    fn drop(&mut self) {
        SCANNING.with(|scanning| scanning.set(false));
    }
}

fn inject(app: &AppHandle) -> bool {
    if SCANNING.with(|scanning| scanning.replace(true)) {
        return false;
    }
    let _guard = ScanGuard;
    inject_inner(app)
}

pub(super) fn ensure_registered(app: &AppHandle) -> bool {
    inject(app)
}

fn inject_inner(app: &AppHandle) -> bool {
    if !WEBVIEW_DROP_DISABLED.load(Ordering::SeqCst) {
        return false;
    }
    APP_HANDLE.with(|slot| {
        let mut slot = slot.borrow_mut();
        if slot.is_none() {
            *slot = Some(app.clone());
        }
    });
    let mut injected = false;
    for (label, surface) in [("main", Surface::Main), (panel::PANEL_LABEL, Surface::Panel)] {
        let Some(window) = app.get_webview_window(label) else {
            continue;
        };
        let Ok(hwnd) = window.hwnd() else {
            continue;
        };
        let root = HWND(hwnd.0 as *mut c_void);
        if !unsafe { IsWindow(Some(root)) }.as_bool() {
            continue;
        }
        let mut children = Vec::new();
        collect_children(root, &mut children, 0);
        if children.is_empty() {
            children.push(root);
        }
        TARGETS.with(|targets| {
            let mut targets = targets.borrow_mut();
            targets.retain(|&key, _| unsafe { IsWindow(Some(HWND(key as *mut c_void))) }.as_bool());
            for child in children {
                let key = child.0 as isize;
                let class = window_class(child);
                if let Some(entry) = targets.get(&key) {
                    let prop = drop_target_prop(child);
                    if prop == entry.raw {
                        continue;
                    }
                    drag_log(&format!(
                        "inject target lost surface={} hwnd={key:#x} class={class} prop={prop:#x} expected={:#x}",
                        surface.as_str(),
                        entry.raw
                    ));
                    targets.remove(&key);
                }
                // 撤销 WebView2/Chromium 已注册的 target；未注册时失败也继续注册自己的。
                let _ = unsafe { RevokeDragDrop(child) };
                let target: IDropTarget = DropTarget {
                    app: app.clone(),
                    surface,
                    accepted: AtomicBool::new(false),
                    last_over_ms: AtomicU64::new(0),
                }
                .into();
                let raw = target.as_raw() as isize;
                match unsafe { RegisterDragDrop(child, &target) } {
                    Ok(()) => {
                        let prop = drop_target_prop(child);
                        let prop_verified = prop != 0 && prop == raw;
                        drag_log(&format!(
                            "inject registered surface={} hwnd={key:#x} class={class} target={raw:#x} prop={prop:#x} verified={prop_verified}",
                            surface.as_str()
                        ));
                        targets.insert(key, TargetEntry { _target: target, raw });
                        injected = true;
                    }
                    Err(err) => {
                        drag_log(&format!(
                            "inject register FAILED surface={} hwnd={key:#x} class={class} err={err:?}",
                            surface.as_str()
                        ));
                    }
                }
            }
        });
    }
    injected
}

/// OLE `RegisterDragDrop` 会把当前 IDropTarget 指针写入该窗口属性；它丢失或被
/// WebView2 浏览器进程覆盖时，需要重新注册。
fn drop_target_prop(hwnd: HWND) -> isize {
    unsafe { GetPropW(hwnd, w!("OleDropTargetInterface")).0 as isize }
}

fn install_win_event_hook(browser_pid: u32) {
    if browser_pid == 0 {
        return;
    }
    let first = WIN_EVENT_HOOK_PIDS.with(|pids| pids.borrow_mut().insert(browser_pid));
    if !first {
        return;
    }
    let hook = unsafe {
        SetWinEventHook(
            EVENT_OBJECT_CREATE,
            EVENT_OBJECT_PARENTCHANGE,
            None,
            Some(win_event_proc),
            browser_pid,
            0,
            WINEVENT_OUTOFCONTEXT,
        )
    };
    if hook.0.is_null() {
        WIN_EVENT_HOOK_PIDS.with(|pids| {
            pids.borrow_mut().remove(&browser_pid);
        });
        drag_log(&format!("SetWinEventHook FAILED browserPid={browser_pid}"));
    } else {
        drag_log(&format!("SetWinEventHook ok browserPid={browser_pid}"));
    }
}

unsafe extern "system" fn win_event_proc(
    _hook: HWINEVENTHOOK,
    _event: u32,
    _hwnd: HWND,
    _id_object: i32,
    _id_child: i32,
    _thread_id: u32,
    _time: u32,
) {
    let app = APP_HANDLE.with(|slot| slot.borrow().clone());
    if let Some(app) = app {
        let _ = inject(&app);
    }
}

fn window_class(hwnd: HWND) -> String {
    let mut buffer = [0u16; 128];
    let length = unsafe { GetClassNameW(hwnd, &mut buffer) } as usize;
    String::from_utf16_lossy(&buffer[..length.min(buffer.len())])
}

fn collect_children(parent: HWND, out: &mut Vec<HWND>, depth: usize) {
    if depth > 8 {
        return;
    }
    let mut child = unsafe { GetWindow(parent, GW_CHILD) }.ok();
    while let Some(hwnd) = child {
        out.push(hwnd);
        collect_children(hwnd, out, depth + 1);
        child = unsafe { GetWindow(hwnd, GW_HWNDNEXT) }.ok();
    }
}

fn inbox_dir(app: &AppHandle) -> PathBuf {
    app.state::<Arc<AppState>>().data_dir.join("drag-inbox")
}

fn cleanup_old_files(data_dir: &Path) {
    for folder in ["drag-inbox", "drag-export"] {
        let dir = data_dir.join(folder);
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        let Ok(now) = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH) else {
            continue;
        };
        let cutoff = now.saturating_sub(Duration::from_secs(24 * 3600));
        for entry in entries.flatten() {
            let Ok(meta) = entry.metadata() else { continue };
            if !meta.is_file() {
                continue;
            }
            let Ok(modified) = meta.modified() else {
                continue;
            };
            let Ok(modified) = modified.duration_since(SystemTime::UNIX_EPOCH) else {
                continue;
            };
            if modified < cutoff {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
}
