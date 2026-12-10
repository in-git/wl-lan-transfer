//! 轻量 HTML 解析工具：meta 标签、title 与 JSON-LD。

fn decode_entities(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut rest = value;
    while let Some(pos) = rest.find('&') {
        out.push_str(&rest[..pos]);
        let tail = &rest[pos..];
        let Some(end) = tail.find(';') else {
            out.push_str(tail);
            return out;
        };
        let entity = &tail[1..end];
        let decoded = match entity {
            "amp" => Some('&'),
            "quot" => Some('"'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "nbsp" => Some(' '),
            "apos" => Some('\''),
            _ if entity.starts_with("#x") || entity.starts_with("#X") => {
                u32::from_str_radix(&entity[2..], 16).ok().and_then(char::from_u32)
            }
            _ if entity.starts_with('#') => entity[1..].parse::<u32>().ok().and_then(char::from_u32),
            _ => None,
        };
        match decoded {
            Some(ch) => out.push(ch),
            None => out.push_str(&tail[..=end]),
        }
        rest = &tail[end + 1..];
    }
    out.push_str(rest);
    out
}

fn parse_attrs(tag: &str) -> Vec<(String, String)> {
    let mut attrs = Vec::new();
    let bytes = tag.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        while i < bytes.len() && (bytes[i] as char).is_whitespace() {
            i += 1;
        }
        let name_start = i;
        while i < bytes.len() && bytes[i] != b'=' && !(bytes[i] as char).is_whitespace() {
            i += 1;
        }
        if name_start == i {
            i += 1;
            continue;
        }
        let name = tag[name_start..i].to_ascii_lowercase();
        while i < bytes.len() && (bytes[i] as char).is_whitespace() {
            i += 1;
        }
        if i >= bytes.len() || bytes[i] != b'=' {
            continue;
        }
        i += 1;
        while i < bytes.len() && (bytes[i] as char).is_whitespace() {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }
        let quote = bytes[i];
        let value = if quote == b'"' || quote == b'\'' {
            i += 1;
            let start = i;
            while i < bytes.len() && bytes[i] != quote {
                i += 1;
            }
            let value = tag[start..i].to_string();
            i += 1;
            value
        } else {
            let start = i;
            while i < bytes.len() && !(bytes[i] as char).is_whitespace() {
                i += 1;
            }
            tag[start..i].to_string()
        };
        attrs.push((name, decode_entities(&value)));
    }
    attrs
}

pub(super) fn meta_content(html: &str, key: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let mut cursor = 0;
    while let Some(pos) = lower[cursor..].find("<meta") {
        let start = cursor + pos;
        let end = start + lower[start..].find('>')?;
        let attrs = parse_attrs(&html[start..end]);
        let matched = attrs.iter().any(|(name, value)| {
            (name == "property" || name == "name") && value.eq_ignore_ascii_case(key)
        });
        if matched {
            if let Some((_, content)) = attrs.iter().find(|(name, _)| name == "content") {
                let content = content.trim().to_string();
                if !content.is_empty() {
                    return Some(content);
                }
            }
        }
        cursor = end + 1;
    }
    None
}

pub(super) fn page_title(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let start = lower.find("<title")?;
    let open_end = start + lower[start..].find('>')? + 1;
    let close = lower[open_end..].find("</title>")? + open_end;
    let title = decode_entities(html[open_end..close].trim());
    if title.is_empty() {
        None
    } else {
        Some(title)
    }
}

pub(super) fn clean_title(value: &str, suffixes: &[&str]) -> String {
    let mut title = value.trim().to_string();
    for suffix in suffixes {
        if let Some(stripped) = title.strip_suffix(suffix) {
            title = stripped.trim().to_string();
        }
    }
    title
}

/// 从页面的 JSON-LD（schema.org VideoObject）中取视频信息
pub(super) fn json_ld_video(html: &str) -> Option<serde_json::Value> {
    let mut cursor = 0;
    while let Some(pos) = html[cursor..].find("application/ld+json") {
        let marker = cursor + pos;
        let open_end = marker + html[marker..].find('>')? + 1;
        let close = open_end + html[open_end..].find("</script>")?;
        if let Ok(value) = serde_json::from_str::<serde_json::Value>(html[open_end..close].trim()) {
            let is_video = match value.get("@type") {
                Some(serde_json::Value::String(kind)) => kind == "VideoObject",
                Some(serde_json::Value::Array(kinds)) => {
                    kinds.iter().any(|kind| kind.as_str() == Some("VideoObject"))
                }
                _ => false,
            };
            if is_video {
                return Some(value);
            }
        }
        cursor = close + 9;
    }
    None
}

/// 解析 `PT0H5M47S` 形式的 ISO 8601 时长
pub(super) fn iso_duration_seconds(value: &str) -> Option<u64> {
    let rest = value.trim().strip_prefix("PT")?;
    let mut seconds = 0u64;
    let mut digits = String::new();
    for ch in rest.chars() {
        match ch {
            '0'..='9' => digits.push(ch),
            '.' => digits.push('.'),
            'H' | 'M' | 'S' => {
                let amount: u64 = digits.split('.').next().unwrap_or("").parse().ok()?;
                seconds += match ch {
                    'H' => amount * 3600,
                    'M' => amount * 60,
                    _ => amount,
                };
                digits.clear();
            }
            _ => return None,
        }
    }
    Some(seconds)
}
