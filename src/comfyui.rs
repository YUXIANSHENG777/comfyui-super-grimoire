//! ComfyUI 相关全部接口

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use axum::body::{Body, Bytes};
use axum::extract::{Multipart, Path as AxPath, Query, State};
use axum::http::header::CONTENT_TYPE;
use axum::response::Response;
use serde_json::{json, Map, Value};

use crate::resp::{err, ok, status_json};
use crate::state::AppState;
use crate::util::{
    parse_body, pseudo_uuid, quote, random_i64, read_json, str_raw, unix_time_f64,
};

// ==================== HTTP helpers ====================

async fn http_get_json(st: &AppState, url: &str, timeout_secs: u64) -> Result<Value, String> {
    let resp = st
        .http
        .get(url)
        .timeout(Duration::from_secs(timeout_secs))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("HTTP {}: {}", code, body.chars().take(200).collect::<String>()));
    }
    let text = resp.text().await.map_err(|e| e.to_string())?;
    serde_json::from_str(&text).map_err(|e| e.to_string())
}

async fn http_post_json(
    st: &AppState,
    url: &str,
    payload: &Value,
    timeout_secs: u64,
) -> Result<Value, String> {
    let resp = st
        .http
        .post(url)
        .timeout(Duration::from_secs(timeout_secs))
        .json(payload)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("HTTP {}: {}", code, body.chars().take(500).collect::<String>()));
    }
    let text = resp.text().await.map_err(|e| e.to_string())?;
    if text.is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_str(&text).map_err(|e| e.to_string())
}

fn load_workflow_raw(st: &AppState, fname: &str) -> Option<Value> {
    if fname.is_empty() {
        return None;
    }
    // 只允许 workflows 目录下的单层文件名，禁止 ../、子目录、盘符等路径穿越
    if std::path::Path::new(fname)
        .file_name()
        .and_then(|x| x.to_str())
        != Some(fname)
    {
        return None;
    }
    let p = st.workflows_dir.join(fname);
    read_json(&p)
}

fn val_key(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        _ => v.to_string(),
    }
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

// ==================== 状态 / 连接 ====================

pub async fn api_comfyui_status(State(st): State<Arc<AppState>>) -> Response {
    let cui = st.comfyui();
    let online = match st
        .http
        .get(format!("{}/system_stats", cui))
        .timeout(Duration::from_secs(2))
        .send()
        .await
    {
        Ok(r) => r.status().is_success(),
        Err(_) => false,
    };
    ok(json!({ "online": online, "url": cui }))
}

pub async fn api_comfyui_test_conn(State(st): State<Arc<AppState>>, body: Bytes) -> Response {
    let data = parse_body(&body);
    let url = str_raw(&data, "url").trim().trim_end_matches('/').to_string();
    if url.is_empty() {
        return err(400, "URL不能为空");
    }
    match st
        .http
        .get(format!("{}/system_stats", url))
        .timeout(Duration::from_secs(3))
        .send()
        .await
    {
        Ok(r) => {
            if r.status().is_success() {
                ok(json!({ "ok": true }))
            } else {
                let msg = format!("HTTP {}", r.status().as_u16());
                log_warn!("ComfyUI 连接测试失败 {}: {}", url, msg);
                ok(json!({ "ok": false, "error": msg }))
            }
        }
        Err(e) => {
            let msg: String = e.to_string().chars().take(200).collect();
            log_warn!("ComfyUI 连接测试失败 {}: {}", url, msg);
            ok(json!({ "ok": false, "error": msg }))
        }
    }
}

pub async fn api_comfyui_set_url(State(st): State<Arc<AppState>>, body: Bytes) -> Response {
    let data = parse_body(&body);
    let url = str_raw(&data, "url").trim().trim_end_matches('/').to_string();
    if url.is_empty() {
        return err(400, "URL不能为空");
    }
    let old = st.comfyui();
    st.set_comfyui(&url);
    if old != url {
        log_info!("ComfyUI 地址已更新: {} -> {}", old, url);
    }
    ok(json!({ "ok": true, "url": url }))
}

pub async fn api_comfyui_free_memory(State(st): State<Arc<AppState>>) -> Response {
    let cui = st.comfyui();
    let payload = json!({"unload_models": true, "free_memory": true});
    match http_post_json(&st, &format!("{}/api/free", cui), &payload, 10).await {
        Ok(_) => {
            log_info!("已请求 ComfyUI 卸载模型 / 释放显存");
            ok(json!({ "ok": true }))
        }
        Err(e) => {
            let msg: String = e.chars().take(200).collect();
            log_error!("释放 ComfyUI 显存失败: {}", msg);
            status_json(500, json!({ "ok": false, "error": msg }))
        }
    }
}

// ==================== 工作流 ====================

pub async fn api_comfyui_workflows(State(st): State<Arc<AppState>>) -> Response {
    let _ = std::fs::create_dir_all(&st.workflows_dir);
    let mut files: Vec<(String, String)> = Vec::new();
    if let Ok(rd) = std::fs::read_dir(&st.workflows_dir) {
        for e in rd.flatten() {
            let p = e.path();
            if p.extension().and_then(|x| x.to_str()) == Some("json") {
                if let (Some(stem), Some(fname)) = (
                    p.file_stem().and_then(|x| x.to_str()),
                    p.file_name().and_then(|x| x.to_str()),
                ) {
                    files.push((stem.to_string(), fname.to_string()));
                }
            }
        }
    }
    files.sort_by(|a, b| a.1.cmp(&b.1));
    let list: Vec<Value> = files
        .into_iter()
        .map(|(stem, fname)| {
            json!({
                "name": format!("📁 {}", stem),
                "filename": fname,
                "source": "local"
            })
        })
        .collect();
    ok(Value::Array(list))
}

pub async fn api_comfyui_workflow_size(
    State(st): State<Arc<AppState>>,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let fname = q.get("file").cloned().unwrap_or_default();
    if fname.is_empty() {
        return ok(json!({ "width": 512, "height": 512 }));
    }
    let Some(raw) = load_workflow_raw(&st, &fname) else {
        return ok(json!({ "width": 512, "height": 512 }));
    };
    if let Some(obj) = raw.as_object() {
        for (nid, node) in obj {
            if node.get("class_type").is_some() && node.get("inputs").is_some() {
                if let Some(inp) = node.get("inputs").and_then(|x| x.as_object()) {
                    if inp.contains_key("width") && inp.contains_key("height") {
                        return ok(json!({
                            "width": inp.get("width").cloned().unwrap_or(Value::Null),
                            "height": inp.get("height").cloned().unwrap_or(Value::Null),
                            "node_id": nid
                        }));
                    }
                }
            }
        }
    }
    ok(json!({ "width": 512, "height": 512, "node_id": "" }))
}

