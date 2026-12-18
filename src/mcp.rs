//! MCP（Model Context Protocol）服务端：Streamable HTTP，无状态 JSON-RPC 2.0
//!
//! 端点：POST /mcp（同时支持 OPTIONS 预检）
//! 默认仅允许本机回环地址访问；设置 GRIMOIRE_MCP_ALLOW_REMOTE=1 可在局域网开放。

use std::net::SocketAddr;
use std::sync::Arc;

use axum::body::{Body, Bytes};
use axum::extract::{ConnectInfo, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use serde_json::{json, Value};

use crate::mcp_tools::{self, CallError};
use crate::state::AppState;

struct RpcError {
    code: i64,
    message: String,
}

impl RpcError {
    fn new(code: i64, message: impl Into<String>) -> Self {
        RpcError {
            code,
            message: message.into(),
        }
    }
}

fn rpc_result(id: Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

fn rpc_error(id: Value, code: i64, message: &str, data: Option<Value>) -> Value {
    let mut err = json!({ "code": code, "message": message });
    if let Some(d) = data {
        err["data"] = d;
    }
    json!({ "jsonrpc": "2.0", "id": id, "error": err })
}

fn origin_allowed(origin: &str) -> bool {
    let o = origin.trim().to_ascii_lowercase();
    o.starts_with("http://127.0.0.1")
        || o.starts_with("http://localhost")
        || o.starts_with("http://[::1]")
}

fn remote_allowed(addr: &SocketAddr) -> bool {
    addr.ip().is_loopback()
        || std::env::var("GRIMOIRE_MCP_ALLOW_REMOTE")
            .map(|v| v == "1")
            .unwrap_or(false)
}

fn json_resp(status: StatusCode, body: &Value, origin: Option<&str>) -> Response {
    let mut b = Response::builder()
        .status(status)
        .header("Content-Type", "application/json");
    if let Some(o) = origin {
        b = b
            .header("Access-Control-Allow-Origin", o)
            .header("Vary", "Origin");
    }
    b.body(Body::from(serde_json::to_vec(body).unwrap_or_default()))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

fn accepted_resp(origin: Option<&str>) -> Response {
    let mut b = Response::builder().status(StatusCode::ACCEPTED);
    if let Some(o) = origin {
        b = b
            .header("Access-Control-Allow-Origin", o)
            .header("Vary", "Origin");
    }
    b.body(Body::empty())
        .unwrap_or_else(|_| StatusCode::ACCEPTED.into_response())
}

/// CORS 预检（仅对本机来源放行）
pub async fn handle_options(headers: HeaderMap) -> Response {
    let origin = headers.get("origin").and_then(|v| v.to_str().ok());
    match origin {
        Some(o) if origin_allowed(o) => Response::builder()
            .status(StatusCode::NO_CONTENT)
            .header("Access-Control-Allow-Origin", o)
            .header("Vary", "Origin")
            .header("Access-Control-Allow-Methods", "POST, OPTIONS")
            .header(
                "Access-Control-Allow-Headers",
                "Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id",
            )
            .body(Body::empty())
            .unwrap_or_else(|_| StatusCode::NO_CONTENT.into_response()),
        _ => StatusCode::FORBIDDEN.into_response(),
    }
}

const SERVER_INSTRUCTIONS: &str = "你已连接到「超级无敌魔导书」本地 MCP 服务。工具覆盖：标签库查询与自定义标签增删改（create_tag/edit_tag/delete_tag/create_category/create_subcategory 等）、预设、历史、同步数据、ComfyUI 工作流解析与生图（generate_image → wait_for_generation）、图片元数据、LLM 提示词润色、绑定图库与标签图片、诊断信息。\n使用建议：\n1. 创建标签前先用 list_tag_categories / search_tags / get_tags 查重，避免重复；\n2. 创建标签用 create_tag（分类或子类不存在会自动创建；也可以对内置大类直接 create_subcategory）；\n3. 删除标签/分类/预设、bind_delete（移入回收站）、clear_history、save_custom_tags 整表覆盖等操作不可恢复，执行前先向用户确认；\n4. 生图流程：list_workflows → get_workflow_params / get_clip_nodes → generate_image → wait_for_generation；\n5. 工具返回内容为 JSON 文本；HTTP 失败或 {\"ok\":false} 会标记 isError=true。";

/// MCP Streamable HTTP 入口：POST /mcp
pub async fn handle_mcp(
    State(st): State<Arc<AppState>>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    // Origin 校验（防 DNS rebinding；仅允许本机来源）
    let origin_raw = headers
        .get("origin")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    if let Some(o) = &origin_raw {
        if !origin_allowed(o) {
            return json_resp(
                StatusCode::FORBIDDEN,
                &rpc_error(Value::Null, -32000, "Origin not allowed", None),
                None,
            );
        }
    }
    let origin = origin_raw.as_deref();

    if !remote_allowed(&addr) {
        let msg = format!(
            "MCP 仅允许本机访问（当前 {}）；如需局域网访问请设置环境变量 GRIMOIRE_MCP_ALLOW_REMOTE=1",
            addr.ip()
        );
        return json_resp(
            StatusCode::FORBIDDEN,
            &rpc_error(Value::Null, -32000, &msg, None),
            origin,
        );
    }

    if body.is_empty() {
        return json_resp(
            StatusCode::BAD_REQUEST,
            &rpc_error(Value::Null, -32700, "Parse error: empty body", None),
            origin,
        );
    }
    let parsed: Value = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(e) => {
            return json_resp(
                StatusCode::BAD_REQUEST,
                &rpc_error(Value::Null, -32700, &format!("Parse error: {}", e), None),
                origin,
            );
        }
    };

    if let Some(arr) = parsed.as_array() {
        let mut outs: Vec<Value> = Vec::new();
        for msg in arr {
            if let Some(resp) = handle_message(&st, msg).await {
                outs.push(resp);
            }
        }
        if outs.is_empty() {
            return accepted_resp(origin);
        }
        return json_resp(StatusCode::OK, &Value::Array(outs), origin);
    }

    match handle_message(&st, &parsed).await {
        Some(resp) => json_resp(StatusCode::OK, &resp, origin),
        None => accepted_resp(origin),
    }
}

async fn handle_message(st: &Arc<AppState>, msg: &Value) -> Option<Value> {
    let Some(obj) = msg.as_object() else {
        return Some(rpc_error(Value::Null, -32600, "Invalid Request", None));
    };
    let has_id = obj.contains_key("id");
    let id = obj.get("id").cloned().unwrap_or(Value::Null);

    // 通知（无 id）按 JSON-RPC 规范不返回响应
    if !has_id {
        return None;
    }

    let Some(method) = obj.get("method").and_then(|v| v.as_str()) else {
        return Some(rpc_error(id, -32600, "Invalid Request: missing method", None));
    };
    if obj.get("jsonrpc").and_then(|v| v.as_str()) != Some("2.0") {
        return Some(rpc_error(
            id,
            -32600,
            "Invalid Request: jsonrpc must be '2.0'",
            None,
        ));
    }
    let params = obj.get("params").cloned().unwrap_or_else(|| json!({}));
    match dispatch(st, method, &params).await {
        Ok(result) => Some(rpc_result(id, result)),
        Err(e) => Some(rpc_error(id, e.code, &e.message, None)),
    }
}

async fn dispatch(st: &Arc<AppState>, method: &str, params: &Value) -> Result<Value, RpcError> {
    match method {
        "initialize" => {
            let pv = params
                .get("protocolVersion")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("2025-06-18")
                .to_string();
            let client = params.get("clientInfo").cloned().unwrap_or(Value::Null);
            let cname = client.get("name").and_then(|v| v.as_str()).unwrap_or("unknown");
            let cver = client.get("version").and_then(|v| v.as_str()).unwrap_or("");
            log_info!("MCP 客户端连接: {} {} (protocol={})", cname, cver, pv);
            Ok(json!({
                "protocolVersion": pv,
                "capabilities": {
                    "tools": { "listChanged": false },
                    "resources": { "subscribe": false, "listChanged": false },
                    "prompts": { "listChanged": false }
                },
                "serverInfo": {
                    "name": "super-grimoire",
                    "title": "超级无敌魔导书",
                    "version": env!("CARGO_PKG_VERSION")
                },
                "instructions": SERVER_INSTRUCTIONS
            }))
        }
        "ping" => Ok(json!({})),
        "logging/setLevel" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": mcp_tools::tool_defs() })),
        "tools/call" => {
            let name = params
                .get("name")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .ok_or_else(|| RpcError::new(-32602, "Invalid params: missing tool name"))?;
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            if !args.is_object() {
                return Err(RpcError::new(
                    -32602,
                    "Invalid params: arguments must be an object",
                ));
            }
            log_info!("MCP tools/call: {}", name);
            match mcp_tools::call_tool(st, name, &args).await {
                Ok(res) => Ok(res),
                Err(CallError::UnknownTool) => Err(RpcError::new(
                    -32602,
                    format!("Unknown tool: {}", name),
                )),
                Err(CallError::InvalidParams(m)) => Err(RpcError::new(-32602, m)),
                Err(CallError::Tool(m)) => {
                    log_warn!("MCP 工具执行失败 {}: {}", name, m);
                    Ok(json!({
                        "content": [{ "type": "text", "text": m }],
                        "isError": true
                    }))
                }
            }
        }
        "resources/list" => Ok(json!({ "resources": mcp_tools::resource_defs() })),
        "resources/templates/list" => Ok(json!({ "resourceTemplates": [] })),
        "resources/read" => {
            let uri = params
                .get("uri")
                .and_then(|v| v.as_str())
                .ok_or_else(|| RpcError::new(-32602, "Invalid params: missing uri"))?;
            match mcp_tools::read_resource(st, uri).await {
                Ok(content) => Ok(json!({ "contents": [content] })),
                Err(e) => Err(RpcError::new(-32602, e)),
            }
        }
        "prompts/list" => Ok(json!({ "prompts": mcp_tools::prompt_defs() })),
        "prompts/get" => {
            let name = params
                .get("name")
                .and_then(|v| v.as_str())
                .ok_or_else(|| RpcError::new(-32602, "Invalid params: missing prompt name"))?;
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            match mcp_tools::get_prompt(name, &args) {
                Ok(v) => Ok(v),
                Err(e) => Err(RpcError::new(-32602, e)),
            }
        }
        _ => Err(RpcError::new(
            -32601,
            format!("Method not found: {}", method),
        )),
    }
}
