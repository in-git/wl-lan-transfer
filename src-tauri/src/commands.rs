use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use futures_util::StreamExt;
use tauri::{AppHandle, Emitter, State};

use crate::model::{ChatMessage, LinkPreview, MessageAction, Peer, SelfInfo};
use crate::state::AppState;
use crate::util::{self, ConfigOut};
use crate::{discovery, sender, server};

#[tauri::command]
pub fn get_config(state: State<'_, Arc<AppState>>) -> ConfigOut {
    ConfigOut {
        self_id: state.self_id.clone(),
        nickname: state.nickname(),
        download_dir: state.download_dir.read().unwrap().to_string_lossy().to_string(),
    }
}

/// 修改接收目录，新传输立即生效并写入配置
#[tauri::command]
pub fn set_download_dir(
    path: String,
    state: State<'_, Arc<AppState>>,
) -> Result<SelfInfo, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("接收目录不能为空".to_string());
    }
    let target = PathBuf::from(trimmed);
    if target.exists() && !target.is_dir() {
        return Err("这个路径不是文件夹".to_string());
    }
    std::fs::create_dir_all(&target).map_err(|err| format!("无法创建文件夹：{err}"))?;
    let canonical = target.canonicalize().unwrap_or(target);

    let inner = state.inner().clone();
    let nickname = inner.nickname();
    *inner.download_dir.write().unwrap() = canonical;
    util::save_config(&inner, &nickname);
    Ok(util::self_info(&inner))
}

/// 修改昵称并立即广播给局域网内的其他设备
#[tauri::command]
pub async fn set_nickname(
    nickname: String,
    state: State<'_, Arc<AppState>>,
) -> Result<SelfInfo, String> {
    let nickname = nickname.trim().to_string();
    if nickname.is_empty() {
        return Err("昵称不能为空".to_string());
    }
    if nickname.chars().count() > 16 {
        return Err("昵称最多 16 个字符".to_string());
    }

    let inner = state.inner().clone();
    *inner.nickname.write().unwrap() = nickname.clone();
    util::save_config(&inner, &nickname);
    discovery::announce_now(&inner).await;
    Ok(util::self_info(&inner))
}

/// 删除本地消息；recall 时同时通知对方删除对应消息
#[tauri::command]
pub async fn delete_message(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
    peer_id: String,
    recall: bool,
) -> Result<(), String> {
    let inner = state.inner().clone();
    if recall {
        let peer = inner.peers.lock().unwrap().get(&peer_id).cloned();
        if let Some(peer) = peer {
            let action = MessageAction {
                id: id.clone(),
                from: inner.self_id.clone(),
                from_name: inner.nickname(),
                from_ip: util::primary_ip(),
                ts: util::now_ms(),
            };
            let url = format!("http://{}:{}/api/message/remove", peer.ip, peer.port);
            let _ = inner.client.post(url).json(&action).send().await;
        }
    }
    inner.history.remove(&id);
    let _ = app.emit("message-removed", &id);
    Ok(())
}

/// 打开 http/https 链接的系统浏览器
#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    let parsed = reqwest::Url::parse(&url).map_err(|_| "链接格式不正确".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return Err("只支持 http/https 链接".to_string());
    }
    util::open_url(parsed.as_str());
    Ok(())
}

const MAX_HTML_BYTES: usize = 512 * 1024;

/// 抓取链接标题、描述、站点名与封面图
#[tauri::command]
pub async fn fetch_link_preview(url: String) -> Result<LinkPreview, String> {
    let parsed = reqwest::Url::parse(&url).map_err(|_| "链接格式不正确".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return Err("只支持 http/https 链接".to_string());
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::limited(3))
        .user_agent(concat!(
            "Mozilla/5.0 (compatible; LanLink/",
            env!("CARGO_PKG_VERSION"),
            ")"
        ))
        .build()
        .map_err(|err| err.to_string())?;

    let response = client
        .get(parsed.clone())
        .header("Accept", "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5")
        .send()
        .await
        .map_err(|err| format!("无法访问链接：{err}"))?;
    if !response.status().is_success() {
        return Err(format!("链接返回 HTTP {}", response.status().as_u16()));
    }

    let mut stream = response.bytes_stream();
    let mut bytes = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|err| format!("读取链接内容失败：{err}"))?;
        let remain = MAX_HTML_BYTES.saturating_sub(bytes.len());
        if remain == 0 {
            break;
        }
        let take = remain.min(chunk.len());
        bytes.extend_from_slice(&chunk[..take]);
        if take < chunk.len() {
            break;
        }
    }

    let html = String::from_utf8_lossy(&bytes);
    Ok(parse_link_preview(&html, &parsed))
}

