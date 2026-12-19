//! Windows 原生拖入支持。
//!
//! wry 自带的拖放实现只解析 `CF_HDROP` / ShellItemArray 这类"磁盘真实路径"，
//! 微信、QQ、浏览器里拖出的聊天图片通常是虚拟文件（`FileGroupDescriptorW` +
//! `FileContents` 流）或 `CF_DIB` 位图，没有路径，会被直接拒绝。这里在 WebView
//! 子窗口上替换掉 wry 的 drop target，额外支持虚拟文件与位图，并统一落盘到
//! 临时目录，再通过 `external-drop` 事件交给前端走现有的 `send_files` 流程。
#![cfg(target_os = "windows")]

use std::cell::RefCell;
use std::collections::HashSet;
use std::ffi::c_void;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime};

use tauri::{AppHandle, Emitter, Manager};
use windows::core::{implement, Ref};
use windows::Win32::Foundation::{HWND, POINTL};
use windows::Win32::System::Com::{
    IDataObject, IStream, DVASPECT_CONTENT, FORMATETC, STREAM_SEEK_SET, TYMED_HGLOBAL,
    TYMED_ISTREAM,
};
use windows::Win32::System::DataExchange::RegisterClipboardFormatW;
use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
use windows::Win32::System::Ole::{
    ReleaseStgMedium, DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_NONE, IDropTarget, IDropTarget_Impl,
    RegisterDragDrop, RevokeDragDrop,
};
use windows::Win32::System::SystemServices::MODIFIERKEYS_FLAGS;
use windows::Win32::UI::Shell::{DragFinish, DragQueryFileW, FILEDESCRIPTORW, HDROP};
use windows::Win32::UI::WindowsAndMessaging::{GetWindow, GW_CHILD, GW_HWNDNEXT};

use crate::core::state::AppState;

const CF_HDROP_FORMAT: u16 = 15;
const CF_DIB_FORMAT: u16 = 8;
const CF_DIBV5_FORMAT: u16 = 17;

/// 展开完成后的轻量通知：真实路径按 token 存在 AppState 里，前端分片拉取
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DropReadyPayload {
    token: String,
    /// 展开后的真实文件数；顶层可能只是一个文件夹，前端据此补建批量会话
    count: usize,
    x: i32,
    y: i32,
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
}

/// 拖拽调试日志：同时输出到终端与临时目录 lanlink-drag.log
fn drag_log(message: &str) {
    let line = format!("[{}] [native] {message}\n", crate::common::util::now_ms());
    eprintln!("{line}");
    let path = std::env::temp_dir().join("lanlink-drag.log");
    if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = file.write_all(line.as_bytes());
    }
}

/// 单次拖拽最多探测的顶层项数，避免超大拖拽在 DragEnter 回调里卡住
const IMAGE_PROBE_LIMIT: usize = 256;
/// 无扩展名时最多读取文件头判断图片的项数
const MAGIC_PROBE_LIMIT: usize = 8;

#[implement(IDropTarget)]
struct DropTarget {
    app: AppHandle,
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
            "DragEnter hasData={} accepted={accepted} hasImage={has_image}",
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
        if accepted {
            let _ = self.app.emit(
                "external-drag",
                DragStatePayload {
                    state: "enter",
                    has_image,
                },
            );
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
            // 节流上报拖拽位置，供前端判断是否悬停在输入框区域并显示拖放提示
            let now = crate::common::util::now_ms().max(0) as u64;
            let last = self.last_over_ms.load(Ordering::SeqCst);
            if last == 0 {
                drag_log(&format!("DragOver first x={} y={} accepted={accepted}", pt.x, pt.y));
            }
            if now.saturating_sub(last) >= 50 {
                self.last_over_ms.store(now, Ordering::SeqCst);
                let _ = self.app.emit("external-drag-over", DragPos { x: pt.x, y: pt.y });
            }
        }
        Ok(())
    }

    fn DragLeave(&self) -> windows::core::Result<()> {
        drag_log("DragLeave");
        self.accepted.store(false, Ordering::SeqCst);
        let _ = self.app.emit(
            "external-drag",
            DragStatePayload {
                state: "leave",
                has_image: false,
            },
        );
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
        drag_log(&format!("Drop accepted={accepted} x={} y={}", pt.x, pt.y));
        if !accepted {
            return Ok(());
        }

        let x = pt.x;
        let y = pt.y;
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
                        },
                    );
                    let app = self.app.clone();
                    let all_files = !has_dir;
                    std::thread::spawn(move || {
                        let paths = parse_hdrop_wide(&bytes[header.p_files..], usize::MAX);
                        run_drop(app, paths, x, y, all_files);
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
                            },
                        );
                        let app = self.app.clone();
                        std::thread::spawn(move || run_drop(app, paths, x, y, false));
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
                },
            );
            let paths = match pdataobj.as_ref() {
                Some(data) => extract_files(data, &inbox_dir(&self.app)),
                None => Vec::new(),
            };
            let app = self.app.clone();
            std::thread::spawn(move || run_drop(app, paths, x, y, false));
        }
        Ok(())
    }
}