pub async fn api_comfyui_clip_nodes(
    State(st): State<Arc<AppState>>,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let fname = q.get("file").cloned().unwrap_or_default();
    let raw = if fname.is_empty() {
        None
    } else {
        load_workflow_raw(&st, &fname)
    };
    let mut nodes: Vec<Value> = Vec::new();
    let Some(raw) = raw else {
        return ok(json!({ "nodes": nodes }));
    };
    let items = if raw.is_object() && raw.get("nodes").is_some() {
        raw.get("nodes").cloned().unwrap_or(Value::Null)
    } else {
        raw.clone()
    };
    if let Some(arr) = items.as_array() {
        for n in arr {
            let ct = n
                .get("type")
                .and_then(|x| x.as_str())
                .or_else(|| n.get("class_type").and_then(|x| x.as_str()))
                .unwrap_or("");
            if ct == "CLIPTextEncode" {
                let nid = n.get("id").map(val_key).unwrap_or_default();
                let mut txt = String::new();
                if let Some(inputs) = n.get("inputs").and_then(|x| x.as_array()) {
                    for inp in inputs {
                        if inp.is_object() {
                            if inp.get("name").and_then(|x| x.as_str()) == Some("text") {
                                let s = inp
                                    .get("widget")
                                    .and_then(|w| w.get("value"))
                                    .map(|v| match v {
                                        Value::String(s) => s.clone(),
                                        _ => val_key(v),
                                    })
                                    .unwrap_or_default();
                                txt = s.chars().take(50).collect();
                            }
                        } else if let Some(pair) = inp.as_array() {
                            if pair.len() >= 2 && pair[0].as_str() == Some("text") {
                                let v = &pair[1];
                                txt = match v {
                                    Value::String(s) => s.chars().take(50).collect(),
                                    _ => "(连接)".to_string(),
                                };
                            }
                        }
                    }
                }
                let title = match n.get("_meta").and_then(|x| x.as_object()) {
                    Some(m) => m
                        .get("title")
                        .and_then(|x| x.as_str())
                        .or_else(|| n.get("title").and_then(|x| x.as_str()))
                        .unwrap_or("")
                        .to_string(),
                    None => n
                        .get("title")
                        .and_then(|x| x.as_str())
                        .unwrap_or("")
                        .to_string(),
                };
                nodes.push(json!({ "id": nid, "title": title, "text_preview": txt }));
            }
        }
    } else if let Some(obj) = items.as_object() {
        for (nid, nd) in obj {
            if nd.get("class_type").and_then(|x| x.as_str()) == Some("CLIPTextEncode") {
                let txt = match nd.get("inputs").and_then(|i| i.get("text")) {
                    Some(Value::String(s)) => s.chars().take(50).collect::<String>(),
                    _ => "(连接)".to_string(),
                };
                nodes.push(json!({
                    "id": nid,
                    "title": nd.get("title").and_then(|x| x.as_str()).unwrap_or(""),
                    "text_preview": txt
                }));
            }
        }
    }
    ok(json!({ "nodes": nodes }))
}

const LOADER_MAP: &[(&str, &str, &str)] = &[
    ("CheckpointLoaderSimple", "checkpoint", "ckpt_name"),
    ("UNETLoader", "unet", "unet_name"),
    ("UNETLoaderGGUF", "unet", "unet_name"),
    ("CLIPLoader", "clip", "clip_name"),
    ("CLIPLoaderGGUF", "clip", "clip_name"),
    ("VAELoader", "vae", "vae_name"),
    ("DualCLIPLoader", "dual_clip", "clip_name1"),
    ("DualCLIPLoaderGGUF", "dual_clip", "clip_name1"),
    ("LoraLoader", "lora", "lora_name"),
    ("LoraLoaderModelOnly", "lora", "lora_name"),
];

pub async fn api_comfyui_workflow_info(
    State(st): State<Arc<AppState>>,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let fname = q.get("file").cloned().unwrap_or_default();
    if fname.is_empty() {
        return err(400, "缺少参数");
    }
    let Some(raw) = load_workflow_raw(&st, &fname) else {
        return ok(json!({ "nodes": [] }));
    };
    let mut all_nodes: Map<String, Value> = Map::new();
    if raw.is_object() && raw.get("nodes").map(|x| x.is_array()).unwrap_or(false) {
        if let Some(list) = raw.get("nodes").and_then(|x| x.as_array()) {
            for n in list {
                let nid = n.get("id").map(val_key).unwrap_or_default();
                let ct = n
                    .get("type")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string();
                if nid.is_empty() || ct.is_empty() {
                    continue;
                }
                let mut inputs = Map::new();
                if let Some(inps) = n.get("inputs").and_then(|x| x.as_array()) {
                    for inp in inps {
                        if inp.is_object() {
                            let name = inp.get("name").and_then(|x| x.as_str()).unwrap_or("");
                            if !name.is_empty() {
                                let val = inp
                                    .get("widget")
                                    .and_then(|w| w.get("value"))
                                    .cloned()
                                    .or_else(|| inp.get("default").cloned())
                                    .unwrap_or_else(|| json!(""));
                                inputs.insert(name.to_string(), val);
                            }
                        } else if let Some(pair) = inp.as_array() {
                            if pair.len() >= 2 {
                                let name = val_key(&pair[0]);
                                inputs.insert(name, pair[1].clone());
                            }
                        }
                    }
                }
                if let Some(wv) = n.get("widgets_values").and_then(|x| x.as_array()) {
                    let mut wi = 0usize;
                    if let Some(inps) = n.get("inputs").and_then(|x| x.as_array()) {
                        for inp in inps {
                            if inp.is_object() && inp.get("widget").is_some() {
                                if wi < wv.len() {
                                    let nm = inp.get("name").and_then(|x| x.as_str()).unwrap_or("");
                                    if !nm.is_empty() && !inputs.contains_key(nm) {
                                        inputs.insert(nm.to_string(), wv[wi].clone());
                                    }
                                    wi += 1;
                                }
                            }
                        }
                    }
                }
                all_nodes.insert(
                    nid,
                    json!({ "class_type": ct, "inputs": Value::Object(inputs) }),
                );
            }
        }
    } else if let Some(obj) = raw.as_object() {
        for (nid, node) in obj {
            if node.get("class_type").is_some() {
                all_nodes.insert(nid.clone(), node.clone());
            }
        }
    }
    let mut nodes_info: Vec<Value> = Vec::new();
    for (nid, node) in &all_nodes {
        let ct = node.get("class_type").and_then(|x| x.as_str()).unwrap_or("");
        let inp = node.get("inputs").and_then(|x| x.as_object());
        for (prefix, kind, key) in LOADER_MAP {
            if ct.starts_with(prefix) {
                let default = inp
                    .and_then(|m| m.get(*key))
                    .cloned()
                    .unwrap_or(Value::Null);
                let mut entry = json!({
                    "id": nid,
                    "type": ct,
                    "kind": kind,
                    "key": key,
                    "default": default
                });
                if *kind == "lora" {
                    let strength = inp
                        .and_then(|m| m.get("strength_model").or_else(|| m.get("strength")))
                        .cloned()
                        .unwrap_or(json!(1.0));
                    let clip_strength = inp
                        .and_then(|m| m.get("strength_clip"))
                        .cloned()
                        .unwrap_or(json!(1.0));
                    if let Some(o) = entry.as_object_mut() {
                        o.insert("strength".into(), strength);
                        o.insert("clip_strength".into(), clip_strength);
                    }
                }
                nodes_info.push(entry);
                break;
            }
        }
    }
    ok(json!({ "nodes": nodes_info }))
}

