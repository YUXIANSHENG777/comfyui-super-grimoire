//! 标签库 / 搜索 / 预设 / 历史 / 自定义标签 / 冲突规则

use std::collections::HashMap;
use std::fs;
use std::path::{Path as FsPath, PathBuf};
use std::sync::Arc;

use axum::body::Bytes;
use axum::extract::{Path as AxPath, Query, State};
use axum::response::Response;
use serde_json::{json, Map, Value};

use crate::resp::{err, ok, ok_bytes};
use crate::state::{file_stamp, AppState, FileStamp, TagsCacheEntry};
use crate::util::{
    now_compact, now_datetime, parse_body, parse_body_strict, read_json, read_json_or, str_field,
    str_raw, write_json,
};

// ==================== 通用小工具 ====================

/// 确保 v 是对象且 key 是数组，返回该数组的可变引用
pub fn arr_mut<'a>(v: &'a mut Value, key: &str) -> &'a mut Vec<Value> {
    if !v.is_object() {
        *v = json!({});
    }
    let obj = v.as_object_mut().unwrap();
    let entry = obj.entry(key.to_string()).or_insert_with(|| json!([]));
    if !entry.is_array() {
        *entry = json!([]);
    }
    entry.as_array_mut().unwrap()
}

fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().map(|x| x != 0.0).unwrap_or(true),
        Value::String(s) => !s.is_empty(),
        Value::Array(a) => !a.is_empty(),
        Value::Object(o) => !o.is_empty(),
    }
}

/// 安全的文件名（保留字母数字与 `._- `，Python `c.isalnum()` 包含 Unicode 字母）
fn safe_filename(name: &str) -> String {
    name.chars()
        .filter(|c| c.is_alphanumeric() || matches!(c, '.' | '_' | '-' | ' '))
        .collect()
}

/// 路径参数校验：只允许单段名称，禁止路径分隔符与目录穿越（预设/历史文件名）
fn is_safe_path_name(name: &str) -> bool {
    !name.is_empty()
        && name != "."
        && name != ".."
        && !name.contains(['/', '\\', ':', '\0'])
}

// ==================== 标签库合并 ====================

/// 合并内置标签库 + 用户自定义标签（对应原 merge_tags）
pub fn merge_tags(st: &AppState) -> Value {
    let mut tags = read_json_or(
        &st.data_dir.join("tags.json"),
        json!({ "categories": [], "presets": [] }),
    );
    let custom = read_json_or(
        &st.user_dir.join("custom_tags.json"),
        json!({ "categories": [] }),
    );
    let custom_cats = custom
        .get("categories")
        .and_then(|x| x.as_array())
        .cloned()
        .unwrap_or_default();

    for cc in custom_cats {
        let cname = cc
            .get("name")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string();
        let mut found = false;
        {
            let cats = arr_mut(&mut tags, "categories");
            for cat in cats.iter_mut() {
                let cat_name = cat
                    .get("name")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string();
                if cat_name != cname {
                    continue;
                }
                let cscs = cc
                    .get("subcategories")
                    .and_then(|x| x.as_array())
                    .cloned()
                    .unwrap_or_default();
                let cat_scs = arr_mut(cat, "subcategories");
                for csc in cscs {
                    let scname = csc
                        .get("name")
                        .and_then(|x| x.as_str())
                        .unwrap_or("")
                        .to_string();
                    let mut sf = false;
                    for sc in cat_scs.iter_mut() {
                        let sc_name = sc
                            .get("name")
                            .and_then(|x| x.as_str())
                            .unwrap_or("")
                            .to_string();
                        if sc_name == scname {
                            if let Some(ct) = csc.get("tags").and_then(|x| x.as_array()) {
                                let tags_arr = arr_mut(sc, "tags");
                                tags_arr.extend(ct.iter().cloned());
                            }
                            sf = true;
                            break;
                        }
                    }
                    if !sf {
                        cat_scs.push(csc);
                    }
                }
                found = true;
                break;
            }
        }
        if !found {
            arr_mut(&mut tags, "categories").push(cc);
        }
    }
    tags
}

