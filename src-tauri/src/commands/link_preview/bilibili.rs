//! B 站视频预览：优先调用视频详情接口，失败时回退页面 meta。

use super::html::{clean_title, meta_content, page_title};
use super::cover::fetch_cover;
use super::LinkPreview;

fn bilibili_param(url: &str) -> Option<String> {
    if let Some(index) = url.find("/video/BV") {
        let rest = &url[index + 7..];
        let id: String = rest.chars().take_while(|ch| ch.is_ascii_alphanumeric()).collect();
        if id.len() > 2 {
            return Some(format!("bvid={id}"));
        }
    }
    if let Some(index) = url.find("/video/av") {
        let rest = &url[index + 7..];
        let id: String = rest.chars().take_while(|ch| ch.is_ascii_digit()).collect();
        if !id.is_empty() {
            return Some(format!("aid={id}"));
        }
    }
    None
}

pub(super) async fn bilibili_preview(
    client: &reqwest::Client,
    original: &str,
    final_url: &str,
    html: &str,
) -> Option<LinkPreview> {
    let mut title = String::new();
    let mut cover = None;
    let mut author = None;
    let mut duration = None;

    // 必须能定位到具体视频（BV/av）才产出卡片；用户主页、专栏、直播等不再解析
    let Some(param) = bilibili_param(final_url).or_else(|| bilibili_param(original)) else {
        return None;
    };

    let api = format!("https://api.bilibili.com/x/web-interface/view?{param}");
    if let Ok(resp) = client
        .get(api)
        .header("Referer", "https://www.bilibili.com/")
        .send()
        .await
    {
        if let Ok(json) = resp.json::<serde_json::Value>().await {
            if json.get("code").and_then(|code| code.as_i64()) == Some(0) {
                let data = &json["data"];
                title = data["title"].as_str().unwrap_or("").to_string();
                cover = data["pic"].as_str().map(|pic| pic.to_string());
                author = data["owner"]["name"].as_str().map(|name| name.to_string());
                duration = data["duration"].as_u64();
            }
        }
    }

    // 已确认是视频页，接口失败时才用页面 meta 兜底
    if title.is_empty() {
        title = meta_content(html, "og:title")
            .or_else(|| page_title(html))
            .unwrap_or_default();
    }
    if cover.is_none() {
        cover = meta_content(html, "og:image");
    }

    let title = clean_title(&title, &[" - 哔哩哔哩", "-哔哩哔哩", "_哔哩哔哩"]);
    if title.is_empty() {
        return None;
    }
    let cover = match cover {
        Some(url) => fetch_cover(client, &url, "https://www.bilibili.com/").await,
        None => None,
    };
    Some(LinkPreview {
        url: original.to_string(),
        title,
        cover,
        author,
        duration,
        site: "bilibili".to_string(),
    })
}
