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
    IDataObject, IStream, DVASPECT_CONTENT, FORMATETC, TYMED_HGLOBAL, TYMED_ISTREAM,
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

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DropPayload {
    paths: Vec<String>,
    /// 与 paths 一一对应的相对路径（相对拖入项父目录），用于接收端镜像目录结构
    rel_paths: Vec<String>,
    x: i32,
    y: i32,
}

#[derive(Clone, serde::Serialize)]
struct DragPos {
    x: i32,
    y: i32,
}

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
        let accepted = pdataobj
            .as_ref()
            .map(can_accept)
            .unwrap_or(false);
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
            let _ = self.app.emit("external-drag", "enter");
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
            if now.saturating_sub(last) >= 50 {
                self.last_over_ms.store(now, Ordering::SeqCst);
                let _ = self.app.emit("external-drag-over", DragPos { x: pt.x, y: pt.y });
            }
        }
        Ok(())
    }

    fn DragLeave(&self) -> windows::core::Result<()> {
        self.accepted.store(false, Ordering::SeqCst);
        let _ = self.app.emit("external-drag", "leave");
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
        if !accepted {
            return Ok(());
        }

        let paths = match pdataobj.as_ref() {
            Some(data) => extract_files(data, &inbox_dir(&self.app)),
            None => Vec::new(),
        };

        // 文件夹展开可能遍历大量条目，放到后台线程避免阻塞拖放回调
        let app = self.app.clone();
        let x = pt.x;
        let y = pt.y;
        std::thread::spawn(move || {
            let expanded = expand_directories(paths);
            if expanded.is_empty() {
                let _ = app.emit("notice", crate::common::i18n::tr("backend.drag.dropUnsupported"));
            } else {
                let (files, rels): (Vec<PathBuf>, Vec<String>) =
                    expanded.into_iter().unzip();
                let payload = DropPayload {
                    paths: files
                        .iter()
                        .map(|path| path.to_string_lossy().to_string())
                        .collect(),
                    rel_paths: rels,
                    x,
                    y,
                };
                let _ = app.emit("external-drop", payload);
            }
            let _ = app.emit("external-drag", "leave");
        });
        Ok(())
    }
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

/// 相对拖入项父目录的相对路径，统一用 / 分隔；无法归位时退化为文件名
fn rel_string(path: &Path, base: Option<&Path>) -> String {
    let rel = base
        .and_then(|base| path.strip_prefix(base).ok())
        .filter(|rel| !rel.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new(path.file_name().unwrap_or_default()));
    rel.to_string_lossy().replace('\\', "/")
}

/// 把拖入的文件夹递归展开为其中的普通文件，并记录保留目录结构的相对路径
fn expand_directories(paths: Vec<PathBuf>) -> Vec<(PathBuf, String)> {
    const MAX_DEPTH: usize = 32;
    let mut files = Vec::new();
    for path in paths {
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if meta.is_dir() {
            let base = path.parent().map(Path::to_path_buf);
            collect_dir_files(&path, base.as_deref(), &mut files, 0, MAX_DEPTH);
        } else if meta.is_file() {
            let rel = rel_string(&path, path.parent());
            files.push((path, rel));
        }
    }
    files
}

fn collect_dir_files(
    dir: &Path,
    base: Option<&Path>,
    out: &mut Vec<(PathBuf, String)>,
    depth: usize,
    max_depth: usize,
) {
    if depth > max_depth {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    // 跳过符号链接，避免目录环导致无限递归
    let mut entries: Vec<PathBuf> = entries
        .flatten()
        .filter(|entry| !entry.file_type().map(|kind| kind.is_symlink()).unwrap_or(true))
        .map(|entry| entry.path())
        .collect();
    entries.sort();
    for path in entries {
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if meta.is_dir() {
            collect_dir_files(&path, base, out, depth + 1, max_depth);
        } else if meta.is_file() {
            let rel = rel_string(&path, base);
            out.push((path, rel));
        }
    }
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
