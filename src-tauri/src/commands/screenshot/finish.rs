use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, Emitter, State};

use crate::core::state::AppState;

use super::overlay::{disable_transitions, hide_overlay, restore_main_focus};
use super::state::{capture_origin, capture_slot, timestamp, CaptureInfo, CropRect};

/// 框选窗口读取当前截图信息
#[tauri::command]
pub fn screenshot_capture() -> Option<CaptureInfo> {
    capture_slot().lock().unwrap().clone()
}

/// 关闭当前窗口的系统过渡动画；贴图窗口在显示前调用，避免出现打开动效
#[tauri::command]
pub fn disable_window_transitions(window: tauri::WebviewWindow) {
    disable_transitions(&window);
}

/// 按框选区域裁剪并保存截图，完成后通知主窗口插入待发送预览
#[tauri::command]
pub async fn finish_screenshot(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    rect: CropRect,
) -> Result<String, String> {
    let info = capture_slot()
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| crate::t!("backend.screenshot.expired"))?;
    let data_dir = state.data_dir.clone();

    // 裁剪、编码与剪贴板写入均为阻塞操作，放到后台线程避免卡住主线程
    let task = tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        use image::ImageEncoder;
        use image::codecs::png::{CompressionType, FilterType, PngEncoder};

        let image = image::open(&info.path)
            .map_err(|err| crate::t!("backend.screenshot.readFailed", err = err))?;

        let x = rect.x.min(image.width().saturating_sub(1));
        let y = rect.y.min(image.height().saturating_sub(1));
        let width = rect.width.min(image.width() - x).max(1);
        let height = rect.height.min(image.height() - y).max(1);

        let dir = data_dir.join("screenshots");
        std::fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
        let target = dir.join(format!("screenshot-{}.png", timestamp()));
        let cropped = image.crop_imm(x, y, width, height);
        {
            let file = std::fs::File::create(&target)
                .map_err(|err| crate::t!("backend.screenshot.saveFailed", err = err))?;
            let writer = std::io::BufWriter::new(file);
            PngEncoder::new_with_quality(writer, CompressionType::Fast, FilterType::Sub)
                .write_image(
                    cropped.as_bytes(),
                    cropped.width(),
                    cropped.height(),
                    cropped.color().into(),
                )
                .map_err(|err| crate::t!("backend.screenshot.saveFailed", err = err))?;
        }
        let _ = copy_image_to_clipboard(&cropped, Some(&target));

        let _ = std::fs::remove_file(&info.path);
        *capture_slot().lock().unwrap() = None;
        Ok(target.to_string_lossy().to_string())
    });

    // 立即收起浮层；完成后默认不拉起主窗口，由用户自行切回查看
    hide_overlay(&app);

    let path = task.await.map_err(|err| err.to_string())??;
    let _ = app.emit_to("main", "screenshot-captured", serde_json::json!({ "path": path }));
    Ok(path)
}

