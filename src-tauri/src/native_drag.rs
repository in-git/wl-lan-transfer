//! Windows 原生拖出支持：同时提供 CF_HDROP（文件路径）、PNG、CF_DIB / CF_DIBV5（位图），
//! 让资源管理器识别为图片文件，也让聊天输入框 / 编辑器识别为真正的图片。
#![cfg(target_os = "windows")]

use std::io::Cursor;
use std::path::{Path, PathBuf};

use image::{ImageFormat, ImageReader};
use windows::core::{implement, BOOL, HRESULT, Result as WinResult};
use windows::Win32::Foundation::{GlobalFree, HGLOBAL, POINT, DV_E_FORMATETC, E_NOTIMPL};
use windows::Win32::System::Com::{
    IDataObject, IDataObject_Impl, IEnumFORMATETC, IEnumFORMATETC_Impl, STGMEDIUM, STGMEDIUM_0,
    DVASPECT_CONTENT, FORMATETC, TYMED_HGLOBAL,
};
use windows::Win32::System::DataExchange::RegisterClipboardFormatW;
use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
use windows::Win32::System::Ole::{
    DoDragDrop, DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_NONE, IDropSource, IDropSource_Impl,
    OleInitialize, OleUninitialize,
};
use windows::Win32::System::SystemServices::MODIFIERKEYS_FLAGS;
use windows::Win32::UI::Shell::DROPFILES;

use crate::t;

const CF_HDROP: u16 = 15;
const CF_DIB: u16 = 8;
const CF_DIBV5: u16 = 17;
const MK_LBUTTON: u32 = 0x0001;
const MK_RBUTTON: u32 = 0x0002;
const DRAGDROP_S_CANCEL: i32 = 0x00040101;
const DRAGDROP_S_DROP: i32 = 0x00040100;
const DRAGDROP_S_USEDEFAULTCURSORS: i32 = 0x00040102;
const S_FALSE: i32 = 1;

fn make_format(cf_format: u16) -> FORMATETC {
    FORMATETC {
        cfFormat: cf_format,
        ptd: std::ptr::null_mut(),
        dwAspect: DVASPECT_CONTENT.0 as u32,
        lindex: -1,
        tymed: TYMED_HGLOBAL.0 as u32,
    }
}

fn hglobal_from_bytes(bytes: &[u8]) -> Result<HGLOBAL, String> {
    unsafe {
        let memory = GlobalAlloc(GMEM_MOVEABLE, bytes.len())
            .map_err(|err| t!("backend.drag.allocFailed", err = err))?;
        let pointer = GlobalLock(memory) as *mut u8;
        if pointer.is_null() {
            let _ = GlobalFree(Some(memory));
            return Err(t!("backend.drag.lockFailed"));
        }
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), pointer, bytes.len());
        let _ = GlobalUnlock(memory);
        Ok(memory)
    }
}

fn build_hdrop(paths: &[PathBuf]) -> Result<HGLOBAL, String> {
    let wide_paths: Vec<Vec<u16>> = paths
        .iter()
        .map(|path| {
            let mut wide = path.to_string_lossy().encode_utf16().collect::<Vec<_>>();
            wide.push(0);
            wide
        })
        .collect();

    let header_size = std::mem::size_of::<DROPFILES>();
    let total_size = header_size
        + wide_paths.iter().map(|item| item.len() * 2).sum::<usize>()
        + 2;

    unsafe {
        let memory = GlobalAlloc(GMEM_MOVEABLE, total_size)
            .map_err(|err| t!("backend.drag.allocFailed", err = err))?;
        let pointer = GlobalLock(memory) as *mut u8;
        if pointer.is_null() {
            let _ = GlobalFree(Some(memory));
            return Err(t!("backend.drag.lockFailed"));
        }

        let drop_files = pointer as *mut DROPFILES;
        (*drop_files).pFiles = header_size as u32;
        (*drop_files).pt = POINT { x: 0, y: 0 };
        (*drop_files).fNC = BOOL(0);
        (*drop_files).fWide = BOOL(1);

        let mut offset = header_size;
        for wide in &wide_paths {
            for unit in wide {
                std::ptr::copy_nonoverlapping(unit.to_le_bytes().as_ptr(), pointer.add(offset), 2);
                offset += 2;
            }
        }
        std::ptr::write(pointer.add(offset) as *mut u16, 0);
        let _ = GlobalUnlock(memory);
        Ok(memory)
    }
}

