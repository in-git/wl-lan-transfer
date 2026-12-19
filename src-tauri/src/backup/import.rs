use std::collections::{BTreeMap, HashMap};
use std::fs::File;
use std::io::{BufWriter, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::Instant;

use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::AppHandle;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use super::export::{checkpoint_i18n, emit_progress, sha256_file, walk_files};
use super::manifest::*;
use crate::common::util;
use crate::core::state::AppState;
use crate::t;

struct OpenedArchive {
    zip: ZipArchive<File>,
    manifest: Manifest,
}

struct TempDir(PathBuf);

impl TempDir {
    fn new(data_dir: &Path) -> Result<Self, String> {
        let path = data_dir.join(format!(".import-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&path)
            .map_err(|err| t!("backend.backup.importFailed", err = err))?;
        Ok(Self(path))
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn map_zip_error(err: zip::result::ZipError) -> String {
    match err {
        zip::result::ZipError::InvalidPassword => t!("backend.backup.badPassword"),
        zip::result::ZipError::UnsupportedArchive(zip::result::ZipError::PASSWORD_REQUIRED) => {
            t!("backend.backup.passwordRequired")
        }
        _ => t!("backend.backup.badArchive"),
    }
}

fn safe_rel(name: &str) -> Option<PathBuf> {
    if name.is_empty() || name.starts_with('/') || name.contains('\\') {
        return None;
    }
    let path = PathBuf::from(name);
    if path
        .components()
        .all(|item| matches!(item, Component::Normal(_)))
    {
        Some(path)
    } else {
        None
    }
}

fn open_archive(path: &Path) -> Result<OpenedArchive, String> {
    let file = File::open(path).map_err(|_| t!("backend.backup.badArchive"))?;
    let mut zip = ZipArchive::new(file).map_err(|_| t!("backend.backup.badArchive"))?;
    let index = zip
        .index_for_name("manifest.json")
        .ok_or_else(|| t!("backend.backup.badArchive"))?;
    let mut raw = String::new();
    {
        let mut entry = zip
            .by_index(index)
            .map_err(|_| t!("backend.backup.badArchive"))?;
        entry
            .read_to_string(&mut raw)
            .map_err(|_| t!("backend.backup.badArchive"))?;
    }
    let manifest: Manifest =
        serde_json::from_str(&raw).map_err(|_| t!("backend.backup.badArchive"))?;
    if manifest.format_version != FORMAT_VERSION {
        return Err(t!("backend.backup.formatUnsupported"));
    }
    Ok(OpenedArchive { zip, manifest })
}

pub fn preview(path: &Path) -> Result<ImportPreview, String> {
    let opened = open_archive(path)?;
    let manifest = opened.manifest;
    Ok(ImportPreview {
        format_version: manifest.format_version,
        app_version: manifest.app_version,
        platform: manifest.platform,
        exported_at: manifest.exported_at,
        device_id: manifest.device.id,
        device_name: manifest.device.nickname,
        download_root: manifest.download_root,
        encrypted: manifest.encrypted,
        messages: manifest.stats.messages,
        notes: manifest.stats.notes,
        files: manifest.stats.files,
        file_bytes: manifest.stats.file_bytes,
        local_storage_keys: manifest.local_storage.len(),
    })
}

fn extract(
    app: &AppHandle,
    zip: &mut ZipArchive<File>,
    manifest: &Manifest,
    password: Option<&str>,
    temp: &Path,
) -> Result<(), String> {
    if manifest.entries.len() > MAX_ENTRIES {
        return Err(t!("backend.backup.tooLarge"));
    }
    let total: u64 = manifest.entries.iter().map(|item| item.size).sum();
    if total > MAX_UNCOMPRESSED {
        return Err(t!("backend.backup.tooLarge"));
    }
    let password = password.unwrap_or("");
    let encrypted = manifest.encrypted;
    if encrypted && password.is_empty() {
        return Err(t!("backend.backup.passwordRequired"));
    }

    let mut done = 0u64;
    let mut last_emit = Instant::now();
    let mut buf = vec![0u8; 512 * 1024];
    for item in &manifest.entries {
        let Some(rel) = safe_rel(&item.path) else {
            return Err(t!("backend.backup.badArchive"));
        };
        let prefix = rel
            .components()
            .next()
            .and_then(|part| part.as_os_str().to_str())
            .unwrap_or("");
        if prefix != "data" && prefix != "files" {
            continue;
        }
        let index = zip
            .index_for_name(&item.path)
            .ok_or_else(|| t!("backend.backup.badArchive"))?;
        let mut entry = if encrypted {
            zip.by_index_decrypt(index, password.as_bytes())
                .map_err(map_zip_error)?
        } else {
            zip.by_index(index).map_err(map_zip_error)?
        };
        if entry.is_dir() {
            continue;
        }
        if entry.size() != item.size {
            return Err(t!("backend.backup.hashMismatch"));
        }
        let dest = temp.join(&rel);
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|err| t!("backend.backup.importFailed", err = err))?;
        }
        let mut out = BufWriter::new(
            File::create(&dest)
                .map_err(|err| t!("backend.backup.importFailed", err = err))?,
        );
        let mut hasher = Sha256::new();
        loop {
            let n = entry
                .read(&mut buf)
                .map_err(|_| t!("backend.backup.badPassword"))?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
            out.write_all(&buf[..n])
                .map_err(|err| t!("backend.backup.importFailed", err = err))?;
            done += n as u64;
            if done > MAX_UNCOMPRESSED {
                return Err(t!("backend.backup.tooLarge"));
            }
            if last_emit.elapsed().as_millis() >= 120 {
                emit_progress(app, "import", done, total);
                last_emit = Instant::now();
            }
        }
        out.flush()
            .map_err(|err| t!("backend.backup.importFailed", err = err))?;
        if hex::encode(hasher.finalize()) != item.sha256 {
            return Err(t!("backend.backup.hashMismatch"));
        }
    }
    emit_progress(app, "import", total, total);
    Ok(())
}

fn extract_plain(app: &AppHandle, zip: &mut ZipArchive<File>, temp: &Path) -> Result<(), String> {
    let total: u64 = (0..zip.len())
        .filter_map(|index| zip.by_index(index).ok().map(|entry| entry.size()))
        .sum();
    if total > MAX_UNCOMPRESSED {
        return Err(t!("backend.backup.tooLarge"));
    }
    let mut done = 0u64;
    let mut last_emit = Instant::now();
    let mut buf = vec![0u8; 512 * 1024];
    for index in 0..zip.len() {
        let mut entry = zip.by_index(index).map_err(map_zip_error)?;
        if entry.is_dir() {
            continue;
        }
        let name = match entry.name() {
            Ok(name) => name.to_string(),
            Err(_) => continue,
        };
        let Some(rel) = safe_rel(&name) else {
            continue;
        };
        if !rel.starts_with("data") {
            continue;
        }
        let dest = temp.join(&rel);
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|err| t!("backend.backup.importFailed", err = err))?;
        }
        let mut out = BufWriter::new(
            File::create(&dest)
                .map_err(|err| t!("backend.backup.importFailed", err = err))?,
        );
        loop {
            let n = entry
                .read(&mut buf)
                .map_err(|_| t!("backend.backup.badArchive"))?;
            if n == 0 {
                break;
            }
            out.write_all(&buf[..n])
                .map_err(|err| t!("backend.backup.importFailed", err = err))?;
            done += n as u64;
            if last_emit.elapsed().as_millis() >= 120 {
                emit_progress(app, "restore", done, total);
                last_emit = Instant::now();
            }
        }
        out.flush()
            .map_err(|err| t!("backend.backup.importFailed", err = err))?;
    }
    emit_progress(app, "restore", total, total);
    Ok(())
}

fn read_json(path: impl AsRef<Path>) -> Option<Value> {
    let raw = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

fn read_json_array(path: impl AsRef<Path>) -> Option<Vec<Value>> {
    match read_json(path)? {
        Value::Array(list) => Some(list),
        _ => None,
    }
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, bytes).map_err(|err| t!("backend.backup.importFailed", err = err))?;
    std::fs::rename(&tmp, path).map_err(|err| t!("backend.backup.importFailed", err = err))
}

fn write_json(path: &Path, value: &Value) -> Result<(), String> {
    let raw =
        serde_json::to_vec(value).map_err(|err| t!("backend.backup.importFailed", err = err))?;
    write_atomic(path, &raw)
}

fn normalize_message(message: &mut Value) {
    let direction = message
        .get("direction")
        .and_then(Value::as_str)
        .unwrap_or("");
    let kind = message.get("kind").and_then(Value::as_str).unwrap_or("");
    let status = message.get("status").and_then(Value::as_str).unwrap_or("");
    let next = match (direction, kind, status) {
        ("out", "text", "sending") => Some("pending"),
        ("out", "file", "sending") | ("out", "file", "paused") => Some("failed"),
        (_, "file", "receiving") => Some("failed"),
        _ => None,
    };
    if let Some(next) = next {
        message["status"] = json!(next);
    }
}

fn remap_message(message: &mut Value, from_root: &str, to_root: &str) {
    normalize_message(message);
    let Some(path) = message
        .get("filePath")
        .and_then(Value::as_str)
        .map(str::to_string)
    else {
        return;
    };
    if path.is_empty() {
        return;
    }
    let from = from_root.trim_end_matches(['/', '\\']);
    if from.is_empty() {
        return;
    }
    let Some(head) = path.get(..from.len()) else {
        return;
    };
    if !head.eq_ignore_ascii_case(from) {
        return;
    }
    let Some(rest) = path.get(from.len()..) else {
        return;
    };
    let rest = rest.trim_start_matches(['/', '\\']);
    let joined = if rest.is_empty() {
        to_root.to_string()
    } else {
        format!(
            "{}{}{}",
            to_root.trim_end_matches(['/', '\\']),
            std::path::MAIN_SEPARATOR,
            rest.replace('/', &std::path::MAIN_SEPARATOR.to_string())
        )
    };
    message["filePath"] = json!(joined);
}

fn merge_messages(mut current: Vec<Value>, imported: Vec<Value>) -> Vec<Value> {
    let mut ids: std::collections::HashSet<String> = current
        .iter()
        .filter_map(|message| message.get("id").and_then(Value::as_str).map(str::to_string))
        .collect();
    for message in imported {
        let id = message
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        if id.is_empty() || ids.insert(id) {
            current.push(message);
        }
    }
    current.sort_by_key(|message| message.get("ts").and_then(Value::as_i64).unwrap_or(0));
    for (index, message) in current.iter_mut().enumerate() {
        message["seq"] = json!(index as i64 + 1);
    }
    current
}

fn merge_notes(mut current: Vec<Value>, imported: Vec<Value>) -> Vec<Value> {
    let mut ids: std::collections::HashSet<String> = current
        .iter()
        .filter_map(|note| note.get("id").and_then(Value::as_str).map(str::to_string))
        .collect();
    for note in imported {
        let id = note
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        if id.is_empty() || ids.insert(id) {
            current.push(note);
        }
    }
    for (index, note) in current.iter_mut().enumerate() {
        note["sortIndex"] = json!(index as i64);
    }
    current
}

fn merge_trust(mut current: Vec<Value>, imported: Vec<Value>) -> Vec<Value> {
    for item in imported {
        let id = item
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        match current.iter().position(|peer| {
            peer.get("id").and_then(Value::as_str) == Some(id.as_str())
        }) {
            Some(index) => current[index] = item,
            None => current.push(item),
        }
    }
    current
}

struct Applied {
    messages: usize,
    notes: usize,
    trusted: usize,
}

/// 读取历史文件并展开为逐条消息 Value，兼容逐条旧格式与批次合并新格式
fn read_history_messages(path: impl AsRef<Path>) -> Option<Vec<Value>> {
    let raw = std::fs::read_to_string(path).ok()?;
    let messages = crate::core::history::parse_messages_json(&raw)?;
    Some(
        messages
            .into_iter()
            .filter_map(|message| serde_json::to_value(message).ok())
            .collect(),
    )
}

/// 读取备份中的历史消息并按设备分组；兼容旧版 data/history.json 与新版 data/history/<peer>/messages.json
fn read_import_history(temp: &Path) -> Option<Vec<(String, Vec<Value>)>> {
    let data_root = temp.join("data");
    let mut found = false;
    let mut groups: std::collections::BTreeMap<String, Vec<Value>> =
        std::collections::BTreeMap::new();
    if let Some(legacy) = read_history_messages(data_root.join("history.json")) {
        found = true;
        for message in legacy {
            let peer = message
                .get("peerId")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            groups.entry(peer).or_default().push(message);
        }
    }
    let history_root = data_root.join("history");
    if let Ok(entries) = std::fs::read_dir(&history_root) {
        for entry in entries.flatten() {
            let peer_dir = entry.path();
            if !peer_dir.is_dir() {
                continue;
            }
            let Some(list) = read_history_messages(peer_dir.join("messages.json")) else {
                continue;
            };
            found = true;
            let folder_peer = peer_dir
                .file_name()
                .and_then(|value| value.to_str())
                .unwrap_or("")
                .to_string();
            for message in list {
                let peer = message
                    .get("peerId")
                    .and_then(Value::as_str)
                    .filter(|value| !value.is_empty())
                    .map(str::to_string)
                    .unwrap_or_else(|| folder_peer.clone());
                groups.entry(peer).or_default().push(message);
            }
        }
    }
    if !found {
        return None;
    }
    Some(groups.into_iter().collect())
}

fn apply_data(
    state: &AppState,
    temp: &Path,
    mode: &str,
    download_root: Option<&str>,
) -> Result<Applied, String> {
    let merge = mode == "merge";
    let data_dir = state.data_dir.clone();
    let mut applied = Applied {
        messages: 0,
        notes: 0,
        trusted: 0,
    };

    if let Some(mut config) = read_json(temp.join("data").join("config.json")) {
        if let Some(object) = config.as_object_mut() {
            object.insert("selfId".to_string(), json!(state.self_id.clone()));
            let download_dir = state.download_dir.read().unwrap().to_string_lossy().to_string();
            object.insert("downloadDir".to_string(), json!(download_dir));
        }
        write_json(&data_dir.join("config.json"), &config)?;
    }

    if let Some(mut imported_groups) = read_import_history(temp) {
        let download_dir = state.download_dir.read().unwrap().clone();
        if !merge {
            // 清除设备目录下的聊天记录，并清理旧版本 AppData/history
            if let Ok(entries) = std::fs::read_dir(&download_dir) {
                for entry in entries.flatten() {
                    let message_dir = entry.path().join("message");
                    if message_dir.join("data.json").is_file() {
                        let _ = std::fs::remove_file(message_dir.join("data.json"));
                        let _ = std::fs::remove_dir(&message_dir);
                    }
                }
            }
            let _ = std::fs::remove_dir_all(crate::core::history::history_dir(&data_dir));
        }
        applied.messages = imported_groups
            .iter()
            .map(|(_, list)| list.len())
            .sum::<usize>();
        if let Some(root) = download_root {
            let target = state.download_dir.read().unwrap().to_string_lossy().to_string();
            for (_, list) in imported_groups.iter_mut() {
                for message in list.iter_mut() {
                    remap_message(message, root, &target);
                }
            }
        }
        for (peer_id, imported) in imported_groups {
            let peer_id = if peer_id.is_empty() {
                "unknown".to_string()
            } else {
                peer_id
            };
            let peer_name = imported
                .iter()
                .find_map(|message| {
                    message
                        .get("peerName")
                        .and_then(Value::as_str)
                        .filter(|value| !value.is_empty())
                        .map(str::to_string)
                })
                .unwrap_or_default();
            let path = crate::core::history::peer_history_path(&download_dir, &peer_id, &peer_name);
            let Some(dir) = path.parent() else {
                continue;
            };
            let list = if merge {
                merge_messages(read_json_array(&path).unwrap_or_default(), imported)
            } else {
                imported
            };
            std::fs::create_dir_all(dir)
                .map_err(|err| t!("backend.backup.importFailed", err = err))?;
            write_json(&path, &Value::Array(list))?;
        }
    }

    if let Some(imported) = read_json_array(temp.join("data").join("notes.json")) {
        applied.notes = imported.len();
        let list = if merge {
            merge_notes(
                read_json_array(data_dir.join("notes.json")).unwrap_or_default(),
                imported,
            )
        } else {
            imported
        };
        write_json(&data_dir.join("notes.json"), &Value::Array(list))?;
    }

    if let Some(imported) = read_json_array(temp.join("data").join("trust.json")) {
        applied.trusted = imported.len();
        let list = if merge {
            merge_trust(
                read_json_array(data_dir.join("trust.json")).unwrap_or_default(),
                imported,
            )
        } else {
            imported
        };
        write_json(&data_dir.join("trust.json"), &Value::Array(list))?;
    }

    let db_source = temp.join("data").join("i18n").join("messages.db");
    if db_source.is_file() {
        let dir = data_dir.join("i18n");
        std::fs::create_dir_all(&dir)
            .map_err(|err| t!("backend.backup.importFailed", err = err))?;
        let _ = std::fs::remove_file(dir.join("messages.db-wal"));
        let _ = std::fs::remove_file(dir.join("messages.db-shm"));
        let bytes = std::fs::read(&db_source)
            .map_err(|err| t!("backend.backup.importFailed", err = err))?;
        write_atomic(&dir.join("messages.db"), &bytes)?;
    }

    Ok(applied)
}

fn apply_files(
    state: &AppState,
    temp: &Path,
    manifest: &Manifest,
    mode: &str,
) -> Result<(usize, usize), String> {
    let root = temp.join("files");
    if !root.exists() {
        return Ok((0, 0));
    }
    let download_dir = state.download_dir.read().unwrap().clone();
    let hashes: HashMap<&str, &str> = manifest
        .entries
        .iter()
        .map(|item| (item.path.as_str(), item.sha256.as_str()))
        .collect();
    let mut copied = 0usize;
    let mut skipped = 0usize;
    for (rel, source, _) in walk_files(&root) {
        let target = download_dir.join(&rel);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|err| t!("backend.backup.importFailed", err = err))?;
        }
        if target.is_file() {
            let key = format!("files/{rel}");
            let expected = hashes.get(key.as_str()).copied();
            let existing = sha256_file(&target);
            if expected.is_some() && existing.as_deref() == expected {
                skipped += 1;
                continue;
            }
            if mode == "merge" {
                let file_name = target
                    .file_name()
                    .and_then(|name| name.to_str())
                    .unwrap_or("")
                    .to_string();
                let dir = target
                    .parent()
                    .map(Path::to_path_buf)
                    .unwrap_or_else(|| download_dir.clone());
                let unique = util::unique_path(&dir, &file_name);
                std::fs::copy(&source, &unique)
                    .map_err(|err| t!("backend.backup.importFailed", err = err))?;
                copied += 1;
                continue;
            }
        }
        std::fs::copy(&source, &target)
            .map_err(|err| t!("backend.backup.importFailed", err = err))?;
        copied += 1;
    }
    Ok((copied, skipped))
}

