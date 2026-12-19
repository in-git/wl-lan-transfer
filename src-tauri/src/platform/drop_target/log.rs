use std::fs;
use std::io::Write;

/// 拖拽调试日志：同时输出到终端与临时目录 lanlink-drag.log
pub(super) fn drag_log(message: &str) {
    let line = format!("[{}] [native] {message}\n", crate::common::util::now_ms());
    eprintln!("{line}");
    let path = crate::common::storage::app_temp_dir().join("lanlink-drag.log");
    if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = file.write_all(line.as_bytes());
    }
}