fn bitmap_info_header(width: u32, height: u32, image_size: u32) -> Vec<u8> {
    let mut header = Vec::with_capacity(40);
    header.extend_from_slice(&40u32.to_le_bytes());
    header.extend_from_slice(&(width as i32).to_le_bytes());
    header.extend_from_slice(&(height as i32).to_le_bytes());
    header.extend_from_slice(&1u16.to_le_bytes());
    header.extend_from_slice(&32u16.to_le_bytes());
    header.extend_from_slice(&0u32.to_le_bytes());
    header.extend_from_slice(&image_size.to_le_bytes());
    header.extend_from_slice(&0i32.to_le_bytes());
    header.extend_from_slice(&0i32.to_le_bytes());
    header.extend_from_slice(&0u32.to_le_bytes());
    header.extend_from_slice(&0u32.to_le_bytes());
    header
}

fn bitmap_v5_header(width: u32, height: u32, image_size: u32) -> Vec<u8> {
    let mut header = vec![0u8; 124];
    header[0..4].copy_from_slice(&124u32.to_le_bytes());
    header[4..8].copy_from_slice(&(width as i32).to_le_bytes());
    header[8..12].copy_from_slice(&(height as i32).to_le_bytes());
    header[12..14].copy_from_slice(&1u16.to_le_bytes());
    header[14..16].copy_from_slice(&32u16.to_le_bytes());
    header[20..24].copy_from_slice(&image_size.to_le_bytes());
    header[40..44].copy_from_slice(&0x00ff0000u32.to_le_bytes());
    header[44..48].copy_from_slice(&0x0000ff00u32.to_le_bytes());
    header[48..52].copy_from_slice(&0x000000ffu32.to_le_bytes());
    header[52..56].copy_from_slice(&0xff000000u32.to_le_bytes());
    header[56..60].copy_from_slice(&0x57696e20u32.to_le_bytes());
    header[108..112].copy_from_slice(&1u32.to_le_bytes());
    header
}

fn decode_image(path: &Path) -> Result<(Vec<u8>, Vec<u8>, Vec<u8>), String> {
    let image = ImageReader::open(path)
        .map_err(|err| t!("backend.drag.openImageFailed", err = err))?
        .with_guessed_format()
        .map_err(|err| t!("backend.drag.imageFormatFailed", err = err))?
        .decode()
        .map_err(|err| t!("backend.drag.imageDecodeFailed", err = err))?
        .to_rgba8();
    let (width, height) = image.dimensions();
    if width == 0 || height == 0 {
        return Err(t!("backend.drag.imageSizeInvalid"));
    }

    let mut png = Vec::new();
    image::DynamicImage::ImageRgba8(image.clone())
        .write_to(&mut Cursor::new(&mut png), ImageFormat::Png)
        .map_err(|err| t!("backend.drag.pngEncodeFailed", err = err))?;

    let stride = (width as usize).saturating_mul(4);
    let image_size = (stride as u32).saturating_mul(height);
    let mut pixels = Vec::with_capacity(stride * height as usize);
    for y in (0..height as usize).rev() {
        for x in 0..width as usize {
            let pixel = image.get_pixel(x as u32, y as u32);
            pixels.extend_from_slice(&[pixel[2], pixel[1], pixel[0], pixel[3]]);
        }
    }

    let mut dib = bitmap_info_header(width, height, image_size);
    dib.extend_from_slice(&pixels);
    let mut dibv5 = bitmap_v5_header(width, height, image_size);
    dibv5.extend_from_slice(&pixels);

    Ok((png, dib, dibv5))
}

#[derive(Clone)]
struct DragData {
    hdrop: HGLOBAL,
    png: Option<HGLOBAL>,
    dib: Option<HGLOBAL>,
    dibv5: Option<HGLOBAL>,
    png_format: u16,
    formats: Vec<u16>,
}