fn prune_backups(dir: &Path, latest: &Path, keep: &[PathBuf]) {
    let mut list: Vec<PathBuf> = std::fs::read_dir(dir)
        .map(|read| {
            read.flatten()
                .map(|entry| entry.path())
                .filter(|path| path.extension().map(|ext| ext == "zip").unwrap_or(false))
                .collect()
        })
        .unwrap_or_default();
    list.sort_by(|a, b| b.file_name().cmp(&a.file_name()));
    for path in list.into_iter().skip(5) {
        if path == latest || keep.contains(&path) {
            continue;
        }
        let _ = std::fs::remove_file(path);
    }
}

pub fn create_backup(
    data_dir: &Path,
    download_dir: &Path,
    local_storage: &BTreeMap<String, String>,
    keep: &[PathBuf],
) -> Result<PathBuf, String> {
    let dir = data_dir.join("backups");
    std::fs::create_dir_all(&dir)
        .map_err(|err| t!("backend.backup.backupFailed", err = err))?;
    checkpoint_i18n(data_dir);
    let path = dir.join(format!("backup-{}.zip", util::now_ms()));
    let file = File::create(&path).map_err(|err| t!("backend.backup.backupFailed", err = err))?;
    let mut zip = ZipWriter::new(BufWriter::new(file));
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    let mut sources = vec![
        ("data/config.json".to_string(), data_dir.join("config.json")),
        ("data/notes.json".to_string(), data_dir.join("notes.json")),
        ("data/trust.json".to_string(), data_dir.join("trust.json")),
        (
            "data/i18n/messages.db".to_string(),
            data_dir.join("i18n").join("messages.db"),
        ),
    ];
    for (peer, path) in crate::core::history::peer_history_files(download_dir) {
        sources.push((format!("data/history/{peer}/messages.json"), path));
    }
    for (name, source) in sources {
        let Ok(bytes) = std::fs::read(&source) else {
            continue;
        };
        zip.start_file(name, options)
            .map_err(|err| t!("backend.backup.backupFailed", err = err))?;
        zip.write_all(&bytes)
            .map_err(|err| t!("backend.backup.backupFailed", err = err))?;
    }
    if !local_storage.is_empty() {
        let raw = serde_json::to_vec(local_storage)
            .map_err(|err| t!("backend.backup.backupFailed", err = err))?;
        zip.start_file("data/localstorage.json", options)
            .map_err(|err| t!("backend.backup.backupFailed", err = err))?;
        zip.write_all(&raw)
            .map_err(|err| t!("backend.backup.backupFailed", err = err))?;
    }
    let info = json!({ "formatVersion": FORMAT_VERSION, "createdAt": util::now_ms() });
    zip.start_file("backup.json", options)
        .map_err(|err| t!("backend.backup.backupFailed", err = err))?;
    zip.write_all(&serde_json::to_vec(&info).unwrap_or_default())
        .map_err(|err| t!("backend.backup.backupFailed", err = err))?;
    let writer = zip
        .finish()
        .map_err(|err| t!("backend.backup.backupFailed", err = err))?;
    let file = writer
        .into_inner()
        .map_err(|err| t!("backend.backup.backupFailed", err = err))?;
    let _ = file.sync_all();
    prune_backups(&dir, &path, keep);
    Ok(path)
}

