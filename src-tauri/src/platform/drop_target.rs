//! Windows 原生拖入支持。
//!
//! wry 自带的拖放实现只解析 `CF_HDROP` / ShellItemArray 这类"磁盘真实路径"，
//! 微信、QQ、浏览器里拖出的聊天图片通常是虚拟文件（`FileGroupDescriptorW` +
//! `FileContents` 流）或 `CF_DIB` 位图，没有路径，会被直接拒绝。这里在 WebView
//! 子窗口上替换掉 wry 的 drop target，额外支持虚拟文件与位图，并统一落盘到
//! 临时目录，再通过 `external-drop` 事件交给前端走现有的 `send_files` 流程。
#![cfg(target_os = "windows")]

mod extract;
mod formats;
mod hdrop;
mod log;
pub(crate) mod panel;
mod probe;
mod runtime;

pub use runtime::install;

const CF_HDROP_FORMAT: u16 = 15;
const CF_DIB_FORMAT: u16 = 8;
const CF_DIBV5_FORMAT: u16 = 17;

/// 单次拖拽最多探测的顶层项数，避免超大拖拽在 DragEnter 回调里卡住
const IMAGE_PROBE_LIMIT: usize = 256;
/// 无扩展名时最多读取文件头判断图片的项数
const MAGIC_PROBE_LIMIT: usize = 8;