const KIND_KEYS: &[(&str, &str, &str)] = &[
    ("CheckpointLoaderSimple", "checkpoint", "ckpt_name"),
    ("UNETLoader", "unet", "unet_name"),
    ("UNETLoaderGGUF", "unet", "unet_name"),
    ("CLIPLoader", "clip", "clip_name"),
    ("CLIPLoaderGGUF", "clip", "clip_name"),
    ("VAELoader", "vae", "vae_name"),
    ("DualCLIPLoader", "dual_clip", "clip_name1"),
    ("DualCLIPLoaderGGUF", "dual_clip", "clip_name1"),
];

pub async fn api_comfyui_models(State(st): State<Arc<AppState>>) -> Response {
    let mut result = json!({
        "checkpoint": [], "unet": [], "clip": [], "vae": [], "dual_clip": [], "lora": []
    });
    let cui = st.comfyui();
    let obj_info = http_get_json(&st, &format!("{}/api/object_info", cui), 5).await;
    match obj_info {
        Err(e) => {
            if let Some(o) = result.as_object_mut() {
                o.insert("error".into(), json!(e));
            }
        }
        Ok(info) => {
            if let Some(obj) = info.as_object() {
                for (node_name, node_info) in obj {
                    for (prefix, kind, key) in KIND_KEYS {
                        if node_name.starts_with(prefix) {
                            if let Some(inp) = node_info
                                .get("input")
                                .and_then(|x| x.get("required"))
                                .and_then(|x| x.as_object())
                            {
                                if let Some(v) = inp.get(*key) {
                                    let lst = v
                                        .as_array()
                                        .and_then(|a| a.first())
                                        .and_then(|first| first.as_array())
                                        .cloned()
                                        .unwrap_or_default();
                                    if let Some(ro) = result.as_object_mut() {
                                        ro.insert(kind.to_string(), json!(lst));
                                    }
                                }
                            }
                            break;
                        }
                    }
                }
                for (node_name, node_info) in obj {
                    if node_name.contains("LoraLoader")
                        && (node_name == "LoraLoader" || node_name == "LoraLoaderModelOnly")
                    {
                        if let Some(inp) = node_info
                            .get("input")
                            .and_then(|x| x.get("required"))
                            .and_then(|x| x.as_object())
                        {
                            if let Some(v) = inp.get("lora_name") {
                                let lst = v
                                    .as_array()
                                    .and_then(|a| a.first())
                                    .and_then(|first| first.as_array())
                                    .cloned()
                                    .unwrap_or_default();
                                if let Some(ro) = result.as_object_mut() {
                                    ro.insert("lora".to_string(), json!(lst));
                                }
                            }
                        }
                        break;
                    }
                }
            }
        }
    }
    ok(result)
}

const MODEL_MAP: &[(&str, &str, &str)] = &[
    ("CheckpointLoaderSimple", "checkpoint", "ckpt_name"),
    ("UNETLoader", "unet", "unet_name"),
    ("UNETLoaderGGUF", "unet", "unet_name"),
    ("CLIPLoader", "clip", "clip_name"),
    ("CLIPLoaderGGUF", "clip", "clip_name"),
    ("VAELoader", "vae", "vae_name"),
    ("DualCLIPLoader", "dual_clip", "clip_name1"),
    ("DualCLIPLoaderGGUF", "dual_clip", "clip_name1"),
    ("LoraLoader", "lora", "lora_name"),
    ("LoraLoaderModelOnly", "lora", "lora_name"),
];

fn model_map_lookup(ct: &str) -> Option<(&'static str, &'static str)> {
    MODEL_MAP
        .iter()
        .find(|(c, _, _)| *c == ct)
        .map(|(_, k, key)| (*k, *key))
}