/// 后台展开拖入路径并通知前端；all_files 表示顶层全是文件，跳过逐项 stat
fn run_drop(app: AppHandle, paths: Vec<PathBuf>, x: i32, y: i32, all_files: bool) {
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
        let _ = app.emit("external-drop", DropReadyPayload { token, count, x, y });
    }
    let _ = app.emit(
        "external-drag",
        DragStatePayload {
            state: "leave",
            has_image: false,
        },
    );
}

/// DROPFILES 头部长度：pFiles(4) + pt(8) + fNC(4) + fWide(4)
const DROPFILES_HEADER_SIZE: usize = 20;

struct HdropHeader {
    /// 路径列表在缓冲中的字节偏移
    p_files: usize,
    /// 顶层项数量（仅统计，不构造字符串）
    count: usize,
}

impl HdropHeader {
    fn parse(bytes: &[u8]) -> Option<Self> {
        if bytes.len() < DROPFILES_HEADER_SIZE {
            return None;
        }
        let p_files = u32::from_le_bytes(bytes[0..4].try_into().ok()?) as usize;
        let wide = i32::from_le_bytes(bytes[16..20].try_into().ok()?) != 0;
        if !wide || p_files < DROPFILES_HEADER_SIZE || p_files >= bytes.len() {
            return None;
        }
        let count = count_hdrop_wide(&bytes[p_files..]);
        if count == 0 {
            return None;
        }
        Some(Self { p_files, count })
    }
}

/// 复制 CF_HDROP 的 HGLOBAL 内存块后立即 DragFinish 释放；
/// 非宽字符布局返回 None，由调用方回退 DragQueryFileW / 虚拟文件提取。
fn read_hdrop_bytes(data: &IDataObject) -> Option<Vec<u8>> {
    let format = format_etc(CF_HDROP_FORMAT, TYMED_HGLOBAL.0 as u32, -1);
    let medium = unsafe { data.GetData(&format) }.ok()?;
    let hglobal = unsafe { medium.u.hGlobal };
    let hdrop = HDROP(hglobal.0 as *mut c_void);
    let size = unsafe { GlobalSize(hglobal) };
    let pointer = unsafe { GlobalLock(hglobal) } as *const u8;
    let bytes = if !pointer.is_null() && size >= DROPFILES_HEADER_SIZE {
        let wide = unsafe { std::ptr::read_unaligned(pointer.add(16) as *const i32) } != 0;
        if wide {
            Some(unsafe { std::slice::from_raw_parts(pointer, size) }.to_vec())
        } else {
            None
        }
    } else {
        None
    };
    unsafe {
        if !pointer.is_null() {
            let _ = GlobalUnlock(hglobal);
        }
        // CF_HDROP 的内存必须通过 DragFinish 释放，不能走 ReleaseStgMedium。
        DragFinish(hdrop);
    }
    bytes
}

/// 计算宽字符路径列表的条目数，遇到双 NUL 结束
fn count_hdrop_wide(data: &[u8]) -> usize {
    let mut count = 0usize;
    let mut start = 0usize;
    let mut pos = 0usize;
    while pos + 2 <= data.len() {
        if data[pos] == 0 && data[pos + 1] == 0 {
            if pos == start {
                break;
            }
            count += 1;
            start = pos + 2;
        }
        pos += 2;
    }
    count
}

/// 按 DROPFILES 布局解析宽字符路径列表，最多取 max_paths 条
fn parse_hdrop_wide(data: &[u8], max_paths: usize) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    let mut start = 0usize;
    let mut pos = 0usize;
    while pos + 2 <= data.len() && paths.len() < max_paths {
        if data[pos] == 0 && data[pos + 1] == 0 {
            if pos == start {
                break;
            }
            let units: Vec<u16> = data[start..pos]
                .chunks_exact(2)
                .map(|chunk| u16::from_le_bytes([chunk[0], chunk[1]]))
                .collect();
            paths.push(PathBuf::from(String::from_utf16_lossy(&units)));
            start = pos + 2;
        }
        pos += 2;
    }
    paths
}

