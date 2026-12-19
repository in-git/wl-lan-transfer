use windows::Win32::System::Com::{IDataObject, DVASPECT_CONTENT, FORMATETC};
use windows::Win32::System::DataExchange::RegisterClipboardFormatW;

pub(super) fn format_etc(cf_format: u16, tymed: u32, lindex: i32) -> FORMATETC {
    FORMATETC {
        cfFormat: cf_format,
        ptd: std::ptr::null_mut(),
        dwAspect: DVASPECT_CONTENT.0,
        lindex,
        tymed,
    }
}

pub(super) fn has_format(data: &IDataObject, cf_format: u16, tymed: u32) -> bool {
    [-1, 0].iter().any(|lindex| {
        let format = format_etc(cf_format, tymed, *lindex);
        unsafe { data.QueryGetData(&format).ok().is_ok() }
    })
}

pub(super) fn clipboard_format(name: &str) -> u16 {
    let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
    unsafe { RegisterClipboardFormatW(windows::core::PCWSTR(wide.as_ptr())) as u16 }
}

pub(super) fn wide_file_name(buffer: &[u16; 260]) -> String {
    let length = buffer
        .iter()
        .position(|value| *value == 0)
        .unwrap_or(buffer.len());
    String::from_utf16_lossy(&buffer[..length])
}