/// 读取标签库（带缓存）：按源文件 mtime+size 自动失效，重建时顺便预序列化 JSON
fn load_tags_cached(st: &AppState, mode: &str) -> Arc<TagsCacheEntry> {
    let is_single = mode == "single";
    let cache_key = if is_single { "single" } else { "phrase" };
    let mut sources: Vec<PathBuf> = Vec::new();
    if is_single {
        sources.push(st.data_dir.join("tags_single.json"));
    } else {
        sources.push(st.data_dir.join("tags.json"));
        sources.push(st.user_dir.join("custom_tags.json"));
    }
    let stamps: Vec<FileStamp> = sources.iter().map(file_stamp).collect();
    if let Ok(cache) = st.tags_cache.read() {
        if let Some(entry) = cache.get(cache_key) {
            if entry.stamps == stamps {
                return entry.clone();
            }
        }
    }
    let data = if is_single {
        read_json_or(&sources[0], json!({ "categories": [], "presets": [] }))
    } else {
        merge_tags(st)
    };
    let json = Bytes::from(serde_json::to_vec(&data).unwrap_or_else(|_| b"null".to_vec()));
    let entry = Arc::new(TagsCacheEntry { stamps, data, json });
    if let Ok(mut cache) = st.tags_cache.write() {
        cache.insert(cache_key.to_string(), entry.clone());
    }
    log_info!(
        "标签库缓存已加载: mode={} json_bytes={}",
        cache_key,
        entry.json.len()
    );
    entry
}

// ==================== 标签 & 搜索 ====================

pub async fn api_tags(
    State(st): State<Arc<AppState>>,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let mode = q.get("mode").cloned().unwrap_or_else(|| "phrase".into());
    let entry = load_tags_cached(&st, &mode);
    ok_bytes(entry.json.clone())
}

pub async fn api_search(
    State(st): State<Arc<AppState>>,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let query = q.get("q").cloned().unwrap_or_default().trim().to_lowercase();
    if query.is_empty() {
        return ok(json!([]));
    }
    let mode = q.get("mode").cloned().unwrap_or_else(|| "phrase".into());
    let entry = load_tags_cached(&st, &mode);
    let data = &entry.data;
    let mut results: Vec<Value> = Vec::new();
    if let Some(cats) = data.get("categories").and_then(|x| x.as_array()) {
        for cat in cats {
            let cname = cat.get("name").and_then(|x| x.as_str()).unwrap_or("");
            if let Some(scs) = cat.get("subcategories").and_then(|x| x.as_array()) {
                for sc in scs {
                    let sname = sc.get("name").and_then(|x| x.as_str()).unwrap_or("");
                    let mut matches: Vec<Value> = Vec::new();
                    if let Some(tags) = sc.get("tags").and_then(|x| x.as_array()) {
                        for t in tags {
                            let en = t.get("en").and_then(|x| x.as_str()).unwrap_or("").to_lowercase();
                            let zh = t.get("zh").and_then(|x| x.as_str()).unwrap_or("").to_lowercase();
                            if en.contains(&query) || zh.contains(&query) {
                                matches.push(t.clone());
                            }
                        }
                    }
                    if !matches.is_empty() {
                        results.push(json!({
                            "category": cname,
                            "subcategory": sname,
                            "tags": matches
                        }));
                    }
                }
            }
        }
    }
    ok(Value::Array(results))
}

// ==================== 预设 ====================

pub async fn api_presets_get(State(st): State<Arc<AppState>>) -> Response {
    let entry = load_tags_cached(&st, "phrase");
    let data = &entry.data;
    let builtin = data
        .get("presets")
        .and_then(|x| x.as_array())
        .cloned()
        .unwrap_or_default();
    let mut user: Vec<Value> = Vec::new();
    if let Ok(rd) = fs::read_dir(&st.presets_dir) {
        let mut files: Vec<_> = rd.flatten().collect();
        files.sort_by_key(|e| e.file_name());
        for e in files {
            let p = e.path();
            if p.extension().and_then(|x| x.to_str()) != Some("json") {
                continue;
            }
            let mut item = read_json(&p).unwrap_or_else(|| json!({}));
            if let Some(obj) = item.as_object_mut() {
                if let Some(stem) = p.file_stem().and_then(|x| x.to_str()) {
                    obj.insert("_filename".to_string(), json!(stem));
                }
            }
            user.push(item);
        }
    }
    ok(json!({ "builtin": builtin, "user": user }))
}