impl DragData {
    fn medium(&self, hglobal: HGLOBAL) -> STGMEDIUM {
        STGMEDIUM {
            tymed: TYMED_HGLOBAL.0 as u32,
            u: STGMEDIUM_0 {
                hGlobal: hglobal,
            },
            pUnkForRelease: std::mem::ManuallyDrop::new(None),
        }
    }

    fn supports(&self, cf_format: u16) -> bool {
        self.formats.contains(&cf_format)
    }

    fn free(self) {
        unsafe {
            let _ = GlobalFree(Some(self.hdrop));
            if let Some(hglobal) = self.png {
                let _ = GlobalFree(Some(hglobal));
            }
            if let Some(hglobal) = self.dib {
                let _ = GlobalFree(Some(hglobal));
            }
            if let Some(hglobal) = self.dibv5 {
                let _ = GlobalFree(Some(hglobal));
            }
        }
    }
}

#[implement(IDataObject)]
struct FileDataObject {
    data: DragData,
}

impl IDataObject_Impl for FileDataObject_Impl {
    fn GetData(&self, format: *const FORMATETC) -> WinResult<STGMEDIUM> {
        unsafe {
            if format.is_null() {
                return Err(DV_E_FORMATETC.into());
            }
            let cf_format = (*format).cfFormat;
            if !self.data.supports(cf_format) {
                return Err(DV_E_FORMATETC.into());
            }
            let hglobal = match cf_format {
                CF_HDROP => self.data.hdrop,
                CF_DIB => self.data.dib.ok_or(DV_E_FORMATETC)?,
                CF_DIBV5 => self.data.dibv5.ok_or(DV_E_FORMATETC)?,
                value if value == self.data.png_format => {
                    self.data.png.ok_or(DV_E_FORMATETC)?
                }
                _ => return Err(DV_E_FORMATETC.into()),
            };
            Ok(self.data.medium(hglobal))
        }
    }

    fn GetDataHere(&self, _format: *const FORMATETC, _medium: *mut STGMEDIUM) -> WinResult<()> {
        Err(HRESULT(E_NOTIMPL.0).into())
    }

    fn QueryGetData(&self, format: *const FORMATETC) -> HRESULT {
        unsafe {
            if format.is_null() || !self.data.supports((*format).cfFormat) {
                return HRESULT(DV_E_FORMATETC.0);
            }
        }
        HRESULT(0)
    }

    fn GetCanonicalFormatEtc(
        &self,
        _format_in: *const FORMATETC,
        _format_out: *mut FORMATETC,
    ) -> HRESULT {
        HRESULT(E_NOTIMPL.0)
    }

    fn SetData(
        &self,
        _format: *const FORMATETC,
        _medium: *const STGMEDIUM,
        _release: BOOL,
    ) -> WinResult<()> {
        Err(HRESULT(E_NOTIMPL.0).into())
    }

    fn EnumFormatEtc(&self, _direction: u32) -> WinResult<IEnumFORMATETC> {
        let formats = self
            .data
            .formats
            .iter()
            .map(|format| make_format(*format))
            .collect();
        Ok(FormatEnum { formats, index: 0 }.into())
    }

    fn DAdvise(
        &self,
        _format: *const FORMATETC,
        _flags: u32,
        _sink: windows::core::Ref<windows::Win32::System::Com::IAdviseSink>,
    ) -> WinResult<u32> {
        Err(HRESULT(E_NOTIMPL.0).into())
    }

    fn DUnadvise(&self, _connection: u32) -> WinResult<()> {
        Err(HRESULT(E_NOTIMPL.0).into())
    }

    fn EnumDAdvise(&self) -> WinResult<windows::Win32::System::Com::IEnumSTATDATA> {
        Err(HRESULT(E_NOTIMPL.0).into())
    }
}

#[implement(IEnumFORMATETC)]
struct FormatEnum {
    formats: Vec<FORMATETC>,
    index: usize,
}

impl IEnumFORMATETC_Impl for FormatEnum_Impl {
    fn Next(&self, celt: u32, rgelt: *mut FORMATETC, pceltfetched: *mut u32) -> HRESULT {
        if rgelt.is_null() {
            return HRESULT(DV_E_FORMATETC.0);
        }
        let remaining = self.formats.len().saturating_sub(self.index);
        let count = remaining.min(celt as usize);
        unsafe {
            std::ptr::copy_nonoverlapping(
                self.formats[self.index..self.index + count].as_ptr(),
                rgelt,
                count,
            );
            if !pceltfetched.is_null() {
                *pceltfetched = count as u32;
            }
        }
        if count == celt as usize {
            HRESULT(0)
        } else {
            HRESULT(S_FALSE)
        }
    }

