//! 绑定路径扫描 / 回收站删除 / PNG 元数据 / 标签关联图片

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path as FsPath, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use axum::body::{Body, Bytes};
use axum::extract::{Path as AxPath, Query, State};
use axum::http::header::CONTENT_TYPE;
use axum::http::HeaderMap;
use axum::response::Response;
use serde_json::{json, Value};

use crate::resp::{err, ok, status_json};
use crate::serve;
use crate::state::AppState;
use crate::sync::{delete_sync_key, load_sync, save_sync_entries};
use crate::util::{
    md5_hex, meta_cache_key, mime_for, parse_body, parse_url_query, query_first, quote, read_json,
    str_field, str_raw, unix_time_f64, walk_images,
};

// ==================== Windows 回收站 ====================

#[cfg(windows)]
fn recycle_file(fp: &str) -> bool {
    use std::os::windows::ffi::OsStrExt;

    #[repr(C)]
    struct ShFileOpStructW {
        hwnd: *mut core::ffi::c_void,
        w_func: u32,
        p_from: *const u16,
        p_to: *const u16,
        f_flags: u16,
        f_any_operations_aborted: i32,
        h_name_mappings: *mut core::ffi::c_void,
        lpsz_progress_title: *const u16,
    }

    #[link(name = "shell32")]
    extern "system" {
        fn SHFileOperationW(lp_file_op: *mut ShFileOpStructW) -> i32;
    }

    let abs = fs::canonicalize(fp).unwrap_or_else(|_| PathBuf::from(fp));
    // canonicalize 在 Windows 上返回 \\?\ 前缀的 verbatim 路径，SHFileOperationW 不认（返回 124）
    let abs = match abs.to_str() {
        Some(s) if s.starts_with(r"\\?\UNC\") => PathBuf::from(format!(r"\\{}", &s[8..])),
        Some(s) if s.starts_with(r"\\?\") => PathBuf::from(&s[4..]),
        _ => abs,
    };
    let mut wide: Vec<u16> = abs.as_os_str().encode_wide().collect();
    wide.push(0);
    wide.push(0);
    let mut op = ShFileOpStructW {
        hwnd: std::ptr::null_mut(),
        w_func: 3, // FO_DELETE
        p_from: wide.as_ptr(),
        p_to: std::ptr::null(),
        f_flags: 0x40 | 0x4 | 0x400, // FOF_ALLOWUNDO | FOF_SILENT | FOF_NOCONFIRMATION
        f_any_operations_aborted: 0,
        h_name_mappings: std::ptr::null_mut(),
        lpsz_progress_title: std::ptr::null(),
    };
    unsafe { SHFileOperationW(&mut op) == 0 }
}

#[cfg(not(windows))]
fn recycle_file(fp: &str) -> bool {
    fs::remove_file(fp).is_ok()
}

// ==================== 绑定路径 ====================

fn image_count_in_dir(dir: &FsPath) -> usize {
    let mut n = 0usize;
    if let Ok(rd) = fs::read_dir(dir) {
        for e in rd.flatten() {
            let p = e.path();
            if p.is_file() {
                if let Some(ext) = p.extension().and_then(|x| x.to_str()) {
                    if matches!(
                        ext.to_ascii_lowercase().as_str(),
                        "png" | "jpg" | "jpeg" | "webp" | "bmp"
                    ) {
                        n += 1;
                    }
                }
            }
        }
    }
    n
}

pub async fn api_bind_subdirs(State(_st): State<Arc<AppState>>, body: Bytes) -> Response {
    let d = parse_body(&body);
    let mut result = serde_json::Map::new();
    if let Some(paths) = d.get("paths").and_then(|x| x.as_array()) {
        for folder in paths {
            let folder = folder.as_str().unwrap_or("");
            if folder.is_empty() {
                continue;
            }
            let p = PathBuf::from(folder);
            if !p.exists() {
                continue;
            }
            let root_count = image_count_in_dir(&p);
            let mut subdirs = vec![json!({
                "name": "(根目录)",
                "path": folder,
                "count": root_count,
                "root": true
            })];
            let mut children: Vec<PathBuf> = Vec::new();
            if let Ok(rd) = fs::read_dir(&p) {
                for e in rd.flatten() {
                    let cp = e.path();
                    if cp.is_dir() {
                        children.push(cp);
                    }
                }
            }
            children.sort();
            for child in children {
                let cname = child
                    .file_name()
                    .map(|x| x.to_string_lossy().to_string())
                    .unwrap_or_default();
                let count = image_count_in_dir(&child);
                subdirs.push(json!({
                    "name": cname,
                    "path": child.to_string_lossy().to_string(),
                    "count": count
                }));
            }
            result.insert(folder.to_string(), Value::Array(subdirs));
        }
    }
    ok(Value::Object(result))
}

pub async fn api_bind_scan(State(_st): State<Arc<AppState>>, body: Bytes) -> Response {
    let d = parse_body(&body);
    let subfolder = str_raw(&d, "subfolder");
    let paths: Vec<String> = d
        .get("paths")
        .and_then(|x| x.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();
    // 目录遍历与逐文件 stat 为阻塞 IO，放到阻塞线程池避免占住 tokio worker
    match tokio::task::spawn_blocking(move || scan_images_blocking(&paths, &subfolder)).await {
        Ok(images) => ok(json!({ "ok": true, "images": images })),
        Err(e) => status_json(500, json!({ "error": e.to_string() })),
    }
}

fn scan_images_blocking(paths: &[String], subfolder: &str) -> Vec<Value> {
    let mut images: Vec<(std::time::SystemTime, Value)> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for folder in paths {
        if folder.is_empty() {
            continue;
        }
        let base = PathBuf::from(folder);
        if !base.exists() {
            continue;
        }
        let scan_dir = if !subfolder.is_empty() {
            base.join(subfolder)
        } else {
            base.clone()
        };
        if !scan_dir.exists() {
            continue;
        }
        let mut files: Vec<PathBuf> = Vec::new();
        walk_images(&scan_dir, &mut files);
        for f in files {
            let rel = f
                .strip_prefix(&base)
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default();
            if !seen.insert(rel) {
                continue;
            }
            let fname = f
                .file_name()
                .map(|x| x.to_string_lossy().to_string())
                .unwrap_or_default();
            let parent = f
                .parent()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_else(|| folder.clone());
            let mtime = fs::metadata(&f)
                .and_then(|m| m.modified())
                .unwrap_or(std::time::UNIX_EPOCH);
            images.push((
                mtime,
                json!({
                    "filename": fname,
                    "path": f.to_string_lossy().to_string(),
                    "url": format!(
                        "/api/bind/img?p={}&n={}",
                        quote(&parent),
                        quote(&fname)
                    )
                }),
            ));
        }
    }
    images.sort_by(|a, b| b.0.cmp(&a.0));
    images.into_iter().map(|(_, v)| v).collect()
}

fn text_response(status: axum::http::StatusCode, body: &'static str) -> Response {
    Response::builder()
        .status(status)
        .header(CONTENT_TYPE, "text/plain; charset=utf-8")
        .body(Body::from(body))
        .unwrap_or_else(|_| status_json(500, json!({"error": "build response failed"})))
}

pub async fn api_bind_img(
    State(_st): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let p = q.get("p").cloned().unwrap_or_default();
    let n = q.get("n").cloned().unwrap_or_default();
    let full = FsPath::new(&p).join(&n);
    let meta = match tokio::fs::metadata(&full).await {
        Ok(m) if m.is_file() => m,
        _ => return text_response(axum::http::StatusCode::NOT_FOUND, "not found"),
    };
    let ext = full
        .extension()
        .and_then(|x| x.to_str())
        .unwrap_or("")
        .to_string();
    serve::serve_existing(&headers, &full, &meta, mime_for(&ext), false).await
}

pub async fn api_bind_delete(State(st): State<Arc<AppState>>, body: Bytes) -> Response {
    let d = parse_body(&body);
    let fp = str_raw(&d, "path");
    if !fp.is_empty() && FsPath::new(&fp).exists() {
        delete_sync_key(&st, &meta_cache_key(&fp));
        if recycle_file(&fp) {
            log_info!("已移入回收站: {}", fp);
        } else {
            log_error!("移入回收站失败: {}", fp);
        }
        return ok(json!({ "ok": true }));
    }
    ok(json!({ "ok": false, "error": "文件不存在" }))
}

fn find_by_filename(folder: &str, filename: &str) -> Option<PathBuf> {
    let p = PathBuf::from(folder);
    if !p.exists() {
        return None;
    }
    let mut files: Vec<PathBuf> = Vec::new();
    walk_images(&p, &mut files);
    let target = filename.to_lowercase();
    for f in files {
        if let Some(n) = f.file_name().and_then(|x| x.to_str()) {
            if n.to_lowercase() == target {
                return Some(f);
            }
        }
    }
    None
}

pub async fn api_bind_delete_by_filename(
    State(st): State<Arc<AppState>>,
    body: Bytes,
) -> Response {
    let d = parse_body(&body);
    let fnv = str_raw(&d, "filename");
    let paths = d
        .get("paths")
        .and_then(|x| x.as_array())
        .cloned()
        .unwrap_or_default();
    if fnv.is_empty() || paths.is_empty() {
        return ok(json!({ "ok": false, "error": "参数不足" }));
    }
    for folder in paths {
        let folder = folder.as_str().unwrap_or("");
        if let Some(fp) = find_by_filename(folder, &fnv) {
            let fps = fp.to_string_lossy().to_string();
            delete_sync_key(&st, &meta_cache_key(&fps));
            if recycle_file(&fps) {
                log_info!("已移入回收站: {}", fps);
            } else {
                log_error!("移入回收站失败: {}", fps);
            }
            return ok(json!({ "ok": true, "path": fps }));
        }
    }
    ok(json!({ "ok": false, "error": "未找到文件" }))
}

pub async fn api_bind_resolve_path(State(_st): State<Arc<AppState>>, body: Bytes) -> Response {
    let d = parse_body(&body);
    let fnv = str_raw(&d, "filename");
    let paths = d
        .get("paths")
        .and_then(|x| x.as_array())
        .cloned()
        .unwrap_or_default();
    if fnv.is_empty() || paths.is_empty() {
        return ok(json!({ "ok": false, "error": "参数不足" }));
    }
    for folder in paths {
        let folder = folder.as_str().unwrap_or("");
        if let Some(fp) = find_by_filename(folder, &fnv) {
            return ok(json!({ "ok": true, "path": fp.to_string_lossy() }));
        }
    }
    ok(json!({ "ok": false, "error": "未找到文件" }))
}

// ==================== PNG 元数据 ====================

fn png_all_text(data: &[u8]) -> HashMap<String, String> {
    let mut meta = HashMap::new();
    if data.len() < 8 || &data[..8] != b"\x89PNG\r\n\x1a\n" {
        return meta;
    }
    let mut pos = 8usize;
    while pos + 8 <= data.len() {
        let length =
            u32::from_be_bytes([data[pos], data[pos + 1], data[pos + 2], data[pos + 3]]) as usize;
        pos += 4;
        if pos + 4 > data.len() {
            break;
        }
        let ctype = String::from_utf8_lossy(&data[pos..pos + 4]).to_string();
        pos += 4;
        if ctype == "tEXt" {
            if pos + length <= data.len() {
                let raw = &data[pos..pos + length];
                if let Some(null_idx) = raw.iter().position(|b| *b == 0) {
                    if null_idx > 0 {
                        let key = String::from_utf8_lossy(&raw[..null_idx]).to_string();
                        let val = String::from_utf8_lossy(&raw[null_idx + 1..]).to_string();
                        meta.insert(key, val);
                    }
                }
            }
        } else if ctype == "IEND" {
            break;
        }
        pos += length + 4;
    }
    meta
}

fn val_key(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        _ => v.to_string(),
    }
}

pub async fn api_bind_meta(State(st): State<Arc<AppState>>, body: Bytes) -> Response {
    let d = parse_body(&body);
    let fp = str_raw(&d, "path");
    if fp.is_empty() || !FsPath::new(&fp).is_file() {
        return ok(json!({ "ok": false, "error": "文件不存在" }));
    }
    let cache_key = meta_cache_key(&fp);
    let file_mtime = fs::metadata(&fp)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0);

    // 缓存命中检查
    let sync_data = load_sync(&st);
    if let Some(cached) = sync_data.get(&cache_key) {
        if cached.is_object() && cached.get("mtime").and_then(|x| x.as_f64()) == Some(file_mtime) {
            let pos = cached
                .get("pos")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            let neg = cached
                .get("neg")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            return ok(json!({
                "ok": true,
                "positive": pos,
                "negative": neg,
                "cached": true
            }));
        }
    }

    let data = match fs::read(&fp) {
        Ok(b) => b,
        Err(e) => return ok(json!({ "ok": false, "error": e.to_string() })),
    };
    let meta = png_all_text(&data);

    // 从 workflow JSON 提取 CLIP 文本节点
    let mut cui_pos = String::new();
    let mut cui_neg = String::new();
    if let Some(pj) = meta.get("prompt") {
        if let Ok(nodes) = serde_json::from_str::<Value>(pj) {
            if let Some(node_map) = nodes.as_object() {
                let mut clip_nodes: BTreeMap<String, (String, String)> = BTreeMap::new();
                for (nid, node) in node_map {
                    if !node.is_object() {
                        continue;
                    }
                    let ct = node
                        .get("class_type")
                        .and_then(|x| x.as_str())
                        .unwrap_or("");
                    let txt = node
                        .get("inputs")
                        .and_then(|i| i.get("text"))
                        .and_then(|x| x.as_str())
                        .unwrap_or("");
                    if matches!(
                        ct,
                        "CLIPTextEncode" | "CLIPTextEncodeSD3" | "CLIPTextEncodeFlux"
                    ) && !txt.is_empty()
                    {
                        let title = node
                            .get("_meta")
                            .and_then(|m| m.get("title"))
                            .and_then(|x| x.as_str())
                            .unwrap_or("")
                            .to_string();
                        clip_nodes.insert(nid.clone(), (txt.to_string(), title));
                    }
                }
                if !clip_nodes.is_empty() {
                    let mut pos_id: Option<String> = None;
                    let mut neg_id: Option<String> = None;
                    for (_nid, node) in node_map {
                        if !node.is_object() {
                            continue;
                        }
                        let ct = node
                            .get("class_type")
                            .and_then(|x| x.as_str())
                            .unwrap_or("");
                        if matches!(
                            ct,
                            "KSampler" | "KSamplerAdvanced" | "KSamplerSelect" | "Sampler"
                        ) {
                            if let Some(inp) = node.get("inputs").and_then(|x| x.as_object()) {
                                for (key, val) in inp {
                                    if let Some(arr) = val.as_array() {
                                        if !arr.is_empty() {
                                            let ref_id = val_key(&arr[0]);
                                            if clip_nodes.contains_key(&ref_id) {
                                                if key == "positive" {
                                                    pos_id = Some(ref_id);
                                                } else if key == "negative" {
                                                    neg_id = Some(ref_id);
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    if let (Some(pid), Some(nid)) = (&pos_id, &neg_id) {
                        cui_pos = clip_nodes[pid].0.clone();
                        cui_neg = clip_nodes[nid].0.clone();
                    } else if clip_nodes.len() == 1 {
                        cui_pos = clip_nodes.values().next().unwrap().0.clone();
                    } else {
                        let neg_keys = ["neg", "negative", "负面"];
                        let has_explicit = clip_nodes.values().any(|(text, title)| {
                            let tl = title.to_lowercase();
                            let th: String = text.to_lowercase().chars().take(80).collect();
                            neg_keys.iter().any(|k| tl.contains(k) || th.contains(k))
                        });
                        if has_explicit {
                            for (_nid, (text, title)) in clip_nodes.iter() {
                                let tl = title.to_lowercase();
                                let th: String = text.to_lowercase().chars().take(80).collect();
                                let is_neg =
                                    neg_keys.iter().any(|k| tl.contains(k) || th.contains(k));
                                if is_neg {
                                    cui_neg = format!("{}\n{}", cui_neg, text).trim().to_string();
                                } else {
                                    cui_pos = format!("{}\n{}", cui_pos, text).trim().to_string();
                                }
                            }
                        } else {
                            let keys: Vec<&String> = clip_nodes.keys().collect();
                            if let Some(first) = keys.first() {
                                cui_pos = clip_nodes[*first].0.clone();
                                if keys.len() > 1 {
                                    cui_neg = keys[1..]
                                        .iter()
                                        .map(|k| clip_nodes[*k].0.clone())
                                        .collect::<Vec<_>>()
                                        .join("\n");
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let params = meta.get("parameters").cloned().unwrap_or_default();
    let parts: Vec<&str> = params.split('\n').collect();
    let sd_pos = parts.first().copied().unwrap_or("").to_string();
    let sd_neg = parts.get(1).copied().unwrap_or("").to_string();

    let pos = if !cui_pos.is_empty() { cui_pos } else { sd_pos };
    let neg = if !cui_neg.is_empty() { cui_neg } else { sd_neg };

    let _ = save_sync_entries(
        &st,
        &json!({ cache_key: { "mtime": file_mtime, "pos": pos, "neg": neg } }),
    );
    ok(json!({ "ok": true, "positive": pos, "negative": neg }))
}

// ==================== 标签关联图片持久化 ====================

pub async fn api_tag_img_save(State(st): State<Arc<AppState>>, body: Bytes) -> Response {
    let d = parse_body(&body);
    let url = str_raw(&d, "url");
    if url.is_empty() {
        return err(400, "缺少 url");
    }
    let pairs = parse_url_query(&url);
    let fnv = query_first(&pairs, "filename").to_string();
    if fnv.is_empty() {
        return err(400, "无法解析文件名");
    }
    let sf = query_first(&pairs, "subfolder").to_string();
    let tp = {
        let t = query_first(&pairs, "type").to_string();
        if t.is_empty() {
            "output".to_string()
        } else {
            t
        }
    };
    let cui = st.comfyui();
    let cui_url = format!(
        "{}/view?filename={}&subfolder={}&type={}",
        cui,
        quote(&fnv),
        quote(&sf),
        quote(&tp)
    );
    match st
        .http
        .get(&cui_url)
        .timeout(Duration::from_secs(30))
        .send()
        .await
    {
        Err(e) => status_json(
            500,
            json!({ "error": format!("保存失败: {}", e.to_string().chars().take(100).collect::<String>()) }),
        ),
        Ok(resp) => {
            if !resp.status().is_success() {
                return status_json(
                    500,
                    json!({ "error": format!("保存失败: HTTP {}", resp.status().as_u16()) }),
                );
            }
            let bytes = match resp.bytes().await {
                Ok(b) => b,
                Err(e) => {
                    return status_json(
                        500,
                        json!({ "error": format!("保存失败: {}", e.to_string().chars().take(100).collect::<String>()) }),
                    )
                }
            };
            let safe_fn = FsPath::new(&fnv)
                .file_name()
                .map(|x| x.to_string_lossy().to_string())
                .unwrap_or_else(|| fnv.clone());
            let suffix: String = md5_hex(&format!("{}{}", safe_fn, unix_time_f64()))
                .chars()
                .take(8)
                .collect();
            let save_name = format!("{}_{}", suffix, safe_fn);
            let save_path = st.tag_assets_dir.join(&save_name);
            if let Err(e) = fs::write(&save_path, &bytes) {
                log_error!("保存标签图片失败 {}: {}", save_name, e);
                return status_json(500, json!({ "error": format!("保存失败: {}", e) }));
            }
            log_info!("标签图片已保存: {} ({} bytes)", save_name, bytes.len());
            ok(json!({
                "ok": true,
                "localUrl": format!("/api/tag-img/serve/{}", save_name),
                "filename": save_name
            }))
        }
    }
}

pub async fn api_tag_img_serve(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    AxPath(filename): AxPath<String>,
) -> Response {
    let safe = FsPath::new(&filename)
        .file_name()
        .map(|x| x.to_string_lossy().to_string())
        .unwrap_or_default();
    if safe.is_empty() {
        return status_json(404, json!(null));
    }
    let fp = st.tag_assets_dir.join(&safe);
    let meta = match tokio::fs::metadata(&fp).await {
        Ok(m) if m.is_file() => m,
        _ => return text_response(axum::http::StatusCode::NOT_FOUND, ""),
    };
    let ext = fp
        .extension()
        .and_then(|x| x.to_str())
        .unwrap_or("")
        .to_string();
    serve::serve_existing(&headers, &fp, &meta, mime_for(&ext), false).await
}

pub async fn api_tag_img_delete(State(st): State<Arc<AppState>>, body: Bytes) -> Response {
    let d = parse_body(&body);
    let fnv = str_field(&d, "filename");
    if fnv.is_empty() {
        return err(400, "缺少 filename");
    }
    let safe = FsPath::new(&fnv)
        .file_name()
        .map(|x| x.to_string_lossy().to_string())
        .unwrap_or_default();
    let fp = st.tag_assets_dir.join(&safe);
    if fp.exists() {
        match fs::remove_file(&fp) {
            Ok(()) => log_info!("标签图片已删除: {}", safe),
            Err(e) => log_warn!("删除标签图片失败 {}: {}", safe, e),
        }
        return ok(json!({ "ok": true }));
    }
    err(404, "not found")
}

// 未使用 helper（保持读取函数被引用）
#[allow(dead_code)]
fn _unused_read_json(p: &FsPath) -> Option<Value> {
    read_json(p)
}
