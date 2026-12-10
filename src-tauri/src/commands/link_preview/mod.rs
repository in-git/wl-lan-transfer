//! B 站 / 抖音链接预览：抓取页面或接口，返回标题、封面等基础信息。

mod bilibili;
mod cover;
mod douyin;
mod html;

use std::time::Duration;

use serde::Serialize;

const MOBILE_UA: &str = "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkPreview {
    pub url: String,
    pub title: String,
    pub cover: Option<String>,
    pub author: Option<String>,
    pub duration: Option<u64>,
    pub site: String,
}

fn host_of(url: &str) -> String {
    let rest = url.split("://").nth(1).unwrap_or(url);
    rest.split(['/', '?', '#']).next().unwrap_or("").to_ascii_lowercase()
}

fn is_bilibili(host: &str) -> bool {
    host == "b23.tv" || host.ends_with(".bilibili.com") || host == "bilibili.com"
}

fn is_douyin(host: &str) -> bool {
    host == "v.douyin.com"
        || host.ends_with(".douyin.com")
        || host == "douyin.com"
        || host.ends_with("iesdouyin.com")
}

#[tauri::command]
pub async fn fetch_link_preview(url: String) -> Result<Option<LinkPreview>, String> {
    let host = host_of(&url);
    if !is_bilibili(&host) && !is_douyin(&host) {
        return Ok(None);
    }

    let client = reqwest::Client::builder()
        .user_agent(MOBILE_UA)
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|err| err.to_string())?;

    let resp = match client.get(&url).send().await {
        Ok(resp) => resp,
        Err(_) => return Ok(None),
    };
    let final_url = resp.url().to_string();
    let ok = resp.status().is_success();
    let html = if ok { resp.text().await.unwrap_or_default() } else { String::new() };
    let final_host = host_of(&final_url);

    let preview = if is_bilibili(&host) || is_bilibili(&final_host) {
        bilibili::bilibili_preview(&client, &url, &final_url, &html).await
    } else {
        douyin::douyin_preview(&client, &url, &final_url, &html).await
    };
    Ok(preview)
}
