use std::collections::{HashMap, HashSet};
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock, RwLock};

use calamine::{open_workbook_auto, open_workbook_auto_from_rs, Data, Range, Reader};
use rust_xlsxwriter::Workbook;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use crate::core::state::AppState;

const TEMPLATE: &[u8] = include_bytes!("../../resources/i18n/messages.xlsx");
const HEADERS: [&str; 4] = ["module", "key", "zh", "en"];

static LANG_EN: AtomicBool = AtomicBool::new(false);
static DICT: OnceLock<RwLock<HashMap<String, I18nRow>>> = OnceLock::new();
/// 翻译 Excel 写入互斥锁，避免并发写坏文件
static WRITE_LOCK: Mutex<()> = Mutex::new(());

fn dict() -> &'static RwLock<HashMap<String, I18nRow>> {
    DICT.get_or_init(|| RwLock::new(HashMap::new()))
}

fn install_rows(rows: Vec<I18nRow>) {
    let map = rows
        .into_iter()
        .filter(|row| !row.key.trim().is_empty())
        .map(|row| (row.key.clone(), row))
        .collect();
    *dict().write().unwrap() = map;
}

fn ensure_dict() {
    if dict().read().map(|rows| !rows.is_empty()).unwrap_or(false) {
        return;
    }
    if let Ok(rows) = read_template_rows() {
        install_rows(rows);
    }
}

pub fn set_lang(lang: &str) {
    LANG_EN.store(lang.starts_with("en"), Ordering::SeqCst);
    ensure_dict();
}

/// 当前是否为英文环境（接收文件按日期归档时用于区分日期格式）
pub fn is_english() -> bool {
    LANG_EN.load(Ordering::SeqCst)
}

/// 后端提示文案翻译：按当前语言返回对应文本，缺失时回退到 key
pub fn tr(key: &str) -> String {
    ensure_dict();
    let rows = dict().read().unwrap();
    let Some(row) = rows.get(key) else {
        return key.to_string();
    };
    let text = if LANG_EN.load(Ordering::SeqCst) {
        &row.en
    } else {
        &row.zh
    };
    if text.trim().is_empty() {
        row.zh.clone()
    } else {
        text.clone()
    }
}

/// 带 `{name}` 占位符的翻译
pub fn trf(key: &str, vars: &[(&str, String)]) -> String {
    let mut text = tr(key);
    for (name, value) in vars {
        text = text.replace(&format!("{{{name}}}"), value);
    }
    text
}

#[macro_export]
macro_rules! t {
    ($key:expr) => {
        $crate::common::i18n::tr($key)
    };
    ($key:expr, $($name:ident = $value:expr),+ $(,)?) => {
        $crate::common::i18n::trf($key, &[$((stringify!($name), ($value).to_string())),+])
    };
}


#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct I18nRow {
    pub key: String,
    pub zh: String,
    pub en: String,
    #[serde(default)]
    pub module: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct I18nPayload {
    pub rows: Vec<I18nRow>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct I18nImportResult {
    pub added: usize,
    pub updated: usize,
    pub total: usize,
}

pub fn i18n_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("i18n")
}

/// 本地可写翻译表：数据目录下的 messages.xlsx，与内置模板同名
pub fn xlsx_file(data_dir: &Path) -> PathBuf {
    i18n_dir(data_dir).join("messages.xlsx")
}

/// 确保本地翻译 Excel 存在，并把内置模板新增的 key 补进去（不覆盖用户已有翻译）
fn ensure_local_dict(data_dir: &Path) -> Result<PathBuf, String> {
    let path = xlsx_file(data_dir);
    std::fs::create_dir_all(i18n_dir(data_dir)).map_err(|err| format!("无法创建翻译目录：{err}"))?;
    let template = read_template_rows().unwrap_or_default();
    let mut rows = if path.exists() {
        read_rows(&path).unwrap_or_default()
    } else {
        Vec::new()
    };
    let known: HashSet<String> = rows.iter().map(|row| row.key.trim().to_string()).collect();
    let missing: Vec<I18nRow> = template
        .into_iter()
        .filter(|row| !row.key.trim().is_empty() && !known.contains(&row.key.trim().to_string()))
        .collect();
    if !missing.is_empty() {
        rows.extend(missing);
        write_rows(&path, &rows)?;
    }
    Ok(path)
}

