use std::path::PathBuf;
use std::sync::Arc;

use tauri::{
    AppHandle, Emitter, PhysicalPosition, PhysicalSize, Position, Size, State,
};

use crate::core::state::AppState;

use super::hover::start_hover_tracker;
use super::overlay::ensure_overlay;
use super::state::{capture_origin, capture_slot, stop_hover_tracker, timestamp, CaptureInfo};

/// 截取整个虚拟桌面（含多显示器），并打开全屏框选窗口
/// 点击截图按钮或按下快捷键后启动截图
#[tauri::command]
pub async fn start_screenshot(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<CaptureInfo, String> {
    begin_capture(app, state.data_dir.clone()).await
}

/// 启动截图核心逻辑：截屏、复用浮层并展示
pub async fn begin_capture(app: AppHandle, data_dir: PathBuf) -> Result<CaptureInfo, String> {
    if let Some(old) = capture_slot().lock().unwrap().take() {
        let _ = std::fs::remove_file(old.path);
    }
    stop_hover_tracker();

    // 截屏与窗口创建并行，临时图用 BMP 避免 PNG 编码耗时
    let capture = tauri::async_runtime::spawn_blocking(move || {
        let (image, x, y) = capture_virtual_screen()?;
        let dir = data_dir.join("screenshots");
        std::fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
        let full_path = dir.join(format!("full-{}.bmp", timestamp()));
        image
            .save(&full_path)
            .map_err(|err| crate::t!("backend.screenshot.saveFailed", err = err))?;
        Ok::<_, String>((
            CaptureInfo {
                path: full_path.to_string_lossy().to_string(),
                width: image.width(),
                height: image.height(),
            },
            x,
            y,
        ))
    });

    let overlay = match ensure_overlay(&app) {
        Ok(window) => window,
        Err(err) => {
            if let Ok(Ok((info, _, _))) = capture.await {
                let _ = std::fs::remove_file(&info.path);
            }
            return Err(err);
        }
    };

    let (info, x, y) = capture.await.map_err(|err| err.to_string())??;
    if let Some(old) = capture_slot().lock().unwrap().replace(info.clone()) {
        let _ = std::fs::remove_file(old.path);
    }
    *capture_origin().lock().unwrap() = (x, y);

    overlay
        .set_position(Position::Physical(PhysicalPosition::new(x, y)))
        .map_err(|err| err.to_string())?;
    overlay
        .set_size(Size::Physical(PhysicalSize::new(info.width, info.height)))
        .map_err(|err| err.to_string())?;
    let _ = app.emit_to("screenshot", "screenshot-refresh", info.clone());
    overlay.show().map_err(|err| err.to_string())?;
    overlay.set_focus().map_err(|err| err.to_string())?;
    // 窗口显示后再推送一次，确保隐藏期间丢失的事件被补发
    let _ = app.emit_to("screenshot", "screenshot-refresh", info.clone());
    start_hover_tracker(&app);

    Ok(info)
}

#[cfg(target_os = "windows")]
fn capture_virtual_screen() -> Result<(image::RgbaImage, i32, i32), String> {
    use windows::core::{w, PCWSTR};
    use windows::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, CreateDCW, DeleteDC, DeleteObject,
        GetDIBits, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, SRCCOPY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN,
        SM_YVIRTUALSCREEN,
    };

    unsafe {
        let x = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let y = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let width = GetSystemMetrics(SM_CXVIRTUALSCREEN);
        let height = GetSystemMetrics(SM_CYVIRTUALSCREEN);
        if width <= 0 || height <= 0 {
            return Err(crate::t!("backend.screenshot.captureFailed"));
        }

        let screen = CreateDCW(w!("DISPLAY"), PCWSTR::null(), PCWSTR::null(), None);
        if screen.is_invalid() {
            return Err(crate::t!("backend.screenshot.captureFailed"));
        }
        let mem = CreateCompatibleDC(Some(screen));
        let bitmap = CreateCompatibleBitmap(screen, width, height);
        let previous = SelectObject(mem, bitmap.into());

        let mut result: Result<image::RgbaImage, String> =
            Err(crate::t!("backend.screenshot.captureFailed"));
        if BitBlt(mem, 0, 0, width, height, Some(screen), x, y, SRCCOPY).is_ok() {
            let mut info = BITMAPINFO::default();
            info.bmiHeader = BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            };
            let mut buffer = vec![0u8; (width as usize) * (height as usize) * 4];
            let lines = GetDIBits(
                mem,
                bitmap,
                0,
                height as u32,
                Some(buffer.as_mut_ptr() as *mut _),
                &mut info,
                DIB_RGB_COLORS,
            );
            if lines != 0 {
                for pixel in buffer.chunks_exact_mut(4) {
                    pixel.swap(0, 2);
                    pixel[3] = 255;
                }
                if let Some(image) =
                    image::RgbaImage::from_raw(width as u32, height as u32, buffer)
                {
                    result = Ok(image);
                }
            }
        }

        SelectObject(mem, previous);
        let _ = DeleteObject(bitmap.into());
        let _ = DeleteDC(mem);
        let _ = DeleteDC(screen);
        result.map(|image| (image, x, y))
    }
}

#[cfg(not(target_os = "windows"))]
fn capture_virtual_screen() -> Result<(image::RgbaImage, i32, i32), String> {
    Err("screenshot is only supported on windows".to_string())
}