pub fn list_backups(data_dir: &Path) -> Vec<BackupInfo> {
    let mut out = Vec::new();
    let Ok(read) = std::fs::read_dir(data_dir.join("backups")) else {
        return out;
    };
    for entry in read.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.starts_with("backup-") || !name.ends_with(".zip") {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let created_at = name
            .trim_start_matches("backup-")
            .trim_end_matches(".zip")
            .parse::<i64>()
            .ok()
            .or_else(|| {
                meta.modified()
                    .ok()
                    .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|duration| duration.as_millis() as i64)
            })
            .unwrap_or(0);
        out.push(BackupInfo {
            name,
            path: entry.path().to_string_lossy().to_string(),
            size: meta.len(),
            created_at,
        });
    }
    out.sort_by_key(|item| std::cmp::Reverse(item.created_at));
    out
}

pub fn import_data(
    app: &AppHandle,
    state: &AppState,
    path: &Path,
    password: Option<&str>,
    mode: &str,
    local_storage: &BTreeMap<String, String>,
) -> Result<ImportResult, String> {
    if mode != "replace" && mode != "merge" {
        return Err(t!("backend.backup.importFailed", err = "mode"));
    }
    let mut opened = open_archive(path)?;
    if opened.manifest.encrypted && password.map(str::is_empty).unwrap_or(true) {
        return Err(t!("backend.backup.passwordRequired"));
    }
    let temp = TempDir::new(&state.data_dir)?;
    extract(app, &mut opened.zip, &opened.manifest, password, temp.path())?;
    let download_dir = state.download_dir.read().unwrap().clone();
    let backup = create_backup(&state.data_dir, &download_dir, local_storage, &[])?;
    let applied = apply_data(
        state,
        temp.path(),
        mode,
        Some(opened.manifest.download_root.as_str()),
    )?;
    let (files, skipped_files) = apply_files(state, temp.path(), &opened.manifest, mode)?;
    Ok(ImportResult {
        mode: mode.to_string(),
        backup_path: backup.to_string_lossy().to_string(),
        messages: applied.messages,
        notes: applied.notes,
        trusted: applied.trusted,
        files,
        skipped_files,
        has_local_storage: !opened.manifest.local_storage.is_empty(),
        local_storage: opened.manifest.local_storage.clone(),
    })
}

