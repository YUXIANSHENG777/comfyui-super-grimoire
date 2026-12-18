//! 超级无敌魔导书 — Rust 重构版后端入口

#[macro_use]
mod logger;

mod bind;
mod comfyui;
mod diag;
mod llm;
mod mcp;
mod mcp_tools;
mod resp;
mod serve;
mod state;
mod storage;
mod sync;
mod update;
mod util;

use std::sync::Arc;

use axum::extract::{DefaultBodyLimit, State};
use axum::http::{HeaderMap, Method, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::Router;

use crate::state::AppState;
use crate::util::mime_for;

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16);
            let lo = (bytes[i + 2] as char).to_digit(16);
            if let (Some(h), Some(l)) = (hi, lo) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

/// 静态文件兜底（对应 Flask static_url_path=""）
async fn static_fallback(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    uri: Uri,
) -> Response {
    let decoded = percent_decode(uri.path());
    let rel = decoded.trim_start_matches('/').to_string();
    let rel = if rel.is_empty() { "index.html".to_string() } else { rel };
    let mut path = st.static_dir.clone();
    for seg in rel.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        // Windows 下 '\' 也是路径分隔符，':' 可构造盘符/备用数据流路径，一律拒绝
        if seg == ".." || seg.contains('\\') || seg.contains(':') || seg.contains('\0') {
            return (StatusCode::NOT_FOUND, "Not Found").into_response();
        }
        path.push(seg);
    }
    let meta = match tokio::fs::metadata(&path).await {
        Ok(m) if m.is_file() => m,
        _ => return (StatusCode::NOT_FOUND, "Not Found").into_response(),
    };
    let ext = path
        .extension()
        .and_then(|x| x.to_str())
        .unwrap_or("")
        .to_string();
    let is_js = ext.eq_ignore_ascii_case("js");
    serve::serve_existing(&headers, &path, &meta, mime_for(&ext), is_js).await
}

