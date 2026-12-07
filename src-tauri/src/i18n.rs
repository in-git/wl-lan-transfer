use std::collections::{HashMap, HashSet};
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock, RwLock};
use std::time::UNIX_EPOCH;

use calamine::{open_workbook_auto, open_workbook_auto_from_rs, Data, Range, Reader};
use rust_xlsxwriter::Workbook;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use crate::state::AppState;

const TEMPLATE: &[u8] = include_bytes!("../resources/i18n/messages.xlsx");
const HEADERS: [&str; 4] = ["module", "key", "zh", "en"];

static LANG_EN: AtomicBool = AtomicBool::new(false);
static DICT: OnceLock<RwLock<HashMap<String, I18nRow>>> = OnceLock::new();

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
        $crate::i18n::tr($key)
    };
    ($key:expr, $($name:ident = $value:expr),+ $(,)?) => {
        $crate::i18n::trf($key, &[$((stringify!($name), ($value).to_string())),+])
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
    pub path: String,
    pub mtime: u64,
    pub rows: Vec<I18nRow>,
}

pub fn i18n_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("i18n")
}

pub fn i18n_file(data_dir: &Path) -> PathBuf {
    i18n_dir(data_dir).join("messages.xlsx")
}

/// 首次运行时释放内置翻译模板；已存在则补齐模板新增的 key，保留用户翻译
pub fn ensure_i18n_file(data_dir: &Path) -> Result<PathBuf, String> {
    let dir = i18n_dir(data_dir);
    std::fs::create_dir_all(&dir).map_err(|err| format!("无法创建翻译目录：{err}"))?;
    let path = i18n_file(data_dir);
    if !path.exists() {
        std::fs::write(&path, TEMPLATE).map_err(|err| format!("无法写入翻译文件：{err}"))?;
        return Ok(path);
    }

    let (Ok(mut rows), Ok(template)) = (read_rows(&path), read_template_rows()) else {
        return Ok(path);
    };
    let known: HashSet<&str> = rows.iter().map(|row| row.key.as_str()).collect();
    let missing: Vec<I18nRow> = template
        .into_iter()
        .filter(|row| !known.contains(row.key.as_str()))
        .collect();
    if !missing.is_empty() {
        rows.extend(missing);
        if let Err(err) = write_rows(&path, &rows) {
            eprintln!("补齐翻译条目失败：{err}");
        }
    }
    Ok(path)
}

fn mtime(path: &Path) -> u64 {
    std::fs::metadata(path)
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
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
        open_workbook_auto(path).map_err(|err| format!("无法读取翻译文件：{err}"))?;
    let range = workbook
        .worksheet_range("messages")
        .map_err(|err| format!("缺少 messages 工作表：{err}"))?;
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
    let tmp = path.with_file_name("messages.tmp.xlsx");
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
        .map_err(|err| format!("保存翻译文件失败：{err}"))?;
    std::fs::rename(&tmp, path).map_err(|err| {
        let _ = std::fs::remove_file(&tmp);
        format!("替换翻译文件失败，请先关闭 Excel：{err}")
    })
}

#[tauri::command]
pub fn i18n_load(state: State<'_, Arc<AppState>>) -> Result<I18nPayload, String> {
    let path = ensure_i18n_file(&state.data_dir)?;
    let rows = read_rows(&path)?;
    install_rows(rows.clone());
    Ok(I18nPayload {
        path: path.to_string_lossy().to_string(),
        mtime: mtime(&path),
        rows,
    })
}

#[tauri::command]
pub fn i18n_set_lang(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    lang: String,
) -> Result<(), String> {
    set_lang(&lang);
    crate::tray::refresh(&app);
    crate::shell_menu::sync(state.inner());
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_title(&tr("app.name"));
    }
    Ok(())
}

#[tauri::command]
pub fn i18n_save(state: State<'_, Arc<AppState>>, rows: Vec<I18nRow>) -> Result<(), String> {
    let path = ensure_i18n_file(&state.data_dir)?;
    write_rows(&path, &rows)
}

#[tauri::command]
pub fn i18n_open_dir(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let path = ensure_i18n_file(&state.data_dir)?;
    crate::util::reveal_in_folder(&path.to_string_lossy());
    Ok(())
}
