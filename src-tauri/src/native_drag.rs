//! Windows 原生拖出支持：实现 CF_HDROP 数据对象，让聊天图片可拖到资源管理器等外部程序。
#![cfg(target_os = "windows")]

use std::path::PathBuf;

use windows::core::implement;
use windows::core::{BOOL, HRESULT, Result as WinResult};
use windows::Win32::Foundation::{GlobalFree, HGLOBAL};
use windows::Win32::Foundation::{E_NOTIMPL, POINT};
use windows::Win32::System::Com::{
    CoInitializeEx, CoUninitialize, FORMATETC, IAdviseSink, IDataObject, IDataObject_Impl,
    IEnumFORMATETC, IEnumSTATDATA, STGMEDIUM, STGMEDIUM_0, TYMED_HGLOBAL,
    COINIT_APARTMENTTHREADED,
};
use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
use windows::Win32::System::Ole::{
    DoDragDrop, DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_NONE, IDropSource, IDropSource_Impl,
};
use windows::Win32::System::SystemServices::MODIFIERKEYS_FLAGS;
use windows::Win32::UI::Shell::DROPFILES;

const CF_HDROP: u16 = 15;
const MK_LBUTTON: u32 = 0x0001;
const DRAGDROP_S_CANCEL: i32 = 0x00040101;
const DRAGDROP_S_DROP: i32 = 0x00040100;
const DRAGDROP_S_USEDEFAULTCURSORS: i32 = 0x00040102;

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
            .map_err(|err| format!("分配拖拽内存失败：{err}"))?;
        let pointer = GlobalLock(memory) as *mut u8;
        if pointer.is_null() {
            return Err("锁定拖拽内存失败".to_string());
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

#[implement(IDataObject)]
struct FileDataObject {
    hglobal: HGLOBAL,
}

impl IDataObject_Impl for FileDataObject_Impl {
    fn GetData(&self, format: *const FORMATETC) -> WinResult<STGMEDIUM> {
        unsafe {
            if format.is_null() || (*format).cfFormat != CF_HDROP {
                return Err(windows::Win32::Foundation::DV_E_FORMATETC.into());
            }
        }
        Ok(STGMEDIUM {
            tymed: TYMED_HGLOBAL.0 as u32,
            u: STGMEDIUM_0 {
                hGlobal: self.hglobal,
            },
            pUnkForRelease: std::mem::ManuallyDrop::new(None),
        })
    }

    fn GetDataHere(&self, _format: *const FORMATETC, _medium: *mut STGMEDIUM) -> WinResult<()> {
        Err(HRESULT(E_NOTIMPL.0).into())
    }

    fn QueryGetData(&self, format: *const FORMATETC) -> HRESULT {
        unsafe {
            if format.is_null() || (*format).cfFormat != CF_HDROP {
                return HRESULT(windows::Win32::Foundation::DV_E_FORMATETC.0);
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
        Err(HRESULT(E_NOTIMPL.0).into())
    }

    fn DAdvise(
        &self,
        _format: *const FORMATETC,
        _flags: u32,
        _sink: windows::core::Ref<IAdviseSink>,
    ) -> WinResult<u32> {
        Err(HRESULT(E_NOTIMPL.0).into())
    }

    fn DUnadvise(&self, _connection: u32) -> WinResult<()> {
        Err(HRESULT(E_NOTIMPL.0).into())
    }

    fn EnumDAdvise(&self) -> WinResult<IEnumSTATDATA> {
        Err(HRESULT(E_NOTIMPL.0).into())
    }
}

#[implement(IDropSource)]
struct FileDropSource;

impl IDropSource_Impl for FileDropSource_Impl {
    fn QueryContinueDrag(&self, escape_pressed: BOOL, key_state: MODIFIERKEYS_FLAGS) -> HRESULT {
        if escape_pressed.as_bool() {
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

/// 在 STA 线程启动原生拖放循环（阻塞至拖拽结束）
pub fn start_native_drag(paths: Vec<PathBuf>) -> Result<(), String> {
    if paths.is_empty() {
        return Ok(());
    }

    std::thread::spawn(move || {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            if let Ok(hglobal) = build_hdrop(&paths) {
                let data: IDataObject = FileDataObject { hglobal }.into();
                let source: IDropSource = FileDropSource.into();
                let mut effect = DROPEFFECT_NONE;
                let _ = DoDragDrop(&data, &source, DROPEFFECT_COPY, &mut effect);
                let _ = GlobalFree(Some(hglobal));
            }
            CoUninitialize();
        }
    });

    Ok(())
}