pub fn restore_backup(
    app: &AppHandle,
    state: &AppState,
    name: &str,
    local_storage: &BTreeMap<String, String>,
) -> Result<ImportResult, String> {
    if !name.starts_with("backup-") || !name.ends_with(".zip") || name.contains(['/', '\\']) {
        return Err(t!("backend.backup.backupMissing"));
    }
    let path = state.data_dir.join("backups").join(name);
    if !path.is_file() {
        return Err(t!("backend.backup.backupMissing"));
    }
    let file = File::open(&path).map_err(|_| t!("backend.backup.badArchive"))?;
    let mut zip = ZipArchive::new(file).map_err(|_| t!("backend.backup.badArchive"))?;
    let temp = TempDir::new(&state.data_dir)?;
    extract_plain(app, &mut zip, temp.path())?;
    let download_dir = state.download_dir.read().unwrap().clone();
    let backup = create_backup(&state.data_dir, &download_dir, local_storage, std::slice::from_ref(&path))?;
    let applied = apply_data(state, temp.path(), "replace", None)?;
    let restored = read_json(temp.path().join("data").join("localstorage.json"))
        .and_then(|value| serde_json::from_value::<BTreeMap<String, String>>(value).ok());
    Ok(ImportResult {
        mode: "restore".to_string(),
        backup_path: backup.to_string_lossy().to_string(),
        messages: applied.messages,
        notes: applied.notes,
        trusted: applied.trusted,
        files: 0,
        skipped_files: 0,
        has_local_storage: restored.is_some(),
        local_storage: restored.unwrap_or_default(),
    })
}