pub async fn api_comfyui_workflow_params(
    State(st): State<Arc<AppState>>,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let fname = q.get("file").cloned().unwrap_or_default();
    if fname.is_empty() {
        return err(400, "缺少参数");
    }
    let Some(raw) = load_workflow_raw(&st, &fname) else {
        return err(400, "工作流加载失败");
    };
    if !raw.is_object() {
        return ok(json!({}));
    }
    let cui = st.comfyui();
    let obj_info = http_get_json(&st, &format!("{}/api/object_info", cui), 5)
        .await
        .unwrap_or_else(|_| json!({}));

    let mut all_nodes: Map<String, Value> = Map::new();
    if raw.get("nodes").map(|x| x.is_array()).unwrap_or(false) {
        if let Some(list) = raw.get("nodes").and_then(|x| x.as_array()) {
            for n in list {
                let nid = n.get("id").map(val_key).unwrap_or_default();
                let ct = n
                    .get("type")
                    .and_then(|x| x.as_str())
                    .or_else(|| n.get("class_type").and_then(|x| x.as_str()))
                    .unwrap_or("")
                    .to_string();
                if nid.is_empty() || ct.is_empty() {
                    continue;
                }
                let mut inputs = Map::new();
                if let Some(inps) = n.get("inputs").and_then(|x| x.as_array()) {
                    for inp in inps {
                        if inp.is_object() {
                            let name = inp.get("name").and_then(|x| x.as_str()).unwrap_or("");
                            if !name.is_empty() {
                                let val = inp
                                    .get("widget")
                                    .and_then(|w| w.get("value"))
                                    .cloned()
                                    .or_else(|| inp.get("default").cloned())
                                    .unwrap_or_else(|| json!(""));
                                inputs.insert(name.to_string(), val);
                            }
                        } else if let Some(pair) = inp.as_array() {
                            if pair.len() >= 2 {
                                inputs.insert(val_key(&pair[0]), pair[1].clone());
                            }
                        }
                    }
                }
                let title = n
                    .get("title")
                    .and_then(|x| x.as_str())
                    .filter(|s| !s.is_empty())
                    .unwrap_or(&ct)
                    .to_string();
                all_nodes.insert(
                    nid,
                    json!({
                        "class_type": ct,
                        "title": title,
                        "inputs": Value::Object(inputs)
                    }),
                );
            }
        }
    } else if let Some(obj) = raw.as_object() {
        for (nid, node) in obj {
            if node.get("class_type").is_some() {
                let ct = node
                    .get("class_type")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string();
                all_nodes.insert(
                    nid.clone(),
                    json!({
                        "class_type": ct.clone(),
                        "title": ct,
                        "inputs": node.get("inputs").cloned().unwrap_or_else(|| json!({}))
                    }),
                );
            }
        }
    }

    let mut result_nodes: Map<String, Value> = Map::new();
    for (nid, nd) in &all_nodes {
        let ct = nd.get("class_type").and_then(|x| x.as_str()).unwrap_or("");
        if ct == "CLIPTextEncode" {
            continue;
        }
        let Some(inp) = nd.get("inputs").and_then(|x| x.as_object()) else {
            continue;
        };
        let empty = Map::new();
        let ndef = obj_info
            .get(ct)
            .and_then(|x| x.get("input"))
            .and_then(|x| x.get("required"))
            .and_then(|x| x.as_object())
            .unwrap_or(&empty);
        let mut widgets = Map::new();
        for (key, val) in inp {
            if val.is_array() {
                continue;
            }
            let mut wtype = "STRING".to_string();
            let mut wopts: Vec<Value> = Vec::new();
            let mut wmin: Option<f64> = None;
            let mut wmax: Option<f64> = None;
            let mut wstep: Option<f64> = None;
            if let Some(idef) = ndef.get(key).and_then(|x| x.as_array()) {
                if !idef.is_empty() {
                    if let Some(opts) = idef[0].as_array() {
                        wtype = "COMBO".to_string();
                        wopts = opts.iter().map(|x| json!(val_key(x))).collect();
                    } else if let Some(s) = idef[0].as_str() {
                        wtype = s.to_string();
                        if idef.len() > 1 {
                            if let Some(cfg) = idef[1].as_object() {
                                wmin = cfg.get("min").and_then(|x| x.as_f64());
                                wmax = cfg.get("max").and_then(|x| x.as_f64());
                                wstep = cfg.get("step").and_then(|x| x.as_f64());
                            }
                        }
                    }
                }
            }
            if let Some((_mk, mkey)) = model_map_lookup(ct) {
                if mkey == key {
                    if wtype == "STRING" {
                        wtype = "COMBO".to_string();
                    }
                    wopts = Vec::new();
                }
            }
            let mut entry = Map::new();
            entry.insert("value".into(), val.clone());
            entry.insert("type".into(), json!(wtype));
            entry.insert("opts".into(), json!(wopts));
            if let Some(v) = wmin {
                entry.insert("min".into(), json!(v));
            }
            if let Some(v) = wmax {
                entry.insert("max".into(), json!(v));
            }
            if let Some(v) = wstep {
                entry.insert("step".into(), json!(v));
            }
            widgets.insert(key.clone(), Value::Object(entry));
        }
        if !widgets.is_empty() {
            result_nodes.insert(
                nid.clone(),
                json!({
                    "class_type": ct,
                    "title": nd.get("title").cloned().unwrap_or_else(|| json!(ct)),
                    "widgets": Value::Object(widgets)
                }),
            );
        }
    }
    ok(json!({ "nodes": Value::Object(result_nodes) }))
}

// ==================== 生成 ====================

fn get_class_or_type(n: &Value) -> String {
    // 与原版一致：class_type 优先，其次 type
    n.get("class_type")
        .and_then(|x| x.as_str())
        .or_else(|| n.get("type").and_then(|x| x.as_str()))
        .unwrap_or("")
        .to_string()
}

