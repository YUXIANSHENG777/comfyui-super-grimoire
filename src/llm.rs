//! LLM 配置 / 预设 / 润色 / 卸载模型

use std::sync::Arc;
use std::time::Duration;

use axum::body::Bytes;
use axum::extract::State;
use axum::response::Response;
use serde_json::{json, Value};

use crate::resp::{err, ok, status_json};
use crate::state::AppState;
use crate::util::{parse_body, parse_body_strict, read_json_or, str_field, write_json};

pub async fn api_llm_config_get(State(st): State<Arc<AppState>>) -> Response {
    ok(read_json_or(&st.user_dir.join("llm_config.json"), json!({})))
}

pub async fn api_llm_config_save(State(st): State<Arc<AppState>>, body: Bytes) -> Response {
    let Some(data) = parse_body_strict(&body) else {
        return err(400, "无效的 JSON");
    };
    let _ = write_json(&st.user_dir.join("llm_config.json"), &data);
    log_info!("LLM 配置已保存");
    ok(json!({ "ok": true }))
}

pub async fn api_llm_presets_get(State(st): State<Arc<AppState>>) -> Response {
    ok(read_json_or(&st.user_dir.join("llm_presets.json"), json!([])))
}

pub async fn api_llm_presets_save(State(st): State<Arc<AppState>>, body: Bytes) -> Response {
    let Some(data) = parse_body_strict(&body) else {
        return err(400, "无效的 JSON");
    };
    let _ = write_json(&st.user_dir.join("llm_presets.json"), &data);
    log_info!("润色预设已保存");
    ok(json!({ "ok": true }))
}

pub async fn api_llm_unload_model(State(st): State<Arc<AppState>>, body: Bytes) -> Response {
    let d = parse_body(&body);
    let instance_id = str_field(&d, "instance_id");
    let base_url = str_field(&d, "base_url")
        .trim_end_matches('/')
        .to_string();
    if instance_id.is_empty() || base_url.is_empty() {
        return status_json(400, json!({ "ok": false, "error": "参数不足" }));
    }
    let url = format!("{}/api/v1/models/unload", base_url);
    let payload = json!({ "instance_id": instance_id });
    match st
        .http
        .post(&url)
        .timeout(Duration::from_secs(10))
        .json(&payload)
        .send()
        .await
    {
        Ok(resp) if resp.status().is_success() => {
            let result: Value = resp.json().await.unwrap_or(Value::Null);
            let iid = result
                .get("instance_id")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            ok(json!({ "ok": true, "instance_id": iid }))
        }
        Ok(resp) => ok(json!({
            "ok": false,
            "error": format!("HTTP {}", resp.status().as_u16())
        })),
        Err(e) => ok(json!({
            "ok": false,
            "error": e.to_string().chars().take(100).collect::<String>()
        })),
    }
}

pub async fn api_llm_translate(State(st): State<Arc<AppState>>, body: Bytes) -> Response {
    let data = parse_body(&body);
    let prompt = str_field(&data, "prompt");
    let api_url = str_field(&data, "url");
    let model = str_field(&data, "model");
    let api_key = str_field(&data, "key");
    if prompt.is_empty() {
        return err(400, "提示词为空");
    }
    if api_url.is_empty() {
        return err(400, "请配置API地址");
    }
    if model.is_empty() {
        return err(400, "请填写模型名");
    }
    let url = format!("{}/chat/completions", api_url.trim_end_matches('/'));
    let mut sysprompt = str_field(&data, "sysprompt");
    if sysprompt.is_empty() {
        sysprompt = "你是一个AI绘画提示词转换器，将标签式提示词转换成自然语言描述。".to_string();
    }
    let image_b64 = str_field(&data, "image");
    log_info!(
        "LLM 润色请求: model={} 多模态={}",
        model,
        !image_b64.is_empty()
    );
    let user_content: Value = if !image_b64.is_empty() {
        let text = if prompt != "[图片]" {
            prompt.clone()
        } else {
            "请根据系统指令分析这张图片并输出结果。".to_string()
        };
        json!([
            { "type": "text", "text": text },
            {
                "type": "image_url",
                "image_url": { "url": format!("data:image/jpeg;base64,{}", image_b64) }
            }
        ])
    } else {
        json!(prompt)
    };
    let payload = json!({
        "model": model,
        "messages": [
            { "role": "system", "content": sysprompt },
            { "role": "user", "content": user_content }
        ],
        "temperature": 0.7,
        "max_tokens": 4096,
        "reasoning": { "enabled": false }
    });
    let mut req = st
        .http
        .post(&url)
        .timeout(Duration::from_secs(120))
        .json(&payload);
    if !api_key.is_empty() {
        req = req.header("Authorization", format!("Bearer {}", api_key));
    }
    match req.send().await {
        Err(e) => {
            let msg: String = e.to_string().chars().take(200).collect();
            log_error!("LLM 请求失败: {}", msg);
            status_json(500, json!({ "error": msg }))
        }
        Ok(resp) => {
            let status = resp.status();
            if !status.is_success() {
                let body = resp.text().await.unwrap_or_default();
                let snippet: String = body.chars().take(200).collect();
                log_error!("LLM API 错误({}): {}", status.as_u16(), snippet);
                return status_json(
                    500,
                    json!({ "error": format!("API错误({}): {}", status.as_u16(), snippet) }),
                );
            }
            let result: Value = match resp.json().await {
                Ok(v) => v,
                Err(e) => {
                    return status_json(
                        500,
                        json!({ "error": format!("响应解析失败: {}", e) }),
                    )
                }
            };
            let msg = result
                .get("choices")
                .and_then(|c| c.get(0))
                .and_then(|c| c.get("message"))
                .cloned()
                .unwrap_or(Value::Null);
            let mut text = msg
                .get("content")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            if text.is_empty() {
                if let Some(rc) = msg.get("reasoning_content").and_then(|x| x.as_str()) {
                    let mut answer: Vec<String> = Vec::new();
                    let blocks: Vec<&str> = rc.split("\n\n").collect();
                    for block in blocks.iter().rev() {
                        let b = block.trim();
                        if b.is_empty() {
                            continue;
                        }
                        let mut skip = false;
                        for kw in [
                            "Thinking Process",
                            "Analyze",
                            "**",
                            "1.",
                            "2.",
                            "3.",
                            "4.",
                            "5.",
                            "6.",
                            "7.",
                            "8.",
                            "Wait",
                            "Check",
                            "Let'",
                            "Okay",
                            "Count",
                            "Total",
                        ] {
                            if b.starts_with(kw) {
                                skip = true;
                                break;
                            }
                        }
                        if skip {
                            continue;
                        }
                        answer.insert(0, b.to_string());
                        if answer.join("\n\n").chars().count() > 500 {
                            break;
                        }
                    }
                    text = answer.join("\n\n").trim().to_string();
                }
            }
            if text.is_empty() {
                log_warn!("LLM 返回空内容，请换用非推理模型");
                return status_json(500, json!({ "error": "模型返回空内容，请换用非推理模型" }));
            }
            log_info!("LLM 润色完成: 输出 {} 字", text.chars().count());
            ok(json!({ "ok": true, "text": text }))
        }
    }
}
