//! MCP 工具定义与执行：通过内部 HTTP 复用现有 `/api/*` 实现，保证行为与 REST 接口一致

use std::time::{Duration, Instant};

use serde_json::{json, Value};

use crate::state::AppState;
use crate::util::quote;

pub enum CallError {
    UnknownTool,
    InvalidParams(String),
    Tool(String),
}

impl From<String> for CallError {
    fn from(s: String) -> Self {
        CallError::Tool(s)
    }
}

// ==================== 小工具 ====================

fn p_str(d: &str) -> Value {
    json!({ "type": "string", "description": d })
}
fn p_int(d: &str) -> Value {
    json!({ "type": "integer", "description": d })
}
fn p_bool(d: &str) -> Value {
    json!({ "type": "boolean", "description": d })
}
fn p_arr(d: &str) -> Value {
    json!({ "type": "array", "description": d })
}
fn p_obj(d: &str) -> Value {
    json!({ "type": "object", "description": d })
}
fn p_mode() -> Value {
    json!({
        "type": "string",
        "enum": ["phrase", "single"],
        "description": "标签库模式：phrase=短语标签库（默认），single=单一标签库"
    })
}
fn p_paths() -> Value {
    json!({ "type": "array", "items": { "type": "string" }, "description": "本地目录路径列表" })
}

fn tool(name: &str, desc: &str, props: Value, required: &[&str]) -> Value {
    let mut schema = json!({ "type": "object", "properties": props });
    if !required.is_empty() {
        schema["required"] = json!(required);
    }
    json!({ "name": name, "description": desc, "inputSchema": schema })
}

fn get_str(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(|v| v.as_str()).map(|s| s.to_string())
}

fn require_str(args: &Value, key: &str) -> Result<String, CallError> {
    match get_str(args, key) {
        Some(s) if !s.trim().is_empty() => Ok(s),
        _ => Err(CallError::InvalidParams(format!("缺少必填参数: {}", key))),
    }
}

fn require_array(args: &Value, key: &str) -> Result<Vec<Value>, CallError> {
    match args.get(key).and_then(|v| v.as_array()) {
        Some(a) => Ok(a.clone()),
        None => Err(CallError::InvalidParams(format!("缺少必填数组参数: {}", key))),
    }
}

fn require_obj(args: &Value, key: &str) -> Result<Value, CallError> {
    match args.get(key) {
        Some(v) if v.is_object() => Ok(v.clone()),
        _ => Err(CallError::InvalidParams(format!(
            "缺少必填对象参数: {}",
            key
        ))),
    }
}

fn mode_of(args: &Value) -> &'static str {
    if get_str(args, "mode").as_deref() == Some("single") {
        "single"
    } else {
        "phrase"
    }
}

fn self_base() -> String {
    format!("http://127.0.0.1:{}", crate::state::server_port())
}

async fn self_api(
    st: &AppState,
    method: reqwest::Method,
    path: &str,
    body: Option<Value>,
) -> Result<(u16, Value), String> {
    let url = format!("{}{}", self_base(), path);
    let mut rb = st
        .http
        .request(method, &url)
        .timeout(Duration::from_secs(130));
    if let Some(b) = body {
        rb = rb.json(&b);
    }
    let resp = rb
        .send()
        .await
        .map_err(|e| format!("内部 API 请求失败: {}", e))?;
    let status = resp.status().as_u16();
    let text = resp.text().await.map_err(|e| e.to_string())?;
    let data = serde_json::from_str(&text).unwrap_or(Value::String(text));
    Ok((status, data))
}

fn tool_error(msg: impl Into<String>) -> Value {
    json!({ "content": [{ "type": "text", "text": msg.into() }], "isError": true })
}

fn raw_result(data: Value, is_err: bool) -> Value {
    let text = serde_json::to_string_pretty(&data).unwrap_or_default();
    let mut out = json!({
        "content": [{ "type": "text", "text": text }],
        "isError": is_err
    });
    if !is_err && data.is_object() {
        out["structuredContent"] = data;
    }
    out
}

fn api_tool_result(status: u16, data: Value) -> Value {
    let is_err = status >= 400 || data.get("ok").and_then(|v| v.as_bool()) == Some(false);
    raw_result(data, is_err)
}

async fn request_tool(
    st: &AppState,
    method: reqwest::Method,
    path: &str,
    body: Option<Value>,
) -> Value {
    match self_api(st, method, path, body).await {
        Ok((status, data)) => api_tool_result(status, data),
        Err(e) => tool_error(e),
    }
}

// ==================== 工具定义 ====================