#[tokio::main]
async fn main() {
    let st = Arc::new(match AppState::init() {
        Ok(s) => s,
        Err(e) => {
            eprintln!("初始化失败: {}", e);
            std::process::exit(1);
        }
    });

    let port: u16 = state::server_port();

    let app = Router::new()
        // ---- 标签 / 搜索 ----
        .route("/api/tags", get(storage::api_tags))
        .route("/api/search", get(storage::api_search))
        // ---- 预设 ----
        .route("/api/presets", get(storage::api_presets_get))
        .route("/api/presets/save", post(storage::api_presets_save))
        .route("/api/presets/delete/{name}", delete(storage::api_presets_delete))
        .route(
            "/api/presets/delete-builtin/{name}",
            delete(storage::api_presets_delete_builtin),
        )
        .route("/api/presets/export/{name}", get(storage::api_presets_export))
        .route("/api/presets/import", post(storage::api_presets_import))
        // ---- 历史 ----
        .route(
            "/api/history",
            get(storage::api_history_get).post(storage::api_history_add),
        )
        .route("/api/history/clear", delete(storage::api_history_clear))
        .route("/api/history/{name}", delete(storage::api_history_delete))
        // ---- 自定义标签 / 冲突规则 ----
        .route("/api/custom-tags", get(storage::api_custom_tags_get))
        .route("/api/custom-tags/save", post(storage::api_custom_tags_save))
        .route(
            "/api/tags/conflict-rules",
            post(storage::api_tags_conflict_rules),
        )
        .route("/api/custom-tags/add", post(storage::api_custom_tags_add))
        .route(
            "/api/custom-tags/delete",
            post(storage::api_custom_tags_delete),
        )
        .route("/api/custom-tags/edit", post(storage::api_custom_tags_edit))
        .route(
            "/api/custom-tags/add-category",
            post(storage::api_custom_tags_add_category),
        )
        .route(
            "/api/custom-tags/delete-category",
            post(storage::api_custom_tags_delete_category),
        )
        .route(
            "/api/custom-tags/delete-subcategory",
            post(storage::api_custom_tags_delete_subcategory),
        )
        .route(
            "/api/custom-tags/add-subcategory",
            post(storage::api_custom_tags_add_subcategory),
        )
        // ---- ComfyUI ----
        .route("/api/comfyui/status", get(comfyui::api_comfyui_status))
        .route("/api/comfyui/test-conn", post(comfyui::api_comfyui_test_conn))
        .route("/api/comfyui/set-url", post(comfyui::api_comfyui_set_url))
        .route(
            "/api/comfyui/free-memory",
            post(comfyui::api_comfyui_free_memory),
        )
        .route("/api/comfyui/workflows", get(comfyui::api_comfyui_workflows))
        .route(
            "/api/comfyui/workflow-size",
            get(comfyui::api_comfyui_workflow_size),
        )
        .route("/api/comfyui/clip-nodes", get(comfyui::api_comfyui_clip_nodes))
        .route(
            "/api/comfyui/workflow-info",
            get(comfyui::api_comfyui_workflow_info),
        )
        .route("/api/comfyui/models", get(comfyui::api_comfyui_models))
        .route(
            "/api/comfyui/workflow-params",
            get(comfyui::api_comfyui_workflow_params),
        )
        .route("/api/comfyui/generate", post(comfyui::api_comfyui_generate))
        .route(
            "/api/comfyui/result/{prompt_id}",
            get(comfyui::api_comfyui_result),
        )
        .route(
            "/api/comfyui/proxy-image",
            get(comfyui::api_comfyui_proxy_image),
        )
        .route(
            "/api/comfyui/image-meta",
            get(comfyui::api_comfyui_image_meta),
        )
        .route(
            "/api/comfyui/loadimage-nodes",
            get(comfyui::api_comfyui_loadimage_nodes),
        )
        .route(
            "/api/comfyui/upload-image",
            post(comfyui::api_comfyui_upload_image),
        )
        // ---- 更新 ----
        .route("/api/update/install", post(update::api_update_install))
        .route("/api/update/changelog", get(update::api_update_changelog))
        // ---- LLM ----
        .route("/api/llm/config", get(llm::api_llm_config_get))
        .route("/api/llm/config/save", post(llm::api_llm_config_save))
        .route("/api/llm/presets", get(llm::api_llm_presets_get))
        .route("/api/llm/presets/save", post(llm::api_llm_presets_save))
        .route("/api/llm/translate", post(llm::api_llm_translate))
        .route("/api/llm/unload-model", post(llm::api_llm_unload_model))
        // ---- 同步 ----
        .route(
            "/api/user/sync",
            get(sync::api_user_sync_get).post(sync::api_user_sync_save),
        )
        // ---- 绑定路径 / 图片 / 标签图片 ----
        .route("/api/bind/subdirs", post(bind::api_bind_subdirs))
        .route("/api/bind/scan", post(bind::api_bind_scan))
        .route("/api/bind/img", get(bind::api_bind_img))
        .route("/api/bind/delete", post(bind::api_bind_delete))
        .route(
            "/api/bind/delete-by-filename",
            post(bind::api_bind_delete_by_filename),
        )
        .route(
            "/api/bind/resolve-path",
            post(bind::api_bind_resolve_path),
        )
        .route("/api/bind/meta", post(bind::api_bind_meta))
        .route("/api/tag-img/save", post(bind::api_tag_img_save))
        .route("/api/tag-img/serve/{filename}", get(bind::api_tag_img_serve))
        .route("/api/tag-img/delete", post(bind::api_tag_img_delete))
        // ---- 诊断 / 运行日志 ----
        .route("/diag", get(|| async { axum::response::Redirect::to("/diag.html") }))
        .route("/api/diag", get(diag::api_diag))
        .route("/api/diag/logs", get(diag::api_diag_logs))
        .route("/api/diag/logs/clear", post(diag::api_diag_logs_clear))
        // ---- MCP（智能体接入，Streamable HTTP）----
        .route("/mcp", post(mcp::handle_mcp).options(mcp::handle_options))
        // ---- 静态文件兜底 ----
        .fallback(static_fallback)
        // 原版 Flask 不限制请求体大小；axum 默认 2MB 会导致大图上传 / 大同步数据失败
        .layer(DefaultBodyLimit::max(256 * 1024 * 1024))
        .with_state(st.clone());

    let addr = format!("0.0.0.0:{}", port);
    let listener = match tokio::net::TcpListener::bind(&addr).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("无法监听 {}: {}", addr, e);
            log_error!("无法监听 {}: {}", addr, e);
            std::process::exit(1);
        }
    };
    let version = env!("CARGO_PKG_VERSION");
    log_info!(
        "服务启动 v{} | 端口={} | 根目录={} | ComfyUI={}",
        version,
        port,
        st.base.display(),
        st.comfyui()
    );
    log_info!(
        "静态目录={} | 数据目录={} | 日志目录={}",
        st.static_dir.display(),
        st.data_dir.display(),
        st.logs_dir.display()
    );
    println!("{}", "=".repeat(50));
    println!("  超级无敌魔导书 - AI绘画提示词组合器 (Rust)  v{}", version);
    println!("  访问 http://127.0.0.1:{}", port);
    println!("  诊断页 http://127.0.0.1:{}/diag.html", port);
    println!("  数据目录: {}", st.base.display());
    println!("  日志文件: {}", st.logs_dir.join("app.log").display());
    println!("{}", "=".repeat(50));
    if let Err(e) = axum::serve(
        listener,
        app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .await
    {
        eprintln!("服务异常退出: {}", e);
        log_error!("服务异常退出: {}", e);
    }
}

// 避免未使用告警
#[allow(dead_code)]
fn _unused_method() -> Method {
    Method::GET
}
