pub mod shell_menu;
pub mod tray;
pub mod window;

/// 桌面拖拽面板控件的物理像素矩形（相对面板视口）
#[derive(Clone, PartialEq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DragPanelRect {
    pub left: f64,
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
}

/// 桌面拖拽面板设备项矩形与设备 ID
#[derive(Clone, PartialEq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DragPanelItemRect {
    pub id: String,
    pub left: f64,
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
}

#[cfg(target_os = "windows")]
pub mod drop_target;