pub fn tool_defs() -> Vec<Value> {
    vec![
        // ---- 服务 / 诊断 ----
        tool(
            "get_diagnostics",
            "获取服务诊断信息：版本、启动时间、运行时长、PID/端口、数据路径、存储统计、标签缓存状态、ComfyUI 在线状态与延迟、健康检查。",
            json!({}),
            &[],
        ),
        tool(
            "get_changelog",
            "获取 CHANGELOG.md 最新 3 个版本的更新日志内容。",
            json!({}),
            &[],
        ),
        // ---- 标签库查询 ----
        tool(
            "list_tag_categories",
            "列出标签库的分类与子类结构（含每个子类的标签数量和分类的 randomMode/type/poolGroup），返回精简摘要而非全部标签，适合先了解标签库结构。",
            json!({ "mode": p_mode() }),
            &[],
        ),
        tool(
            "get_tags",
            "分页获取标签列表，可按大类/子类过滤。返回每个标签的 en/zh 及所属 category/subcategory；不传过滤条件会按分类顺序返回并分页。",
            json!({
                "mode": p_mode(),
                "category": p_str("大类名称（可选，精确匹配）"),
                "subcategory": p_str("子类名称（可选，精确匹配）"),
                "offset": p_int("偏移量，默认 0"),
                "limit": p_int("返回数量，默认 200，范围 1~2000")
            }),
            &[],
        ),
        tool(
            "search_tags",
            "按关键词搜索标签库（对英文 en 与中文 zh 做不区分大小写的包含匹配），返回 [{category, subcategory, tags:[...]}]。",
            json!({
                "query": p_str("搜索关键词（中英文均可，必填）"),
                "mode": p_mode()
            }),
            &["query"],
        ),
        tool(
            "get_custom_tags",
            "读取 user_data/custom_tags.json 中的全部自定义标签数据。",
            json!({}),
            &[],
        ),
        // ---- 自定义标签管理（可直接增删改）----
        tool(
            "create_tag",
            "创建自定义标签（写入 custom_tags.json）。分类或子类不存在时会自动创建；若分类名是内置大类，会合并到该分类下。创建前建议先用 search_tags/get_tags 查重。",
            json!({
                "category": p_str("大类名称（必填）"),
                "subcategory": p_str("子类名称（必填）"),
                "en": p_str("英文标签内容（必填，唯一标识）"),
                "zh": p_str("中文翻译（可选）")
            }),
            &["category", "subcategory", "en"],
        ),
        tool(
            "edit_tag",
            "编辑自定义标签的英文/中文内容（保存后标签缓存自动刷新）。",
            json!({
                "category": p_str("大类名称"),
                "subcategory": p_str("子类名称"),
                "old_en": p_str("原英文标签"),
                "new_en": p_str("新英文标签"),
                "new_zh": p_str("新中文翻译（可选）")
            }),
            &["category", "subcategory", "old_en", "new_en"],
        ),
        tool(
            "delete_tag",
            "删除自定义标签（同时从内置 tags.json 中移除同名标签，并清理空子类/空分类；不可恢复）。",
            json!({
                "category": p_str("大类名称"),
                "subcategory": p_str("子类名称"),
                "en": p_str("要删除的英文标签")
            }),
            &["category", "subcategory", "en"],
        ),
        tool(
            "create_category",
            "新建自定义大类（写入 custom_tags.json）。",
            json!({ "name": p_str("大类名称（必填）") }),
            &["name"],
        ),
        tool(
            "delete_category",
            "删除大类（同时从 custom_tags.json 与内置 tags.json 中移除该分类；不可恢复）。",
            json!({ "name": p_str("大类名称（必填）") }),
            &["name"],
        ),
        tool(
            "create_subcategory",
            "在指定大类下新建子类；大类在 custom_tags.json 中不存在时会从内置 tags.json 回退查找并自动创建骨架。",
            json!({
                "category": p_str("大类名称（必填）"),
                "subcategory": p_str("子类名称（必填）")
            }),
            &["category", "subcategory"],
        ),
        tool(
            "delete_subcategory",
            "删除指定大类下的子类（同时更新 custom_tags.json 与 tags.json；不可恢复）。",
            json!({
                "category": p_str("大类名称（必填）"),
                "subcategory": p_str("子类名称（必填）")
            }),
            &["category", "subcategory"],
        ),
        tool(
            "save_custom_tags",
            "整表覆盖 user_data/custom_tags.json（会替换全部自定义标签，谨慎使用；日常增删改请用 create_tag/edit_tag/delete_tag 等）。",
            json!({
                "categories": {
                    "type": "array",
                    "items": { "type": "object" },
                    "description": "完整分类数组，格式参考 get_custom_tags 的返回"
                }
            }),
            &["categories"],
        ),
        tool(
            "set_conflict_rules",
            "保存随机互斥规则：修改 tags.json/tags_single.json 中分类的 randomMode 和子类的 type/poolGroup；值为 false/null 表示删除该字段。",
            json!({
                "mode": p_mode(),
                "rules": {
                    "type": "object",
                    "description": "规则对象：{大类名: {randomMode: 值, subs: {子类名: {type: 值, poolGroup: 值}}}}"
                }
            }),
            &["rules"],
        ),
        // ---- 预设 ----
        tool(
            "list_presets",
            "列出全部预设：内置预设 builtin 与用户预设 user（用户预设带 _filename）。",
            json!({}),
            &[],
        ),
        tool(
            "get_preset",
            "导出/读取指定预设内容（先查用户预设，再查内置预设）。",
            json!({ "name": p_str("预设名称（必填）") }),
            &["name"],
        ),
        tool(
            "save_preset",
            "保存一套用户预设到 user_data/presets（同名覆盖）。",
            json!({
                "name": p_str("预设名称（必填）"),
                "tags": p_arr("正面标签数组（可选）"),
                "weights": p_obj("正面权重映射（可选，如 {\"tag\": 1.2}）"),
                "negative_tags": p_arr("负面标签数组（可选）"),
                "negative_weights": p_obj("负面权重映射（可选）")
            }),
            &["name"],
        ),
        tool(
            "import_preset",
            "导入预设对象（原样写入预设文件；对象内必须包含 name 字段，可携带任意额外字段）。",
            json!({
                "preset": {
                    "type": "object",
                    "description": "预设对象，至少包含 name，例如 {name, tags, weights, negative_tags, negative_weights}"
                }
            }),
            &["preset"],
        ),
        tool(
            "delete_preset",
            "删除预设：默认删除用户预设；builtin=true 时删除内置预设（会写回 tags.json；不可恢复）。",
            json!({
                "name": p_str("预设名称（必填）"),
                "builtin": p_bool("是否删除内置预设，默认 false")
            }),
            &["name"],
        ),
        // ---- 历史 ----
        tool(
            "list_history",
            "列出最近的生图历史记录（按时间倒序，最多 50 条，每条带 _filename）。",
            json!({ "limit": p_int("最多返回条数，默认 50，范围 1~50") }),
            &[],
        ),
        tool(
            "add_history",
            "新增一条生图历史记录（文件名按时间戳生成）。",
            json!({
                "prompt": p_str("提示词（必填）"),
                "tags": p_arr("标签数组（可选）"),
                "negative_tags": p_arr("负面标签数组（可选）")
            }),
            &["prompt"],
        ),
        tool(
            "delete_history",
            "按文件名删除一条历史记录（文件名来自 list_history 的 _filename）。",
            json!({ "filename": p_str("历史文件名（不含 .json，必填）") }),
            &["filename"],
        ),
        tool(
            "clear_history",
            "清空全部生图历史记录（不可恢复）。",
            json!({}),
            &[],
        ),
        // ---- 同步数据 ----
        tool(
            "get_sync_data",
            "读取服务端 SQLite 同步数据（浏览器 localStorage 的收藏/相册/模板/工作流参数等）。数据可能较大，建议传 key 只取单个键。",
            json!({ "key": p_str("要读取的键（可选；不传返回全部）") }),
            &[],
        ),
        tool(
            "save_sync_data",
            "写入同步数据（对象浅合并：新键覆盖旧键；值为 null 表示删除该键）。",
            json!({ "data": p_obj("要写入/合并的键值对象（必填）") }),
            &["data"],
        ),
        // ---- ComfyUI ----
        tool(
            "comfyui_status",
            "查看当前 ComfyUI 地址与在线状态。",
            json!({}),
            &[],
        ),
        tool(
            "set_comfyui_url",
            "设置 ComfyUI 服务地址（持久化到 user_data/comfyui_config.json），例如 http://127.0.0.1:8188。",
            json!({ "url": p_str("ComfyUI 地址（必填）") }),
            &["url"],
        ),
        tool(
            "list_workflows",
            "列出 workflows/ 目录下的本地工作流 JSON 文件（返回 name/filename/source）。",
            json!({}),
            &[],
        ),
        tool(
            "get_workflow_info",
            "获取工作流中的模型/LoRA 加载节点信息（checkpoint/unet/clip/vae/lora 及默认值/强度）。",
            json!({ "file": p_str("工作流文件名（必填，需为 workflows/ 下的文件名）") }),
            &["file"],
        ),
        tool(
            "get_workflow_params",
            "读取工作流所有节点的可编辑参数（widget 类型/选项/当前值/范围），用于了解如何通过 generate_image 的 wf_settings 覆盖参数。",
            json!({ "file": p_str("工作流文件名（必填）") }),
            &["file"],
        ),
        tool(
            "get_workflow_size",
            "读取工作流默认宽高（找不到时返回 512x512）。",
            json!({ "file": p_str("工作流文件名（可选）") }),
            &[],
        ),
        tool(
            "get_clip_nodes",
            "列出工作流中的 CLIPTextEncode 节点（id/标题/文本预览），用于确定 generate_image 的 clip_mapping。",
            json!({ "file": p_str("工作流文件名（必填）") }),
            &["file"],
        ),
        tool(
            "get_loadimage_nodes",
            "列出工作流中的 LoadImage 节点（id/title/type），用于 generate_image 的 load_image 参数。",
            json!({ "file": p_str("工作流文件名（必填）") }),
            &["file"],
        ),
        tool(
            "list_models",
            "从 ComfyUI 获取可用模型列表（checkpoint/unet/clip/vae/dual_clip/lora）。",
            json!({}),
            &[],
        ),
        tool(
            "generate_image",
            "向 ComfyUI 提交生图任务（对应 /api/comfyui/generate）。可传 negative 自动拼接为 --neg 负面提示词，或手动在 prompt 中用换行 --neg 分隔。返回 prompt_id，可用 get_generation_result 或 wait_for_generation 获取结果。",
            json!({
                "prompt": p_str("正面提示词（必填；可用 \"\\n--neg \" 附加负面提示词）"),
                "workflow": p_str("工作流文件名（必填，需在 workflows/ 下）"),
                "negative": p_str("负面提示词（可选；prompt 中还没有 --neg 时会自动追加）"),
                "width": p_int("覆盖生成宽度（可选）"),
                "height": p_int("覆盖生成高度（可选）"),
                "overrides": p_obj("按节点 class_type 覆盖 inputs（可选）"),
                "wf_settings": p_obj("工作流参数覆盖：{节点id:{参数:值}} 或旧版扁平格式（可选）"),
                "clip_mapping": p_obj("CLIP 正负节点映射，如 {\"pos\":\"11\",\"neg\":\"2\"}（可选）"),
                "neg_template": p_str("附加到负面提示词后的模板（可选）"),
                "load_image": { "description": "LoadImage 注入：[{node_id, filename}] 或 {node_id, filename}（可选）" },
                "rand_seed": p_bool("是否随机化 seed，默认 true"),
                "client_id": p_str("客户端 id（可选，不传自动生成）")
            }),
            &["prompt", "workflow"],
        ),
        tool(
            "get_generation_result",
            "查询生图任务结果：status=pending（排队/生成中）| completed（含 images 与 prompt）| error。",
            json!({ "prompt_id": p_str("generate_image 返回的 prompt_id（必填）") }),
            &["prompt_id"],
        ),
        tool(
            "wait_for_generation",
            "阻塞等待生图任务完成（内部轮询 /api/comfyui/result/<prompt_id>，默认最多等 60 秒、每 1.5 秒查一次）。完成后返回 completed 结果；超时返回 status=timeout 可再次调用继续等待。",
            json!({
                "prompt_id": p_str("generate_image 返回的 prompt_id（必填）"),
                "timeout_seconds": p_int("最长等待秒数，默认 60，范围 5~300"),
                "poll_interval_ms": p_int("轮询间隔毫秒，默认 1500，范围 200~10000")
            }),
            &["prompt_id"],
        ),
        tool(
            "get_image_meta",
            "读取 ComfyUI 生成图片的 PNG 元数据（生成参数/工作流 JSON）。",
            json!({
                "filename": p_str("图片文件名（必填）"),
                "subfolder": p_str("子目录（可选）"),
                "type": p_str("类型：output/input/temp（可选，默认 output）")
            }),
            &["filename"],
        ),
        tool(
            "free_comfyui_memory",
            "请求 ComfyUI 卸载模型并释放显存。",
            json!({}),
            &[],
        ),
        tool(
            "upload_image_to_comfyui",
            "读取本机图片文件并上传到 ComfyUI input 目录（multipart 字段 file），返回 ComfyUI 保存的文件名。",
            json!({
                "file_path": p_str("本机图片绝对路径（必填）"),
                "filename": p_str("上传后的文件名（可选，默认取路径文件名）")
            }),
            &["file_path"],
        ),
        // ---- 绑定路径 / 标签图片 ----
        tool(
            "bind_subdirs",
            "统计绑定路径下的直接子目录及图片数量（根目录条目 root=true）。",
            json!({ "paths": p_paths() }),
            &["paths"],
        ),
        tool(
            "bind_scan",
            "递归扫描绑定路径下的图片（png/jpg/jpeg/webp/bmp），按修改时间倒序返回，支持 subfolder；URL 使用文件实际父目录。",
            json!({
                "paths": p_paths(),
                "subfolder": p_str("限定子目录（可选）")
            }),
            &["paths"],
        ),
        tool(
            "bind_resolve_path",
            "按文件名（大小写不敏感）在指定路径中递归查找图片，返回完整路径。",
            json!({
                "filename": p_str("文件名（必填）"),
                "paths": p_paths()
            }),
            &["filename", "paths"],
        ),
        tool(
            "bind_meta",
            "读取本地 PNG 的 tEXt 元数据并提取正/负提示词（结果按路径 hash + mtime 缓存）。",
            json!({ "path": p_str("本地 PNG 文件路径（必填）") }),
            &["path"],
        ),
        tool(
            "bind_delete",
            "把指定本地文件移入 Windows 回收站（同时清理其元数据缓存；不可用 API 恢复）。",
            json!({ "path": p_str("要移入回收站的文件路径（必填）") }),
            &["path"],
        ),
        tool(
            "bind_delete_by_filename",
            "按文件名在给定目录中查找并移入回收站（命中第一个即停止）。",
            json!({
                "filename": p_str("文件名（必填）"),
                "paths": p_paths()
            }),
            &["filename", "paths"],
        ),
        tool(
            "save_tag_image",
            "将 ComfyUI 图片保存到标签图片目录 tag_assets（url 需包含 filename/subfolder/type 查询参数，通常来自生图结果或代理图片 URL）。",
            json!({ "url": p_str("带 filename/subfolder/type 的图片 URL（必填）") }),
            &["url"],
        ),
        tool(
            "delete_tag_image",
            "删除 tag_assets 中的标签图片文件。",
            json!({ "filename": p_str("tag_assets 中的文件名（必填）") }),
            &["filename"],
        ),
        // ---- LLM ----
        tool(
            "get_llm_config",
            "读取已保存的 LLM 润色配置（prov/url/model/key/sys 等）。",
            json!({}),
            &[],
        ),
        tool(
            "save_llm_config",
            "保存 LLM 润色配置（整对象写入 user_data/llm_config.json），常用字段：prov/url/model/key/sys/auto/lang/allowCon/unload。",
            json!({
                "config": {
                    "type": "object",
                    "description": "完整配置对象，例如 {prov:\"custom\", url:\"http://127.0.0.1:1234/v1\", model:\"qwen\", key:\"\", sys:\"\", lang:\"en\", auto:false, allowCon:false, unload:false}"
                }
            }),
            &["config"],
        ),
        tool(
            "get_llm_presets",
            "读取润色系统预设列表（user_data/llm_presets.json）。",
            json!({}),
            &[],
        ),
        tool(
            "save_llm_presets",
            "保存润色系统预设列表（整数组写入 user_data/llm_presets.json）。",
            json!({
                "presets": {
                    "type": "array",
                    "items": { "type": "object" },
                    "description": "润色预设数组"
                }
            }),
            &["presets"],
        ),
        tool(
            "llm_translate",
            "调用 OpenAI 兼容接口润色/转换/翻译提示词（/api/llm/translate）。url/model/key/sysprompt 未提供时会自动从已保存的 LLM 配置读取；支持 image（base64）多模态反推。",
            json!({
                "prompt": p_str("提示词文本（必填；传 \"[图片]\" 并配合 image 表示分析图片）"),
                "url": p_str("API 基础地址（可选，默认取已保存配置）"),
                "model": p_str("模型名（可选，默认取已保存配置）"),
                "key": p_str("API Key（可选，默认取已保存配置）"),
                "sysprompt": p_str("系统指令（可选，默认取配置或内置转换器指令）"),
                "image": p_str("JPEG 图片的 base64 字符串（可选）")
            }),
            &["prompt"],
        ),
        tool(
            "llm_unload_model",
            "通过代理卸载 LM Studio 模型（POST {base_url}/api/v1/models/unload）。",
            json!({
                "instance_id": p_str("模型实例 id（必填）"),
                "base_url": p_str("LM Studio 地址，如 http://127.0.0.1:1234（必填）")
            }),
            &["instance_id", "base_url"],
        ),
    ]
}