pub async fn api_comfyui_generate(State(st): State<Arc<AppState>>, body: Bytes) -> Response {
    let data = parse_body(&body);
    let prompt_text = str_raw(&data, "prompt");
    let workflow_file = str_raw(&data, "workflow");
    let override_w = data.get("width").filter(|v| !v.is_null()).cloned();
    let override_h = data.get("height").filter(|v| !v.is_null()).cloned();
    let model_overrides = data.get("overrides").cloned().unwrap_or_else(|| json!({}));
    let mut wf_settings = data.get("wf_settings").cloned().unwrap_or_else(|| json!({}));
    let clip_mapping = data.get("clip_mapping").cloned().unwrap_or_else(|| json!({}));
    let neg_template = str_raw(&data, "neg_template");
    let load_image = data.get("load_image").cloned().unwrap_or(Value::Null);
    let rand_seed = data.get("rand_seed").and_then(|v| v.as_bool()).unwrap_or(true);

    if prompt_text.is_empty() || workflow_file.is_empty() {
        return err(400, "参数不完整");
    }
    let cui = st.comfyui();
    let node_defs = http_get_json(&st, &format!("{}/api/object_info", cui), 5)
        .await
        .unwrap_or_else(|_| json!({}));

    let Some(raw) = load_workflow_raw(&st, &workflow_file) else {
        log_warn!("生成失败：工作流文件不存在 {}", workflow_file);
        return err(404, &format!("工作流文件不存在: {}", workflow_file));
    };

    // ---------- 工作流转 API prompt 格式 ----------
    let mut prompt: Value;
    if raw.is_object() && raw.get("nodes").map(|x| x.is_array()).unwrap_or(false) {
        let mut link_map: HashMap<String, (String, Value)> = HashMap::new();
        if let Some(links) = raw.get("links").and_then(|x| x.as_array()) {
            for link in links {
                if let Some(l) = link.as_array() {
                    if l.len() >= 3 {
                        link_map.insert(val_key(&l[0]), (val_key(&l[1]), l[2].clone()));
                    }
                }
            }
        }
        let mut prompt_obj = Map::new();
        if let Some(nodes) = raw.get("nodes").and_then(|x| x.as_array()) {
            for n in nodes {
                let nid = n.get("id").map(val_key).unwrap_or_default();
                if nid.is_empty() {
                    continue;
                }
                let ctype = n.get("type").and_then(|x| x.as_str()).unwrap_or("").to_string();
                if matches!(
                    ctype.as_str(),
                    "Note" | "Reroute" | "NodeNote" | "Comment" | "StickyNote" | "group" | "PrimitiveNode"
                ) {
                    continue;
                }
                let mut inputs: Map<String, Value> = Map::new();
                if let Some(inps) = n.get("inputs").and_then(|x| x.as_array()) {
                    for inp in inps {
                        if inp.is_object() {
                            let name = inp.get("name").and_then(|x| x.as_str()).unwrap_or("");
                            if let Some(link_id) = inp.get("link") {
                                if !link_id.is_null() {
                                    if let Some((src_node, src_slot)) = link_map.get(&val_key(link_id)) {
                                        inputs.insert(
                                            name.to_string(),
                                            json!([src_node, src_slot.clone()]),
                                        );
                                    }
                                }
                            }
                        } else if let Some(pair) = inp.as_array() {
                            if pair.len() >= 2 {
                                let name = val_key(&pair[0]);
                                let val = &pair[1];
                                if let Some(vals) = val.as_array() {
                                    if vals.len() >= 2 {
                                        inputs.insert(
                                            name,
                                            json!([val_key(&vals[0]), vals[1].clone()]),
                                        );
                                    }
                                } else {
                                    // 旧版 UI 格式：[输入名, 连线id]，需查 links 表还原为 [源节点, 槽位]
                                    let linked = val
                                        .as_i64()
                                        .and_then(|n| link_map.get(&n.to_string()));
                                    if let Some((src_node, src_slot)) = linked {
                                        inputs.insert(
                                            name,
                                            json!([src_node.clone(), src_slot.clone()]),
                                        );
                                    } else if val.is_string()
                                        || val.is_number()
                                        || val.is_boolean()
                                    {
                                        inputs.insert(name, val.clone());
                                    }
                                }
                            }
                        }
                    }
                }
                let widgets: Vec<Value> = n
                    .get("widgets_values")
                    .and_then(|x| x.as_array())
                    .cloned()
                    .unwrap_or_default();
                let mut wi = 0usize;
                if let Some(inps) = n.get("inputs").and_then(|x| x.as_array()) {
                    for inp in inps {
                        if inp.is_object() && inp.get("widget").is_some() {
                            if wi < widgets.len() {
                                let inp_name = inp.get("name").and_then(|x| x.as_str()).unwrap_or("");
                                let link_none = inp.get("link").map(|v| v.is_null()).unwrap_or(true);
                                if link_none && !inp_name.is_empty() && !inputs.contains_key(inp_name) {
                                    inputs.insert(inp_name.to_string(), widgets[wi].clone());
                                }
                                wi += 1;
                            }
                        }
                    }
                }
                // 用 object_info 映射剩余 widget 值
                let empty_map = Map::new();
                let required = node_defs
                    .get(&ctype)
                    .and_then(|x| x.get("input"))
                    .and_then(|x| x.get("required"))
                    .and_then(|x| x.as_object())
                    .unwrap_or(&empty_map);
                const CONNECT_TYPES: &[&str] = &[
                    "MODEL",
                    "CLIP",
                    "VAE",
                    "CONDITIONING",
                    "LATENT",
                    "IMAGE",
                    "MASK",
                ];
                for (rname, rconf) in required {
                    if inputs.contains_key(rname) {
                        continue;
                    }
                    let input_type = match rconf.as_array() {
                        Some(arr) if !arr.is_empty() => {
                            if arr[0].is_array() {
                                "COMBO".to_string()
                            } else {
                                arr[0].as_str().unwrap_or("").to_string()
                            }
                        }
                        _ => String::new(),
                    };
                    if !CONNECT_TYPES.contains(&input_type.as_str()) && wi < widgets.len() {
                        inputs.insert(rname.clone(), widgets[wi].clone());
                        wi += 1;
                    }
                }
                if required.is_empty() {
                    let mut wi2 = 0usize;
                    if let Some(inps) = n.get("inputs").and_then(|x| x.as_array()) {
                        for inp in inps {
                            if inp.is_object() && inp.get("widget").is_some() {
                                if wi2 < widgets.len() {
                                    let inp_name =
                                        inp.get("name").and_then(|x| x.as_str()).unwrap_or("");
                                    let link_none =
                                        inp.get("link").map(|v| v.is_null()).unwrap_or(true);
                                    if link_none
                                        && !inp_name.is_empty()
                                        && !inputs.contains_key(inp_name)
                                    {
                                        inputs.insert(inp_name.to_string(), widgets[wi2].clone());
                                    }
                                    wi2 += 1;
                                }
                            }
                        }
                    }
                }
                prompt_obj.insert(
                    nid,
                    json!({ "class_type": ctype, "inputs": Value::Object(inputs) }),
                );
            }
        }
        prompt = Value::Object(prompt_obj);
    } else if raw.is_object()
        && raw.get("prompt").map(|x| x.is_object()).unwrap_or(false)
    {
        prompt = raw.get("prompt").cloned().unwrap_or(Value::Null);
    } else {
        prompt = raw.clone();
    }

    if prompt.is_null() || (prompt.is_object() && prompt.as_object().map(|o| o.is_empty()).unwrap_or(false)) {
        return err(400, "无法识别工作流格式");
    }
    let Some(_) = prompt.as_object() else {
        return err(400, "无法识别工作流格式");
    };

    // ---------- 拆分正/负面提示词 ----------
    let (pos_part, neg_part) = if let Some(idx) = prompt_text.find("\n--neg ") {
        (
            prompt_text[..idx].to_string(),
            prompt_text[idx + 7..].to_string(),
        )
    } else if let Some(idx) = prompt_text.find("--neg ") {
        (
            prompt_text[..idx].to_string(),
            prompt_text[idx + 6..].to_string(),
        )
    } else {
        (prompt_text.clone(), String::new())
    };

    let full_neg = {
        let base = if !neg_part.is_empty() {
            neg_part.clone()
        } else {
            "worst quality, low quality, blurry".to_string()
        };
        if !neg_template.is_empty() {
            if !base.is_empty() {
                format!("{}, {}", base, neg_template)
            } else {
                neg_template.clone()
            }
        } else {
            base
        }
    };

    // 处理 CLIPTextEncode 节点（清理 _meta / title，收集 id）
    let mut clip_ids: Vec<String> = Vec::new();
    {
        let prompt_obj = prompt.as_object_mut().unwrap();
        for (nid, node) in prompt_obj.iter_mut() {
            let Some(nobj) = node.as_object_mut() else {
                continue;
            };
            // 与原版一致：无论 _meta.title 是否存在，都移除节点顶层 _meta / title 字段
            nobj.remove("_meta");
            nobj.remove("title");
            let ct = nobj
                .get("class_type")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            if ct == "CLIPTextEncode" && nobj.contains_key("inputs") {
                clip_ids.push(nid.clone());
            }
        }
    }

    // 注入正/负面文本
    let pos_target = clip_mapping
        .get("pos")
        .filter(|v| truthy(v))
        .map(val_key);
    let neg_target = clip_mapping
        .get("neg")
        .filter(|v| truthy(v))
        .map(val_key);
    {
        let prompt_obj = prompt.as_object_mut().unwrap();
        if let (Some(pos_t), Some(neg_t)) = (pos_target.as_ref(), neg_target.as_ref()) {
            for nid in &clip_ids {
                if let Some(node) = prompt_obj.get_mut(nid) {
                    if nid == pos_t {
                        if let Some(inp) = node.get_mut("inputs").and_then(|x| x.as_object_mut()) {
                            inp.insert("text".into(), json!(pos_part));
                            log_info!("注入正向提示词到节点 {} (用户指定)", nid);
                        }
                    } else if nid == neg_t {
                        if let Some(inp) = node.get_mut("inputs").and_then(|x| x.as_object_mut()) {
                            inp.insert("text".into(), json!(full_neg));
                            log_info!("注入负面提示词到节点 {} (用户指定)", nid);
                        }
                    }
                }
            }
        } else if clip_ids.len() >= 2 {
            for (idx, nid) in clip_ids.iter().enumerate() {
                if let Some(node) = prompt_obj.get_mut(nid) {
                    if idx == 0 {
                        if let Some(inp) = node.get_mut("inputs").and_then(|x| x.as_object_mut()) {
                            inp.insert("text".into(), json!(pos_part));
                            log_info!("注入正向提示词到节点 {} (第1个CLIP)", nid);
                        }
                    } else if idx == clip_ids.len() - 1 {
                        if let Some(inp) = node.get_mut("inputs").and_then(|x| x.as_object_mut()) {
                            inp.insert("text".into(), json!(full_neg));
                            log_info!(
                                "注入负面提示词到节点 {} (最后1个CLIP){}",
                                nid,
                                if neg_part.is_empty() { " (默认负面)" } else { "" }
                            );
                        }
                    }
                }
            }
        } else if clip_ids.len() == 1 {
            let nid = &clip_ids[0];
            if let Some(node) = prompt_obj.get_mut(nid) {
                if let Some(inp) = node.get_mut("inputs").and_then(|x| x.as_object_mut()) {
                    inp.insert("text".into(), json!(pos_part));
                    log_info!("注入正向提示词到节点 {} (唯一CLIP)", nid);
                }
            }
        }
    }

    // 第二轮：其它节点参数覆盖
    let load_imgs: Vec<Value> = match &load_image {
        Value::Array(a) => a.clone(),
        Value::Object(_) => vec![load_image.clone()],
        _ => Vec::new(),
    };
    let wf_is_settings = wf_settings.as_object().map(|m| !m.is_empty()).unwrap_or(false);
    {
        let prompt_obj = prompt.as_object_mut().unwrap();
        for (node_id, node) in prompt_obj.iter_mut() {
            let Some(nobj) = node.as_object_mut() else {
                continue;
            };
            let ct = nobj
                .get("class_type")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            if ct == "CLIPTextEncode" {
                continue;
            }
            // 宽高覆盖
            if override_w.is_some() && override_h.is_some() {
                let mut popped = false;
                if let Some(inp) = nobj.get_mut("inputs").and_then(|x| x.as_object_mut()) {
                    if inp.contains_key("width") && inp.contains_key("height") {
                        inp.insert("width".into(), override_w.clone().unwrap());
                        inp.insert("height".into(), override_h.clone().unwrap());
                        popped = true;
                    }
                }
                if popped {
                    if let Some(wfs) = wf_settings.as_object_mut() {
                        wfs.remove("width");
                        wfs.remove("height");
                    }
                    log_info!(
                        "覆盖宽高: {}x{} (节点 {})",
                        override_w.as_ref().map(|v| v.to_string()).unwrap_or_default(),
                        override_h.as_ref().map(|v| v.to_string()).unwrap_or_default(),
                        node_id
                    );
                }
            }
            // 模型/LoRA 覆盖
            if let Some(ov) = model_overrides.get(&ct).and_then(|x| x.as_object()) {
                if let Some(inp) = nobj.get_mut("inputs").and_then(|x| x.as_object_mut()) {
                    for (k, v) in ov {
                        if inp.contains_key(k) {
                            inp.insert(k.clone(), v.clone());
                        }
                    }
                }
            }
            // 注入加载图片
            for li in &load_imgs {
                let node_id_val = li.get("node_id");
                let filename = li.get("filename").and_then(|x| x.as_str()).unwrap_or("");
                if let Some(lid) = node_id_val {
                    if truthy(lid) && !filename.is_empty() && val_key(lid) == *node_id {
                        if ct == "LoadImage" || ct == "Load Image" {
                            if let Some(inp) =
                                nobj.get_mut("inputs").and_then(|x| x.as_object_mut())
                            {
                                inp.insert("image".into(), json!(filename));
                            }
                        }
                    }
                }
            }
            // 工作流参数设置
            if wf_is_settings {
                if let Some(per_node) = wf_settings.get(node_id).and_then(|x| x.as_object()).cloned()
                {
                    if let Some(inp) = nobj.get_mut("inputs").and_then(|x| x.as_object_mut()) {
                        for (k, v) in per_node {
                            if inp.contains_key(&k) {
                                inp.insert(k, v);
                            }
                        }
                    }
                } else if let Some(wfs) = wf_settings.as_object() {
                    if let Some(inp) = nobj.get_mut("inputs").and_then(|x| x.as_object_mut()) {
                        if ct == "CheckpointLoaderSimple" && wfs.contains_key("ckpt_name") {
                            inp.insert("ckpt_name".into(), wfs.get("ckpt_name").cloned().unwrap_or(Value::Null));
                        }
                        if ct == "EmptyLatentImage" || ct == "EmptySD3LatentImage" {
                            for key in ["width", "height"] {
                                if let Some(v) = wfs.get(key) {
                                    if inp.contains_key(key) {
                                        inp.insert(key.into(), v.clone());
                                    }
                                }
                            }
                        }
                        if matches!(
                            ct.as_str(),
                            "KSampler" | "KSamplerAdvanced" | "SamplerCustom" | "BasicScheduler"
                        ) {
                            for key in ["steps", "cfg", "sampler_name", "scheduler", "denoise"] {
                                if let Some(v) = wfs.get(key) {
                                    if inp.contains_key(key) {
                                        inp.insert(key.into(), v.clone());
                                    }
                                }
                            }
                        }
                    }
                }
            }
            // 随机种子
            if rand_seed {
                if let Some(inp) = nobj.get_mut("inputs").and_then(|x| x.as_object_mut()) {
                    if let Some(seed) = inp.get("seed") {
                        if !seed.is_null() {
                            let new_seed = random_i64();
                            inp.insert("seed".into(), json!(new_seed));
                            log_info!("随机化种子 节点 {} = {}", node_id, new_seed);
                        }
                    }
                }
            }
        }
    }

    // ---------- 发送到 ComfyUI ----------
    let client_id = data
        .get("client_id")
        .and_then(|x| x.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(pseudo_uuid);
    let payload = json!({ "prompt": prompt, "client_id": client_id });
    match http_post_json(&st, &format!("{}/prompt", cui), &payload, 60).await {
        Ok(result) => {
            let prompt_id = result
                .get("prompt_id")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            log_info!(
                "生成已提交 workflow={} prompt_id={} width={} height={}",
                workflow_file,
                if prompt_id.is_empty() { "(空)" } else { prompt_id.as_str() },
                override_w.as_ref().map(|v| v.to_string()).unwrap_or_else(|| "-".into()),
                override_h.as_ref().map(|v| v.to_string()).unwrap_or_else(|| "-".into())
            );
            ok(json!({
                "ok": true,
                "prompt_id": prompt_id,
                "client_id": client_id,
                "comfyui_url": cui
            }))
        }
        Err(e) => {
            let msg: String = e.chars().take(200).collect();
            log_error!("生成提交失败 workflow={}: {}", workflow_file, msg);
            status_json(500, json!({ "error": msg }))
        }
    }
}

pub async fn api_comfyui_result(
    State(st): State<Arc<AppState>>,
    AxPath(prompt_id): AxPath<String>,
) -> Response {
    let cui = st.comfyui();
    match http_get_json(&st, &format!("{}/api/history/{}", cui, quote(&prompt_id)), 10).await {
        Err(e) => {
            log_warn!("查询生成结果失败 prompt_id={}: {}", prompt_id, e);
            ok(json!({ "status": "error", "error": e }))
        }
        Ok(history) => {
            let entry = history.get(&prompt_id).cloned();
            let Some(entry) = entry else {
                return ok(json!({ "status": "pending" }));
            };
            let mut images: Vec<Value> = Vec::new();
            if let Some(outputs) = entry.get("outputs").and_then(|x| x.as_object()) {
                for (_node_id, node_output) in outputs {
                    let Some(no) = node_output.as_object() else {
                        continue;
                    };
                    for (_key, value) in no {
                        if let Some(items) = value.as_array() {
                            for item in items {
                                if let Some(fn_val) = item.get("filename") {
                                    let filename = fn_val.as_str().unwrap_or("");
                                    let subfolder = item
                                        .get("subfolder")
                                        .and_then(|x| x.as_str())
                                        .unwrap_or("");
                                    let tp = item
                                        .get("type")
                                        .and_then(|x| x.as_str())
                                        .filter(|s| !s.is_empty())
                                        .unwrap_or("output");
                                    images.push(json!({
                                        "filename": filename,
                                        "subfolder": subfolder,
                                        "type": tp,
                                        "url": format!(
                                            "/api/comfyui/proxy-image?filename={}&subfolder={}&type={}",
                                            quote(filename),
                                            quote(subfolder),
                                            quote(tp)
                                        )
                                    }));
                                }
                            }
                        }
                    }
                }
            }
            let prompt_val = entry.get("prompt").cloned().unwrap_or_else(|| json!({}));
            ok(json!({ "status": "completed", "images": images, "prompt": prompt_val }))
        }
    }
}

pub async fn api_comfyui_proxy_image(
    State(st): State<Arc<AppState>>,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let fnv = q.get("filename").cloned().unwrap_or_default();
    let sf = q.get("subfolder").cloned().unwrap_or_default();
    let tp = q
        .get("type")
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "output".to_string());
    let cui = st.comfyui();
    let url = format!(
        "{}/api/view?filename={}&subfolder={}&type={}",
        cui,
        quote(&fnv),
        quote(&sf),
        quote(&tp)
    );
    match st.http.get(&url).timeout(Duration::from_secs(30)).send().await {
        Ok(resp) if resp.status().is_success() => {
            let ct = resp
                .headers()
                .get(CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("image/png")
                .to_string();
            match resp.bytes().await {
                Ok(bytes) => Response::builder()
                    .header(CONTENT_TYPE, ct)
                    .body(Body::from(bytes))
                    .unwrap_or_else(|_| status_json(500, json!({"error": "build response failed"}))),
                Err(e) => status_json(502, json!({ "error": e.to_string() })),
            }
        }
        Ok(r) => status_json(502, json!({ "error": format!("HTTP {}", r.status().as_u16()) })),
        Err(e) => status_json(502, json!({ "error": e.to_string() })),
    }
}

pub async fn api_comfyui_image_meta(
    State(st): State<Arc<AppState>>,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let fnv = q.get("filename").cloned().unwrap_or_default();
    let sf = q.get("subfolder").cloned().unwrap_or_default();
    let tp = q
        .get("type")
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "output".to_string());
    let cui = st.comfyui();
    let url = format!(
        "{}/api/view?filename={}&subfolder={}&type={}",
        cui,
        quote(&fnv),
        quote(&sf),
        quote(&tp)
    );
    match st.http.get(&url).timeout(Duration::from_secs(15)).send().await {
        Err(e) => status_json(502, json!({ "error": e.to_string() })),
        Ok(resp) if !resp.status().is_success() => {
            status_json(502, json!({ "error": format!("HTTP {}", resp.status().as_u16()) }))
        }
        Ok(resp) => match resp.bytes().await {
            Err(e) => status_json(502, json!({ "error": e.to_string() })),
            Ok(data) => {
                let meta = png_text_meta(&data);
                ok(json!({ "ok": true, "meta": meta }))
            }
        },
    }
}

