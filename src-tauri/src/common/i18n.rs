use std::collections::HashMap;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock, RwLock};
use std::time::UNIX_EPOCH;

use calamine::{open_workbook_auto, open_workbook_auto_from_rs, Data, Range, Reader};
use rusqlite::{params, Connection, OptionalExtension};
use rust_xlsxwriter::Workbook;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use crate::core::state::AppState;

const TEMPLATE: &[u8] = include_bytes!("../../resources/i18n/messages.xlsx");
const HEADERS: [&str; 4] = ["module", "key", "zh", "en"];

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS messages (
    key TEXT PRIMARY KEY,
    zh TEXT NOT NULL DEFAULT '',
    en TEXT NOT NULL DEFAULT '',
    module TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_messages_module ON messages(module);
"#;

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

pub fn db_file(data_dir: &Path) -> PathBuf {
    i18n_dir(data_dir).join("messages.db")
}

fn open_db(data_dir: &Path) -> Result<Connection, String> {
    let dir = i18n_dir(data_dir);
    std::fs::create_dir_all(&dir).map_err(|err| format!("无法创建翻译目录：{err}"))?;
    let conn = Connection::open(db_file(data_dir))
        .map_err(|err| format!("无法打开翻译数据库：{err}"))?;
    conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;")
        .map_err(|err| format!("无法初始化翻译数据库：{err}"))?;
    conn.execute_batch(SCHEMA)
        .map_err(|err| format!("无法初始化翻译数据表：{err}"))?;
    Ok(conn)
}

fn now_ts() -> i64 {
    std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or(0)
}

fn read_all(conn: &Connection) -> Result<Vec<I18nRow>, String> {
    let mut stmt = conn
        .prepare("SELECT key, zh, en, module FROM messages ORDER BY module COLLATE NOCASE, key COLLATE NOCASE")
        .map_err(|err| format!("无法读取翻译数据库：{err}"))?;
    let rows = stmt
        .query_map([], |row| {
            Ok(I18nRow {
                key: row.get(0)?,
                zh: row.get(1)?,
                en: row.get(2)?,
                module: row.get(3)?,
            })
        })
        .map_err(|err| format!("无法读取翻译数据库：{err}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|err| format!("无法读取翻译数据库：{err}"))
}

fn upsert_row(conn: &Connection, row: &I18nRow) -> Result<(), String> {
    conn.execute(
        "INSERT INTO messages (key, zh, en, module, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(key) DO UPDATE SET
            zh = excluded.zh,
            en = excluded.en,
            module = excluded.module,
            updated_at = excluded.updated_at",
        params![
            row.key.trim(),
            row.zh,
            row.en,
            row.module,
            now_ts()
        ],
    )
    .map_err(|err| format!("保存翻译条目失败：{err}"))?;
    Ok(())
}

fn insert_missing(conn: &Connection, row: &I18nRow) -> Result<(), String> {
    conn.execute(
        "INSERT OR IGNORE INTO messages (key, zh, en, module, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![
            row.key.trim(),
            row.zh,
            row.en,
            row.module,
            now_ts()
        ],
    )
    .map_err(|err| format!("写入翻译条目失败：{err}"))?;
    Ok(())
}

/// 远程文件请求相关文案精简：仅当翻译库仍是旧默认值时替换，保留用户自定义翻译
const CONCISE_TEXT_MIGRATIONS: &[(&str, &str)] = &[
    ("remoteAccess.desc", "「{name}」请求访问文件"),
    ("remote.waitingConfirm", "等待「{name}」确认"),
    ("remote.accessTitle", "访问「{name}」的文件"),
    ("status.accessRequestToast", "{name} 请求访问你的文件"),
    ("status.accessGrantedToast", "已获得「{name}」的访问权限"),
    ("status.remoteAccessRequested", "已向「{name}」发起访问申请"),
    ("status.remoteAccessCut", "「{name}」已切断远程访问"),
    ("status.peerAccessDisconnected", "已断开「{name}」的访问"),
    ("sharedAccess.controlling", "{name} 正在访问文件"),
    ("backend.commands.remoteTrustRequired", "仅互信设备可远程访问"),
    ("chat.copyText", "复制文本"),
    ("file.richNote", "富文本便签"),
    ("remoteAccess.confirm", "确认共享"),
    ("remoteAccess.confirmCount", "确认共享（{count}）"),
];

/// 共享提示不再显示设备名，统一称「对方」：仅在仍为旧默认值时替换
const SHARE_NOTICE_MIGRATIONS: &[(&str, &str, &str)] = &[
    (
        "status.shareRequestNotice",
        "「{name}」向你发起共享文件请求",
        "\"{name}\" requests to share files with you",
    ),
    (
        "status.shareRequestSelfNotice",
        "已向「{name}」发起共享文件请求",
        "Sharing request sent to \"{name}\"",
    ),
    (
        "status.shareStartedNotice",
        "「{name}」已开启共享",
        "\"{name}\" started sharing",
    ),
    (
        "status.shareEndedNotice",
        "「{name}」结束了共享",
        "\"{name}\" ended sharing",
    ),
    (
        "status.shareDeniedNotice",
        "「{name}」拒绝了共享请求",
        "\"{name}\" declined the sharing request",
    ),
    (
        "status.shareDeniedSelfNotice",
        "已拒绝「{name}」的共享请求",
        "Declined \"{name}\"'s sharing request",
    ),
    (
        "status.peerRecallNotice",
        "「{name}」撤回了一条消息",
        "\"{name}\" recalled a message",
    ),
    (
        "status.peerRecallFileNotice",
        "「{name}」撤回了文件「{file}」",
        "\"{name}\" recalled \"{file}\"",
    ),
    (
        "status.peerRecallBatchNotice",
        "「{name}」撤回了一批文件「{batch}」",
        "\"{name}\" recalled a batch of files \"{batch}\"",
    ),
    (
        "status.peerRecallBatchUnnamedNotice",
        "「{name}」撤回了一批文件",
        "\"{name}\" recalled a batch of files",
    ),
    (
        "status.peerCancelReceiveNotice",
        "「{name}」取消了接收「{file}」",
        "\"{name}\" cancelled receiving \"{file}\"",
    ),
    (
        "status.peerCancelReceiveBatchNotice",
        "「{name}」取消了接收一批文件（{count} 个）",
        "\"{name}\" cancelled receiving {count} files",
    ),
];

fn migrate_share_notices(conn: &Connection, template: &[I18nRow]) -> Result<(), String> {
    for (key, old_zh, old_en) in SHARE_NOTICE_MIGRATIONS {
        let Some(row) = template.iter().find(|row| row.key == *key) else {
            continue;
        };
        conn.execute(
            "UPDATE messages SET zh = ?1 WHERE key = ?2 AND zh = ?3",
            params![row.zh, key, old_zh],
        )
        .map_err(|err| format!("更新翻译条目失败：{err}"))?;
        conn.execute(
            "UPDATE messages SET en = ?1 WHERE key = ?2 AND en = ?3",
            params![row.en, key, old_en],
        )
        .map_err(|err| format!("更新翻译条目失败：{err}"))?;
    }
    Ok(())
}

fn migrate_concise_text(conn: &Connection, template: &[I18nRow]) -> Result<(), String> {
    for (key, previous) in CONCISE_TEXT_MIGRATIONS {
        let Some(row) = template.iter().find(|row| row.key == *key) else {
            continue;
        };
        conn.execute(
            "UPDATE messages SET zh = ?1 WHERE key = ?2 AND zh = ?3",
            params![row.zh, key, previous],
        )
        .map_err(|err| format!("更新翻译条目失败：{err}"))?;
    }
    // 英文同步：仅在仍为旧默认值时更新
    conn.execute(
        "UPDATE messages SET en = 'Copy' WHERE key = 'chat.copyText' AND en = 'Copy text'",
        [],
    )
    .map_err(|err| format!("更新翻译条目失败：{err}"))?;
    // 可执行文件确认按钮：旧文案「仍然运行」精简为「运行」
    conn.execute(
        "UPDATE messages SET zh = '运行' WHERE key = 'security.runAnyway' AND zh = '仍然运行'",
        [],
    )
    .map_err(|err| format!("更新翻译条目失败：{err}"))?;
    conn.execute(
        "UPDATE messages SET en = 'Run' WHERE key = 'security.runAnyway' AND en = 'Run anyway'",
        [],
    )
    .map_err(|err| format!("更新翻译条目失败：{err}"))?;
    // 应用更名：仅在仍为旧默认值时更新
    conn.execute(
        "UPDATE messages SET zh = '文龙文件传输' WHERE key = 'app.name' AND zh = '文龙局域网传输'",
        [],
    )
    .map_err(|err| format!("更新翻译条目失败：{err}"))?;
    conn.execute(
        "UPDATE messages SET en = 'Wenlong File Transfer' WHERE key = 'app.name' AND en = 'Wenlong LAN Transfer'",
        [],
    )
    .map_err(|err| format!("更新翻译条目失败：{err}"))?;
    Ok(())
}

/// 代码内新增的翻译条目，避免改动内置 Excel 模板
const EXTRA_ROWS: &[(&str, &str, &str, &str)] = &[
    ("settings", "settings.nav.shortcuts", "快捷键", "Shortcuts"),
    ("settings", "settings.title.shortcuts", "快捷键", "Shortcuts"),
    ("settings", "settings.section.shortcuts", "快捷键", "Shortcuts"),
    (
        "settings",
        "settings.hotkey.screenshot",
        "截图快捷键",
        "Screenshot shortcut",
    ),
    (
        "settings",
        "settings.hotkey.screenshotHint",
        "全局按下即可截图",
        "Press anywhere to capture",
    ),
    (
        "settings",
        "settings.hotkey.global",
        "全局截屏",
        "Global capture",
    ),
    (
        "settings",
        "settings.hotkey.globalHint",
        "关闭后快捷键不生效",
        "Shortcut is inactive when off",
    ),
    (
        "settings",
        "settings.hotkey.disabledHint",
        "全局截屏已关闭",
        "Global capture is off",
    ),
    (
        "settings",
        "settings.hotkey.tooManyKeys",
        "最多支持三键组合",
        "Up to 3 keys",
    ),
    (
        "settings",
        "settings.hotkey.recording",
        "请按下快捷键，Esc 取消",
        "Press a shortcut, Esc to cancel",
    ),
    (
        "settings",
        "settings.hotkey.rerecord",
        "重设快捷键",
        "Press new shortcut",
    ),
    (
        "settings",
        "settings.hotkey.reset",
        "恢复默认",
        "Reset",
    ),
    (
        "backend",
        "backend.hotkey.invalid",
        "不支持的快捷键",
        "Unsupported shortcut",
    ),
    (
        "backend",
        "backend.hotkey.tooManyKeys",
        "最多支持三键组合",
        "Up to 3 keys",
    ),
    (
        "backend",
        "backend.hotkey.registerFailed",
        "快捷键已被占用或不可用",
        "Shortcut is taken or unavailable",
    ),
    (
        "backend",
        "backend.hotkey.notReady",
        "快捷键服务未就绪",
        "Shortcut service not ready",
    ),
    ("chat", "chat.appCenter", "应用中心", "App center"),
    ("chat", "chat.appCenter.show", "显示到聊天栏", "Show in chat bar"),
    ("chat", "chat.appCenter.hide", "从聊天栏隐藏", "Hide from chat bar"),
    ("chat", "chat.openFolder", "打开文件夹", "Open folder"),
    ("chat", "chat.batchSendTitle", "正在发送", "Sending"),
    ("chat", "chat.batchSendTarget", "发送到 {name}", "To {name}"),
    ("chat", "chat.batchSendQueued", "对方离线，已加入发送队列", "Peer offline, queued to send"),
    (
        "chat",
        "chat.batchReceivingTitle",
        "传输中",
        "Transferring",
    ),
    (
        "chat",
        "chat.batchStateWaiting",
        "等待中",
        "Waiting",
    ),
    (
        "chat",
        "chat.batchStatePaused",
        "已暂停",
        "Paused",
    ),
    (
        "chat",
        "chat.batchStatePartialFail",
        "部分失败",
        "Partially failed",
    ),
    (
        "chat",
        "chat.batchStateFailed",
        "传输失败",
        "Transfer failed",
    ),
    (
        "chat",
        "chat.batchStateDone",
        "已完成",
        "Done",
    ),
    (
        "chat",
        "chat.canceledShort",
        "已取消",
        "Canceled",
    ),
    (
        "chat",
        "chat.batchReceivingProgress",
        "已接收 {done} / {total} 个文件",
        "{done} of {total} files received",
    ),
    (
        "chat",
        "chat.batchReceivingHint",
        "接收完成后显示完整文件列表",
        "File list appears when receiving finishes",
    ),
    ("chat", "chat.batchPause", "暂停接收", "Pause"),
    ("chat", "chat.batchResume", "继续接收", "Resume"),
    ("chat", "chat.batchCancelReceive", "取消接收", "Cancel"),
    (
        "chat",
        "chat.batchReceiveCancelled",
        "已取消接收该批文件",
        "Batch receiving cancelled",
    ),
    ("chat", "chat.batchSendFailed", "{count} 个文件发送失败", "{count} files failed"),
    (
        "backend",
        "backend.sender.batchFolderName",
        "{name}等{count}个文件",
        "{name} + {count} files",
    ),
    (
        "backend",
        "backend.sender.batchFolderFallback",
        "批量文件-{id}",
        "Batch files-{id}",
    ),
    (
        "chat",
        "chat.loadMore",
        "显示更多（{count}）",
        "Show more ({count})",
    ),
    ("sidebar", "sidebar.deleteDevice", "删除设备", "Delete device"),
    (
        "sidebar",
        "sidebar.deleteDeviceTitle",
        "删除设备？",
        "Delete device?",
    ),
    (
        "sidebar",
        "sidebar.deleteDeviceDesc",
        "将清空与「{name}」的聊天记录并解除信任，此操作不可恢复",
        "Clears the chat history with \"{name}\" and removes trust. This cannot be undone.",
    ),
    (
        "sidebar",
        "sidebar.deleteShadowTitle",
        "删除影分身？",
        "Delete shadow device?",
    ),
    (
        "sidebar",
        "sidebar.deleteShadowDesc",
        "将删除与「{name}」的全部记录，此操作不可恢复",
        "All records with \"{name}\" will be deleted. This cannot be undone.",
    ),
    (
        "sidebar",
        "sidebar.deleteTrustOption",
        "同时取消与「{name}」的绝对信任",
        "Also remove absolute trust with \"{name}\"",
    ),
    ("settings", "settings.nav.data", "数据管理", "Data"),
    ("settings", "settings.title.data", "数据管理", "Data"),
    (
        "settings",
        "settings.section.data",
        "备份与迁移",
        "Backup & migration",
    ),
    (
        "settings",
        "settings.data.export",
        "导出数据",
        "Export data",
    ),
    (
        "settings",
        "settings.data.exportHint",
        "将设置、聊天记录与接收文件打包为加密备份，可在其他设备导入",
        "Pack settings, chats and received files into an encrypted backup",
    ),
    (
        "settings",
        "settings.data.range",
        "导出范围",
        "Include",
    ),
    (
        "settings",
        "settings.data.includeHistory",
        "聊天记录",
        "Chat history",
    ),
    (
        "settings",
        "settings.data.includeNotes",
        "收藏便签",
        "Saved notes",
    ),
    (
        "settings",
        "settings.data.includeTrust",
        "信任与设备",
        "Trust & devices",
    ),
    (
        "settings",
        "settings.data.includeFiles",
        "接收文件",
        "Received files",
    ),
    (
        "settings",
        "settings.data.includeFilesHint",
        "文件较多时导出耗时更长",
        "Exporting many files takes longer",
    ),
    (
        "settings",
        "settings.data.estimate",
        "预计大小 {size}",
        "About {size}",
    ),
    (
        "settings",
        "settings.data.password",
        "备份密码",
        "Backup password",
    ),
    (
        "settings",
        "settings.data.passwordHint",
        "至少 8 位，导入时需要输入",
        "At least 8 characters, required when importing",
    ),
    (
        "settings",
        "settings.data.passwordConfirm",
        "确认密码",
        "Confirm password",
    ),
    (
        "settings",
        "settings.data.passwordShort",
        "密码至少 8 位",
        "Password must be at least 8 characters",
    ),
    (
        "settings",
        "settings.data.passwordMismatch",
        "两次输入的密码不一致",
        "Passwords do not match",
    ),
    (
        "settings",
        "settings.data.exportAction",
        "导出",
        "Export",
    ),
    (
        "settings",
        "settings.data.exporting",
        "正在导出 {percent}%",
        "Exporting {percent}%",
    ),
    (
        "settings",
        "settings.data.exportDone",
        "已导出到 {path}",
        "Exported to {path}",
    ),
    (
        "settings",
        "settings.data.import",
        "导入数据",
        "Import data",
    ),
    (
        "settings",
        "settings.data.importHint",
        "选择一个备份文件，恢复设置、聊天记录与文件",
        "Restore settings, chats and files from a backup",
    ),
    (
        "settings",
        "settings.data.importAction",
        "选择备份文件",
        "Choose backup",
    ),
    (
        "settings",
        "settings.data.importTitle",
        "导入备份",
        "Import backup",
    ),
    (
        "settings",
        "settings.data.importSummary",
        "来自「{name}」 · {time}",
        "From \"{name}\" · {time}",
    ),
    (
        "settings",
        "settings.data.importStats",
        "{messages} 条聊天记录 · {files} 个文件",
        "{messages} messages · {files} files",
    ),
    (
        "settings",
        "settings.data.encrypted",
        "已加密",
        "Encrypted",
    ),
    (
        "settings",
        "settings.data.mode",
        "导入方式",
        "Mode",
    ),
    (
        "settings",
        "settings.data.modeReplace",
        "覆盖",
        "Replace",
    ),
    (
        "settings",
        "settings.data.modeReplaceHint",
        "用备份完全替换当前数据",
        "Replace all current data",
    ),
    (
        "settings",
        "settings.data.modeMerge",
        "合并",
        "Merge",
    ),
    (
        "settings",
        "settings.data.modeMergeHint",
        "保留当前数据，补充备份内容",
        "Keep current data and add backup content",
    ),
    (
        "settings",
        "settings.data.startImport",
        "开始导入",
        "Start import",
    ),
    (
        "settings",
        "settings.data.importing",
        "正在导入 {percent}%",
        "Importing {percent}%",
    ),
    (
        "settings",
        "settings.data.importDone",
        "导入完成，重启后生效",
        "Import finished, restart to apply",
    ),
    (
        "settings",
        "settings.data.backups",
        "本地备份",
        "Local backups",
    ),
    (
        "settings",
        "settings.data.backupsHint",
        "导入或恢复前自动备份，保留最近 5 份",
        "Created automatically before import or restore, 5 kept",
    ),
    (
        "settings",
        "settings.data.restore",
        "恢复",
        "Restore",
    ),
    (
        "settings",
        "settings.data.restoring",
        "正在恢复 {percent}%",
        "Restoring {percent}%",
    ),
    (
        "settings",
        "settings.data.restoreConfirm",
        "恢复该备份将覆盖当前数据，确定继续？",
        "Restoring this backup overwrites current data. Continue?",
    ),
    (
        "settings",
        "settings.data.restoreDone",
        "已恢复，重启后生效",
        "Restored, restart to apply",
    ),
    (
        "settings",
        "settings.data.empty",
        "暂无备份",
        "No backups",
    ),
    (
        "settings",
        "settings.data.restartNow",
        "立即重启",
        "Restart now",
    ),
    (
        "settings",
        "settings.data.cancel",
        "取消",
        "Cancel",
    ),
    (
        "settings",
        "settings.data.needPassword",
        "请输入密码",
        "Enter the password",
    ),
    (
        "backend",
        "backend.backup.passwordTooShort",
        "密码至少 {count} 位",
        "Password must be at least {count} characters",
    ),
    (
        "backend",
        "backend.backup.targetInvalid",
        "导出位置不可用",
        "Export location is unavailable",
    ),
    (
        "backend",
        "backend.backup.exportFailed",
        "导出失败：{err}",
        "Export failed: {err}",
    ),
    (
        "backend",
        "backend.backup.importFailed",
        "导入失败：{err}",
        "Import failed: {err}",
    ),
    (
        "backend",
        "backend.backup.backupFailed",
        "自动备份失败：{err}",
        "Automatic backup failed: {err}",
    ),
    (
        "backend",
        "backend.backup.backupMissing",
        "备份文件不存在",
        "Backup file not found",
    ),
    (
        "backend",
        "backend.backup.badArchive",
        "备份文件损坏或格式不支持",
        "The backup file is damaged or unsupported",
    ),
    (
        "backend",
        "backend.backup.formatUnsupported",
        "备份格式版本不受支持",
        "Backup format version is not supported",
    ),
    (
        "backend",
        "backend.backup.passwordRequired",
        "该备份已加密，请输入密码",
        "This backup is encrypted. Enter the password",
    ),
    (
        "backend",
        "backend.backup.badPassword",
        "密码错误或备份文件已损坏",
        "Wrong password or damaged backup",
    ),
    (
        "backend",
        "backend.backup.hashMismatch",
        "备份内容校验失败",
        "Backup content verification failed",
    ),
    (
        "backend",
        "backend.backup.tooLarge",
        "备份内容过大，无法导入",
        "Backup is too large to import",
    ),
    ("chat", "chat.transferPaused", "已暂停", "Paused"),
    ("chat", "chat.cancelSend", "取消发送", "Cancel sending"),
    ("chat", "chat.resend", "重传", "Resend"),
    (
        "chat",
        "chat.retryConfirmTitle",
        "确认重传？",
        "Resend file?",
    ),
    (
        "chat",
        "chat.retryConfirmDesc",
        "将重新发送「{file}」，已传输的部分会从断点继续。",
        "Will resend \"{file}\" and resume from the breakpoint.",
    ),
    (
        "chat",
        "chat.cancelSendConfirmTitle",
        "确认取消发送？",
        "Cancel sending?",
    ),
    (
        "chat",
        "chat.cancelSendConfirmDesc",
        "取消后将中断「{file}」的传输，需要重新发送。",
        "Sending \"{file}\" will be interrupted and must be resent.",
    ),
    (
        "chat",
        "chat.cancelReceiveConfirmTitle",
        "确认取消接收？",
        "Cancel receiving?",
    ),
    (
        "chat",
        "chat.cancelReceiveConfirmDesc",
        "取消后将停止接收「{file}」，已接收的部分不会保留。",
        "Receiving \"{file}\" will stop and partial data will be discarded.",
    ),
    ("chat", "chat.retryTransfer", "重传", "Resend"),
    (
        "backend",
        "backend.commands.retryRejected",
        "重传请求失败",
        "Resend request failed",
    ),
    (
        "settings",
        "settings.about.follow",
        "关注与联系",
        "Follow & contact",
    ),
    ("settings", "settings.about.bilibili", "哔哩哔哩", "Bilibili"),
    (
        "settings",
        "settings.about.github",
        "GitHub 源码",
        "GitHub source",
    ),
    ("settings", "settings.about.douyin", "抖音", "Douyin"),
    ("settings", "settings.about.qq", "QQ 联系", "QQ"),
    ("sidebar", "sidebar.trash", "回收站", "Trash"),
    (
        "sidebar",
        "sidebar.quickEntries",
        "快捷入口",
        "Quick access",
    ),
    ("trash", "trash.title", "回收站", "Trash"),
    ("trash", "trash.empty", "回收站是空的", "Trash is empty"),
    (
        "trash",
        "trash.emptyHint",
        "删除的消息会先放在这里，可随时恢复",
        "Deleted messages land here and can be restored anytime",
    ),
    ("trash", "trash.restore", "恢复", "Restore"),
    ("trash", "trash.restored", "已恢复该消息", "Message restored"),
    ("trash", "trash.delete", "彻底删除", "Delete permanently"),
    ("trash", "trash.deleted", "已彻底删除该消息", "Message deleted permanently"),
    ("trash", "trash.clear", "一键清理", "Empty trash"),
    ("trash", "trash.cleared", "已清空回收站", "Trash emptied"),
    (
        "trash",
        "trash.clearConfirmTitle",
        "清空回收站？",
        "Empty trash?",
    ),
    (
        "trash",
        "trash.clearConfirmDesc",
        "将永久删除 {count} 条消息，且无法恢复。",
        "Permanently removes {count} messages, this cannot be undone.",
    ),
    ("trash", "trash.source.manual", "手动删除", "Deleted manually"),
    ("trash", "trash.source.clear", "清空聊天记录", "Chat cleared"),
    ("trash", "trash.untitledFile", "未命名文件", "Untitled file"),
    ("trash", "trash.untitledText", "空消息", "Empty message"),
    ("favorite", "favorite.clear", "一键删除", "Delete all"),
    (
        "favorite",
        "favorite.clearFilesConfirmTitle",
        "删除全部收藏文件？",
        "Delete all favorite files?",
    ),
    (
        "favorite",
        "favorite.clearFilesConfirmDesc",
        "将取消收藏 {count} 个文件，文件本身不会被删除。",
        "{count} files will be removed from favorites. The files themselves are kept.",
    ),
    (
        "favorite",
        "favorite.clearNotesConfirmTitle",
        "删除全部便签？",
        "Delete all notes?",
    ),
    (
        "favorite",
        "favorite.clearNotesConfirmDesc",
        "将永久删除 {count} 条便签，且无法恢复。",
        "Permanently deletes {count} notes. This cannot be undone.",
    ),
    (
        "settings",
        "settings.resetDeleteFiles",
        "同时删除接收到的所有文件",
        "Also delete all received files",
    ),
    (
        "settings",
        "settings.resetDeleteFilesHint",
        "勾选后将删除接收目录中本应用收到的全部文件（含回收站里的文件），不可恢复。",
        "Deletes every file the app received in the download folder (including items in trash). This cannot be undone.",
    ),
];

/// 初始化翻译数据库：首次运行时从旧版 Excel（若存在）或内置模板导入，
/// 之后每次启动补齐内置模板新增的 key，保留用户已有翻译。
pub fn initialize(data_dir: &Path) -> Result<(), String> {
    let conn = open_db(data_dir)?;
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM messages", [], |row| row.get(0))
        .unwrap_or(0);
    if count == 0 {
        let legacy = i18n_dir(data_dir).join("messages.xlsx");
        let seed = if legacy.exists() {
            read_rows(&legacy).unwrap_or_else(|_| read_template_rows().unwrap_or_default())
        } else {
            read_template_rows().unwrap_or_default()
        };
        for row in &seed {
            if !row.key.trim().is_empty() {
                insert_missing(&conn, row)?;
            }
        }
    }
    if let Ok(template) = read_template_rows() {
        for row in &template {
            if !row.key.trim().is_empty() {
                insert_missing(&conn, row)?;
            }
        }
        migrate_concise_text(&conn, &template)?;
        migrate_share_notices(&conn, &template)?;
    }
    for (module, key, zh, en) in EXTRA_ROWS {
        insert_missing(
            &conn,
            &I18nRow {
                key: (*key).to_string(),
                zh: (*zh).to_string(),
                en: (*en).to_string(),
                module: (*module).to_string(),
            },
        )?;
    }
    install_rows(read_all(&conn)?);
    Ok(())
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
    let conn = open_db(&state.data_dir)?;
    upsert_row(&conn, &normalized)?;
    install_rows(read_all(&conn)?);
    Ok(())
}

#[tauri::command]
pub fn i18n_delete_row(state: State<'_, Arc<AppState>>, key: String) -> Result<(), String> {
    let conn = open_db(&state.data_dir)?;
    conn.execute("DELETE FROM messages WHERE key = ?1", params![key])
        .map_err(|err| format!("删除翻译条目失败：{err}"))?;
    install_rows(read_all(&conn)?);
    Ok(())
}

#[tauri::command]
pub fn i18n_import(
    state: State<'_, Arc<AppState>>,
    path: String,
) -> Result<I18nImportResult, String> {
    initialize(&state.data_dir)?;
    let rows = read_rows(Path::new(&path))?;
    let mut conn = open_db(&state.data_dir)?;
    let tx = conn
        .transaction()
        .map_err(|err| format!("无法开始导入事务：{err}"))?;
    let mut added = 0usize;
    let mut updated = 0usize;
    for row in rows {
        if row.key.trim().is_empty() {
            continue;
        }
        let exists = tx
            .query_row(
                "SELECT 1 FROM messages WHERE key = ?1",
                params![row.key.trim()],
                |_| Ok(()),
            )
            .optional()
            .map_err(|err| format!("读取翻译条目失败：{err}"))?
            .is_some();
        upsert_row(&tx, &row)?;
        if exists {
            updated += 1;
        } else {
            added += 1;
        }
    }
    tx.commit()
        .map_err(|err| format!("提交导入事务失败：{err}"))?;
    install_rows(read_all(&conn)?);
    Ok(I18nImportResult {
        added,
        updated,
        total: added + updated,
    })
}

#[tauri::command]
pub fn i18n_export(state: State<'_, Arc<AppState>>, path: String) -> Result<(), String> {
    let conn = open_db(&state.data_dir)?;
    let rows = read_all(&conn)?;
    write_rows(Path::new(&path), &rows)
}

#[tauri::command]
pub fn i18n_open_dir(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    initialize(&state.data_dir)?;
    let path = db_file(&state.data_dir);
    crate::common::util::reveal_in_folder(&path.to_string_lossy());
    Ok(())
}