// ==================== 标签摘要 ====================

fn summarize_categories(data: &Value, mode: &str) -> Value {
    let mut cats_out: Vec<Value> = Vec::new();
    let mut total_tags = 0usize;
    let mut total_subs = 0usize;
    if let Some(cats) = data.get("categories").and_then(|v| v.as_array()) {
        for c in cats {
            let cname = c.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let mut subs_out: Vec<Value> = Vec::new();
            if let Some(subs) = c.get("subcategories").and_then(|v| v.as_array()) {
                for s in subs {
                    let sname = s.get("name").and_then(|v| v.as_str()).unwrap_or("");
                    let count = s
                        .get("tags")
                        .and_then(|v| v.as_array())
                        .map(|a| a.len())
                        .unwrap_or(0);
                    total_tags += count;
                    total_subs += 1;
                    let mut sub = json!({ "name": sname, "tag_count": count });
                    if let Some(t) = s.get("type") {
                        sub["type"] = t.clone();
                    }
                    if let Some(pg) = s.get("poolGroup") {
                        sub["poolGroup"] = pg.clone();
                    }
                    subs_out.push(sub);
                }
            }
            let mut cat = json!({ "name": cname, "subcategories": subs_out });
            if let Some(rm) = c.get("randomMode") {
                cat["randomMode"] = rm.clone();
            }
            cats_out.push(cat);
        }
    }
    let category_count = cats_out.len();
    json!({
        "mode": mode,
        "category_count": category_count,
        "subcategory_count": total_subs,
        "tag_count": total_tags,
        "categories": cats_out
    })
}

