use std::collections::HashSet;

use axum::http::HeaderMap;

use super::super::common::header_str;

/// 分片协商：PC→PC 通过 /init 请求头声明能力，响应头/JSON 回显；
/// 安卓和旧版本不发这些头，自动回退到 8MiB + 单路顺序分片。
pub(super) const DEFAULT_CHUNK_SIZE: u64 = 8 * 1024 * 1024;
const MIN_CHUNK_SIZE: u64 = 1024 * 1024;
const MAX_CHUNK_SIZE: u64 = 32 * 1024 * 1024; // 低于 axum 的 64MiB body 上限
pub(super) const MAX_CHUNK_WINDOW: u32 = 4;

pub(super) fn negotiated_chunk_size(headers: &HeaderMap) -> u64 {
    header_str(headers, "x-lan-chunk-size")
        .and_then(|value| value.parse::<u64>().ok())
        .unwrap_or(DEFAULT_CHUNK_SIZE)
        .clamp(MIN_CHUNK_SIZE, MAX_CHUNK_SIZE)
}

pub(super) fn negotiated_window(headers: &HeaderMap) -> u32 {
    header_str(headers, "x-lan-window")
        .and_then(|value| value.parse::<u32>().ok())
        .unwrap_or(1)
        .clamp(1, MAX_CHUNK_WINDOW)
}

pub(super) fn chunk_count(size: u64, chunk_size: u64) -> u32 {
    size.div_ceil(chunk_size) as u32
}

/// 并行模式下 expectedIndex 是第一片还没落盘的分片，而不是已收字节数换算出的序号
pub(super) fn contiguous_expected_index(received_chunks: &[u32], total: u32) -> u32 {
    let received: HashSet<u32> = received_chunks.iter().copied().collect();
    let mut expected = 0;
    while expected < total && received.contains(&expected) {
        expected += 1;
    }
    expected
}