/// 把框选区域压缩后收藏为富文本便签
#[tauri::command]
pub fn favorite_screenshot(
    state: State<'_, Arc<AppState>>,
    rect: CropRect,
    title: String,
) -> Result<(), String> {
    use base64::Engine;
    use image::codecs::jpeg::JpegEncoder;
    use image::ImageEncoder;

    let info = capture_slot()
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| crate::t!("backend.screenshot.expired"))?;
    let image = image::open(&info.path)
        .map_err(|err| crate::t!("backend.screenshot.readFailed", err = err))?;
    let x = rect.x.min(image.width().saturating_sub(1));
    let y = rect.y.min(image.height().saturating_sub(1));
    let width = rect.width.min(image.width() - x).max(1);
    let height = rect.height.min(image.height() - y).max(1);
    let cropped = image.crop_imm(x, y, width, height);

    let max = 1600u32;
    let (crop_w, crop_h) = (cropped.width(), cropped.height());
    let resized = if crop_w > max || crop_h > max {
        let scale = max as f32 / crop_w.max(crop_h) as f32;
        let new_w = ((crop_w as f32 * scale).round() as u32).max(1);
        let new_h = ((crop_h as f32 * scale).round() as u32).max(1);
        image::DynamicImage::ImageRgba8(image::imageops::resize(
            &cropped.to_rgba8(),
            new_w,
            new_h,
            image::imageops::FilterType::Lanczos3,
        ))
    } else {
        cropped
    };
    let rgb = resized.to_rgb8();

    let mut bytes = Vec::new();
    JpegEncoder::new_with_quality(&mut bytes, 82)
        .write_image(rgb.as_raw(), rgb.width(), rgb.height(), image::ExtendedColorType::Rgb8)
        .map_err(|err| crate::t!("backend.screenshot.saveFailed", err = err))?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    let content = format!(
        "<div data-lanlink-rich=\"1\"><span class=\"composer-image-item\"><img class=\"composer-image\" src=\"data:image/jpeg;base64,{encoded}\" alt=\"\" /></span></div>"
    );
    state.notes.create(
        title,
        content,
        "#8e8e93".to_string(),
        "screenshot".to_string(),
        None,
        String::new(),
    );
    Ok(())
}

/// 把框选区域保存为 PNG 到接收目录的截图文件夹，返回图片路径与屏幕物理坐标/尺寸，
/// 贴图窗口由前端创建（Rust 异步命令里建窗口在 Windows 上会阻塞死锁）
#[tauri::command]
pub async fn pin_screenshot(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    rect: CropRect,
) -> Result<serde_json::Value, String> {
    let info = capture_slot()
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| crate::t!("backend.screenshot.expired"))?;
    let (origin_x, origin_y) = *capture_origin().lock().unwrap();
    let receive_dir = state.download_dir.read().unwrap().clone();
    let full_path = info.path.clone();

    // 裁剪与编码为阻塞操作，放到后台线程避免卡住主线程
    let task = tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        use image::ImageEncoder;
        use image::codecs::png::{CompressionType, FilterType, PngEncoder};

        let image = image::open(&full_path)
            .map_err(|err| crate::t!("backend.screenshot.readFailed", err = err))?;
        let x = rect.x.min(image.width().saturating_sub(1));
        let y = rect.y.min(image.height().saturating_sub(1));
        let width = rect.width.min(image.width() - x).max(1);
        let height = rect.height.min(image.height() - y).max(1);
        let cropped = image.crop_imm(x, y, width, height);

        // 贴图存入接收目录下的截图文件夹，作为截图记录保留
        let dir = receive_dir.join("截图");
        std::fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
        let target = dir.join(format!("screenshot-{}.png", timestamp()));
        {
            let file = std::fs::File::create(&target)
                .map_err(|err| crate::t!("backend.screenshot.saveFailed", err = err))?;
            let writer = std::io::BufWriter::new(file);
            PngEncoder::new_with_quality(writer, CompressionType::Fast, FilterType::Sub)
                .write_image(
                    cropped.as_bytes(),
                    cropped.width(),
                    cropped.height(),
                    cropped.color().into(),
                )
                .map_err(|err| crate::t!("backend.screenshot.saveFailed", err = err))?;
        }
        Ok(target.to_string_lossy().to_string())
    });

    let path = task.await.map_err(|err| err.to_string())??;

    // 钉完即退出框选会话：清理临时全屏图；默认不拉起主窗口
    let _ = std::fs::remove_file(&info.path);
    *capture_slot().lock().unwrap() = None;
    hide_overlay(&app);

    Ok(serde_json::json!({
        "path": path,
        "x": origin_x + rect.x as i32,
        "y": origin_y + rect.y as i32,
        "width": rect.width,
        "height": rect.height,
    }))
}

/// 取消截图：删除临时文件并隐藏框选窗口
#[tauri::command]
pub fn cancel_screenshot(app: AppHandle) {
    if let Some(info) = capture_slot().lock().unwrap().take() {
        let _ = std::fs::remove_file(PathBuf::from(info.path));
    }
    hide_overlay(&app);
    restore_main_focus(&app);
}