fn cell_text(value: Option<&Data>) -> String {
    match value {
        Some(Data::String(text)) => text.clone(),
        Some(Data::Int(number)) => number.to_string(),
        Some(Data::Float(number)) => number.to_string(),
        Some(Data::Bool(flag)) => flag.to_string(),
        Some(Data::DateTime(datetime)) => datetime.to_string(),
        _ => String::new(),
    }
}

fn collect_rows(range: &Range<Data>) -> Vec<I18nRow> {
    let mut records = range.rows();
    let Some(header) = records.next() else {
        return Vec::new();
    };
    let find = |name: &str| {
        header
            .iter()
            .position(|cell| cell_text(Some(cell)).trim().eq_ignore_ascii_case(name))
    };
    // 按表头定位列，兼容旧版 key/zh/en/module 顺序
    let key_idx = find("key").unwrap_or(0);
    let zh_idx = find("zh").unwrap_or(1);
    let en_idx = find("en").unwrap_or(2);
    let module_idx = find("module").unwrap_or(3);
    let cell = |record: &[Data], index: usize| {
        record
            .get(index)
            .map(|value| cell_text(Some(value)))
            .unwrap_or_default()
    };

    let mut rows = Vec::new();
    for record in records {
        let key = cell(record, key_idx);
        let zh = cell(record, zh_idx);
        if key.trim().is_empty() && zh.trim().is_empty() {
            continue;
        }
        rows.push(I18nRow {
            key: key.trim().to_string(),
            zh,
            en: cell(record, en_idx),
            module: cell(record, module_idx),
        });
    }
    rows
}

fn read_rows(path: &Path) -> Result<Vec<I18nRow>, String> {
    let mut workbook =
        open_workbook_auto(path).map_err(|err| format!("无法读取 Excel 文件：{err}"))?;
    let range = match workbook.worksheet_range("messages") {
        Ok(range) => range,
        Err(_) => {
            let first = workbook
                .sheet_names()
                .first()
                .cloned()
                .ok_or_else(|| "Excel 文件没有工作表".to_string())?;
            workbook
                .worksheet_range(&first)
                .map_err(|err| format!("无法读取 Excel 工作表：{err}"))?
        }
    };
    Ok(collect_rows(&range))
}

fn read_template_rows() -> Result<Vec<I18nRow>, String> {
    let mut workbook = open_workbook_auto_from_rs(Cursor::new(TEMPLATE))
        .map_err(|err| format!("无法读取内置翻译模板：{err}"))?;
    let range = workbook
        .worksheet_range("messages")
        .map_err(|err| format!("内置模板缺少 messages 工作表：{err}"))?;
    Ok(collect_rows(&range))
}

fn write_rows(path: &Path, rows: &[I18nRow]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent).map_err(|err| format!("无法创建导出目录：{err}"))?;
        }
    }
    let tmp = path.with_extension("tmp.xlsx");
    let mut workbook = Workbook::new();
    {
        let sheet = workbook.add_worksheet();
        sheet
            .set_name("messages")
            .map_err(|err| format!("无法创建 messages 工作表：{err}"))?;
        for (col, header) in HEADERS.iter().enumerate() {
            sheet
                .write_string(0, col as u16, *header)
                .map_err(|err| format!("写入翻译表头失败：{err}"))?;
        }
        sheet.set_column_width(0, 14).ok();
        sheet.set_column_width(1, 36).ok();
        sheet.set_column_width(2, 44).ok();
        sheet.set_column_width(3, 60).ok();
        for (index, row) in rows.iter().enumerate() {
            let line = (index + 1) as u32;
            let values = [&row.module, &row.key, &row.zh, &row.en];
            for (col, value) in values.iter().enumerate() {
                sheet
                    .write_string(line, col as u16, value.as_str())
                    .map_err(|err| format!("写入翻译内容失败：{err}"))?;
            }
        }
    }
    workbook
        .save(&tmp)
        .map_err(|err| format!("保存 Excel 文件失败：{err}"))?;
    std::fs::rename(&tmp, path).map_err(|err| {
        let _ = std::fs::remove_file(&tmp);
        format!("替换 Excel 文件失败，请先关闭该文件：{err}")
    })
}