fn parse_link_preview(html: &str, base: &reqwest::Url) -> LinkPreview {
    let title = meta_content(html, "og:title")
        .or_else(|| meta_content(html, "twitter:title"))
        .or_else(|| html_title(html))
        .unwrap_or_default();
    let description = meta_content(html, "og:description")
        .or_else(|| meta_content(html, "description"))
        .or_else(|| meta_content(html, "twitter:description"))
        .unwrap_or_default();
    let image = meta_content(html, "og:image")
        .or_else(|| meta_content(html, "twitter:image"))
        .and_then(|raw| resolve_url(base, &raw));
    let site_name = meta_content(html, "og:site_name")
        .filter(|name| !name.is_empty())
        .or_else(|| {
            base.host_str()
                .map(|host| host.trim_start_matches("www.").to_string())
        })
        .unwrap_or_else(|| "网页链接".to_string());
    let title = if title.is_empty() {
        site_name.clone()
    } else {
        clamp(title, 120)
    };

    LinkPreview {
        url: base.to_string(),
        title,
        description: clamp(description, 200),
        image,
        site_name,
    }
}

fn html_title(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let start = lower.find("<title")?;
    let open_end = lower[start..].find('>')? + start + 1;
    let close = lower[open_end..].find("</title")? + open_end;
    Some(decode_entities(html[open_end..close].trim()))
}

fn meta_content(html: &str, key: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let mut from = 0;
    while let Some(rel) = lower[from..].find("<meta") {
        let start = from + rel;
        let end = lower[start..]
            .find('>')
            .map(|offset| start + offset + 1)
            .unwrap_or(lower.len());
        let tag = &html[start..end];
        let name = find_attr(tag, "property")
            .or_else(|| find_attr(tag, "name"))
            .unwrap_or_default();
        if name.eq_ignore_ascii_case(key) {
            if let Some(content) = find_attr(tag, "content") {
                let value = decode_entities(&content);
                if !value.trim().is_empty() {
                    return Some(value.trim().to_string());
                }
            }
        }
        from = end;
        if from >= lower.len() {
            break;
        }
    }
    None
}

fn find_attr(tag: &str, attr: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let needle = format!("{attr}=");
    let mut from = 0;
    while let Some(rel) = lower[from..].find(&needle) {
        let value_start = from + rel + needle.len();
        let rest = tag[value_start..].trim_start();
        if let Some(quoted) = rest.strip_prefix('"') {
            if let Some(end) = quoted.find('"') {
                return Some(quoted[..end].to_string());
            }
        } else if let Some(quoted) = rest.strip_prefix('\'') {
            if let Some(end) = quoted.find('\'') {
                return Some(quoted[..end].to_string());
            }
        } else {
            let end = rest
                .find(|c: char| c.is_whitespace() || c == '>')
                .unwrap_or(rest.len());
            if end > 0 {
                return Some(rest[..end].to_string());
            }
        }
        from = value_start;
        if from >= lower.len() {
            break;
        }
    }
    None
}

fn resolve_url(base: &reqwest::Url, raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let joined = base.join(trimmed).ok()?;
    matches!(joined.scheme(), "http" | "https").then(|| joined.to_string())
}

fn decode_entities(input: &str) -> String {
    let mut out = input
        .replace("&nbsp;", " ")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&");
    while let Some(start) = out.find("&#") {
        let Some(end_rel) = out[start..].find(';') else {
            break;
        };
        let end = start + end_rel;
        let token = &out[start + 2..end];
        let (digits, radix) = match token.strip_prefix('x').or_else(|| token.strip_prefix('X')) {
            Some(hex) => (hex, 16),
            None => (token, 10),
        };
        let Some(code) = u32::from_str_radix(digits, radix)
            .ok()
            .and_then(char::from_u32)
        else {
            break;
        };
        out.replace_range(start..=end, &code.to_string());
    }
    out.trim().to_string()
}