// ==================== 工具调用分发 ====================

pub async fn call_tool(st: &AppState, name: &str, args: &Value) -> Result<Value, CallError> {
    if !args.is_object() {
        return Err(CallError::InvalidParams("arguments 必须为 JSON 对象".into()));
    }
    let get = reqwest::Method::GET;
    let post = reqwest::Method::POST;
    let delete = reqwest::Method::DELETE;

    let result: Value = match name {
        // ---- 服务 ----
        "get_diagnostics" => request_tool(st, get, "/api/diag", None).await,
        "get_changelog" => request_tool(st, get, "/api/update/changelog", None).await,

        // ---- 标签查询 ----
        "list_tag_categories" => {
            let mode = mode_of(args);
            let (status, data) = self_api(st, get, &format!("/api/tags?mode={}", mode), None).await?;
            if status >= 400 {
                api_tool_result(status, data)
            } else {
                raw_result(summarize_categories(&data, mode), false)
            }
        }
        "get_tags" => {
            let mode = mode_of(args);
            let (status, data) = self_api(st, get, &format!("/api/tags?mode={}", mode), None).await?;
            if status >= 400 {
                return Ok(api_tool_result(status, data));
            }
            let cat_f = get_str(args, "category");
            let sub_f = get_str(args, "subcategory");
            let mut all: Vec<Value> = Vec::new();
            if let Some(cats) = data.get("categories").and_then(|v| v.as_array()) {
                for c in cats {
                    let cname = c.get("name").and_then(|v| v.as_str()).unwrap_or("");
                    if let Some(f) = &cat_f {
                        if cname != f {
                            continue;
                        }
                    }
                    if let Some(subs) = c.get("subcategories").and_then(|v| v.as_array()) {
                        for s in subs {
                            let sname = s.get("name").and_then(|v| v.as_str()).unwrap_or("");
                            if let Some(f) = &sub_f {
                                if sname != f {
                                    continue;
                                }
                            }
                            if let Some(tags) = s.get("tags").and_then(|v| v.as_array()) {
                                for t in tags {
                                    let mut item = t.clone();
                                    if let Some(o) = item.as_object_mut() {
                                        o.insert("category".into(), json!(cname));
                                        o.insert("subcategory".into(), json!(sname));
                                    }
                                    all.push(item);
                                }
                            }
                        }
                    }
                }
            }
            let total = all.len();
            let limit = args
                .get("limit")
                .and_then(|v| v.as_u64())
                .unwrap_or(200)
                .clamp(1, 2000) as usize;
            let offset = args.get("offset").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
            let page: Vec<Value> = all.into_iter().skip(offset).take(limit).collect();
            raw_result(
                json!({
                    "mode": mode,
                    "total": total,
                    "offset": offset,
                    "limit": limit,
                    "tags": page
                }),
                false,
            )
        }
        "search_tags" => {
            let query = require_str(args, "query")?;
            let mode = mode_of(args);
            let path = format!("/api/search?q={}&mode={}", quote(query.trim()), mode);
            request_tool(st, get, &path, None).await
        }
        "get_custom_tags" => request_tool(st, get, "/api/custom-tags", None).await,

        // ---- 自定义标签管理 ----
        "create_tag" => {
            let category = require_str(args, "category")?;
            let subcategory = require_str(args, "subcategory")?;
            let en = require_str(args, "en")?;
            let zh = get_str(args, "zh").unwrap_or_default();
            let body = json!({
                "category": category.trim(),
                "subcategory": subcategory.trim(),
                "en": en.trim(),
                "zh": zh.trim()
            });
            request_tool(st, post, "/api/custom-tags/add", Some(body)).await
        }
        "edit_tag" => {
            let body = json!({
                "category": require_str(args, "category")?,
                "subcategory": require_str(args, "subcategory")?,
                "old_en": require_str(args, "old_en")?,
                "new_en": require_str(args, "new_en")?.trim(),
                "new_zh": get_str(args, "new_zh").unwrap_or_default().trim()
            });
            request_tool(st, post, "/api/custom-tags/edit", Some(body)).await
        }
        "delete_tag" => {
            let body = json!({
                "category": require_str(args, "category")?,
                "subcategory": require_str(args, "subcategory")?,
                "en": require_str(args, "en")?
            });
            request_tool(st, post, "/api/custom-tags/delete", Some(body)).await
        }
        "create_category" => {
            let name = require_str(args, "name")?;
            request_tool(st, post, "/api/custom-tags/add-category", Some(json!({ "name": name.trim() }))).await
        }
        "delete_category" => {
            let name = require_str(args, "name")?;
            request_tool(st, post, "/api/custom-tags/delete-category", Some(json!({ "name": name.trim() }))).await
        }
        "create_subcategory" => {
            let body = json!({
                "category": require_str(args, "category")?,
                "subcategory": require_str(args, "subcategory")?.trim()
            });
            request_tool(st, post, "/api/custom-tags/add-subcategory", Some(body)).await
        }
        "delete_subcategory" => {
            let body = json!({
                "category": require_str(args, "category")?,
                "subcategory": require_str(args, "subcategory")?.trim()
            });
            request_tool(st, post, "/api/custom-tags/delete-subcategory", Some(body)).await
        }
        "save_custom_tags" => {
            let categories = require_array(args, "categories")?;
            request_tool(
                st,
                post,
                "/api/custom-tags/save",
                Some(json!({ "categories": categories })),
            )
            .await
        }
        "set_conflict_rules" => {
            let rules = require_obj(args, "rules")?;
            let mode = mode_of(args);
            request_tool(
                st,
                post,
                "/api/tags/conflict-rules",
                Some(json!({ "mode": mode, "rules": rules })),
            )
            .await
        }

        // ---- 预设 ----
        "list_presets" => request_tool(st, get, "/api/presets", None).await,
        "get_preset" => {
            let name = require_str(args, "name")?;
            request_tool(st, get, &format!("/api/presets/export/{}", quote(&name)), None).await
        }
        "save_preset" => {
            let name = require_str(args, "name")?;
            let mut body = serde_json::Map::new();
            body.insert("name".into(), json!(name.trim()));
            for k in ["tags", "weights", "negative_tags", "negative_weights"] {
                if let Some(v) = args.get(k) {
                    if !v.is_null() {
                        body.insert(k.to_string(), v.clone());
                    }
                }
            }
            request_tool(st, post, "/api/presets/save", Some(Value::Object(body))).await
        }
        "import_preset" => {
            let preset = require_obj(args, "preset")?;
            request_tool(st, post, "/api/presets/import", Some(preset)).await
        }
        "delete_preset" => {
            let name = require_str(args, "name")?;
            let builtin = args.get("builtin").and_then(|v| v.as_bool()).unwrap_or(false);
            let path = if builtin {
                format!("/api/presets/delete-builtin/{}", quote(&name))
            } else {
                format!("/api/presets/delete/{}", quote(&name))
            };
            request_tool(st, delete, &path, None).await
        }

        // ---- 历史 ----
        "list_history" => {
            let (status, data) = self_api(st, get, "/api/history", None).await?;
            if status >= 400 {
                api_tool_result(status, data)
            } else {
                let limit = args
                    .get("limit")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(50)
                    .clamp(1, 50) as usize;
                let items: Vec<Value> = data
                    .as_array()
                    .map(|a| a.iter().take(limit).cloned().collect())
                    .unwrap_or_default();
                raw_result(Value::Array(items), false)
            }
        }
        "add_history" => {
            let prompt = require_str(args, "prompt")?;
            let mut body = serde_json::Map::new();
            body.insert("prompt".into(), json!(prompt));
            for k in ["tags", "negative_tags"] {
                if let Some(v) = args.get(k) {
                    if !v.is_null() {
                        body.insert(k.to_string(), v.clone());
                    }
                }
            }
            request_tool(st, post, "/api/history", Some(Value::Object(body))).await
        }
        "delete_history" => {
            let filename = require_str(args, "filename")?;
            request_tool(st, delete, &format!("/api/history/{}", quote(&filename)), None).await
        }
        "clear_history" => request_tool(st, delete, "/api/history/clear", None).await,

        // ---- 同步 ----
        "get_sync_data" => {
            let key = get_str(args, "key");
            let (status, data) = self_api(st, get, "/api/user/sync", None).await?;
            if status >= 400 {
                api_tool_result(status, data)
            } else if let Some(k) = key {
                let val = data.get(k.as_str()).cloned();
                raw_result(
                    json!({
                        "key": k,
                        "found": val.is_some(),
                        "value": val.unwrap_or(Value::Null)
                    }),
                    false,
                )
            } else {
                raw_result(data, false)
            }
        }
        "save_sync_data" => {
            let data = require_obj(args, "data")?;
            request_tool(st, post, "/api/user/sync", Some(data)).await
        }

        // ---- ComfyUI ----
        "comfyui_status" => request_tool(st, get, "/api/comfyui/status", None).await,
        "set_comfyui_url" => {
            let url = require_str(args, "url")?;
            request_tool(st, post, "/api/comfyui/set-url", Some(json!({ "url": url.trim() }))).await
        }
        "list_workflows" => request_tool(st, get, "/api/comfyui/workflows", None).await,
        "get_workflow_info" => {
            let file = require_str(args, "file")?;
            request_tool(st, get, &format!("/api/comfyui/workflow-info?file={}", quote(&file)), None).await
        }
        "get_workflow_params" => {
            let file = require_str(args, "file")?;
            request_tool(st, get, &format!("/api/comfyui/workflow-params?file={}", quote(&file)), None).await
        }
        "get_workflow_size" => {
            let path = match get_str(args, "file") {
                Some(f) if !f.is_empty() => format!("/api/comfyui/workflow-size?file={}", quote(&f)),
                _ => "/api/comfyui/workflow-size".to_string(),
            };
            request_tool(st, get, &path, None).await
        }
        "get_clip_nodes" => {
            let file = require_str(args, "file")?;
            request_tool(st, get, &format!("/api/comfyui/clip-nodes?file={}", quote(&file)), None).await
        }
        "get_loadimage_nodes" => {
            let file = require_str(args, "file")?;
            request_tool(st, get, &format!("/api/comfyui/loadimage-nodes?file={}", quote(&file)), None).await
        }
        "list_models" => request_tool(st, get, "/api/comfyui/models", None).await,
        "generate_image" => {
            let mut prompt = require_str(args, "prompt")?;
            let workflow = require_str(args, "workflow")?;
            if let Some(neg) = get_str(args, "negative") {
                let n = neg.trim();
                if !n.is_empty() && !prompt.contains("--neg ") {
                    prompt = format!("{}\n--neg {}", prompt, n);
                }
            }
            let mut body = serde_json::Map::new();
            body.insert("prompt".into(), json!(prompt));
            body.insert("workflow".into(), json!(workflow));
            for k in [
                "width",
                "height",
                "overrides",
                "wf_settings",
                "clip_mapping",
                "neg_template",
                "load_image",
                "rand_seed",
                "client_id",
            ] {
                if let Some(v) = args.get(k) {
                    if !v.is_null() {
                        body.insert(k.to_string(), v.clone());
                    }
                }
            }
            request_tool(st, post, "/api/comfyui/generate", Some(Value::Object(body))).await
        }
        "get_generation_result" => {
            let prompt_id = require_str(args, "prompt_id")?;
            request_tool(
                st,
                get,
                &format!("/api/comfyui/result/{}", quote(&prompt_id)),
                None,
            )
            .await
        }
        "wait_for_generation" => {
            let prompt_id = require_str(args, "prompt_id")?;
            let timeout_s = args
                .get("timeout_seconds")
                .and_then(|v| v.as_u64())
                .unwrap_or(60)
                .clamp(5, 300);
            let interval_ms = args
                .get("poll_interval_ms")
                .and_then(|v| v.as_u64())
                .unwrap_or(1500)
                .clamp(200, 10000);
            let start = Instant::now();
            loop {
                let (status, data) = self_api(
                    st,
                    reqwest::Method::GET,
                    &format!("/api/comfyui/result/{}", quote(&prompt_id)),
                    None,
                )
                .await?;
                let st_str = data.get("status").and_then(|v| v.as_str()).unwrap_or("");
                if status >= 400 || st_str == "completed" || st_str == "error" {
                    let is_err = status >= 400 || st_str == "error";
                    return Ok(raw_result(data, is_err));
                }
                if start.elapsed() >= Duration::from_secs(timeout_s) {
                    return Ok(raw_result(
                        json!({
                            "status": "timeout",
                            "prompt_id": prompt_id,
                            "waited_ms": start.elapsed().as_millis() as u64,
                            "last": data
                        }),
                        false,
                    ));
                }
                tokio::time::sleep(Duration::from_millis(interval_ms)).await;
            }
        }
        "get_image_meta" => {
            let filename = require_str(args, "filename")?;
            let subfolder = get_str(args, "subfolder").unwrap_or_default();
            let tp = get_str(args, "type").unwrap_or_default();
            let mut path = format!("/api/comfyui/image-meta?filename={}", quote(&filename));
            if !subfolder.is_empty() {
                path.push_str(&format!("&subfolder={}", quote(&subfolder)));
            }
            if !tp.is_empty() {
                path.push_str(&format!("&type={}", quote(&tp)));
            }
            request_tool(st, get, &path, None).await
        }
        "free_comfyui_memory" => request_tool(st, post, "/api/comfyui/free-memory", None).await,
        "upload_image_to_comfyui" => {
            let file_path = require_str(args, "file_path")?;
            let bytes = match tokio::fs::read(&file_path).await {
                Ok(b) => b,
                Err(e) => return Ok(tool_error(format!("读取文件失败 {}: {}", file_path, e))),
            };
            let filename = get_str(args, "filename")
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| {
                    std::path::Path::new(&file_path)
                        .file_name()
                        .map(|x| x.to_string_lossy().to_string())
                        .unwrap_or_else(|| "upload.png".to_string())
                });
            let ext = std::path::Path::new(&filename)
                .extension()
                .and_then(|x| x.to_str())
                .unwrap_or("png");
            let mime = crate::util::mime_for(ext);
            let part = match reqwest::multipart::Part::bytes(bytes)
                .file_name(filename.clone())
                .mime_str(mime)
            {
                Ok(p) => p,
                Err(e) => return Ok(tool_error(format!("构造上传请求失败: {}", e))),
            };
            let form = reqwest::multipart::Form::new().part("file", part);
            let url = format!("{}/api/comfyui/upload-image", self_base());
            match st
                .http
                .post(&url)
                .timeout(Duration::from_secs(130))
                .multipart(form)
                .send()
                .await
            {
                Ok(resp) => {
                    let status = resp.status().as_u16();
                    let text = resp.text().await.unwrap_or_default();
                    let data = serde_json::from_str(&text).unwrap_or(Value::String(text));
                    api_tool_result(status, data)
                }
                Err(e) => tool_error(format!("上传请求失败: {}", e)),
            }
        }

        // ---- 绑定路径 / 标签图片 ----
        "bind_subdirs" => {
            let paths = require_array(args, "paths")?;
            request_tool(st, post, "/api/bind/subdirs", Some(json!({ "paths": paths }))).await
        }
        "bind_scan" => {
            let paths = require_array(args, "paths")?;
            let mut body = serde_json::Map::new();
            body.insert("paths".into(), json!(paths));
            if let Some(sf) = get_str(args, "subfolder") {
                if !sf.is_empty() {
                    body.insert("subfolder".into(), json!(sf));
                }
            }
            request_tool(st, post, "/api/bind/scan", Some(Value::Object(body))).await
        }
        "bind_resolve_path" => {
            let filename = require_str(args, "filename")?;
            let paths = require_array(args, "paths")?;
            request_tool(
                st,
                post,
                "/api/bind/resolve-path",
                Some(json!({ "filename": filename, "paths": paths })),
            )
            .await
        }
        "bind_meta" => {
            let path = require_str(args, "path")?;
            request_tool(st, post, "/api/bind/meta", Some(json!({ "path": path }))).await
        }
        "bind_delete" => {
            let path = require_str(args, "path")?;
            request_tool(st, post, "/api/bind/delete", Some(json!({ "path": path }))).await
        }
        "bind_delete_by_filename" => {
            let filename = require_str(args, "filename")?;
            let paths = require_array(args, "paths")?;
            request_tool(
                st,
                post,
                "/api/bind/delete-by-filename",
                Some(json!({ "filename": filename, "paths": paths })),
            )
            .await
        }
        "save_tag_image" => {
            let url = require_str(args, "url")?;
            request_tool(st, post, "/api/tag-img/save", Some(json!({ "url": url }))).await
        }
        "delete_tag_image" => {
            let filename = require_str(args, "filename")?;
            request_tool(st, post, "/api/tag-img/delete", Some(json!({ "filename": filename }))).await
        }

        // ---- LLM ----
        "get_llm_config" => request_tool(st, get, "/api/llm/config", None).await,
        "save_llm_config" => {
            let config = require_obj(args, "config")?;
            request_tool(st, post, "/api/llm/config/save", Some(config)).await
        }
        "get_llm_presets" => request_tool(st, get, "/api/llm/presets", None).await,
        "save_llm_presets" => {
            let presets = args.get("presets").cloned().ok_or_else(|| {
                CallError::InvalidParams("缺少必填参数: presets".into())
            })?;
            if !presets.is_array() {
                return Err(CallError::InvalidParams("presets 必须为数组".into()));
            }
            request_tool(st, post, "/api/llm/presets/save", Some(presets)).await
        }
        "llm_translate" => {
            let prompt = require_str(args, "prompt")?;
            let mut url = get_str(args, "url").unwrap_or_default();
            let mut model = get_str(args, "model").unwrap_or_default();
            let mut key = get_str(args, "key").unwrap_or_default();
            let mut sysprompt = get_str(args, "sysprompt").unwrap_or_default();
            let image = get_str(args, "image").unwrap_or_default();
            if url.is_empty() || model.is_empty() || key.is_empty() || sysprompt.is_empty() {
                if let Ok((200, cfg)) =
                    self_api(st, get, "/api/llm/config", None).await
                {
                    if url.is_empty() {
                        url = cfg.get("url").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    }
                    if model.is_empty() {
                        model = cfg.get("model").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    }
                    if key.is_empty() {
                        key = cfg.get("key").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    }
                    if sysprompt.is_empty() {
                        sysprompt = cfg.get("sys").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    }
                }
            }
            let mut body = serde_json::Map::new();
            body.insert("prompt".into(), json!(prompt));
            if !url.is_empty() {
                body.insert("url".into(), json!(url));
            }
            if !model.is_empty() {
                body.insert("model".into(), json!(model));
            }
            if !key.is_empty() {
                body.insert("key".into(), json!(key));
            }
            if !sysprompt.is_empty() {
                body.insert("sysprompt".into(), json!(sysprompt));
            }
            if !image.is_empty() {
                body.insert("image".into(), json!(image));
            }
            request_tool(st, post, "/api/llm/translate", Some(Value::Object(body))).await
        }
        "llm_unload_model" => {
            let instance_id = require_str(args, "instance_id")?;
            let base_url = require_str(args, "base_url")?;
            request_tool(
                st,
                post,
                "/api/llm/unload-model",
                Some(json!({ "instance_id": instance_id, "base_url": base_url })),
            )
            .await
        }

        _ => return Err(CallError::UnknownTool),
    };
    Ok(result)
}

