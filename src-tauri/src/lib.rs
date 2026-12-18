mod commands;
mod common;
mod core;
mod net;
mod platform;
mod backup;

use std::path::PathBuf;
use std::sync::Arc;

use tauri::Manager;

use crate::common::i18n;
use crate::common::util;
use crate::core::history::History;
use crate::core::state::AppState;

pub fn run() {
    // WebView2 默认背景色必须在任何 WebView 创建前通过环境变量设置：
    // 用 API 设置会残留一帧默认背景（白/黑闪），环境变量可消除首次绘制前的闪烁。
    // 仅支持 alpha=0 或 255；主窗口 body 有 opaque 背景，不受影响。
    #[cfg(target_os = "windows")]
    std::env::set_var("WEBVIEW2_DEFAULT_BACKGROUND_COLOR", "00000000");

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if let Some(paths) = crate::platform::shell_menu::parse_launch_args(&args) {
                if let Some(state) = app.try_state::<Arc<AppState>>() {
                    crate::platform::shell_menu::queue_share(app, &state.inner().clone(), paths);
                }
            }
            crate::platform::tray::show_window(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_drag::init())
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .app_name("文龙文件传输")
                .build(),
        )
        .setup(|app| {
            let handle = app.handle().clone();
            let data_dir = handle
                .path()
                .app_data_dir()
                .expect(&crate::common::i18n::tr("backend.app.dataDirMissing"));
            std::fs::create_dir_all(&data_dir)?;
            if let Err(err) = crate::common::i18n::initialize(&data_dir) {
                eprintln!("初始化翻译数据库失败：{err}");
            }

            let mut config = util::load_config(&data_dir);
            let fallback_dir = dirs::download_dir()
                .unwrap_or_else(|| data_dir.clone())
                .join("文龙文件传输");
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
            let screenshot_hotkey = config.screenshot_hotkey.clone();
            let screenshot_enabled = config.screenshot_enabled;

            let history = History::load(crate::core::history::history_dir(&data_dir));
            let notes = crate::core::notes::Notes::load(data_dir.join("notes.json"));
            let batch_favorites = crate::core::batch_favorites::BatchFavorites::load(
                data_dir.join("batch_favorites.json"),
            );
            let trash = crate::core::trash::Trash::load(data_dir.join("trash.json"));
            let trust = crate::core::trust::TrustStore::load(data_dir.join("trust.json"));
            let state = Arc::new(AppState::new(
                config,
                data_dir.clone(),
                download_dir,
                history,
                notes,
                batch_favorites,
                trash,
                trust,
            ));
            app.manage(state.clone());
            // 回收站文件清理常驻 worker：与前端解耦，删除慢文件时不阻塞命令与 UI
            state.trash_cleaner.clone().start(handle.clone());

            // MSIX 商店版的注册表写入会被虚拟化，不注册右键菜单。
            if !crate::common::updater::is_store_packaged() {
                // 启动只做只读校验：菜单命令与当前 exe 不一致时才重写，
                // 修正旧版残留的 cmd/旧路径命令（否则右键会弹出黑色控制台窗口），
                // 不广播 SHChangeNotify，避免桌面图标整体刷新。
                crate::platform::shell_menu::sync(&state, false);
                // 仅处理由菜单启动时的分享参数
                if let Some(paths) = crate::platform::shell_menu::parse_launch_args(
                    &std::env::args().collect::<Vec<_>>(),
                ) {
                    crate::platform::shell_menu::queue_share(&handle, &state, paths);
                }
            }

            // 把 exe 旁边的 pc-update.json + exe 发布到 share 目录，
            // 让局域网其他 PC（以及本机自更新）能通过 /api/share/ 拉到更新
            publish_update_files(&data_dir);

            crate::platform::tray::setup(&handle);
            // 把分散的业务事件桥接成单一 lan-event，减少前端监听器数量
            crate::core::events::bridge_lan_events(app.handle());
            #[cfg(target_os = "windows")]
            crate::platform::drop_target::install(app.handle().clone());

            // 预热截图框选窗口，避免首次点击截图时等待窗口创建
            let prewarm = handle.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(1200));
                let _ = crate::commands::screenshot::ensure_overlay(&prewarm);
            });
            // 默认全局快捷键触发截图，可在设置中重新录制
            crate::commands::screenshot::spawn_screenshot_hotkey(
                handle.clone(),
                data_dir.clone(),
                screenshot_hotkey,
                screenshot_enabled,
            );
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let tauri::WindowEvent::Focused(true) = event {
                    // 打开外部程序时临时摘除的置顶，主窗口回到前台后恢复
                    crate::platform::window::restore_parked_topmost(window);
                }
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "screenshot" {
                    api.prevent_close();
                    let _ = window.hide();
                    crate::commands::screenshot::handle_overlay_closed(window.app_handle());
                    return;
                }
                // 贴图窗口正常销毁（不做托盘隐藏）
                if window.label().starts_with("pin-") {
                    return;
                }
                // 关闭窗口时收到托盘，而不是退出程序；通过托盘菜单"退出程序"真正退出
                api.prevent_close();
                let _ = window.hide();
                crate::platform::window::set_main_visible(false);
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::app::get_config,
            commands::app::set_context_menu,
            commands::app::take_pending_share,
            commands::app::start_app,
            commands::app::set_download_dir,
            commands::app::ensure_receive_workspace,
            commands::app::cleanup_drag_staging,
            commands::app::clear_receive_tmp,
            commands::app::exit_app,
            commands::app::reset_app,
            commands::app::set_nickname,
            commands::backup::data_usage,
            commands::backup::export_data,
            commands::backup::preview_import,
            commands::backup::import_data,
            commands::backup::list_backups,
            commands::backup::restore_backup,
            commands::backup::restart_app,
            commands::messages::records::delete_message,
            commands::messages::records::delete_messages,
            commands::messages::records::delete_batch,
            commands::messages::query::get_batch_files_page,
            commands::messages::favorites::set_message_favorite,
            commands::messages::favorites::set_messages_favorite,
            commands::messages::favorites::get_favorite_files,
            commands::messages::favorites::set_batch_favorite,
            commands::messages::favorites::get_batch_favorites,
            commands::messages::favorites::get_batch_favorite_ids,
            commands::messages::favorites::remove_batch_favorites,
            commands::trash::get_trash_items,
            commands::trash::restore_trash_items,
            commands::trash::delete_trash_items,
            commands::trash::clear_trash,
            commands::trash::cancel_trash_cleanup,
            commands::trash::get_trash_cleanup_queue,
            commands::notes::get_notes,
            commands::notes::create_note,
            commands::notes::delete_note,
            commands::notes::delete_note_by_message,
            commands::notes::set_note_color,
            commands::notes::update_note,
            commands::notes::reorder_notes,
            commands::trust::get_trusted_peers,
            commands::trust::set_trust_level,
            commands::trust::start_trust_pairing,
            commands::trust::cancel_trust_pairing,
            commands::trust::respond_trust_request,
            commands::remote_access::start_remote_access,
            commands::remote_access::request_remote_reselect,
            commands::remote_access::respond_remote_access,
            commands::remote_access::stop_remote_access,
            commands::remote_access::disconnect_remote_access,
            commands::remote_access::list_remote_access,
            commands::remote_access::remote_access_preview_url,
            commands::remote_access::remote_access_alive,
            commands::remote_access::get_access_state,
            commands::remote_download::file::download_remote_access_file,
            commands::remote_download::file::download_remote_access_file_to,
            commands::remote_download::file::open_remote_access_file,
            commands::remote_download::selection::download_remote_access_selection,
            commands::remote_download::selection::prepare_remote_drag,
            commands::remote_download::selection::list_remote_migration_files,
            commands::remote_download::task::start_remote_download,
            commands::remote_download::task::start_remote_selection_download,
            commands::remote_download::task::pause_remote_download,
            commands::remote_download::task::resume_remote_download,
            commands::remote_download::task::cancel_remote_download,
            commands::remote_download::shared::pause_shared_download,
            commands::remote_download::shared::resume_shared_download,
            commands::remote_download::shared::cancel_shared_download,
            commands::remote_access::list_local_folders,
            commands::messages::records::clear_messages,
            commands::messages::transfer::cancel_receive,
            commands::messages::transfer::cancel_sends,
            commands::messages::batch::set_receive_batch_paused,
            commands::messages::batch::cancel_receive_batch,
            commands::messages::batch::set_send_batch_paused,
            commands::messages::batch::cancel_send_batch,
            commands::messages::batch::retry_send_batch,
            commands::messages::batch::retry_receive_batch,
            commands::files::download_file,
            commands::files::save_file_as,
            commands::files::file_exists,
            commands::files::file_size,
            commands::files::inspect_files,
            commands::files::read_text_preview,
            commands::link_preview::fetch_link_preview,
            commands::app::prepare_file_share,
            commands::files::open_url,
            commands::app::get_self,
            commands::app::get_peers,
            commands::summary::get_app_summary,
            commands::messages::query::get_history_summaries,
            commands::messages::query::get_history_page,
            commands::messages::query::get_batch_summaries,
            commands::messages::query::get_upload_queue,
            commands::messages::transfer::send_text,
            commands::messages::transfer::send_files,
            commands::messages::transfer::peek_drop_batch,
            commands::messages::transfer::cancel_drop_batch,
            commands::messages::transfer::send_drop_batch,
            commands::messages::transfer::set_send_paused,
            commands::messages::transfer::set_receive_paused,
            commands::messages::transfer::retry_send,
            commands::messages::transfer::retry_receive,
            commands::messages::transfer::scan_file_statuses,
            commands::messages::transfer::cancel_send,
            commands::files::reveal_in_folder,
            commands::files::open_path,
            commands::files::open_images,
            commands::app::check_update,
            commands::app::install_update,
            commands::app::is_store_build,
            commands::files::start_native_drag,
            commands::files::clipboard_files,
            commands::files::expand_drop_paths,
            commands::files::take_drop_batch,
            commands::files::discard_drop_batch,
            commands::files::copy_files_to_clipboard,
            commands::files::save_clipboard_image,
            commands::files::save_rich_html_file,
            commands::files::save_text_note,
            commands::files::peer_folder_info,
            commands::files::ensure_peer_folder,
            commands::files::delete_peer_folder,
            commands::screenshot::capture::start_screenshot,
            commands::screenshot::finish::screenshot_capture,
            commands::screenshot::finish::disable_window_transitions,
            commands::screenshot::finish::finish_screenshot,
            commands::screenshot::finish::cancel_screenshot,
            commands::screenshot::finish::favorite_screenshot,
            commands::screenshot::finish::pin_screenshot,
            commands::screenshot::hotkey::set_screenshot_hotkey,
            commands::screenshot::hotkey::set_screenshot_enabled,
            commands::screenshot::hotkey::set_screenshot_hotkey_recording,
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
        if crate::common::updater::is_newer(&dst_version, &src_version) {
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
