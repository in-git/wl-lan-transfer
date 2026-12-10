use std::collections::BTreeMap;
use std::sync::Arc;

use tauri::{AppHandle, State};

use crate::backup::manifest::{
    BackupInfo, DataUsage, ExportOptions, ExportResult, ImportPreview, ImportResult,
};
use crate::backup::{export, import};
use crate::core::state::AppState;

#[tauri::command]
pub async fn data_usage(state: State<'_, Arc<AppState>>) -> Result<DataUsage, String> {
    Ok(export::usage(state.inner()))
}

#[tauri::command]
pub async fn export_data(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    target: String,
    password: String,
    options: ExportOptions,
    local_storage: BTreeMap<String, String>,
) -> Result<ExportResult, String> {
    let inner = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        export::export_data(
            &app,
            &inner,
            std::path::Path::new(&target),
            &password,
            &options,
            local_storage,
        )
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn preview_import(path: String) -> Result<ImportPreview, String> {
    tauri::async_runtime::spawn_blocking(move || {
        import::preview(std::path::Path::new(&path))
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn import_data(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    path: String,
    password: Option<String>,
    mode: String,
    local_storage: BTreeMap<String, String>,
) -> Result<ImportResult, String> {
    let inner = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        import::import_data(
            &app,
            &inner,
            std::path::Path::new(&path),
            password.as_deref(),
            &mode,
            &local_storage,
        )
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn list_backups(state: State<'_, Arc<AppState>>) -> Result<Vec<BackupInfo>, String> {
    Ok(import::list_backups(&state.data_dir))
}

#[tauri::command]
pub async fn restore_backup(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    name: String,
    local_storage: BTreeMap<String, String>,
) -> Result<ImportResult, String> {
    let inner = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        import::restore_backup(&app, &inner, &name, &local_storage)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub fn restart_app(app: AppHandle) {
    app.restart();
}