/// 初始化翻译数据：翻译全部存于数据目录下的 Excel（首次运行由内置模板创建），
/// 之后每次启动补齐内置模板新增的 key，保留用户已有翻译。
pub fn initialize(data_dir: &Path) -> Result<(), String> {
    let path = ensure_local_dict(data_dir)?;
    install_rows(read_rows(&path)?);
    Ok(())
}

#[tauri::command]
pub fn i18n_load(state: State<'_, Arc<AppState>>) -> Result<I18nPayload, String> {
    initialize(&state.data_dir)?;
    let mut rows = dict().read().unwrap().values().cloned().collect::<Vec<_>>();
    rows.sort_by(|a, b| {
        let module = a.module.to_lowercase().cmp(&b.module.to_lowercase());
        module.then_with(|| a.key.to_lowercase().cmp(&b.key.to_lowercase()))
    });
    Ok(I18nPayload { rows })
}

#[tauri::command]
pub fn i18n_set_lang(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    lang: String,
) -> Result<(), String> {
    set_lang(&lang);
    crate::platform::tray::refresh(&app);
    // 只更新菜单文案，不广播 SHChangeNotify，避免桌面图标整体刷新
    crate::platform::shell_menu::sync(state.inner(), false);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_title(&tr("app.name"));
    }
    Ok(())
}

#[tauri::command]
pub fn i18n_upsert_row(state: State<'_, Arc<AppState>>, row: I18nRow) -> Result<(), String> {
    let key = row.key.trim().to_string();
    if key.is_empty() {
        return Err("翻译键名不能为空".to_string());
    }
    let mut normalized = row;
    normalized.key = key;
    let _guard = WRITE_LOCK.lock().unwrap();
    let path = ensure_local_dict(&state.data_dir)?;
    let mut rows = read_rows(&path)?;
    if let Some(existing) = rows.iter_mut().find(|item| item.key == normalized.key) {
        *existing = normalized;
    } else {
        rows.push(normalized);
    }
    write_rows(&path, &rows)?;
    install_rows(rows);
    Ok(())
}

#[tauri::command]
pub fn i18n_delete_row(state: State<'_, Arc<AppState>>, key: String) -> Result<(), String> {
    let _guard = WRITE_LOCK.lock().unwrap();
    let path = ensure_local_dict(&state.data_dir)?;
    let mut rows = read_rows(&path)?;
    rows.retain(|row| row.key != key);
    write_rows(&path, &rows)?;
    install_rows(rows);
    Ok(())
}

#[tauri::command]
pub fn i18n_import(
    state: State<'_, Arc<AppState>>,
    path: String,
) -> Result<I18nImportResult, String> {
    let incoming = read_rows(Path::new(&path))?;
    let _guard = WRITE_LOCK.lock().unwrap();
    let local = ensure_local_dict(&state.data_dir)?;
    let mut rows = read_rows(&local)?;
    let mut added = 0usize;
    let mut updated = 0usize;
    for row in incoming {
        if row.key.trim().is_empty() {
            continue;
        }
        let key = row.key.trim().to_string();
        if let Some(existing) = rows.iter_mut().find(|item| item.key == key) {
            *existing = row;
            updated += 1;
        } else {
            rows.push(row);
            added += 1;
        }
    }
    write_rows(&local, &rows)?;
    install_rows(rows);
    Ok(I18nImportResult {
        added,
        updated,
        total: added + updated,
    })
}

#[tauri::command]
pub fn i18n_export(state: State<'_, Arc<AppState>>, path: String) -> Result<(), String> {
    let local = ensure_local_dict(&state.data_dir)?;
    let rows = read_rows(&local)?;
    write_rows(Path::new(&path), &rows)
}

#[tauri::command]
pub fn i18n_open_dir(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let path = ensure_local_dict(&state.data_dir)?;
    crate::common::util::reveal_in_folder(&path.to_string_lossy());
    Ok(())
}