/// 安装 drop target：把主窗口 WebView 子窗口上的 drop target 替换为支持虚拟文件 /
/// 位图的实现。主窗口保持 H5 拖拽可用，不需要透明捕获窗口。注册必须在带消息循环的主线程完成。
pub fn install(app: AppHandle) {
    let data_dir = app.state::<Arc<AppState>>().data_dir.clone();
    cleanup_old_files(&data_dir);

    std::thread::spawn(move || loop {
        let app_for_task = app.clone();
        let (tx, rx) = std::sync::mpsc::channel::<bool>();
        if app
            .run_on_main_thread(move || {
                let _ = tx.send(inject(&app_for_task));
            })
            .is_err()
        {
            return;
        }
        let injected = rx.recv_timeout(Duration::from_secs(3)).unwrap_or(false);
        // 已经注入过的窗口不需要频繁重试；仍保留低频轮询以应对 WebView 重建。
        std::thread::sleep(Duration::from_millis(if injected { 2000 } else { 300 }));
    });
}

thread_local! {
    static REGISTERED: RefCell<HashSet<isize>> = RefCell::new(HashSet::new());
    static TARGETS: RefCell<Vec<(isize, IDropTarget)>> = RefCell::new(Vec::new());
}

fn inject(app: &AppHandle) -> bool {
    let Some(window) = app.get_webview_window("main") else {
        return false;
    };
    let Ok(hwnd) = window.hwnd() else {
        return false;
    };
    let root = HWND(hwnd.0 as *mut c_void);

    let mut children = Vec::new();
    collect_children(root, &mut children, 0);
    if children.is_empty() {
        children.push(root);
    }

    let mut injected = false;
    REGISTERED.with(|registered| {
        TARGETS.with(|targets| {
            let mut registered = registered.borrow_mut();
            let mut targets = targets.borrow_mut();
            for child in children {
                let key = child.0 as isize;
                if registered.contains(&key) {
                    continue;
                }
                // 撤销 wry 注册的 target，失败（未注册）也继续尝试注册自己的。
                let _ = unsafe { RevokeDragDrop(child) };
                let target: IDropTarget = DropTarget {
                    app: app.clone(),
                    accepted: AtomicBool::new(false),
                    last_over_ms: AtomicU64::new(0),
                }
                .into();
                if unsafe { RegisterDragDrop(child, &target) }.is_ok() {
                    registered.insert(key);
                    targets.push((key, target));
                    injected = true;
                }
            }
        })
    });
    injected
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

fn format_etc(cf_format: u16, tymed: u32, lindex: i32) -> FORMATETC {
    FORMATETC {
        cfFormat: cf_format,
        ptd: std::ptr::null_mut(),
        dwAspect: DVASPECT_CONTENT.0,
        lindex,
        tymed,
    }
}

fn has_format(data: &IDataObject, cf_format: u16, tymed: u32) -> bool {
    [-1, 0].iter().any(|lindex| {
        let format = format_etc(cf_format, tymed, *lindex);
        unsafe { data.QueryGetData(&format).ok().is_ok() }
    })
}

fn clipboard_format(name: &str) -> u16 {
    let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
    unsafe { RegisterClipboardFormatW(windows::core::PCWSTR(wide.as_ptr())) as u16 }
}

fn can_accept(data: &IDataObject) -> bool {
    let hglobal = TYMED_HGLOBAL.0 as u32;
    let istream = TYMED_ISTREAM.0 as u32;
    has_format(data, CF_HDROP_FORMAT, hglobal)
        || has_format(data, clipboard_format("FileGroupDescriptorW"), hglobal)
        || has_format(data, CF_DIB_FORMAT, hglobal)
        || has_format(data, CF_DIBV5_FORMAT, hglobal)
        || has_format(data, clipboard_format("PNG"), hglobal)
        || has_format(data, clipboard_format("PNG"), istream)
}

/// 判断拖拽进入时是否显示右下角放置区：
/// - Windows 文件夹 / 资源管理器拖入的文件（CF_HDROP）
/// - 位图 / PNG 等图片剪贴板格式
/// - 聊天软件虚拟文件中的图片（按扩展名或文件头识别）
fn should_show_drop_panel(data: &IDataObject) -> bool {
    let image_format = has_image_format(data);
    let paths = probe_hdrop_paths(data);
    let has_hdrop = !paths.is_empty();
    let virtual_image = if image_format || has_hdrop {
        false
    } else {
        virtual_names_contain_image(data)
    };
    let show = image_format || has_hdrop || virtual_image;
    let preview: Vec<String> = paths
        .iter()
        .take(5)
        .map(|path| path.to_string_lossy().to_string())
        .collect();
    drag_log(&format!(
        "probe imageFormat={image_format} hdropCount={} paths={preview:?} virtualImage={virtual_image} show={show}",
        paths.len()
    ));
    show
}

fn has_image_format(data: &IDataObject) -> bool {
    let hglobal = TYMED_HGLOBAL.0 as u32;
    let istream = TYMED_ISTREAM.0 as u32;
    let has_any = |format| {
        has_format(data, format, hglobal) || has_format(data, format, istream)
    };
    if has_any(CF_DIB_FORMAT) || has_any(CF_DIBV5_FORMAT) || has_any(clipboard_format("PNG")) {
        return true;
    }
    ["JFIF", "GIF", "image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp"]
        .iter()
        .any(|name| has_any(clipboard_format(name)))
}

/// DragEnter 阶段只读取路径、不释放 STGMEDIUM（与 wry 一致），
/// 避免提前 DragFinish 干扰拖拽源；真正 Drop 时由现有 read_hdrop / read_hdrop_bytes 负责释放。
fn probe_hdrop_paths(data: &IDataObject) -> Vec<PathBuf> {
    let format = format_etc(CF_HDROP_FORMAT, TYMED_HGLOBAL.0 as u32, -1);
    let Ok(medium) = (unsafe { data.GetData(&format) }) else {
        return Vec::new();
    };
    let hdrop = HDROP(unsafe { medium.u.hGlobal }.0 as *mut c_void);
    let mut paths = Vec::new();
    unsafe {
        let count = DragQueryFileW(hdrop, u32::MAX, None);
        for index in 0..count.min(IMAGE_PROBE_LIMIT as u32) {
            let length = DragQueryFileW(hdrop, index, None) as usize;
            if length == 0 {
                continue;
            }
            let mut buffer = vec![0u16; length + 1];
            if DragQueryFileW(hdrop, index, Some(&mut buffer)) > 0 {
                paths.push(PathBuf::from(String::from_utf16_lossy(&buffer[..length])));
            }
        }
    }
    paths
}

fn is_image_path(path: &Path) -> bool {
    let Some(extension) = path.extension().and_then(|value| value.to_str()) else {
        return false;
    };
    matches!(
        extension.to_ascii_lowercase().as_str(),
        "png"
            | "jpg"
            | "jpeg"
            | "jfif"
            | "gif"
            | "bmp"
            | "webp"
            | "tif"
            | "tiff"
            | "ico"
            | "svg"
            | "heic"
            | "heif"
            | "avif"
    )
}

fn bytes_look_like_image(bytes: &[u8]) -> bool {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a])
        || bytes.starts_with(&[0xff, 0xd8, 0xff])
        || bytes.starts_with(b"GIF87a")
        || bytes.starts_with(b"GIF89a")
        || bytes.starts_with(b"BM")
        || bytes.starts_with(&[0x49, 0x49, 0x2a, 0x00])
        || bytes.starts_with(&[0x4d, 0x4d, 0x00, 0x2a])
        || bytes.starts_with(&[0x00, 0x00, 0x01, 0x00])
    {
        return true;
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return true;
    }
    if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" {
        let brand = &bytes[8..12];
        if brand == b"heic"
            || brand == b"heix"
            || brand == b"hevc"
            || brand == b"hevx"
            || brand == b"mif1"
            || brand == b"msf1"
            || brand == b"avif"
            || brand == b"avis"
        {
            return true;
        }
    }
    let text = String::from_utf8_lossy(bytes).to_ascii_lowercase();
    let trimmed = text.trim_start();
    trimmed.starts_with("<svg") || (trimmed.starts_with("<?xml") && trimmed.contains("<svg"))
}