pub async fn api_presets_save(
    State(st): State<Arc<AppState>>,
    body: Bytes,
) -> Response {
    let data = parse_body(&body);
    let name = str_field(&data, "name");
    if name.is_empty() {
        return err(400, "名称不能为空");
    }
    let preset = json!({
        "name": name,
        "tags": data.get("tags").cloned().unwrap_or_else(|| json!([])),
        "weights": data.get("weights").cloned().unwrap_or_else(|| json!({})),
        "negative_tags": data.get("negative_tags").cloned().unwrap_or_else(|| json!([])),
        "negative_weights": data.get("negative_weights").cloned().unwrap_or_else(|| json!({})),
        "created": now_datetime(),
    });
    let safe = safe_filename(&name);
    let fp = st.presets_dir.join(format!("{}.json", safe));
    let _ = write_json(&fp, &preset);
    ok(json!({ "ok": true }))
}

pub async fn api_presets_delete(
    State(st): State<Arc<AppState>>,
    AxPath(name): AxPath<String>,
) -> Response {
    if !is_safe_path_name(&name) {
        return err(404, "not found");
    }
    let fp = st.presets_dir.join(format!("{}.json", name));
    if fp.exists() {
        let _ = fs::remove_file(&fp);
        return ok(json!({ "ok": true }));
    }
    err(404, "not found")
}

pub async fn api_presets_delete_builtin(
    State(st): State<Arc<AppState>>,
    AxPath(name): AxPath<String>,
) -> Response {
    let tags_path = st.data_dir.join("tags.json");
    let mut tags = read_json_or(&tags_path, json!({ "categories": [], "presets": [] }));
    let orig_len = tags
        .get("presets")
        .and_then(|x| x.as_array())
        .map(|a| a.len())
        .unwrap_or(0);
    {
        let presets = arr_mut(&mut tags, "presets");
        presets.retain(|p| p.get("name").and_then(|x| x.as_str()).unwrap_or("") != name);
    }
    let new_len = tags
        .get("presets")
        .and_then(|x| x.as_array())
        .map(|a| a.len())
        .unwrap_or(0);
    if new_len < orig_len {
        let _ = write_json(&tags_path, &tags);
        return ok(json!({ "ok": true }));
    }
    err(404, "not found")
}

pub async fn api_presets_export(
    State(st): State<Arc<AppState>>,
    AxPath(name): AxPath<String>,
) -> Response {
    if !is_safe_path_name(&name) {
        return err(404, "not found");
    }
    let fp = st.presets_dir.join(format!("{}.json", name));
    if fp.exists() {
        return ok(read_json(&fp).unwrap_or_else(|| json!({})));
    }
    let tags = read_json_or(
        &st.data_dir.join("tags.json"),
        json!({ "categories": [], "presets": [] }),
    );
    if let Some(presets) = tags.get("presets").and_then(|x| x.as_array()) {
        for p in presets {
            if p.get("name").and_then(|x| x.as_str()).unwrap_or("") == name {
                return ok(p.clone());
            }
        }
    }
    err(404, "not found")
}

pub async fn api_presets_import(
    State(st): State<Arc<AppState>>,
    body: Bytes,
) -> Response {
    let data = parse_body(&body);
    let name = str_field(&data, "name");
    if name.is_empty() {
        return err(400, "invalid");
    }
    let safe = safe_filename(&name);
    let fp = st.presets_dir.join(format!("{}.json", safe));
    let _ = write_json(&fp, &data);
    ok(json!({ "ok": true }))
}

// ==================== 历史记录 ====================

pub async fn api_history_get(State(st): State<Arc<AppState>>) -> Response {
    let mut files: Vec<_> = match fs::read_dir(&st.history_dir) {
        Ok(rd) => rd
            .flatten()
            .filter(|e| e.path().extension().and_then(|x| x.to_str()) == Some("json"))
            .collect(),
        Err(_) => Vec::new(),
    };
    files.sort_by(|a, b| b.file_name().cmp(&a.file_name()));
    let mut items: Vec<Value> = Vec::new();
    for e in files.into_iter().take(50) {
        let p = e.path();
        let mut item = read_json(&p).unwrap_or_else(|| json!({}));
        if let Some(obj) = item.as_object_mut() {
            if let Some(stem) = p.file_stem().and_then(|x| x.to_str()) {
                obj.insert("_filename".to_string(), json!(stem));
            }
        }
        items.push(item);
    }
    ok(Value::Array(items))
}