// ==================== Resources ====================

pub fn resource_defs() -> Vec<Value> {
    vec![
        json!({
            "uri": "grimoire://presets",
            "name": "预设列表",
            "description": "内置与用户预设列表（/api/presets）",
            "mimeType": "application/json"
        }),
        json!({
            "uri": "grimoire://custom-tags",
            "name": "自定义标签",
            "description": "user_data/custom_tags.json 内容（/api/custom-tags）",
            "mimeType": "application/json"
        }),
        json!({
            "uri": "grimoire://workflows",
            "name": "本地工作流列表",
            "description": "workflows/ 目录下的工作流文件（/api/comfyui/workflows）",
            "mimeType": "application/json"
        }),
        json!({
            "uri": "grimoire://history",
            "name": "生图历史",
            "description": "最近 50 条生图记录（/api/history）",
            "mimeType": "application/json"
        }),
        json!({
            "uri": "grimoire://diag",
            "name": "诊断信息",
            "description": "服务诊断与健康检查（/api/diag）",
            "mimeType": "application/json"
        }),
        json!({
            "uri": "grimoire://changelog",
            "name": "更新日志",
            "description": "CHANGELOG.md 最新 3 个版本（/api/update/changelog）",
            "mimeType": "application/json"
        }),
    ]
}

