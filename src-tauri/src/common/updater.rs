/// MSIX 商店版运行在 WindowsApps 下，更新由 Microsoft Store 负责，
/// 不能在应用内下载并替换包内 exe。
pub(crate) fn is_store_packaged() -> bool {
    std::env::current_exe()
        .map(|path| path.to_string_lossy().to_ascii_lowercase().contains("\\windowsapps\\"))
        .unwrap_or(false)
}

/// 比较 x.y.z 形式的版本号，仅比较数字段，忽略后缀
pub(crate) fn is_newer(remote: &str, current: &str) -> bool {
    let parse = |value: &str| -> Vec<u64> {
        value
            .trim()
            .trim_start_matches('v')
            .split(|ch: char| ch == '.' || ch == '-' || ch == '+')
            .map(|part| part.parse::<u64>().unwrap_or(0))
            .collect()
    };
    let remote = parse(remote);
    let current = parse(current);
    let len = remote.len().max(current.len());
    for index in 0..len {
        let left = *remote.get(index).unwrap_or(&0);
        let right = *current.get(index).unwrap_or(&0);
        if left != right {
            return left > right;
        }
    }
    false
}
