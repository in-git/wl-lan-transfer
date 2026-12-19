use std::ffi::c_void;
use std::path::{Path, PathBuf};

use windows::Win32::System::Com::{
    IDataObject, STREAM_SEEK_SET, TYMED_HGLOBAL, TYMED_ISTREAM,
};
use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
use windows::Win32::System::Ole::ReleaseStgMedium;
use windows::Win32::UI::Shell::{DragQueryFileW, FILEDESCRIPTORW, HDROP};

use super::formats::{clipboard_format, format_etc, has_format, wide_file_name};
use super::log::drag_log;
use super::{CF_DIBV5_FORMAT, CF_DIB_FORMAT, CF_HDROP_FORMAT, IMAGE_PROBE_LIMIT, MAGIC_PROBE_LIMIT};

pub(super) fn can_accept(data: &IDataObject) -> bool {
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
pub(super) fn should_show_drop_panel(data: &IDataObject) -> bool {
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