/// 把截图写入系统剪贴板（同时提供 CF_DIB、PNG 与 CF_HDROP 文件格式，
/// 后者让资源管理器可以直接 Ctrl+V 粘贴成图片文件）
#[cfg(target_os = "windows")]
fn copy_image_to_clipboard(
    image: &image::DynamicImage,
    file: Option<&std::path::Path>,
) -> Result<(), String> {
    use image::ImageEncoder;
    use windows::core::HSTRING;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
    };
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
    use windows::Win32::System::Ole::{CF_DIB, CF_HDROP};

    fn put(format: u32, bytes: &[u8]) -> Result<(), String> {
        unsafe {
            let hmem = GlobalAlloc(GMEM_MOVEABLE, bytes.len()).map_err(|err| err.to_string())?;
            let ptr = GlobalLock(hmem);
            if ptr.is_null() {
                return Err(String::from("GlobalLock failed"));
            }
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr as *mut u8, bytes.len());
            let _ = GlobalUnlock(hmem);
            SetClipboardData(format, Some(HANDLE(hmem.0))).map_err(|err| err.to_string())?;
        }
        Ok(())
    }

    // DROPFILES 结构 + UTF-16 路径 + 双 null 结尾，资源管理器据此把图片当成文件粘贴
    fn drop_files(path: &std::path::Path) -> Vec<u8> {
        use std::os::windows::ffi::OsStrExt;

        let mut bytes = vec![0u8; 20];
        bytes[0..4].copy_from_slice(&20u32.to_le_bytes()); // pFiles：文件列表偏移
        bytes[16..20].copy_from_slice(&1i32.to_le_bytes()); // fWide：宽字符路径
        for unit in path.as_os_str().encode_wide().chain([0, 0]) {
            bytes.extend_from_slice(&unit.to_le_bytes());
        }
        bytes
    }

    let rgba = image.to_rgba8();
    let (width, height) = rgba.dimensions();
    let stride = width as usize * 4;
    let mut dib = vec![0u8; 40 + stride * height as usize];
    dib[0..4].copy_from_slice(&40u32.to_le_bytes());
    dib[4..8].copy_from_slice(&(width as i32).to_le_bytes());
    dib[8..12].copy_from_slice(&(height as i32).to_le_bytes());
    dib[12..14].copy_from_slice(&1u16.to_le_bytes());
    dib[14..16].copy_from_slice(&32u16.to_le_bytes());
    dib[20..24].copy_from_slice(&((stride * height as usize) as u32).to_le_bytes());
    let raw = rgba.as_raw();
    for row in 0..height as usize {
        let src = &raw[row * stride..(row + 1) * stride];
        let dst = 40 + (height as usize - 1 - row) * stride;
        dib[dst..dst + stride].copy_from_slice(src);
    }

    let mut png = Vec::new();
    image::codecs::png::PngEncoder::new(&mut png)
        .write_image(raw, width, height, image::ExtendedColorType::Rgba8)
        .map_err(|err| err.to_string())?;

    unsafe {
        let mut opened = false;
        for _ in 0..10 {
            if OpenClipboard(None).is_ok() {
                opened = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(30));
        }
        if !opened {
            return Err(String::from("OpenClipboard failed"));
        }
        let result = (|| {
            EmptyClipboard().map_err(|err| err.to_string())?;
            put(CF_DIB.0 as u32, &dib)?;
            let png_format = RegisterClipboardFormatW(&HSTRING::from("PNG"));
            if png_format != 0 {
                let _ = put(png_format, &png);
            }
            if let Some(path) = file {
                put(CF_HDROP.0 as u32, &drop_files(path))?;
            }
            Ok::<(), String>(())
        })();
        let _ = CloseClipboard();
        result
    }
}

#[cfg(not(target_os = "windows"))]
fn copy_image_to_clipboard(
    _image: &image::DynamicImage,
    _file: Option<&std::path::Path>,
) -> Result<(), String> {
    Ok(())
}
