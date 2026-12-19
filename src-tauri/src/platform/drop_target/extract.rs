use std::ffi::c_void;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use windows::Win32::System::Com::{IDataObject, IStream, TYMED_HGLOBAL, TYMED_ISTREAM};
use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
use windows::Win32::System::Ole::ReleaseStgMedium;
use windows::Win32::UI::Shell::FILEDESCRIPTORW;

use super::formats::{clipboard_format, format_etc, wide_file_name};
use super::hdrop::read_hdrop;
use super::{CF_DIBV5_FORMAT, CF_DIB_FORMAT};

pub(super) fn extract_files(data: &IDataObject, dir: &Path) -> Vec<PathBuf> {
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