/// 聊天软件拖出的虚拟文件没有磁盘路径，按描述符文件名判断，无扩展名时读取文件头识别
fn virtual_names_contain_image(data: &IDataObject) -> bool {
    let descriptor_format = clipboard_format("FileGroupDescriptorW");
    let descriptor_etc = format_etc(descriptor_format, TYMED_HGLOBAL.0 as u32, -1);
    let Ok(mut descriptor_medium) = (unsafe { data.GetData(&descriptor_etc) }) else {
        return false;
    };
    let hglobal = unsafe { descriptor_medium.u.hGlobal };
    let size = unsafe { GlobalSize(hglobal) };
    let pointer = unsafe { GlobalLock(hglobal) } as *const u8;
    if pointer.is_null() || size < 4 {
        unsafe {
            let _ = GlobalUnlock(hglobal);
            ReleaseStgMedium(&mut descriptor_medium);
        }
        return false;
    }
    let count = unsafe { std::ptr::read_unaligned(pointer as *const u32) } as usize;
    let descriptor_size = std::mem::size_of::<FILEDESCRIPTORW>();
    let content_format = clipboard_format("FileContents");
    let mut has_image = false;
    for index in 0..count.min(IMAGE_PROBE_LIMIT) {
        let offset = 4 + index * descriptor_size;
        if offset + descriptor_size > size {
            break;
        }
        let descriptor_pointer = unsafe { pointer.add(offset) } as *const FILEDESCRIPTORW;
        let descriptor = unsafe { std::ptr::read_unaligned(descriptor_pointer) };
        let file_name: [u16; 260] = descriptor.cFileName;
        let name = wide_file_name(&file_name);
        let path = Path::new(&name);
        if is_image_path(path)
            || (index < MAGIC_PROBE_LIMIT
                && path.extension().is_none()
                && virtual_stream_is_image(data, content_format, index))
        {
            has_image = true;
            break;
        }
    }
    unsafe {
        let _ = GlobalUnlock(hglobal);
        ReleaseStgMedium(&mut descriptor_medium);
    }
    has_image
}

