//! 诊断接口：应用/路径/存储统计、健康检查、日志查看与清空

use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::extract::{Query, State};
use axum::response::Response;
use serde_json::{json, Value};

use crate::logger;
use crate::resp::ok;
use crate::state::AppState;

/// 递归统计目录 (字节数, 文件数)
fn dir_stats(dir: &Path) -> (u64, u64) {
    let mut bytes = 0u64;
    let mut files = 0u64;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        if let Ok(rd) = fs::read_dir(&d) {
            for e in rd.flatten() {
                let p = e.path();
                if p.is_dir() {
                    stack.push(p);
                } else if let Ok(m) = fs::metadata(&p) {
                    bytes += m.len();
                    files += 1;
                }
            }
        }
    }
    (bytes, files)
}

fn count_files(dir: &Path) -> usize {
    fs::read_dir(dir)
        .map(|rd| rd.flatten().filter(|e| e.path().is_file()).count())
        .unwrap_or(0)
}

fn sync_count(st: &AppState) -> Result<usize, String> {
    match st.db.lock() {
        Ok(conn) => conn
            .query_row("SELECT COUNT(*) FROM sync_data", [], |r| r.get::<_, i64>(0))
            .map(|n| n as usize)
            .map_err(|e| e.to_string()),
        Err(_) => Err("sync.db 锁不可用".to_string()),
    }
}

pub async fn api_diag(State(st): State<Arc<AppState>>) -> Response {
    // 探测 ComfyUI（短超时，离线也不拖慢诊断页）
    let comfy_url = st.comfyui();
    let t0 = Instant::now();
    let (online, comfy_err) = match st
        .http
        .get(format!("{}/system_stats", comfy_url))
        .timeout(Duration::from_millis(1500))
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => (true, None),
        Ok(r) => (false, Some(format!("HTTP {}", r.status().as_u16()))),
        Err(e) => (
            false,
            Some(e.to_string().chars().take(200).collect::<String>()),
        ),
    };
    let comfy_latency = t0.elapsed().as_millis() as u64;

    let sync = sync_count(&st);

    // 健康检查
    let index_html = st.static_dir.join("index.html");
    let tags_file = st.data_dir.join("tags.json");
    let tags_single = st.data_dir.join("tags_single.json");
    let checks: Vec<Value> = vec![
        json!({
            "name": "前端页面 static/index.html",
            "ok": index_html.is_file(),
            "detail": if index_html.is_file() { "存在" } else { "缺失" }
        }),
        json!({
            "name": "标签库 data/tags.json",
            "ok": tags_file.is_file(),
            "detail": if tags_file.is_file() { "存在" } else { "缺失" }
        }),
        json!({
            "name": "单一标签库 data/tags_single.json",
            "ok": tags_single.is_file(),
            "detail": if tags_single.is_file() { "存在" } else { "缺失" }
        }),
        json!({
            "name": "用户数据目录 user_data",
            "ok": st.user_dir.is_dir(),
            "detail": if st.user_dir.is_dir() { "可读写" } else { "不存在" }
        }),
        json!({
            "name": "同步数据库 sync.db",
            "ok": sync.is_ok(),
            "detail": match &sync {
                Ok(n) => format!("{} 条记录", n),
                Err(e) => e.clone(),
            }
        }),
        json!({
            "name": "ComfyUI 连接",
            "ok": online,
            "detail": if online {
                format!("{} · {} ms", comfy_url, comfy_latency)
            } else {
                format!("离线: {}", comfy_err.clone().unwrap_or_default())
            }
        }),
    ];

    let (user_bytes, user_files) = dir_stats(&st.user_dir);
    let (assets_bytes, assets_files) = dir_stats(&st.tag_assets_dir);
    let log_files: Vec<Value> = logger::list_files()
        .into_iter()
        .map(|f| json!({ "name": f.name, "size": f.size, "modified": f.modified }))
        .collect();
    let cache_keys: Vec<String> = st
        .tags_cache
        .read()
        .map(|m| {
            let mut k: Vec<String> = m.keys().cloned().collect();
            k.sort();
            k
        })
        .unwrap_or_default();

    ok(json!({
        "ok": true,
        "app": {
            "name": "超级无敌魔导书 (Rust)",
            "version": env!("CARGO_PKG_VERSION"),
            "started_at": st.started_at,
            "uptime_secs": st.started_instant.elapsed().as_secs(),
            "pid": std::process::id(),
            "port": crate::state::server_port(),
            "os": std::env::consts::OS,
            "arch": std::env::consts::ARCH,
        },
        "paths": {
            "base": st.base.display().to_string(),
            "static": st.static_dir.display().to_string(),
            "data": st.data_dir.display().to_string(),
            "workflows": st.workflows_dir.display().to_string(),
            "user_data": st.user_dir.display().to_string(),
            "logs": st.logs_dir.display().to_string(),
        },
        "storage": {
            "user_data_bytes": user_bytes,
            "user_data_files": user_files,
            "tag_assets_bytes": assets_bytes,
            "tag_assets_files": assets_files,
            "preset_files": count_files(&st.presets_dir),
            "history_files": count_files(&st.history_dir),
            "sync_records": sync.as_ref().ok().copied(),
            "log_files": log_files,
        },
        "tags_cache": cache_keys,
        "comfyui": {
            "url": comfy_url,
            "online": online,
            "latency_ms": comfy_latency,
            "error": comfy_err,
        },
        "checks": checks,
    }))
}

pub async fn api_diag_logs(Query(q): Query<HashMap<String, String>>) -> Response {
    let limit = q
        .get("limit")
        .and_then(|s| s.parse::<usize>().ok())
        .unwrap_or(200)
        .clamp(1, 2000);
    let lines = logger::read_tail(limit);
    let files: Vec<Value> = logger::list_files()
        .into_iter()
        .map(|f| json!({ "name": f.name, "size": f.size, "modified": f.modified }))
        .collect();
    ok(json!({
        "ok": true,
        "limit": limit,
        "lines": lines,
        "files": files,
        "log_dir": logger::log_dir().map(|p| p.display().to_string()).unwrap_or_default(),
    }))
}

pub async fn api_diag_logs_clear() -> Response {
    logger::clear();
    logger::info("日志已清空（诊断页操作）");
    ok(json!({ "ok": true }))
}
