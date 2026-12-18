//! 自动更新安装 & 更新日志

use std::fs;
use std::io::Cursor;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use axum::body::Bytes;
use axum::extract::State;
use axum::response::Response;
use serde_json::json;

use crate::resp::{err, ok, status_json};
use crate::state::AppState;
use crate::util::{copy_dir_all, parse_body, remove_dir_all, str_field};

pub async fn api_update_changelog(State(st): State<Arc<AppState>>) -> Response {
    let cl = st.base.join("CHANGELOG.md");
    let text = match fs::read_to_string(&cl) {
        Ok(t) => t,
        Err(_) => return ok(json!({ "ok": false })),
    };
    let mut html = String::new();
    let mut count = 0;
    let parts: Vec<&str> = text.split("## [").collect();
    for p in parts {
        if p.trim().is_empty() {
            continue;
        }
        count += 1;
        if count > 3 {
            break;
        }
        html.push_str("## [");
        html.push_str(p.trim());
        html.push_str("\n\n");
    }
    ok(json!({ "ok": true, "html": html.trim() }))
}

pub async fn api_update_install(State(st): State<Arc<AppState>>, body: Bytes) -> Response {
    let data = parse_body(&body);
    let url = str_field(&data, "url");
    if url.is_empty() {
        return err(400, "缺少下载地址");
    }
    log_info!("开始安装更新包: {}", url);
    let dl_urls = [
        url.clone(),
        format!("https://ghproxy.com/{}", url),
        format!("https://gh.idayer.com/{}", url),
    ];
    let mut zip_bytes: Option<Vec<u8>> = None;
    let mut last_err = String::new();
    for dl in &dl_urls {
        let req = st
            .http_dl
            .get(dl)
            .header("User-Agent", "ComfyUI-Grimoire")
            .timeout(Duration::from_secs(120));
        match req.send().await {
            Ok(resp) if resp.status().is_success() => match resp.bytes().await {
                Ok(b) if !b.is_empty() => {
                    zip_bytes = Some(b.to_vec());
                    break;
                }
                Ok(_) => last_err = "空内容".to_string(),
                Err(e) => last_err = e.to_string().chars().take(100).collect(),
            },
            Ok(resp) => last_err = format!("HTTP {}", resp.status().as_u16()),
            Err(e) => last_err = e.to_string().chars().take(100).collect(),
        }
    }
    let Some(bytes) = zip_bytes else {
        log_error!("更新包下载失败: {}", last_err);
        return err(500, &format!("下载失败: {}", last_err));
    };

    let tmp_dir: PathBuf = std::env::temp_dir().join(format!(
        "grimoire_update_{}_{}",
        std::process::id(),
        crate::util::random_i64().unsigned_abs()
    ));
    let _ = fs::create_dir_all(&tmp_dir);

    let result: Result<(), String> = (|| {
        let mut archive = zip::ZipArchive::new(Cursor::new(bytes.as_slice()))
            .map_err(|e| format!("解压失败: {}", e))?;
        archive
            .extract(&tmp_dir)
            .map_err(|e| format!("解压失败: {}", e))?;
        Ok(())
    })();
    if let Err(e) = result {
        remove_dir_all(&tmp_dir);
        log_error!("更新包解压失败: {}", e);
        return status_json(500, json!({ "error": e }));
    }

    let src = fs::read_dir(&tmp_dir)
        .ok()
        .and_then(|rd| {
            let mut dirs: Vec<PathBuf> = rd
                .flatten()
                .map(|e| e.path())
                .filter(|p| p.is_dir())
                .collect();
            dirs.sort();
            dirs.into_iter().next()
        })
        .unwrap_or_else(|| tmp_dir.clone());

    let project_root = st.base.clone();
    let backup_dir = st.user_dir.join("_backup");
    let _ = fs::create_dir_all(&backup_dir);
    let skip_items = ["user_data", "data", "$null", ".git"];
    let mut warnings: Vec<String> = Vec::new();

    if let Ok(rd) = fs::read_dir(&src) {
        for e in rd.flatten() {
            let item = e.path();
            let name = e.file_name().to_string_lossy().to_string();
            if skip_items.contains(&name.as_str()) || name.starts_with('.') {
                continue;
            }
            let dst = project_root.join(&name);
            if item.is_dir() {
                if dst.exists() {
                    let bak = backup_dir.join(&name);
                    if bak.exists() {
                        remove_dir_all(&bak);
                    }
                    let _ = copy_dir_all(&dst, &bak);
                    remove_dir_all(&dst);
                }
                if let Err(ex) = copy_dir_all(&item, &dst) {
                    warnings.push(format!("{}: {}", name, ex));
                }
            } else {
                if dst.exists() {
                    let _ = fs::copy(&dst, backup_dir.join(&name));
                }
                if let Err(ex) = fs::copy(&item, &dst) {
                    let tmp_name = format!("{}.new", dst.to_string_lossy());
                    if fs::copy(&item, &tmp_name).is_ok() {
                        warnings.push(format!("{}（被占用，存为 .new）", name));
                    } else {
                        warnings.push(format!("{}: {}", name, ex));
                    }
                }
            }
        }
    }
    remove_dir_all(&tmp_dir);

    if !warnings.is_empty() {
        log_warn!("更新完成但部分文件被占用: {} 项", warnings.len());
        ok(json!({
            "ok": true,
            "message": "更新完成（部分文件被占用），请重启服务器",
            "warnings": warnings
        }))
    } else {
        let _ = fs::remove_dir_all(&backup_dir);
        log_info!("更新安装完成");
        ok(json!({ "ok": true, "message": "更新完成，请重启服务器" }))
    }
}
