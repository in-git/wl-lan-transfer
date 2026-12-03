mod commands;
mod discovery;
mod history;
mod model;
mod sender;
mod server;
mod state;
mod util;

use std::sync::Arc;

use tauri::Manager;

use crate::history::History;
use crate::state::AppState;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let handle = app.handle().clone();
            let data_dir = handle.path().app_data_dir().expect("无法获取应用数据目录");
            std::fs::create_dir_all(&data_dir)?;

            let config = util::load_config(&data_dir);
            let download_dir = dirs::download_dir()
                .unwrap_or_else(|| data_dir.clone())
                .join("文龙局域网传输");
            std::fs::create_dir_all(&download_dir)?;

            let history = History::load(data_dir.join("history.json"));
            let state = Arc::new(AppState::new(config, data_dir, download_dir, history));
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_config,
            commands::start_app,
            commands::get_self,
            commands::get_peers,
            commands::get_history,
            commands::send_text,
            commands::send_files,
            commands::reveal_in_folder,
            commands::open_path,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