fn virtual_stream_is_image(data: &IDataObject, content_format: u16, index: usize) -> bool {
    let content_etc = format_etc(content_format, TYMED_ISTREAM.0 as u32, index as i32);
    let Ok(mut content_medium) = (unsafe { data.GetData(&content_etc) }) else {
        return false;
    };
    let stream = unsafe { (*content_medium.u.pstm).clone() };
    let is_image = match stream {
        Some(stream) => {
            let mut buffer = [0u8; 64];
            let mut total = 0usize;
            loop {
                let mut read = 0u32;
                let result = unsafe {
                    stream.Read(
                        buffer[total..].as_mut_ptr() as *mut c_void,
                        (buffer.len() - total) as u32,
                        Some(&mut read),
                    )
                };
                if result.is_err() || read == 0 {
                    break;
                }
                total += read as usize;
                if total >= buffer.len() {
                    break;
                }
            }
            let looks_like_image = bytes_look_like_image(&buffer[..total]);
            // 复位读取位置，避免后续真正落盘时丢失文件头
            let _ = unsafe { stream.Seek(0, STREAM_SEEK_SET, None) };
            looks_like_image
        }
        None => false,
    };
    unsafe { ReleaseStgMedium(&mut content_medium) };
    is_image
}

fn extract_files(data: &IDataObject, dir: &Path) -> Vec<PathBuf> {
    let _ = fs::create_dir_all(dir);

    let from_paths = read_hdrop(data);
    if !from_paths.is_empty() {
        return from_paths;
    }

    let from_virtual = read_virtual_files(data, dir);
    if !from_virtual.is_empty() {
        return from_virtual;
    }

    if let Some(path) = read_registered_image(data, "PNG", "png", dir) {
        return vec![path];
    }

    if let Some(path) = read_dib(data, dir) {
        return vec![path];
    }

    Vec::new()
}