pub async fn api_history_add(
    State(st): State<Arc<AppState>>,
    body: Bytes,
) -> Response {
    let data = parse_body(&body);
    let prompt = str_raw(&data, "prompt");
    if prompt.is_empty() {
        return err(400, "empty");
    }
    let item = json!({
        "prompt": prompt,
        "tags": data.get("tags").cloned().unwrap_or_else(|| json!([])),
        "negative_tags": data.get("negative_tags").cloned().unwrap_or_else(|| json!([])),
        "created": now_datetime(),
    });
    let fp = st.history_dir.join(format!("{}.json", now_compact()));
    let _ = write_json(&fp, &item);
    ok(json!({ "ok": true }))
}

pub async fn api_history_delete(
    State(st): State<Arc<AppState>>,
    AxPath(name): AxPath<String>,
) -> Response {
    if !is_safe_path_name(&name) {
        return err(404, "not found");
    }
    let fp = st.history_dir.join(format!("{}.json", name));
    if fp.exists() {
        let _ = fs::remove_file(&fp);
        return ok(json!({ "ok": true }));
    }
    err(404, "not found")
}

pub async fn api_history_clear(State(st): State<Arc<AppState>>) -> Response {
    if let Ok(rd) = fs::read_dir(&st.history_dir) {
        for e in rd.flatten() {
            if e.path().extension().and_then(|x| x.to_str()) == Some("json") {
                let _ = fs::remove_file(e.path());
            }
        }
    }
    ok(json!({ "ok": true }))
}

// ==================== 自定义标签 ====================

pub async fn api_custom_tags_get(State(st): State<Arc<AppState>>) -> Response {
    ok(read_json_or(
        &st.user_dir.join("custom_tags.json"),
        json!({ "categories": [] }),
    ))
}

pub async fn api_custom_tags_save(
    State(st): State<Arc<AppState>>,
    body: Bytes,
) -> Response {
    let Some(data) = parse_body_strict(&body) else {
        return err(400, "无效的 JSON");
    };
    let _ = write_json(&st.user_dir.join("custom_tags.json"), &data);
    ok(json!({ "ok": true }))
}