/// 从 PNG 中读取 tEXt chunk，返回 parameters / prompt / workflow 内容
fn png_text_meta(data: &[u8]) -> String {
    if data.len() < 8 || &data[..8] != b"\x89PNG\r\n\x1a\n" {
        return String::new();
    }
    let mut pos = 8usize;
    while pos + 8 <= data.len() {
        let len = u32::from_be_bytes([
            data[pos],
            data[pos + 1],
            data[pos + 2],
            data[pos + 3],
        ]) as usize;
        pos += 4;
        if pos + 4 > data.len() {
            break;
        }
        let ctype = String::from_utf8_lossy(&data[pos..pos + 4]).to_string();
        pos += 4;
        if ctype == "tEXt" {
            if pos + len <= data.len() {
                let raw = &data[pos..pos + len];
                if let Some(null_idx) = raw.iter().position(|b| *b == 0) {
                    if null_idx > 0 {
                        let key = String::from_utf8_lossy(&raw[..null_idx]).to_string();
                        let val = String::from_utf8_lossy(&raw[null_idx + 1..]).to_string();
                        if matches!(key.as_str(), "parameters" | "prompt" | "workflow") {
                            return val;
                        }
                    }
                }
            }
        }
        pos += len + 4;
    }
    String::new()
}

pub async fn api_comfyui_loadimage_nodes(
    State(st): State<Arc<AppState>>,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let fname = q.get("file").cloned().unwrap_or_default();
    if fname.is_empty() {
        return ok(json!({ "nodes": [] }));
    }
    let Some(raw) = load_workflow_raw(&st, &fname) else {
        return ok(json!({ "nodes": [] }));
    };
    let mut nodes: Vec<Value> = Vec::new();
    let items = raw.get("nodes").cloned().unwrap_or(Value::Null);
    let has_items = items.as_array().map(|a| !a.is_empty()).unwrap_or(false);
    if !has_items && raw.is_object() {
        if let Some(obj) = raw.as_object() {
            for (nid, n) in obj {
                let ct = get_class_or_type(n);
                if ct == "LoadImage" || ct == "Load Image" {
                    let title = n
                        .get("_meta")
                        .and_then(|m| m.get("title"))
                        .and_then(|x| x.as_str())
                        .unwrap_or("")
                        .to_string();
                    nodes.push(json!({ "id": nid, "title": title, "type": ct }));
                }
            }
        }
    } else if let Some(arr) = items.as_array() {
        for n in arr {
            // Python: n.get("class_type", n.get("type", ""))
            let ct_val = if n.get("class_type").is_some() {
                n.get("class_type").and_then(|x| x.as_str()).unwrap_or("").to_string()
            } else {
                n.get("type").and_then(|x| x.as_str()).unwrap_or("").to_string()
            };
            if ct_val == "LoadImage" || ct_val == "Load Image" {
                let title = n
                    .get("title")
                    .and_then(|x| x.as_str())
                    .filter(|s| !s.is_empty())
                    .or_else(|| {
                        n.get("_meta")
                            .and_then(|m| m.get("title"))
                            .and_then(|x| x.as_str())
                            .filter(|s| !s.is_empty())
                    })
                    .unwrap_or("")
                    .to_string();
                nodes.push(json!({
                    "id": n.get("id").cloned().unwrap_or(Value::Null),
                    "title": title,
                    "type": ct_val
                }));
            }
        }
    }
    ok(json!({ "nodes": nodes }))
}