/// 拖入瞬间的轻量探测：返回顶层项数，以及顶层项里是否包含文件夹。
/// 只探测前 8 个路径，避免慢盘 / UNC 路径把拖放回调拖住。
fn drop_hint(data: &IDataObject) -> (usize, bool) {
    let hglobal = TYMED_HGLOBAL.0 as u32;

    let hdrop_etc = format_etc(CF_HDROP_FORMAT, hglobal, -1);
    if let Ok(medium) = unsafe { data.GetData(&hdrop_etc) } {
        let hdrop = HDROP(unsafe { medium.u.hGlobal }.0 as *mut c_void);
        let count = unsafe { DragQueryFileW(hdrop, u32::MAX, None) } as usize;
        let mut has_dir = false;
        for index in 0..count.min(8) {
            let index = index as u32;
            let length = unsafe { DragQueryFileW(hdrop, index, None) } as usize;
            if length == 0 {
                continue;
            }
            let mut buffer = vec![0u16; length + 1];
            if unsafe { DragQueryFileW(hdrop, index, Some(&mut buffer)) } > 0 {
                if PathBuf::from(String::from_utf16_lossy(&buffer[..length])).is_dir() {
                    has_dir = true;
                    break;
                }
            }
        }
        // CF_HDROP 必须通过 DragFinish 释放
        unsafe { DragFinish(hdrop) };
        if count > 0 {
            return (count, has_dir);
        }
    }

    // 虚拟文件的 descriptor 头 4 字节就是文件数
    let desc_etc = format_etc(clipboard_format("FileGroupDescriptorW"), hglobal, -1);
    if let Ok(mut medium) = unsafe { data.GetData(&desc_etc) } {
        let handle = unsafe { medium.u.hGlobal };
        let size = unsafe { GlobalSize(handle) };
        let pointer = unsafe { GlobalLock(handle) } as *const u8;
        if !pointer.is_null() && size >= 4 {
            let count = unsafe { std::ptr::read_unaligned(pointer as *const u32) } as usize;
            unsafe {
                let _ = GlobalUnlock(handle);
                ReleaseStgMedium(&mut medium);
            }
            return (count.min(100), false);
        }
        unsafe {
            let _ = GlobalUnlock(handle);
            ReleaseStgMedium(&mut medium);
        }
    }

    (1, false)
}

fn read_hdrop(data: &IDataObject) -> Vec<PathBuf> {
    let format = format_etc(CF_HDROP_FORMAT, TYMED_HGLOBAL.0 as u32, -1);
    let Ok(medium) = (unsafe { data.GetData(&format) }) else {
        return Vec::new();
    };
    let hdrop = HDROP(unsafe { medium.u.hGlobal }.0 as *mut c_void);

    let mut paths = Vec::new();
    unsafe {
        let count = DragQueryFileW(hdrop, u32::MAX, None);
        for index in 0..count {
            let length = DragQueryFileW(hdrop, index, None) as usize;
            if length == 0 {
                continue;
            }
            let mut buffer = vec![0u16; length + 1];
            if DragQueryFileW(hdrop, index, Some(&mut buffer)) > 0 {
                paths.push(PathBuf::from(String::from_utf16_lossy(
                    &buffer[..length],
                )));
            }
        }
        // CF_HDROP 的内存必须通过 DragFinish 释放，不能走 ReleaseStgMedium。
        DragFinish(hdrop);
    }
    paths
}

fn read_virtual_files(data: &IDataObject, dir: &Path) -> Vec<PathBuf> {
    let descriptor_format = clipboard_format("FileGroupDescriptorW");
    let descriptor_etc = format_etc(descriptor_format, TYMED_HGLOBAL.0 as u32, -1);
    let Ok(mut descriptor_medium) = (unsafe { data.GetData(&descriptor_etc) }) else {
        return Vec::new();
    };

    let hglobal = unsafe { descriptor_medium.u.hGlobal };
    let size = unsafe { GlobalSize(hglobal) };
    let pointer = unsafe { GlobalLock(hglobal) } as *const u8;
    if pointer.is_null() || size < 4 {
        unsafe {
            let _ = GlobalUnlock(hglobal);
            ReleaseStgMedium(&mut descriptor_medium);
        }
        return Vec::new();
    }

    let count = unsafe { std::ptr::read_unaligned(pointer as *const u32) } as usize;
    let descriptor_size = std::mem::size_of::<FILEDESCRIPTORW>();
    let content_format = clipboard_format("FileContents");

    let mut paths = Vec::new();
    for index in 0..count.min(100) {
        let descriptor_pointer =
            unsafe { pointer.add(4 + index * descriptor_size) } as *const FILEDESCRIPTORW;
        let descriptor = unsafe { std::ptr::read_unaligned(descriptor_pointer) };
        let file_name: [u16; 260] = descriptor.cFileName;
        let name = wide_file_name(&file_name);

        let content_etc = format_etc(content_format, TYMED_ISTREAM.0 as u32, index as i32);
        let Ok(mut content_medium) = (unsafe { data.GetData(&content_etc) }) else {
            continue;
        };
        let stream = unsafe { (*content_medium.u.pstm).clone() };
        let saved = stream.and_then(|stream| write_stream(&stream, dir, &name));
        unsafe { ReleaseStgMedium(&mut content_medium) };
        if let Some(path) = saved {
            paths.push(path);
        }
    }

    unsafe {
        let _ = GlobalUnlock(hglobal);
        ReleaseStgMedium(&mut descriptor_medium);
    }
    paths
}

