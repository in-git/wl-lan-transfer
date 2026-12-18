use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use crate::core::model::ChatMessage;

/// 构建 id → 数组下标索引；数组结构变化（push / retain / sort）后必须同步重建
pub(super) fn build_id_index(messages: &[ChatMessage]) -> HashMap<String, usize> {
    messages
        .iter()
        .enumerate()
        .map(|(position, message)| (message.id.clone(), position))
        .collect()
}

/// 按设备分组消息：peers 中的每个设备都会有一个条目（可能为空）
pub(super) fn group_by_peers(
    messages: &[ChatMessage],
    peers: &HashSet<String>,
) -> HashMap<String, Vec<ChatMessage>> {
    let mut grouped: HashMap<String, Vec<ChatMessage>> = peers
        .iter()
        .map(|peer_id| (peer_id.clone(), Vec::new()))
        .collect();
    for message in messages {
        if let Some(list) = grouped.get_mut(&message.peer_id) {
            list.push(message.clone());
        }
    }
    grouped
}

/// 聊天历史根目录：每个设备一个专属子目录，目录内存放 messages.json
pub fn history_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("history")
}

/// 设备 id 转目录名：过滤路径分隔符等不安全字符
pub fn sanitize_peer_dir(peer_id: &str) -> String {
    let cleaned: String = peer_id
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.') {
                ch
            } else {
                '_'
            }
        })
        .collect();
    if cleaned.is_empty() || cleaned == "." || cleaned == ".." {
        "unknown".to_string()
    } else {
        cleaned
    }
}

/// 单个设备的历史文件路径：history/<peerId>/messages.json
pub(super) fn peer_history_path(dir: &Path, peer_id: &str) -> PathBuf {
    dir.join(sanitize_peer_dir(peer_id))
        .join("messages.json")
}

/// 写入单个设备的历史文件；消息为空时移除该设备文件
pub(super) fn write_peer_file(dir: &Path, peer_id: &str, messages: &[ChatMessage]) -> bool {
    let path = peer_history_path(dir, peer_id);
    let Some(parent) = path.parent() else {
        return false;
    };
    if messages.is_empty() {
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_dir(parent);
        return true;
    }
    if std::fs::create_dir_all(parent).is_err() {
        return false;
    }
    let Ok(raw) = serde_json::to_string(messages) else {
        return false;
    };
    let tmp = path.with_extension("json.tmp");
    if std::fs::write(&tmp, raw).is_ok() && std::fs::rename(&tmp, &path).is_ok() {
        true
    } else {
        let _ = std::fs::remove_file(&tmp);
        false
    }
}

/// 列出历史目录下所有设备历史文件：返回 (设备目录名, messages.json 路径)
pub fn peer_history_files(dir: &Path) -> Vec<(String, PathBuf)> {
    let mut out = Vec::new();
    let Ok(entries) = std::fs::read_dir(dir) else {
        return out;
    };
    for entry in entries.flatten() {
        let peer_dir = entry.path();
        if !peer_dir.is_dir() {
            continue;
        }
        let file = peer_dir.join("messages.json");
        if !file.is_file() {
            continue;
        }
        let Some(name) = peer_dir.file_name().and_then(|value| value.to_str()) else {
            continue;
        };
        out.push((name.to_string(), file));
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

/// 读取目录下所有设备历史文件
pub(super) fn load_peer_messages(dir: &Path) -> Vec<ChatMessage> {
    let mut out = Vec::new();
    let Ok(entries) = std::fs::read_dir(dir) else {
        return out;
    };
    for entry in entries.flatten() {
        let peer_dir = entry.path();
        if !peer_dir.is_dir() {
            continue;
        }
        let file = peer_dir.join("messages.json");
        let Ok(raw) = std::fs::read_to_string(&file) else {
            continue;
        };
        if let Ok(list) = serde_json::from_str::<Vec<ChatMessage>>(&raw) {
            out.extend(list);
        }
    }
    out
}