pub async fn api_tags_conflict_rules(
    State(st): State<Arc<AppState>>,
    body: Bytes,
) -> Response {
    let Some(data) = parse_body_strict(&body) else {
        return err(400, "无效的 JSON");
    };
    let mode = str_field(&data, "mode");
    let mode = if mode.is_empty() { "phrase".to_string() } else { mode };
    let tag_file = st.data_dir.join(if mode == "single" {
        "tags_single.json"
    } else {
        "tags.json"
    });
    if !tag_file.exists() {
        return err(404, "标签文件不存在");
    }
    let rules = data.get("rules").cloned().unwrap_or_else(|| json!({}));
    let mut tag_data = read_json_or(&tag_file, json!({ "categories": [] }));
    {
        let cats = arr_mut(&mut tag_data, "categories");
        for cat in cats.iter_mut() {
            let cname = cat
                .get("name")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            let Some(cr) = rules.get(&cname).and_then(|x| x.as_object()) else {
                continue;
            };
            if let Some(obj) = cat.as_object_mut() {
                if let Some(rm) = cr.get("randomMode") {
                    if truthy(rm) {
                        obj.insert("randomMode".to_string(), rm.clone());
                    } else {
                        obj.remove("randomMode");
                    }
                }
            }
            if let Some(subs_rules) = cr.get("subs").and_then(|x| x.as_object()) {
                if let Some(scs) = cat.get_mut("subcategories").and_then(|x| x.as_array_mut()) {
                    for sc in scs.iter_mut() {
                        let scname = sc
                            .get("name")
                            .and_then(|x| x.as_str())
                            .unwrap_or("")
                            .to_string();
                        let Some(sr) = subs_rules.get(&scname).and_then(|x| x.as_object()) else {
                            continue;
                        };
                        if let Some(sc_obj) = sc.as_object_mut() {
                            if let Some(t) = sr.get("type") {
                                if truthy(t) {
                                    sc_obj.insert("type".to_string(), t.clone());
                                } else {
                                    sc_obj.remove("type");
                                }
                            }
                            if let Some(pg) = sr.get("poolGroup") {
                                if truthy(pg) {
                                    sc_obj.insert("poolGroup".to_string(), pg.clone());
                                } else {
                                    sc_obj.remove("poolGroup");
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    let _ = write_json(&tag_file, &tag_data);
    ok(json!({ "ok": true }))
}

pub async fn api_custom_tags_add(
    State(st): State<Arc<AppState>>,
    body: Bytes,
) -> Response {
    let data = parse_body(&body);
    let cn = str_raw(&data, "category");
    let sn = str_raw(&data, "subcategory");
    let en = str_field(&data, "en");
    let zh = str_field(&data, "zh");
    if cn.is_empty() || sn.is_empty() || en.is_empty() {
        return err(400, "参数不完整");
    }
    let path = st.user_dir.join("custom_tags.json");
    let mut custom = read_json_or(&path, json!({ "categories": [] }));
    let cats = arr_mut(&mut custom, "categories");
    // 找大类
    let mut cat_idx = None;
    for (i, c) in cats.iter().enumerate() {
        if c.get("name").and_then(|x| x.as_str()).unwrap_or("") == cn {
            cat_idx = Some(i);
            break;
        }
    }
    let cat_idx = match cat_idx {
        Some(i) => i,
        None => {
            cats.push(json!({ "id": format!("c_{}", cn), "name": cn, "subcategories": [] }));
            cats.len() - 1
        }
    };
    let cat = &mut cats[cat_idx];
    let scs = arr_mut(cat, "subcategories");
    let mut sc_idx = None;
    for (i, s) in scs.iter().enumerate() {
        if s.get("name").and_then(|x| x.as_str()).unwrap_or("") == sn {
            sc_idx = Some(i);
            break;
        }
    }
    let sc_idx = match sc_idx {
        Some(i) => i,
        None => {
            scs.push(json!({ "name": sn, "tags": [] }));
            scs.len() - 1
        }
    };
    let sc = &mut scs[sc_idx];
    let tags = arr_mut(sc, "tags");
    if tags
        .iter()
        .any(|t| t.get("en").and_then(|x| x.as_str()).unwrap_or("") == en)
    {
        return err(400, "标签已存在");
    }
    tags.push(json!({ "en": en, "zh": zh }));
    let _ = write_json(&path, &custom);
    ok(json!({ "ok": true }))
}

pub async fn api_custom_tags_delete(
    State(st): State<Arc<AppState>>,
    body: Bytes,
) -> Response {
    let data = parse_body(&body);
    let cn = str_raw(&data, "category");
    let sn = str_raw(&data, "subcategory");
    let en = str_raw(&data, "en");
    let mut deleted = false;

    // 1. custom_tags.json
    let custom_path = st.user_dir.join("custom_tags.json");
    let mut custom = read_json_or(&custom_path, json!({ "categories": [] }));
    {
        let cats = arr_mut(&mut custom, "categories");
        for cat in cats.iter_mut() {
            if cat.get("name").and_then(|x| x.as_str()).unwrap_or("") != cn {
                continue;
            }
            if let Some(scs) = cat.get_mut("subcategories").and_then(|x| x.as_array_mut()) {
                for sc in scs.iter_mut() {
                    if sc.get("name").and_then(|x| x.as_str()).unwrap_or("") != sn {
                        continue;
                    }
                    let tags = arr_mut(sc, "tags");
                    tags.retain(|t| t.get("en").and_then(|x| x.as_str()).unwrap_or("") != en);
                    deleted = true;
                }
            }
        }
    }
    let _ = write_json(&custom_path, &custom);

    // 2. tags.json
    let tags_path = st.data_dir.join("tags.json");
    let mut tags = read_json_or(&tags_path, json!({ "categories": [], "presets": [] }));
    {
        let cats = arr_mut(&mut tags, "categories");
        for cat in cats.iter_mut() {
            if cat.get("name").and_then(|x| x.as_str()).unwrap_or("") != cn {
                continue;
            }
            if let Some(scs) = cat.get_mut("subcategories").and_then(|x| x.as_array_mut()) {
                for sc in scs.iter_mut() {
                    if sc.get("name").and_then(|x| x.as_str()).unwrap_or("") != sn {
                        continue;
                    }
                    let tags_arr = arr_mut(sc, "tags");
                    tags_arr.retain(|t| t.get("en").and_then(|x| x.as_str()).unwrap_or("") != en);
                    deleted = true;
                }
                // 清理空的子类别（该大类下）
                scs.retain(|sc| {
                    sc.get("tags")
                        .and_then(|x| x.as_array())
                        .map(|a| !a.is_empty())
                        .unwrap_or(false)
                });
            }
        }
        // 清理空的分类
        cats.retain(|c| {
            c.get("subcategories")
                .and_then(|x| x.as_array())
                .map(|a| !a.is_empty())
                .unwrap_or(false)
        });
    }
    if deleted {
        let _ = write_json(&tags_path, &tags);
        return ok(json!({ "ok": true }));
    }
    err(404, "not found")
}

pub async fn api_custom_tags_edit(
    State(st): State<Arc<AppState>>,
    body: Bytes,
) -> Response {
    let data = parse_body(&body);
    let cn = str_raw(&data, "category");
    let sn = str_raw(&data, "subcategory");
    let old_en = str_raw(&data, "old_en");
    let new_en = str_field(&data, "new_en");
    let new_zh = str_field(&data, "new_zh");
    let path = st.user_dir.join("custom_tags.json");
    let mut custom = read_json_or(&path, json!({ "categories": [] }));
    let mut found = false;
    if let Some(cats) = custom.get_mut("categories").and_then(|x| x.as_array_mut()) {
        'outer: for cat in cats.iter_mut() {
            if cat.get("name").and_then(|x| x.as_str()).unwrap_or("") != cn {
                continue;
            }
            if let Some(scs) = cat.get_mut("subcategories").and_then(|x| x.as_array_mut()) {
                for sc in scs.iter_mut() {
                    if sc.get("name").and_then(|x| x.as_str()).unwrap_or("") != sn {
                        continue;
                    }
                    if let Some(tags) = sc.get_mut("tags").and_then(|x| x.as_array_mut()) {
                        for t in tags.iter_mut() {
                            if t.get("en").and_then(|x| x.as_str()).unwrap_or("") == old_en {
                                if let Some(obj) = t.as_object_mut() {
                                    obj.insert("en".to_string(), json!(new_en));
                                    obj.insert("zh".to_string(), json!(new_zh));
                                }
                                found = true;
                                break 'outer;
                            }
                        }
                    }
                }
            }
        }
    }
    if found {
        let _ = write_json(&path, &custom);
        return ok(json!({ "ok": true }));
    }
    err(404, "not found")
}

pub async fn api_custom_tags_add_category(
    State(st): State<Arc<AppState>>,
    body: Bytes,
) -> Response {
    let data = parse_body(&body);
    let name = str_field(&data, "name");
    if name.is_empty() {
        return err(400, "名称不能为空");
    }
    let path = st.user_dir.join("custom_tags.json");
    let mut custom = read_json_or(&path, json!({ "categories": [] }));
    let cats = arr_mut(&mut custom, "categories");
    if cats
        .iter()
        .any(|c| c.get("name").and_then(|x| x.as_str()).unwrap_or("") == name)
    {
        return err(400, "自定义中已存在该分类，如需重建请先删除旧分类");
    }
    cats.push(json!({ "id": format!("c_{}", name), "name": name, "subcategories": [] }));
    let _ = write_json(&path, &custom);
    ok(json!({ "ok": true }))
}

pub async fn api_custom_tags_delete_category(
    State(st): State<Arc<AppState>>,
    body: Bytes,
) -> Response {
    let data = parse_body(&body);
    let name = str_field(&data, "name");
    if name.is_empty() {
        return err(400, "名称不能为空");
    }
    let mut deleted = false;
    // 1. custom_tags.json
    let custom_path = st.user_dir.join("custom_tags.json");
    let mut custom = read_json_or(&custom_path, json!({ "categories": [] }));
    {
        let cats = arr_mut(&mut custom, "categories");
        if cats
            .iter()
            .any(|c| c.get("name").and_then(|x| x.as_str()).unwrap_or("") == name)
        {
            deleted = true;
        }
        cats.retain(|c| c.get("name").and_then(|x| x.as_str()).unwrap_or("") != name);
    }
    let _ = write_json(&custom_path, &custom);
    // 2. tags.json
    let tags_path = st.data_dir.join("tags.json");
    let mut tags = read_json_or(&tags_path, json!({ "categories": [], "presets": [] }));
    let mut changed = false;
    {
        let cats = arr_mut(&mut tags, "categories");
        let orig = cats.len();
        cats.retain(|c| c.get("name").and_then(|x| x.as_str()).unwrap_or("") != name);
        if cats.len() < orig {
            changed = true;
        }
    }
    if changed {
        deleted = true;
        let _ = write_json(&tags_path, &tags);
    }
    if deleted {
        return ok(json!({ "ok": true }));
    }
    err(404, "not found")
}

pub async fn api_custom_tags_delete_subcategory(
    State(st): State<Arc<AppState>>,
    body: Bytes,
) -> Response {
    let data = parse_body(&body);
    let cn = str_raw(&data, "category");
    let sn = str_field(&data, "subcategory");
    if cn.is_empty() || sn.is_empty() {
        return err(400, "参数不完整");
    }
    let mut deleted = false;
    // 1. custom_tags.json
    let custom_path = st.user_dir.join("custom_tags.json");
    let mut custom = read_json_or(&custom_path, json!({ "categories": [] }));
    {
        let cats = arr_mut(&mut custom, "categories");
        for cat in cats.iter_mut() {
            if cat.get("name").and_then(|x| x.as_str()).unwrap_or("") != cn {
                continue;
            }
            if let Some(scs) = cat.get_mut("subcategories").and_then(|x| x.as_array_mut()) {
                scs.retain(|s| s.get("name").and_then(|x| x.as_str()).unwrap_or("") != sn);
                deleted = true;
            }
        }
    }
    let _ = write_json(&custom_path, &custom);
    // 2. tags.json
    let tags_path = st.data_dir.join("tags.json");
    let mut tags = read_json_or(&tags_path, json!({ "categories": [], "presets": [] }));
    {
        let cats = arr_mut(&mut tags, "categories");
        for cat in cats.iter_mut() {
            if cat.get("name").and_then(|x| x.as_str()).unwrap_or("") != cn {
                continue;
            }
            if let Some(scs) = cat.get_mut("subcategories").and_then(|x| x.as_array_mut()) {
                let orig = scs.len();
                scs.retain(|s| s.get("name").and_then(|x| x.as_str()).unwrap_or("") != sn);
                if scs.len() < orig {
                    deleted = true;
                }
            }
            break;
        }
        cats.retain(|c| {
            c.get("subcategories")
                .and_then(|x| x.as_array())
                .map(|a| !a.is_empty())
                .unwrap_or(false)
        });
    }
    if deleted {
        let _ = write_json(&tags_path, &tags);
    }
    ok(json!({ "ok": deleted }))
}

pub async fn api_custom_tags_add_subcategory(
    State(st): State<Arc<AppState>>,
    body: Bytes,
) -> Response {
    let data = parse_body(&body);
    let cn = str_raw(&data, "category");
    let sn = str_field(&data, "subcategory");
    if cn.is_empty() || sn.is_empty() {
        return err(400, "参数不完整");
    }
    let custom_path = st.user_dir.join("custom_tags.json");
    let mut custom = read_json_or(&custom_path, json!({ "categories": [] }));
    let cats = arr_mut(&mut custom, "categories");
    let mut cat_idx: Option<usize> = None;
    for (i, c) in cats.iter().enumerate() {
        if c.get("name").and_then(|x| x.as_str()).unwrap_or("") == cn {
            cat_idx = Some(i);
            break;
        }
    }
    let cat_idx = match cat_idx {
        Some(i) => i,
        None => {
            // 从内置 tags.json 回退查找
            let tags = read_json_or(&st.data_dir.join("tags.json"), json!({ "categories": [] }));
            let found = tags
                .get("categories")
                .and_then(|x| x.as_array())
                .map(|arr| {
                    arr.iter()
                        .any(|c| c.get("name").and_then(|x| x.as_str()).unwrap_or("") == cn)
                })
                .unwrap_or(false);
            if !found {
                return err(404, "大类不存在");
            }
            cats.push(json!({ "name": cn, "subcategories": [] }));
            cats.len() - 1
        }
    };
    let cat = &mut cats[cat_idx];
    let scs = arr_mut(cat, "subcategories");
    if scs
        .iter()
        .any(|s| s.get("name").and_then(|x| x.as_str()).unwrap_or("") == sn)
    {
        return err(400, "子类别已存在");
    }
    scs.push(json!({ "name": sn, "tags": [] }));
    let _ = write_json(&custom_path, &custom);
    ok(json!({ "ok": true }))
}

// 让未使用导入不报警（Map 用于未来扩展）
#[allow(dead_code)]
fn _unused_map(_m: Map<String, Value>, _p: &FsPath) {}