fn read_registered_image(
    data: &IDataObject,
    format_name: &str,
    default_ext: &str,
    dir: &Path,
) -> Option<PathBuf> {
    let format_id = clipboard_format(format_name);

    for lindex in [-1, 0] {
        let hglobal_etc = format_etc(format_id, TYMED_HGLOBAL.0 as u32, lindex);
        if let Ok(mut medium) = unsafe { data.GetData(&hglobal_etc) } {
            let hglobal = unsafe { medium.u.hGlobal };
            let size = unsafe { GlobalSize(hglobal) };
            let pointer = unsafe { GlobalLock(hglobal) } as *const u8;
            if !pointer.is_null() && size > 0 {
                let bytes = unsafe { std::slice::from_raw_parts(pointer, size) }.to_vec();
                unsafe {
                    let _ = GlobalUnlock(hglobal);
                    ReleaseStgMedium(&mut medium);
                }
                let name = crate::common::i18n::trf(
                    "backend.drag.chatImageFile",
                    &[
                        ("ts", crate::common::util::now_ms().to_string()),
                        ("ext", default_ext.to_string()),
                    ],
                );
                return write_bytes(dir, &name, &bytes);
            }
            unsafe {
                let _ = GlobalUnlock(hglobal);
                ReleaseStgMedium(&mut medium);
            }
        }
    }

    for lindex in [-1, 0] {
        let istream_etc = format_etc(format_id, TYMED_ISTREAM.0 as u32, lindex);
        if let Ok(mut medium) = unsafe { data.GetData(&istream_etc) } {
            let stream = unsafe { (*medium.u.pstm).clone() };
            let saved = stream.and_then(|stream| {
                let name = crate::common::i18n::trf(
                    "backend.drag.chatImageFile",
                    &[
                        ("ts", crate::common::util::now_ms().to_string()),
                        ("ext", default_ext.to_string()),
                    ],
                );
                write_stream(&stream, dir, &name)
            });
            unsafe { ReleaseStgMedium(&mut medium) };
            return saved;
        }
    }

    None
}

fn read_dib(data: &IDataObject, dir: &Path) -> Option<PathBuf> {
    for format_id in [CF_DIB_FORMAT, CF_DIBV5_FORMAT] {
        for lindex in [-1, 0] {
            let format = format_etc(format_id, TYMED_HGLOBAL.0 as u32, lindex);
            let Ok(mut medium) = (unsafe { data.GetData(&format) }) else {
                continue;
            };
            let hglobal = unsafe { medium.u.hGlobal };
            let size = unsafe { GlobalSize(hglobal) };
            let pointer = unsafe { GlobalLock(hglobal) } as *const u8;
            if pointer.is_null() || size < 40 {
                unsafe {
                    let _ = GlobalUnlock(hglobal);
                    ReleaseStgMedium(&mut medium);
                }
                continue;
            }
            let dib = unsafe { std::slice::from_raw_parts(pointer, size) }.to_vec();
            unsafe {
                let _ = GlobalUnlock(hglobal);
                ReleaseStgMedium(&mut medium);
            }
            if let Some(bmp) = dib_to_bmp(&dib) {
                let name = crate::common::i18n::trf(
                    "backend.drag.chatImageBmp",
                    &[("ts", crate::common::util::now_ms().to_string())],
                );
                return write_bytes(dir, &name, &bmp);
            }
        }
    }
    None
}

fn dib_to_bmp(dib: &[u8]) -> Option<Vec<u8>> {
    if dib.len() < 40 {
        return None;
    }
    let header_size = u32::from_le_bytes(dib[0..4].try_into().ok()?) as usize;
    if header_size < 40 || dib.len() < header_size {
        return None;
    }
    let bit_count = u16::from_le_bytes(dib[14..16].try_into().ok()?);
    let compression = u32::from_le_bytes(dib[16..20].try_into().ok()?);
    if compression != 0 && compression != 3 {
        return None;
    }
    let palette = if bit_count <= 8 {
        (1usize << bit_count) * 4
    } else if compression == 3 && header_size == 40 {
        12
    } else {
        0
    };
    let offset = 14 + header_size + palette;
    let file_size = 14 + dib.len();
    if offset > file_size {
        return None;
    }
    let mut bmp = Vec::with_capacity(file_size);
    bmp.extend_from_slice(b"BM");
    bmp.extend_from_slice(&(file_size as u32).to_le_bytes());
    bmp.extend_from_slice(&[0, 0, 0, 0]);
    bmp.extend_from_slice(&(offset as u32).to_le_bytes());
    bmp.extend_from_slice(dib);
    Some(bmp)
}

