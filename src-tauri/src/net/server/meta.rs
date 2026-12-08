use axum::extract::State;
use axum::Json;
use serde_json::{json, Value};

use crate::common::util::{app_version, self_info};
use crate::core::model::{Peer, SelfInfo, APP_TAG};
use crate::t;

use super::ctx::Ctx;

pub(super) async fn index(State(ctx): State<Ctx>) -> Json<Value> {
    let info = self_info(&ctx.state);
    Json(json!({
        "app": APP_TAG,
        "name": t!("app.name"),
        "version": app_version(),
        "nickname": info.nickname,
        "id": info.id,
        "httpPort": info.http_port,
        "api": {
            "info": "GET /api/info",
            "devices": "GET /api/devices",
            "health": "GET /api/health",
            "sendText": "POST /api/send/text  body: { to, text }",
            "sendFile": "POST /api/send/file  body: { to, path }"
        }
    }))
}

pub(super) async fn health() -> Json<Value> {
    Json(json!({ "ok": true }))
}

pub(super) async fn info(State(ctx): State<Ctx>) -> Json<SelfInfo> {
    Json(self_info(&ctx.state))
}

pub(super) async fn devices(State(ctx): State<Ctx>) -> Json<Value> {
    let mut list: Vec<Peer> = ctx.state.peers.lock().unwrap().values().cloned().collect();
    list.sort_by(|a, b| a.nickname.cmp(&b.nickname));
    Json(json!(list))
}