pub async fn read_resource(st: &AppState, uri: &str) -> Result<Value, String> {
    let path = match uri {
        "grimoire://presets" => "/api/presets",
        "grimoire://custom-tags" => "/api/custom-tags",
        "grimoire://workflows" => "/api/comfyui/workflows",
        "grimoire://history" => "/api/history",
        "grimoire://diag" => "/api/diag",
        "grimoire://changelog" => "/api/update/changelog",
        _ => return Err(format!("未知资源: {}", uri)),
    };
    let (status, data) = self_api(st, reqwest::Method::GET, path, None).await?;
    if status >= 400 {
        return Err(format!("读取资源失败(HTTP {}): {}", status, data));
    }
    Ok(json!({
        "uri": uri,
        "mimeType": "application/json",
        "text": serde_json::to_string_pretty(&data).unwrap_or_default()
    }))
}

// ==================== Prompts ====================

pub fn prompt_defs() -> Vec<Value> {
    vec![
        json!({
            "name": "tag-pack-from-brief",
            "description": "根据主题规划并批量创建自定义标签：先用 search_tags 查重，再创建缺失的分类/子类/标签",
            "arguments": [
                { "name": "topic", "description": "标签主题或用途（例如：赛博朋克城市夜景）", "required": true },
                { "name": "count", "description": "期望创建的标签数量（默认 10）", "required": false }
            ]
        }),
        json!({
            "name": "generate-image-from-idea",
            "description": "把一个画面创意扩写成英文提示词，选择工作流并提交 ComfyUI 生图、等待结果",
            "arguments": [
                { "name": "idea", "description": "画面创意描述", "required": true },
                { "name": "workflow", "description": "工作流文件名（可选，不填先 list_workflows 让人确认）", "required": false },
                { "name": "width", "description": "宽度（可选）", "required": false },
                { "name": "height", "description": "高度（可选）", "required": false }
            ]
        }),
    ]
}

