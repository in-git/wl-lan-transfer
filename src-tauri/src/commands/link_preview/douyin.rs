//! 抖音视频预览：用爬虫 UA 抓取 PC 视频页，解析 JSON-LD 元数据。

use super::cover::fetch_cover;
use super::html::{clean_title, iso_duration_seconds, json_ld_video, meta_content, page_title};
use super::LinkPreview;

/// 抖音 PC 页对搜索引擎爬虫会输出带完整元数据的 SSR 页面
const GOOGLEBOT_UA: &str = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";

fn douyin_id(url: &str) -> Option<String> {
    for key in ["/share/video/", "/video/", "/note/"] {
        if let Some(index) = url.find(key) {
            let rest = &url[index + key.len()..];
            let id: String = rest.chars().take_while(|ch| ch.is_ascii_digit()).collect();
            if !id.is_empty() {
                return Some(id);
            }
        }
    }
    None
}

fn is_generic_douyin_title(title: &str) -> bool {
    let value = title.trim();
    value.is_empty()
        || value.contains("在抖音记录美好生活")
        || matches!(value, "抖音" | "抖音短视频" | "Douyin")
}

pub(super) async fn douyin_preview(
    client: &reqwest::Client,
    original: &str,
    final_url: &str,
    html: &str,
) -> Option<LinkPreview> {
    let mut title = String::new();
    let mut cover = None;
    let mut author = None;
    let mut duration = None;

    if let Some(id) = douyin_id(final_url).or_else(|| douyin_id(original)) {
        let page = format!("https://www.douyin.com/video/{id}");
        if let Ok(resp) = client
            .get(page)
            .header("User-Agent", GOOGLEBOT_UA)
            .header("Referer", "https://www.douyin.com/")
            .send()
            .await
        {
            if let Ok(page_html) = resp.text().await {
                if let Some(video) = json_ld_video(&page_html) {
                    title = video["name"].as_str().unwrap_or("").to_string();
                    author = video["creator"]["name"].as_str().map(str::to_string);
                    cover = match &video["thumbnailUrl"] {
                        serde_json::Value::String(url) => Some(url.clone()),
                        serde_json::Value::Array(urls) => {
                            urls.first().and_then(|url| url.as_str()).map(str::to_string)
                        }
                        _ => None,
                    };
                    duration = video["duration"].as_str().and_then(iso_duration_seconds);
                }
                if title.is_empty() || is_generic_douyin_title(&title) {
                    if let Some(page_title) = page_title(&page_html) {
                        if !is_generic_douyin_title(&page_title) {
                            title = page_title;
                        }
                    }
                }
                if title.is_empty() || is_generic_douyin_title(&title) {
                    if let Some(og_title) = meta_content(&page_html, "og:title") {
                        if !is_generic_douyin_title(&og_title) {
                            title = og_title;
                        }
                    }
                }
                if cover.is_none() {
                    cover = meta_content(&page_html, "og:image");
                }
            }
        }
    }

    if title.is_empty() || is_generic_douyin_title(&title) {
        let og_title = meta_content(html, "og:title").unwrap_or_default();
        if !is_generic_douyin_title(&og_title) {
            title = og_title;
        }
    }

    let title = clean_title(
        &title,
        &[
            " - 抖音",
            "- 抖音",
            " -抖音",
            "-抖音",
            " - 抖音短视频",
            "-抖音短视频",
        ],
    );
    if title.is_empty() || is_generic_douyin_title(&title) {
        return None;
    }
    let cover = match cover {
        Some(url) => fetch_cover(client, &url, "https://www.douyin.com/").await,
        None => None,
    };
    Some(LinkPreview {
        url: original.to_string(),
        title,
        cover,
        author,
        duration,
        site: "douyin".to_string(),
    })
}
