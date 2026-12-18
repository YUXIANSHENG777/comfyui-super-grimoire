//! 响应辅助函数

use axum::body::{Body, Bytes};
use axum::http::header::CONTENT_TYPE;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

pub fn ok(v: Value) -> Response {
    Json(v).into_response()
}

/// 直接输出预序列化的 JSON 字节（零序列化开销）
pub fn ok_bytes(bytes: Bytes) -> Response {
    Response::builder()
        .status(StatusCode::OK)
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from(bytes))
        .unwrap_or_else(|_| status_json(500, json!({"error": "build response failed"})))
}

pub fn status_json(code: u16, v: Value) -> Response {
    let st = StatusCode::from_u16(code).unwrap_or(StatusCode::BAD_REQUEST);
    (st, Json(v)).into_response()
}

/// 标准错误响应：{"error": msg} + 指定状态码
pub fn err(code: u16, msg: &str) -> Response {
    status_json(code, json!({ "error": msg }))
}