    fn Skip(&self, _celt: u32) -> WinResult<()> {
        // COM 枚举器不可变，Skip 通过共享索引无法实现，直接返回末尾语义。
        Ok(())
    }

    fn Reset(&self) -> WinResult<()> {
        Ok(())
    }

    fn Clone(&self) -> WinResult<IEnumFORMATETC> {
        Ok(FormatEnum {
            formats: self.formats.clone(),
            index: 0,
        }
        .into())
    }
}

#[implement(IDropSource)]
struct FileDropSource;

impl IDropSource_Impl for FileDropSource_Impl {
    fn QueryContinueDrag(&self, escape_pressed: BOOL, key_state: MODIFIERKEYS_FLAGS) -> HRESULT {
        if escape_pressed.as_bool() {
            return HRESULT(DRAGDROP_S_CANCEL);
        }
        // 拖拽过程中按下鼠标右键取消本次拖拽
        if key_state.0 & MK_RBUTTON != 0 {
            return HRESULT(DRAGDROP_S_CANCEL);
        }
        if key_state.0 & MK_LBUTTON == 0 {
            return HRESULT(DRAGDROP_S_DROP);
        }
        HRESULT(0)
    }

    fn GiveFeedback(&self, _effect: DROPEFFECT) -> HRESULT {
        HRESULT(DRAGDROP_S_USEDEFAULTCURSORS)
    }
}

/// 在当前线程同步启动原生拖放循环，阻塞至拖拽结束。
pub fn start_native_drag(app: tauri::AppHandle, paths: Vec<PathBuf>) -> Result<(), String> {
    if paths.is_empty() {
        return Ok(());
    }

    use tauri::Emitter;
    unsafe {
        let _ = app.emit("native-drag-log", format!("thread started, paths={:?}", paths));
        let ole_hr = OleInitialize(None);
        let _ = app.emit("native-drag-log", format!("OleInitialize hr={:?}", ole_hr));

        let png_format = RegisterClipboardFormatW(windows::core::w!("PNG")) as u16;
        let mut formats = vec![CF_HDROP];
        let mut png = None;
        let mut dib = None;
        let mut dibv5 = None;

        if let Ok(path) = paths.first().ok_or_else(|| t!("backend.drag.noFiles")) {
            let _ = app.emit("native-drag-log", format!("decode_image: {:?}", path));
            match decode_image(path) {
                Ok((png_bytes, dib_bytes, dibv5_bytes)) => {
                    let _ = app.emit("native-drag-log", format!("image decoded, png={}B", png_bytes.len()));
                    png = hglobal_from_bytes(&png_bytes).ok();
                    dib = hglobal_from_bytes(&dib_bytes).ok();
                    dibv5 = hglobal_from_bytes(&dibv5_bytes).ok();
                    formats.extend_from_slice(&[png_format, CF_DIB, CF_DIBV5]);
                }
                Err(err) => {
                    let _ = app.emit("native-drag-log", format!("decode_image failed: {err}"));
                }
            }
        }

        let _ = app.emit("native-drag-log", "build_hdrop...".to_string());
        if let Ok(hdrop) = build_hdrop(&paths) {
            let data = DragData {
                hdrop,
                png,
                dib,
                dibv5,
                png_format,
                formats,
            };

            let object: IDataObject = FileDataObject {
                data: data.clone(),
            }
            .into();
            let source: IDropSource = FileDropSource.into();
            let mut effect = DROPEFFECT_NONE;
            let _ = app.emit("native-drag-log", "DoDragDrop start".to_string());
            let hr = DoDragDrop(&object, &source, DROPEFFECT_COPY, &mut effect);
            let _ = app.emit("native-drag-log", format!("DoDragDrop returned, hr={:?}, effect={:?}", hr, effect));
            data.free();
        }

        OleUninitialize();
        let _ = app.emit("native-drag-end", ());
    }

    Ok(())
}
