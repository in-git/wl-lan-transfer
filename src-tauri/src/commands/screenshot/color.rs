use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use tauri::{AppHandle, Emitter};

use super::state::{capture_origin, color_slot, stop_color_tracker};

/// 轮询光标下的像素颜色并推送给浮层，用于取色显示与复制
#[cfg(target_os = "windows")]
pub(super) fn start_color_tracker(app: &AppHandle, path: String) {
    stop_color_tracker();
    let stop = Arc::new(AtomicBool::new(false));
    *color_slot().lock().unwrap() = Some(stop.clone());
    let origin = *capture_origin().lock().unwrap();
    let app = app.clone();
    std::thread::spawn(move || {
        let image = match image::open(&path) {
            Ok(image) => image.into_rgba8(),
            Err(_) => return,
        };
        let (width, height) = image.dimensions();
        if width == 0 || height == 0 {
            return;
        }
        let pixels = image.into_raw();
        let mut last: Option<(i32, i32, String)> = None;
        let mut tick = 0u32;
        while !stop.load(Ordering::Relaxed) {
            let current = cursor_pos().and_then(|(cx, cy)| {
                let x = cx - origin.0;
                let y = cy - origin.1;
                if x < 0 || y < 0 || x >= width as i32 || y >= height as i32 {
                    return None;
                }
                let index = ((y as u32 * width + x as u32) * 4) as usize;
                let hex = format!(
                    "#{:02X}{:02X}{:02X}",
                    pixels[index],
                    pixels[index + 1],
                    pixels[index + 2]
                );
                Some((x, y, hex))
            });
            if current != last || tick % 30 == 0 {
                last = current.clone();
                let payload = current
                    .as_ref()
                    .map(|(x, y, hex)| serde_json::json!({ "x": x, "y": y, "hex": hex }));
                let _ = app.emit_to("screenshot", "screenshot-color", payload);
            }
            tick = tick.wrapping_add(1);
            std::thread::sleep(Duration::from_millis(16));
        }
    });
}

/// 读取当前光标物理坐标
#[cfg(target_os = "windows")]
fn cursor_pos() -> Option<(i32, i32)> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;
    let mut point = POINT::default();
    if unsafe { GetCursorPos(&mut point) }.is_err() {
        return None;
    }
    Some((point.x, point.y))
}

#[cfg(not(target_os = "windows"))]
pub(super) fn start_color_tracker(_app: &AppHandle, _path: String) {}
