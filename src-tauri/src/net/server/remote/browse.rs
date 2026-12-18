use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;

use crate::net::access::{self, RemoteListing};
use crate::t;

use super::common::{grant_for_token, record_shared_activity, AccessQuery};
use super::super::ctx::Ctx;

/// 控制方浏览授权目录；path 为空时返回授权根目录
pub(in crate::net::server) async fn access_list(State(ctx): State<Ctx>, Query(query): Query<AccessQuery>) -> Response {
    let Some((peer_id, grant)) = grant_for_token(&ctx, &query.token) else {
        return (StatusCode::FORBIDDEN, t!("backend.server.authExpired")).into_response();
    };

    let entered = query.enter.unwrap_or(0) == 1 && query.silent.unwrap_or(0) != 1;
    if query.path.trim().is_empty() {
        if entered {
            record_shared_activity(
                &ctx.app,
                &ctx.state,
                &peer_id,
                &grant.peer_name,
                "browse",
                t!("backend.server.browseSharedDir"),
            );
        }
        let entries = grant
            .roots
            .iter()
            .filter_map(|root| access::root_entry(root))
            .collect();
        return Json(RemoteListing {
            path: String::new(),
            entries,
        })
        .into_response();
    }

    // 路径无法解析或越界按 404 处理；403 仅表示授权失效，避免控制方误判为撤销
    let Some(target) = access::canonical_inside(&grant.roots, &query.path) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !target.is_dir() {
        return StatusCode::NOT_FOUND.into_response();
    }
    let display = access::display_path(&target);
    if entered {
        record_shared_activity(
            &ctx.app,
            &ctx.state,
            &peer_id,
            &grant.peer_name,
            "browse",
            t!("backend.server.browsePath", display = display),
        );
    }
    Json(RemoteListing {
        path: display,
        entries: access::list_dir(&target),
    })
    .into_response()
}