fn clamp(text: String, max: usize) -> String {
    if text.chars().count() <= max {
        text
    } else {
        let trimmed: String = text.chars().take(max).collect();
        format!("{trimmed}…")
    }
}

/// 填写昵称后进入主界面，并启动设备发现与 HTTP 服务
#[tauri::command]
pub async fn start_app(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    nickname: String,
    download_dir: Option<String>,
) -> Result<SelfInfo, String> {
    let nickname = nickname.trim().to_string();
    if nickname.is_empty() {
        return Err("昵称不能为空".to_string());
    }
    if nickname.chars().count() > 16 {
        return Err("昵称最多 16 个字符".to_string());
    }

    let inner = state.inner().clone();
    *inner.nickname.write().unwrap() = nickname.clone();

    if let Some(path) = download_dir.filter(|path| !path.trim().is_empty()) {
        let target = PathBuf::from(path.trim());
        if target.exists() && !target.is_dir() {
            return Err("这个路径不是文件夹".to_string());
        }
        std::fs::create_dir_all(&target).map_err(|err| format!("无法创建文件夹：{err}"))?;
        let canonical = target.canonicalize().unwrap_or(target);
        *inner.download_dir.write().unwrap() = canonical;
    }

    util::save_config(&inner, &nickname);

    if !inner.started.swap(true, Ordering::SeqCst) {
        if let Err(err) = server::start(app.clone(), inner.clone()).await {
            inner.started.store(false, Ordering::SeqCst);
            return Err(err);
        }
        tauri::async_runtime::spawn(discovery::start(app.clone(), inner.clone()));
    }

    Ok(util::self_info(&inner))
}

#[tauri::command]
pub fn get_self(state: State<'_, Arc<AppState>>) -> SelfInfo {
    util::self_info(&state)
}

#[tauri::command]
pub fn get_peers(state: State<'_, Arc<AppState>>) -> Vec<Peer> {
    let mut list: Vec<Peer> = state.peers.lock().unwrap().values().cloned().collect();
    list.sort_by(|a, b| a.nickname.cmp(&b.nickname));
    list
}

#[tauri::command]
pub fn get_history(state: State<'_, Arc<AppState>>) -> Vec<ChatMessage> {
    state.history.all()
}

#[tauri::command]
pub async fn send_text(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    text: String,
) -> Result<ChatMessage, String> {
    let inner = state.inner().clone();
    let peer = {
        let peers = inner.peers.lock().unwrap();
        peers.get(&peer_id).cloned()
    }
    .ok_or_else(|| "目标设备不在线".to_string())?;

    if text.trim().is_empty() {
        return Err("消息不能为空".to_string());
    }

    const LONG_TEXT_CHARS: usize = 2000;
    if text.chars().count() > LONG_TEXT_CHARS {
        let dir = inner.data_dir.join("long-text");
        std::fs::create_dir_all(&dir).map_err(|err| format!("无法创建长文本目录：{err}"))?;
        let file_name = format!("长文本-{}.txt", util::now_ms());
        let path = dir.join(&file_name);
        std::fs::write(&path, text.as_bytes())
            .map_err(|err| format!("无法保存长文本：{err}"))?;
        return sender::start_send_file(&app, &inner, &peer, path);
    }

    sender::send_text(&app, &inner, &peer, text).await
}

#[tauri::command]
pub fn send_files(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    peer_id: String,
    paths: Vec<String>,
) -> Result<Vec<ChatMessage>, String> {
    let inner = state.inner().clone();
    let peer = {
        let peers = inner.peers.lock().unwrap();
        peers.get(&peer_id).cloned()
    }
    .ok_or_else(|| "目标设备不在线".to_string())?;

    let mut messages = Vec::new();
    for path in paths {
        messages.push(sender::start_send_file(
            &app,
            &inner,
            &peer,
            PathBuf::from(path),
        )?);
    }
    Ok(messages)
}

#[tauri::command]
pub fn reveal_in_folder(path: String) {
    util::reveal_in_folder(&path);
}

#[tauri::command]
pub fn open_path(path: String) {
    util::open_path(&path);
}