pub async fn api_comfyui_upload_image(
    State(st): State<Arc<AppState>>,
    mut multipart: Multipart,
) -> Response {
    let mut file_name = String::new();
    let mut bytes: Vec<u8> = Vec::new();
    let mut found = false;
    while let Ok(Some(field)) = multipart.next_field().await {
        if field.name() == Some("file") {
            found = true;
            file_name = field.file_name().unwrap_or("").to_string();
            match field.bytes().await {
                Ok(b) => bytes = b.to_vec(),
                Err(e) => return err(400, &format!("读取文件失败: {}", e)),
            }
            break;
        }
    }
    if !found {
        return err(400, "未选择文件");
    }
    if file_name.is_empty() {
        return err(400, "文件名为空");
    }
    let upload_size = bytes.len();
    let part = match reqwest::multipart::Part::bytes(bytes)
        .file_name(file_name.clone())
        .mime_str("image/png")
    {
        Ok(p) => p,
        Err(e) => return status_json(502, json!({"error": e.to_string()})),
    };
    let form = reqwest::multipart::Form::new().part("image", part);
    let cui = st.comfyui();
    match st
        .http
        .post(format!("{}/api/upload/image", cui))
        .timeout(Duration::from_secs(30))
        .multipart(form)
        .send()
        .await
    {
        Ok(resp) if resp.status().is_success() => {
            let result = resp.json::<Value>().await.unwrap_or(Value::Null);
            log_info!("已上传图片到 ComfyUI: {} ({} bytes)", file_name, upload_size);
            ok(json!({ "ok": true, "filename": file_name, "comfyui_result": result }))
        }
        Ok(resp) => {
            let msg = format!("HTTP {}", resp.status().as_u16());
            log_error!("上传图片失败 {}: {}", file_name, msg);
            status_json(502, json!({ "error": msg }))
        }
        Err(e) => {
            let msg = e.to_string();
            log_error!("上传图片失败 {}: {}", file_name, msg.chars().take(200).collect::<String>());
            status_json(502, json!({ "error": msg }))
        }
    }
}

// 保留：供 update 模块生成时间后缀使用
#[allow(dead_code)]
fn _now_suffix() -> String {
    format!("{:x}", (unix_time_f64() * 1000.0) as u64)
}
