//! 全局状态与初始化

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, RwLock};
use std::time::SystemTime;

use axum::body::Bytes;
use rusqlite::Connection;
use serde_json::Value;

use crate::util::{copy_dir_all, read_json, write_json};

/// 文件指纹：用于判断标签缓存是否过期
#[derive(Clone, PartialEq, Eq)]
pub struct FileStamp {
    pub path: PathBuf,
    pub len: u64,
    pub modified: Option<SystemTime>,
}

pub fn file_stamp(path: &PathBuf) -> FileStamp {
    match fs::metadata(path) {
        Ok(m) => FileStamp {
            path: path.clone(),
            len: m.len(),
            modified: m.modified().ok(),
        },
        Err(_) => FileStamp {
            path: path.clone(),
            len: u64::MAX,
            modified: None,
        },
    }
}

/// 标签库缓存条目：合并后的数据 + 预序列化 JSON（`/api/tags` 直接返回字节）
pub struct TagsCacheEntry {
    pub stamps: Vec<FileStamp>,
    pub data: Value,
    pub json: Bytes,
}

pub struct AppState {
    pub base: PathBuf,
    pub static_dir: PathBuf,
    pub data_dir: PathBuf,
    pub user_dir: PathBuf,
    pub logs_dir: PathBuf,
    pub presets_dir: PathBuf,
    pub history_dir: PathBuf,
    pub tag_assets_dir: PathBuf,
    pub workflows_dir: PathBuf,
    pub comfyui_url: RwLock<String>,
    pub db: Mutex<Connection>,
    /// 标签库缓存（key: "phrase" / "single"），按源文件 mtime+size 自动失效
    pub tags_cache: RwLock<HashMap<String, Arc<TagsCacheEntry>>>,
    /// 本地服务调用（ComfyUI / LLM），不走代理
    pub http: reqwest::Client,
    /// 外部下载（更新 zip），遵循代理环境变量
    pub http_dl: reqwest::Client,
    /// 启动时间（人类可读 + Instant 用于计算运行时长）
    pub started_at: String,
    pub started_instant: std::time::Instant,
}

/// 监听端口：GRIMOIRE_PORT 或默认 5802
pub fn server_port() -> u16 {
    std::env::var("GRIMOIRE_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(5802)
}

pub fn resolve_base() -> PathBuf {
    if let Ok(p) = std::env::var("GRIMOIRE_HOME") {
        let pb = PathBuf::from(p);
        if !pb.as_os_str().is_empty() {
            return pb;
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        if cwd.join("static").join("index.html").is_file() {
            return cwd;
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        let mut dir = exe.parent().map(|p| p.to_path_buf());
        for _ in 0..4 {
            if let Some(d) = &dir {
                if d.join("static").join("index.html").is_file() {
                    return d.clone();
                }
                dir = d.parent().map(|p| p.to_path_buf());
            }
        }
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

impl AppState {
    pub fn init() -> Result<AppState, Box<dyn std::error::Error>> {
        let base = resolve_base();
        let static_dir = base.join("static");
        let data_dir = base.join("data");
        let user_dir = base.join("user_data");
        let presets_dir = user_dir.join("presets");
        let history_dir = user_dir.join("history");
        let tag_assets_dir = user_dir.join("tag_assets");
        let workflows_dir = base.join("workflows");
        let logs_dir = user_dir.join("logs");

        for d in [
            &user_dir,
            &logs_dir,
            &presets_dir,
            &history_dir,
            &tag_assets_dir,
            &workflows_dir,
        ] {
            fs::create_dir_all(d)?;
        }
        let _ = crate::logger::init(logs_dir.clone());

        // 旧数据迁移（与原 server.py 一致）
        let old_presets = base.join("presets");
        if old_presets.is_dir()
            && fs::read_dir(&presets_dir)
                .map(|mut r| r.next().is_none())
                .unwrap_or(false)
        {
            if let Ok(rd) = fs::read_dir(&old_presets) {
                for e in rd.flatten() {
                    if e.path().extension().and_then(|x| x.to_str()) == Some("json") {
                        let _ = fs::copy(e.path(), presets_dir.join(e.file_name()));
                    }
                }
            }
        }
        let old_history = base.join("history");
        if old_history.is_dir()
            && fs::read_dir(&history_dir)
                .map(|mut r| r.next().is_none())
                .unwrap_or(false)
        {
            if let Ok(rd) = fs::read_dir(&old_history) {
                for e in rd.flatten() {
                    if e.path().extension().and_then(|x| x.to_str()) == Some("json") {
                        let _ = fs::copy(e.path(), history_dir.join(e.file_name()));
                    }
                }
            }
        }
        let old_custom = data_dir.join("custom_tags.json");
        if old_custom.is_file() && !user_dir.join("custom_tags.json").exists() {
            let _ = fs::copy(&old_custom, user_dir.join("custom_tags.json"));
        }

        // ComfyUI 地址
        let cui_file = user_dir.join("comfyui_config.json");
        let cui_url = read_json(&cui_file)
            .and_then(|v| {
                v.get("url")
                    .and_then(|x| x.as_str())
                    .map(|s| s.to_string())
            })
            .unwrap_or_else(|| "http://127.0.0.1:8188".to_string());

        // SQLite 同步库
        let db_path = user_dir.join("sync.db");
        let conn = Connection::open(&db_path)?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS sync_data (key TEXT PRIMARY KEY, value TEXT)",
        )?;

        // 旧 JSON 迁移
        let old_json = user_dir.join("sync_data.json");
        if old_json.is_file() {
            if let Ok(raw) = fs::read_to_string(&old_json) {
                let raw = raw.trim().trim_start_matches('\u{feff}');
                if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(raw) {
                    for (k, v) in map {
                        let s = v.to_string();
                        let _ = conn.execute(
                            "INSERT OR REPLACE INTO sync_data (key, value) VALUES (?1, ?2)",
                            rusqlite::params![k, s],
                        );
                    }
                }
            }
            let _ = fs::rename(&old_json, user_dir.join("sync_data.json.bak"));
        }

        let http = reqwest::Client::builder()
            .no_proxy()
            .timeout(std::time::Duration::from_secs(120))
            .build()?;
        let http_dl = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(120))
            .build()?;

        Ok(AppState {
            base,
            static_dir,
            data_dir,
            user_dir,
            logs_dir,
            presets_dir,
            history_dir,
            tag_assets_dir,
            workflows_dir,
            comfyui_url: RwLock::new(cui_url),
            db: Mutex::new(conn),
            tags_cache: RwLock::new(HashMap::new()),
            http,
            http_dl,
            started_at: chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string(),
            started_instant: std::time::Instant::now(),
        })
    }

    pub fn comfyui(&self) -> String {
        self.comfyui_url.read().map(|s| s.clone()).unwrap_or_default()
    }

    pub fn set_comfyui(&self, url: &str) {
        if let Ok(mut g) = self.comfyui_url.write() {
            *g = url.to_string();
        }
        let cfg = serde_json::json!({"url": url});
        let _ = write_json(&self.user_dir.join("comfyui_config.json"), &cfg);
    }
}

#[allow(dead_code)]
pub fn unused_copy_helper(src: &std::path::Path, dst: &std::path::Path) {
    let _ = copy_dir_all(src, dst);
}
