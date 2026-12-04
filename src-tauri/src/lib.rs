mod commands;
mod discovery;
#[cfg(target_os = "windows")]
mod drop_target;
mod history;
mod model;
mod native_drag;
mod sender;
mod server;
mod state;
mod tray;
mod updater;
mod util;

use std::path::PathBuf;
use std::sync::Arc;

use tauri::Manager;

use crate::history::History;
use crate::state::AppState;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            crate::tray::show_window(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .app_name("LanLink")
                .build(),
        )
        .setup(|app| {
            let handle = app.handle().clone();
            let data_dir = handle.path().app_data_dir().expect("无法获取应用数据目录");
            std::fs::create_dir_all(&data_dir)?;

            let mut config = util::load_config(&data_dir);
            let fallback_dir = dirs::download_dir()
                .unwrap_or_else(|| data_dir.clone())
                .join("文龙局域网传输");
            let mut download_dir = config
                .download_dir
                .as_deref()
                .filter(|path| !path.trim().is_empty())
                .map(PathBuf::from)
                .unwrap_or_else(|| fallback_dir.clone());
            if let Err(err) = std::fs::create_dir_all(&download_dir) {
                eprintln!("配置的接收目录不可用 {:?}：{}", download_dir, err);
                download_dir = fallback_dir;
            }
            std::fs::create_dir_all(&download_dir)?;
            download_dir = util::clean_windows_path(download_dir);
            config.download_dir = Some(download_dir.to_string_lossy().to_string());

            let history = History::load(data_dir.join("history.json"));
            let state = Arc::new(AppState::new(config, data_dir, download_dir, history));
            app.manage(state);
            crate::tray::setup(&handle);
            #[cfg(target_os = "windows")]
            crate::drop_target::install(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // 关闭窗口时收到托盘，而不是退出程序；通过托盘菜单"退出程序"真正退出
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_config,
            commands::start_app,
            commands::set_download_dir,
            commands::exit_app,
            commands::reset_app,
            commands::set_nickname,
            commands::delete_message,
            commands::set_message_starred,
            commands::get_starred_files,
            commands::clear_messages,
            commands::cancel_receive,
            commands::download_file,
            commands::save_file_as,
            commands::file_exists,
            commands::prepare_file_share,
            commands::open_url,
            commands::get_self,
            commands::get_peers,
            commands::get_history,
            commands::get_history_summaries,
            commands::get_history_page,
            commands::send_text,
            commands::send_files,
            commands::set_send_paused,
            commands::reveal_in_folder,
            commands::open_path,
            commands::check_update,
            commands::install_update,
            commands::start_native_drag,
            commands::clipboard_files,
            commands::save_clipboard_image,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