pub fn get_prompt(name: &str, args: &Value) -> Result<Value, String> {
    match name {
        "tag-pack-from-brief" => {
            let topic = args
                .get("topic")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "缺少参数: topic".to_string())?;
            let count = args
                .get("count")
                .and_then(|v| v.as_u64())
                .unwrap_or(10)
                .clamp(1, 100);
            let text = format!(
                "请为「{topic}」规划并创建约 {count} 个自定义绘画标签。步骤：\n1. 先用 list_tag_categories 了解现有分类/子类结构，并用 search_tags 或 get_tags 检查是否已有相同或近义标签，避免重复；\n2. 为缺失的标签调用 create_tag（必要时先 create_category / create_subcategory）；en 用规范英文标签短语，zh 给中文翻译；\n3. 创建完成后用 get_tags 或 search_tags 抽查，并汇总新增了哪些标签（含分类路径与中英文）。\n注意：创建操作会直接写入标签库，删除类操作不可恢复，不要执行未要求的删除。"
            );
            Ok(json!({
                "description": "根据主题批量创建自定义标签",
                "messages": [{ "role": "user", "content": { "type": "text", "text": text } }]
            }))
        }
        "generate-image-from-idea" => {
            let idea = args
                .get("idea")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "缺少参数: idea".to_string())?;
            let workflow = args.get("workflow").and_then(|v| v.as_str()).unwrap_or("");
            let width = args.get("width").and_then(|v| v.as_i64()).unwrap_or(0);
            let height = args.get("height").and_then(|v| v.as_i64()).unwrap_or(0);
            let wf_part = if workflow.is_empty() {
                "先用 list_workflows 查看本地工作流并用 get_workflow_params 确认可调参数，优先选择 z-image 超速类工作流；若不确定用哪个工作流，先向用户确认；".to_string()
            } else {
                format!("使用工作流 file={workflow}（可先用 get_clip_nodes 确认正负 CLIP 节点再传 clip_mapping）；")
            };
            let size_part = match (width > 0, height > 0) {
                (true, true) => format!("宽度 {width}、高度 {height}；"),
                _ => "宽高可用 get_workflow_size 查看默认值或按需覆盖 512x512；".to_string(),
            };
            let text = format!(
                "请围绕这个创意完成一次 ComfyUI 生图：「{idea}」。步骤：\n1. {wf_part}\n2. 把创意扩写成英文绘画提示词（可先 search_tags / get_tags 查找合适标签），{size_part}通过 generate_image 提交，必要时用 negative 参数附负面提示词；\n3. 调用 wait_for_generation 等待结果（默认 60 秒，超时可再次等待），完成后返回图片文件名与可访问的 proxy-image URL；如失败，把错误原因和排查建议告诉用户。"
            );
            Ok(json!({
                "description": "从创意生成提示词并提交 ComfyUI 生图",
                "messages": [{ "role": "user", "content": { "type": "text", "text": text } }]
            }))
        }
        _ => Err(format!("未知提示词: {}", name)),
    }
}
