use std::sync::Arc;

use tauri::State;

use crate::core::model::Note;
use crate::core::state::AppState;

/// 获取全部收藏便签，按 sortIndex 升序
#[tauri::command]
pub fn get_notes(state: State<'_, Arc<AppState>>) -> Vec<Note> {
    state.notes.all()
}

/// 新增便签；来源为消息时按 sourceMessageId 去重
#[tauri::command]
pub fn create_note(
    state: State<'_, Arc<AppState>>,
    title: String,
    content: String,
    color: String,
    source: String,
    source_message_id: Option<String>,
    source_name: Option<String>,
) -> Option<Note> {
    if content.trim().is_empty() {
        return None;
    }
    state.notes.create(
        title,
        content,
        color,
        source,
        source_message_id,
        source_name.unwrap_or_default(),
    )
}

/// 删除便签，返回被删除的记录
#[tauri::command]
pub fn delete_note(state: State<'_, Arc<AppState>>, id: String) -> Option<Note> {
    state.notes.delete(&id)
}

/// 删除由指定消息生成的便签，用于取消收藏时同步
#[tauri::command]
pub fn delete_note_by_message(
    state: State<'_, Arc<AppState>>,
    message_id: String,
) -> Option<Note> {
    state.notes.delete_by_message(&message_id)
}

/// 修改便签颜色
#[tauri::command]
pub fn set_note_color(
    state: State<'_, Arc<AppState>>,
    id: String,
    color: String,
) -> Option<Note> {
    state.notes.set_color(&id, color)
}

/// 编辑便签标题、正文与颜色
#[tauri::command]
pub fn update_note(
    state: State<'_, Arc<AppState>>,
    id: String,
    title: String,
    content: String,
    color: Option<String>,
) -> Option<Note> {
    if content.trim().is_empty() {
        return None;
    }
    state.notes.update(&id, title, content, color)
}

/// 持久化便签拖拽后的顺序
#[tauri::command]
pub fn reorder_notes(state: State<'_, Arc<AppState>>, ids: Vec<String>) {
    state.notes.reorder(ids);
}
