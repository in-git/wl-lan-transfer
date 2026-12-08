mod commands;
mod access;
mod discovery;
#[cfg(target_os = "windows")]
mod drop_target;
mod history;
mod i18n;
mod model;
mod native_drag;
mod notes;
mod sender;
mod server;
mod shell_menu;
mod state;
mod tray;
mod trust;
mod updater;
mod util;
mod zip_store;

use std::path::PathBuf;
use std::sync::Arc;

use tauri::Manager;

use crate::history::History;
use crate::state::AppState;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if let Some((peer_id, paths)) = crate::shell_menu::parse_launch_args(&args) {
                if let Some(state) = app.try_state::<Arc<AppState>>() {
                    crate::shell_menu::queue_share(app, &state.inner().clone(), peer_id, paths);
                }
            }
            crate::tray::show_window(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_drag::init())
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .app_name("LanLink")
                .build(),
        )
        .setup(|app| {
            let handle = app.handle().clone();
            let data_dir = handle
                .path()
                .app_data_dir()
                .expect(&crate::i18n::tr("backend.app.dataDirMissing"));
            std::fs::create_dir_all(&data_dir)?;
            if let Err(err) = crate::i18n::initialize(&data_dir) {
                eprintln!("初始化翻译数据库失败：{err}");
            }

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
            let notes = crate::notes::Notes::load(data_dir.join("notes.json"));
            let trust = crate::trust::TrustStore::load(data_dir.join("trust.json"));
            let state = Arc::new(AppState::new(
                config,
                data_dir.clone(),
                download_dir,
                history,
                notes,
                trust,
            ));
            app.manage(state.clone());

            // 文件右键菜单：按当前设置注册，并处理由菜单启动时的分享参数
            crate::shell_menu::sync(&state);
            if let Some((peer_id, paths)) =
                crate::shell_menu::parse_launch_args(&std::env::args().collect::<Vec<_>>())
            {
                crate::shell_menu::queue_share(&handle, &state, peer_id, paths);
            }

            // 把 exe 旁边的 pc-update.json + exe 发布到 share 目录，
            // 让局域网其他 PC（以及本机自更新）能通过 /api/share/ 拉到更新
            publish_update_files(&data_dir);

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
            commands::set_context_menu,
            commands::take_pending_share,
            commands::start_app,
            commands::set_download_dir,
            commands::exit_app,
            commands::reset_app,
            commands::set_nickname,
            commands::delete_message,
            commands::set_message_favorite,
            commands::get_favorite_files,
            commands::get_notes,
            commands::create_note,
            commands::delete_note,
            commands::delete_note_by_message,
            commands::set_note_color,
            commands::update_note,
            commands::reorder_notes,
            commands::get_trusted_peers,
            commands::set_trust_level,
            commands::start_trust_pairing,
            commands::cancel_trust_pairing,
            commands::respond_trust_request,
            commands::start_remote_access,
            commands::request_remote_reselect,
            commands::respond_remote_access,
            commands::stop_remote_access,
            commands::disconnect_remote_access,
            commands::list_remote_access,
            commands::remote_access_preview_url,
            commands::remote_access_alive,
            commands::download_remote_access_file,
            commands::download_remote_access_selection,
            commands::prepare_remote_drag,
            commands::start_remote_download,
            commands::pause_remote_download,
            commands::resume_remote_download,
            commands::cancel_remote_download,
            commands::pause_shared_download,
            commands::resume_shared_download,
            commands::cancel_shared_download,
            commands::list_local_folders,
            commands::clear_messages,
            commands::cancel_receive,
            commands::download_file,
            commands::save_file_as,
            commands::file_exists,
            commands::file_size,
            commands::read_text_preview,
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
            commands::open_images,
            commands::check_update,
            commands::install_update,
            commands::start_native_drag,
            commands::clipboard_files,
            commands::save_clipboard_image,
            commands::save_rich_html_file,
            commands::save_text_note,
            i18n::i18n_load,
            i18n::i18n_set_lang,
            i18n::i18n_upsert_row,
            i18n::i18n_delete_row,
            i18n::i18n_import,
            i18n::i18n_export,
            i18n::i18n_open_dir,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

/// 把 exe 所在目录旁边的 `pc-update.json` 及其引用的 exe 发布到 `data_dir/share/`，
/// 让局域网其他 PC 以及本机自更新都能通过 `/api/share/` 拉到更新清单。
/// 如果 exe 目录旁边没有 pc-update.json（开发时常见），则安静跳过。
fn manifest_version(path: &std::path::Path) -> Option<String> {
    let body = std::fs::read_to_string(path).ok()?;
    let value: serde_json::Value = serde_json::from_str(&body).ok()?;
    value
        .get("version")
        .and_then(|version| version.as_str())
        .map(|version| version.trim().to_string())
}

fn publish_update_files(data_dir: &std::path::Path) {
    let exe_dir = match std::env::current_exe() {
        Ok(exe) => match exe.parent() {
            Some(dir) => dir.to_path_buf(),
            None => return,
        },
        Err(_) => return,
    };

    let manifest_src = exe_dir.join("pc-update.json");
    if !manifest_src.is_file() {
        return;
    }

    let share_dir = data_dir.join("share");
    if let Err(err) = std::fs::create_dir_all(&share_dir) {
        eprintln!("[lanlink] 创建 share 目录失败: {err}");
        return;
    }

    // 复制 pc-update.json 到 share；若 share 中已有更新版本，不要用旧清单覆盖
    let manifest_dst = share_dir.join("pc-update.json");
    if let (Some(src_version), Some(dst_version)) = (
        manifest_version(&manifest_src),
        manifest_version(&manifest_dst),
    ) {
        if crate::updater::is_newer(&dst_version, &src_version) {
            eprintln!(
                "[lanlink] share 中已有更新版本 {dst_version}，跳过发布 {src_version}"
            );
            return;
        }
    }
    if let Err(err) = std::fs::copy(&manifest_src, &manifest_dst) {
        eprintln!("[lanlink] 发布 pc-update.json 失败: {err}");
        return;
    }

    // 解析 json 拿到 exe_url，再把 exe 也复制过去
    let body = match std::fs::read_to_string(&manifest_src) {
        Ok(b) => b,
        Err(_) => return,
    };
    let value: serde_json::Value = match serde_json::from_str(&body) {
        Ok(v) => v,
        Err(_) => return,
    };
    let Some(exe_name) = value.get("exe_url").and_then(|v| v.as_str()) else {
        return;
    };
    let exe_src = exe_dir.join(exe_name);
    if !exe_src.is_file() {
        eprintln!("[lanlink] 发布清单已就位，但 exe 不存在: {}", exe_src.display());
        return;
    }
    let exe_dst = share_dir.join(exe_name);
    if let Err(err) = std::fs::copy(&exe_src, &exe_dst) {
        eprintln!("[lanlink] 发布 exe 失败: {err}");
        return;
    }
    eprintln!(
        "[lanlink] 更新清单已发布: {} + {}",
        manifest_dst.display(),
        exe_dst.display()
    );
}