fn write_stream(stream: &IStream, dir: &Path, name: &str) -> Option<PathBuf> {
    let raw = sanitize_file_name(name);
    let has_extension = Path::new(&raw).extension().is_some();
    let mut base = if raw.is_empty() {
        crate::common::i18n::trf(
            "backend.drag.chatImageBare",
            &[("ts", crate::common::util::now_ms().to_string())],
        )
    } else {
        raw
    };
    if !has_extension {
        base.push_str(".png");
    }
    let path = unique_path(dir, &base);
    let mut file = fs::File::create(&path).ok()?;

    const MAX_BYTES: u64 = 256 * 1024 * 1024;
    let mut buffer = vec![0u8; 64 * 1024];
    let mut total = 0u64;
    loop {
        let mut read = 0u32;
        let result = unsafe {
            stream.Read(
                buffer.as_mut_ptr() as *mut c_void,
                buffer.len() as u32,
                Some(&mut read),
            )
        };
        if result.ok().is_err() {
            let _ = fs::remove_file(&path);
            return None;
        }
        if read == 0 {
            break;
        }
        total += read as u64;
        if total > MAX_BYTES || file.write_all(&buffer[..read as usize]).is_err() {
            let _ = fs::remove_file(&path);
            return None;
        }
    }
    drop(file);

    if has_extension {
        Some(path)
    } else {
        Some(rename_by_magic(path))
    }
}

fn write_bytes(dir: &Path, name: &str, bytes: &[u8]) -> Option<PathBuf> {
    let base = sanitize_file_name(name);
    let base = if base.is_empty() {
        crate::common::i18n::trf(
            "backend.drag.chatImagePng",
            &[("ts", crate::common::util::now_ms().to_string())],
        )
    } else {
        base
    };
    let path = unique_path(dir, &base);
    fs::write(&path, bytes).ok()?;
    Some(path)
}

fn sanitize_file_name(name: &str) -> String {
    let base = Path::new(name)
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("");
    base.chars()
        .map(|ch| {
            if ch.is_control() || matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*')
            {
                '_'
            } else {
                ch
            }
        })
        .collect::<String>()
        .trim()
        .trim_matches('.')
        .to_string()
}

fn unique_path(dir: &Path, name: &str) -> PathBuf {
    let candidate = dir.join(name);
    if !candidate.exists() {
        return candidate;
    }
    let path = Path::new(name);
    let stem_fallback = crate::common::i18n::tr("common.file");
    let stem = path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or(&stem_fallback);
    let extension = path.extension().and_then(|value| value.to_str());
    for index in 1..1000 {
        let next = match extension {
            Some(extension) => dir.join(format!("{stem} ({index}).{extension}")),
            None => dir.join(format!("{stem} ({index})")),
        };
        if !next.exists() {
            return next;
        }
    }
    candidate
}

fn rename_by_magic(path: PathBuf) -> PathBuf {
    let Ok(bytes) = fs::read(&path) else {
        return path;
    };
    let extension = match bytes.as_slice() {
        [0x89, 0x50, 0x4e, 0x47, ..] => "png",
        [0xff, 0xd8, 0xff, ..] => "jpg",
        [0x47, 0x49, 0x46, 0x38, ..] => "gif",
        [0x42, 0x4d, ..] => "bmp",
        [0x52, 0x49, 0x46, 0x46, _, _, _, _, 0x57, 0x45, 0x42, 0x50, ..] => "webp",
        _ => return path,
    };
    if path
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.eq_ignore_ascii_case(extension))
        .unwrap_or(false)
    {
        return path;
    }
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    let stem_fallback = crate::common::i18n::tr("backend.drag.chatImage");
    let stem = path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or(&stem_fallback);
    let target = unique_path(parent, &format!("{stem}.{extension}"));
    if fs::rename(&path, &target).is_ok() {
        target
    } else {
        path
    }
}

fn wide_file_name(buffer: &[u16; 260]) -> String {
    let length = buffer
        .iter()
        .position(|value| *value == 0)
        .unwrap_or(buffer.len());
    String::from_utf16_lossy(&buffer[..length])
}

