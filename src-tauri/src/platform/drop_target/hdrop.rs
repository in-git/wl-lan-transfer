use std::ffi::c_void;
use std::path::PathBuf;

use windows::Win32::System::Com::{IDataObject, TYMED_HGLOBAL};
use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
use windows::Win32::System::Ole::ReleaseStgMedium;
use windows::Win32::UI::Shell::{DragFinish, DragQueryFileW, HDROP};

use super::formats::{clipboard_format, format_etc};
use super::CF_HDROP_FORMAT;

/// DROPFILES 头部长度：pFiles(4) + pt(8) + fNC(4) + fWide(4)
const DROPFILES_HEADER_SIZE: usize = 20;

pub(super) struct HdropHeader {
    /// 路径列表在缓冲中的字节偏移
    pub(super) p_files: usize,
    /// 顶层项数量（仅统计，不构造字符串）
    pub(super) count: usize,
}

impl HdropHeader {
    pub(super) fn parse(bytes: &[u8]) -> Option<Self> {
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
pub(super) fn read_hdrop_bytes(data: &IDataObject) -> Option<Vec<u8>> {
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
pub(super) fn parse_hdrop_wide(data: &[u8], max_paths: usize) -> Vec<PathBuf> {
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

/// 拖入瞬间的轻量探测：返回顶层项数，以及顶层项里是否包含文件夹。
/// 只探测前 8 个路径，避免慢盘 / UNC 路径把拖放回调拖住。
pub(super) fn drop_hint(data: &IDataObject) -> (usize, bool) {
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

pub(super) fn read_hdrop(data: &IDataObject) -> Vec<PathBuf> {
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
