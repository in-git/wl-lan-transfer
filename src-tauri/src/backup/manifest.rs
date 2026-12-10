use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

pub const FORMAT_VERSION: u32 = 1;
pub const PASSWORD_MIN: usize = 8;
pub const MAX_ENTRIES: usize = 200_000;
pub const MAX_UNCOMPRESSED: u64 = 200 * 1024 * 1024 * 1024;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub format_version: u32,
    pub app_version: String,
    pub platform: String,
    pub exported_at: i64,
    pub device: DeviceInfo,
    pub download_root: String,
    pub encrypted: bool,
    #[serde(default)]
    pub encryption: Option<EncryptionInfo>,
    #[serde(default)]
    pub local_storage: BTreeMap<String, String>,
    pub stats: Stats,
    pub entries: Vec<Entry>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    pub id: String,
    pub nickname: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncryptionInfo {
    pub algorithm: String,
    pub mode: String,
    pub kdf: String,
    pub iterations: u32,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    pub messages: usize,
    pub notes: usize,
    pub trusted: usize,
    pub files: usize,
    pub file_bytes: u64,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub path: String,
    pub size: u64,
    pub sha256: String,
}

fn default_true() -> bool {
    true
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportOptions {
    #[serde(default = "default_true")]
    pub include_history: bool,
    #[serde(default = "default_true")]
    pub include_notes: bool,
    #[serde(default = "default_true")]
    pub include_trust: bool,
    #[serde(default = "default_true")]
    pub include_files: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DataUsage {
    pub messages: usize,
    pub notes: usize,
    pub trusted: usize,
    pub files: usize,
    pub file_bytes: u64,
    pub data_bytes: u64,
    pub total_bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub path: String,
    pub bytes: u64,
    pub entries: usize,
    pub messages: usize,
    pub files: usize,
    pub file_bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreview {
    pub format_version: u32,
    pub app_version: String,
    pub platform: String,
    pub exported_at: i64,
    pub device_id: String,
    pub device_name: String,
    pub download_root: String,
    pub encrypted: bool,
    pub messages: usize,
    pub notes: usize,
    pub files: usize,
    pub file_bytes: u64,
    pub local_storage_keys: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub mode: String,
    pub backup_path: String,
    pub messages: usize,
    pub notes: usize,
    pub trusted: usize,
    pub files: usize,
    pub skipped_files: usize,
    pub has_local_storage: bool,
    pub local_storage: BTreeMap<String, String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub name: String,
    pub path: String,
    pub size: u64,
    pub created_at: i64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupProgress {
    pub stage: String,
    pub transferred: u64,
    pub total: u64,
}
