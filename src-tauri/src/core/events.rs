use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Listener};

/// 主窗口需要订阅的局域网业务事件
const LAN_EVENTS: &[&str] = &[
    "peers-updated",
    "chat-message",
    "chat-messages",
    "message-removed",
    "messages-removed",
    "batch-removed",
    "messages-cleared",
    "transfer",
    "transfers",
    "notice",
    "peer-recall",
    "peer-cancel-receive",
    "trust-request",
    "trust-result",
    "trust-cancel",
    "trust-revoked",
    "access-request",
    "access-request-cancelled",
    "access-state",
    "access-shared",
    "remote-download",
    "shared-download",
    "shared-activity",
    "external-drag",
    "external-drag-over",
    "external-drop-started",
    "external-drop",
    "native-drag-end",
    "native-drag-log",
    "context-share-pick",
];

/// 把上述事件转发到统一的 lan-event，前端只需注册一个监听器，避免启动时一次性发起二十多条 IPC。
pub fn bridge_lan_events(app: &AppHandle) {
    for name in LAN_EVENTS {
        let handle = app.clone();
        let event_name = (*name).to_string();
        app.listen(event_name.clone(), move |event| {
            let payload: Value = serde_json::from_str(event.payload()).unwrap_or(Value::Null);
            let _ = handle.emit(
                "lan-event",
                json!({ "event": event_name, "payload": payload }),
            );
        });
    }
}
