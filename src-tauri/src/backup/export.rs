use std::collections::BTreeMap;
use std::fs::File;
use std::io::{BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::time::Instant;

use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

use super::manifest::*;
use crate::common::util;
use crate::core::history::{count_messages_file, history_dir, peer_history_files};
use crate::core::state::AppState;
use crate::t;

pub fn emit_progress(app: &AppHandle, stage: &str, transferred: u64, total: u64) {
    let _ = app.emit(
        "backup://progress",
        BackupProgress {
            stage: stage.to_string(),
            transferred,
            total,
        },
    );
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

pub fn sha256_file(path: &Path) -> Option<String> {
    let mut file = File::open(path).ok()?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 512 * 1024];
    loop {
        let n = file.read(&mut buf).ok()?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Some(hex::encode(hasher.finalize()))
}

pub fn count_json(path: &Path) -> usize {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
        .and_then(|value| value.as_array().map(|list| list.len()))
        .unwrap_or(0)
}

/// 递归列出目录中的文件，返回（相对路径，使用 `/` 分隔；绝对路径；大小）
pub fn walk_files(root: &Path) -> Vec<(String, PathBuf, u64)> {
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(read) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in read.flatten() {
            let path = entry.path();
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if meta.is_dir() {
                stack.push(path);
            } else if meta.is_file() {
                let Ok(rel) = path.strip_prefix(root) else {
                    continue;
                };
                let name = rel
                    .components()
                    .filter_map(|item| item.as_os_str().to_str())
                    .collect::<Vec<_>>()
                    .join("/");
                if !name.is_empty() {
                    out.push((name, path, meta.len()));
                }
            }
        }
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

/// 各设备历史文件的路径列表
fn history_files(data_dir: &Path) -> Vec<(String, PathBuf)> {
    peer_history_files(&history_dir(data_dir))
        .into_iter()
        .map(|(peer, path)| (format!("data/history/{peer}/messages.json"), path))
        .collect()
}

fn count_history(data_dir: &Path) -> usize {
    peer_history_files(&history_dir(data_dir))
        .iter()
        .map(|(_, path)| count_messages_file(path))
        .sum()
}

pub fn usage(state: &AppState) -> DataUsage {
    let data_dir = &state.data_dir;
    let messages = count_history(data_dir);
    let notes = count_json(&data_dir.join("notes.json"));
    let trusted = count_json(&data_dir.join("trust.json"));
    let history_bytes: u64 = peer_history_files(&history_dir(data_dir))
        .iter()
        .filter_map(|(_, path)| std::fs::metadata(path).ok())
        .map(|meta| meta.len())
        .sum();
    let data_bytes = ["config.json", "notes.json", "trust.json"]
        .iter()
        .filter_map(|name| std::fs::metadata(data_dir.join(name)).ok())
        .map(|meta| meta.len())
        .sum::<u64>()
        + history_bytes
        + std::fs::metadata(data_dir.join("i18n").join("messages.db"))
            .map(|meta| meta.len())
            .unwrap_or(0);
    let download_dir = state.download_dir.read().unwrap().clone();
    let files = walk_files(&download_dir);
    let file_bytes = files.iter().map(|(_, _, size)| *size).sum::<u64>();
    DataUsage {
        messages,
        notes,
        trusted,
        files: files.len(),
        file_bytes,
        data_bytes,
        total_bytes: data_bytes + file_bytes,
    }
}

pub fn checkpoint_i18n(data_dir: &Path) {
    let db = data_dir.join("i18n").join("messages.db");
    if !db.exists() {
        return;
    }
    if let Ok(conn) = rusqlite::Connection::open(&db) {
        let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
    }
}

pub fn export_data(
    app: &AppHandle,
    state: &AppState,
    target: &Path,
    options: &ExportOptions,
    local_storage: BTreeMap<String, String>,
) -> Result<ExportResult, String> {
    let Some(parent) = target.parent() else {
        return Err(t!("backend.backup.targetInvalid"));
    };
    std::fs::create_dir_all(parent).map_err(|_| t!("backend.backup.targetInvalid"))?;

    let data_dir = state.data_dir.clone();
    checkpoint_i18n(&data_dir);

    let mut sources: Vec<(String, PathBuf)> =
        vec![("data/config.json".to_string(), data_dir.join("config.json"))];
    if options.include_history {
        sources.extend(history_files(&data_dir));
    }
    if options.include_notes {
        sources.push(("data/notes.json".to_string(), data_dir.join("notes.json")));
    }
    if options.include_trust {
        sources.push(("data/trust.json".to_string(), data_dir.join("trust.json")));
    }
    sources.push((
        "data/i18n/messages.db".to_string(),
        data_dir.join("i18n").join("messages.db"),
    ));

    let download_dir = state.download_dir.read().unwrap().clone();
    let files: Vec<(String, PathBuf, u64)> = if options.include_files {
        walk_files(&download_dir)
            .into_iter()
            .filter(|(_, path, _)| path != target)
            .collect()
    } else {
        Vec::new()
    };

    let messages = if options.include_history {
        count_history(&data_dir)
    } else {
        0
    };
    let notes = if options.include_notes {
        count_json(&data_dir.join("notes.json"))
    } else {
        0
    };
    let trusted = if options.include_trust {
        count_json(&data_dir.join("trust.json"))
    } else {
        0
    };
    let file_bytes = files.iter().map(|(_, _, size)| *size).sum::<u64>();
    let total = file_bytes
        + sources
            .iter()
            .filter_map(|(_, path)| std::fs::metadata(path).ok())
            .map(|meta| meta.len())
            .sum::<u64>();

    let result = write_archive(
        app,
        target,
        sources,
        files,
        local_storage,
        state,
        download_dir,
        messages,
        notes,
        trusted,
        file_bytes,
        total,
    );
    if result.is_err() {
        let _ = std::fs::remove_file(target);
    }
    result
}

#[allow(clippy::too_many_arguments)]
fn write_archive(
    app: &AppHandle,
    target: &Path,
    sources: Vec<(String, PathBuf)>,
    files: Vec<(String, PathBuf, u64)>,
    local_storage: BTreeMap<String, String>,
    state: &AppState,
    download_dir: PathBuf,
    messages: usize,
    notes: usize,
    trusted: usize,
    file_bytes: u64,
    total: u64,
) -> Result<ExportResult, String> {
    let file = File::create(target).map_err(|err| t!("backend.backup.exportFailed", err = err))?;
    let mut zip = ZipWriter::new(BufWriter::new(file));
    let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);

    let mut entries: Vec<Entry> = Vec::new();
    let mut done = 0u64;
    let mut last_emit = Instant::now();
    let mut buf = vec![0u8; 512 * 1024];

    for (name, path) in &sources {
        let Ok(bytes) = std::fs::read(path) else {
            continue;
        };
        zip.start_file(name.as_str(), deflated)
            .map_err(|err| t!("backend.backup.exportFailed", err = err))?;
        zip.write_all(&bytes)
            .map_err(|err| t!("backend.backup.exportFailed", err = err))?;
        entries.push(Entry {
            path: name.clone(),
            size: bytes.len() as u64,
            sha256: sha256_hex(&bytes),
        });
        done += bytes.len() as u64;
        if last_emit.elapsed().as_millis() >= 120 {
            emit_progress(app, "export", done, total);
            last_emit = Instant::now();
        }
    }

    for (rel, path, _) in &files {
        let Ok(mut input) = File::open(path) else {
            continue;
        };
        let name = format!("files/{rel}");
        zip.start_file(name.as_str(), stored)
            .map_err(|err| t!("backend.backup.exportFailed", err = err))?;
        let mut hasher = Sha256::new();
        let mut written = 0u64;
        loop {
            let n = input
                .read(&mut buf)
                .map_err(|err| t!("backend.backup.exportFailed", err = err))?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
            zip.write_all(&buf[..n])
                .map_err(|err| t!("backend.backup.exportFailed", err = err))?;
            written += n as u64;
            done += n as u64;
            if last_emit.elapsed().as_millis() >= 120 {
                emit_progress(app, "export", done, total);
                last_emit = Instant::now();
            }
        }
        entries.push(Entry {
            path: name,
            size: written,
            sha256: hex::encode(hasher.finalize()),
        });
    }

    let manifest = Manifest {
        format_version: FORMAT_VERSION,
        app_version: util::app_version().to_string(),
        platform: std::env::consts::OS.to_string(),
        exported_at: util::now_ms(),
        device: DeviceInfo {
            id: state.self_id.clone(),
            nickname: state.nickname(),
        },
        download_root: download_dir.to_string_lossy().to_string(),
        encrypted: false,
        encryption: None,
        local_storage,
        stats: Stats {
            messages,
            notes,
            trusted,
            files: files.len(),
            file_bytes,
        },
        entries,
    };
    let raw = serde_json::to_vec(&manifest)
        .map_err(|err| t!("backend.backup.exportFailed", err = err))?;
    zip.start_file("manifest.json", deflated)
        .map_err(|err| t!("backend.backup.exportFailed", err = err))?;
    zip.write_all(&raw)
        .map_err(|err| t!("backend.backup.exportFailed", err = err))?;

    let writer = zip
        .finish()
        .map_err(|err| t!("backend.backup.exportFailed", err = err))?;
    let file = writer
        .into_inner()
        .map_err(|err| t!("backend.backup.exportFailed", err = err))?;
    let _ = file.sync_all();
    emit_progress(app, "export", total, total);

    Ok(ExportResult {
        path: target.to_string_lossy().to_string(),
        bytes: std::fs::metadata(target).map(|meta| meta.len()).unwrap_or(0),
        entries: manifest.entries.len(),
        messages,
        files: files.len(),
        file_bytes,
    })
}
