# 超级无敌魔导书（Rust 重构版）— 开发文档 / 交接说明

> 本文档供新对话继续开发使用。目标是复刻原 Python(Flask) 后端 `超级魔导书/server.py` 的全部 HTTP API 行为，前端仍使用原版 `static/`（未改动，仅复制）。

---

## 一、项目概况

| 项 | 值 |
|---|---|
| 项目目录 | `e:/AI 001/超级魔导书-rs/` |
| 原项目目录（只读参考，勿改） | `e:/AI 001/超级魔导书/` |
| Cargo 包名 / 版本 | `super-grimoire` / `1.2.0`（Rust 版，仓库 `rust` 分支） |
| 监听地址 | `0.0.0.0:5802`（可被环境变量覆盖） |
| 可执行文件 | `target/release/super-grimoire.exe` |
| 是否 git 仓库 | 是（`rust` 分支，origin → GitHub `YUXIANSHENG777/comfyui-super-grimoire`） |
| 状态 | v1.2.0：Rust 后端 1:1 移植全部接口 + 运行日志/诊断页/一键启动/打包分发 + MCP 智能体接口；`cargo build --release` 零警告，接口回归、真实 ComfyUI 512x512 生图链路、分发 zip、MCP 全面测试均已验证 |

### 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `GRIMOIRE_HOME` | 自动探测 | 项目根目录（`static/`、`data/`、`workflows/`、`user_data/` 相对此目录）。探测顺序：环境变量 → 当前工作目录（含 `static/index.html`）→ 可执行文件向上 4 级目录 |
| `GRIMOIRE_PORT` | `5802` | 监听端口 |

### 构建与运行

```bash
cd "e:/AI 001/超级魔导书-rs"
cargo build --release
./target/release/super-grimoire.exe
# 或：cargo run --release
```

依赖工具链：Rust 1.100.1 / `x86_64-pc-windows-msvc`，已安装 VS 2022 C++ 工具链（`rusqlite` bundled 编译 SQLite C 源码需要）。crates.io 直连可下载依赖；本机代理为 `127.0.0.1:7897`（仅在需要时手动开）。

---

## 二、技术栈与依赖（Cargo.toml）

| crate | 版本/特性 | 用途 |
|---|---|---|
| `axum` | 0.8 + `multipart` | HTTP 框架、路由、Multipart 上传 |
| `tokio` | 1 + `full` | 异步运行时 |
| `serde` / `serde_json` | 1，**必须开启 `preserve_order`** | JSON 序列化；`preserve_order` 保证对象键顺序，工作流 `inputs`/`object_info` 顺序映射 widget 依赖此特性，**不要关** |
| `reqwest` | 0.12 + `json, multipart` | HTTP 客户端（默认 native-tls/schannel），分两个客户端，见下 |
| `rusqlite` | 0.32 + `bundled` | SQLite，兼容原版 `user_data/sync.db` |
| `zip` | 2（`default-features=false`, `deflate`） | 自动更新 zip 解压 |
| `chrono` | 0.4 | 本地时间格式化（对齐 Python `time.strftime`） |
| `md5` | 0.7 | 元数据缓存 key / 保存图片后缀 |
| `url` | 2 | 解析代理 URL 的 query 参数 |

`Cargo.toml` 额外配置：`[profile.release] opt-level=3, lto="thin", strip=true`。

`AppState` 中两个 HTTP 客户端：
- `http`：`Client::builder().no_proxy()`，用于 ComfyUI / LLM 本地 & 直连调用
- `http_dl`：默认客户端（跟随系统环境变量代理），用于更新包下载

---

## 三、目录结构

```
e:/AI 001/超级魔导书-rs/
├── Cargo.toml
├── Cargo.lock
├── README.md              # 使用/构建/打包/诊断说明
├── DEV.md                 # 本文档（详细交接说明）
├── PROJECT_SUMMARY.md     # 架构总结
├── CHANGELOG.md           # 更新日志（/api/update/changelog 读取）
├── 新手必读.txt            # 新手上手教程
├── start-rs.bat           # 一键启动（自动打开浏览器）
├── package.bat / package.ps1  # 打包分发脚本（产物 dist/）
├── data/                  # 标签库
│   ├── tags.json          # 短语标签库（14 大类）
│   ├── tags_single.json   # 单一标签库
│   └── custom_tags.json   # 旧数据（24 字节，兼容用）
├── static/                # 前端（原版静态资源 + diag.html 诊断页）
├── workflows/             # ComfyUI 工作流 JSON
├── src/
│   ├── main.rs            # 入口、路由注册、静态文件兜底、/diag 跳转
│   ├── state.rs           # AppState、初始化、目录迁移、SQLite/HTTP 客户端、标签缓存、端口
│   ├── util.rs            # 工具函数、JSON 原子写、parse_body_strict
│   ├── resp.rs            # 响应辅助（ok / ok_bytes / err / status_json）
│   ├── serve.rs           # 文件响应：流式发送、ETag/304、Range
│   ├── logger.rs          # 运行日志（2MB 滚动）
│   ├── diag.rs            # 诊断接口 /api/diag*
│   ├── mcp.rs             # MCP Streamable HTTP 协议（/mcp）
│   ├── mcp_tools.rs       # MCP 工具定义与执行（内部 HTTP 复用 /api/*）
│   ├── storage.rs         # 标签/搜索/预设/历史/自定义标签/冲突规则
│   ├── sync.rs            # SQLite 同步数据接口
│   ├── comfyui.rs         # ComfyUI 相关全部接口
│   ├── llm.rs             # LLM 配置/预设/润色/卸载
│   ├── bind.rs            # 绑定路径 / 回收站 / PNG 元数据 / 标签图片
│   └── update.rs          # 更新安装 / 更新日志
├── target/                # 编译产物（可删除；release exe 在 target/release/）
├── dist/                  # 打包产物（package.ps1 生成，已 gitignore）
└── user_data/             # 运行时自动创建（不随包分发）
```

### `user_data/`（运行时自动创建）

```
user_data/
├── custom_tags.json       # 自定义标签 {"categories": [...]}
├── comfyui_config.json    # {"url": "http://127.0.0.1:8188"}
├── llm_config.json        # LLM 配置
├── llm_presets.json       # 润色预设
├── sync.db                # SQLite 同步数据（表 sync_data(key TEXT PRIMARY KEY, value TEXT)）
├── presets/               # 用户预设 *.json
├── history/               # 生图历史 %Y%m%d_%H%M%S.json
├── tag_assets/            # 标签卡片图片持久化（{md5前8位}_{原文件名}）
├── logs/                  # 运行日志 app.log(.1~.4)（2MB 滚动，保留 4 份历史）
└── _backup/               # 自动更新时的临时备份（成功更新后删除）
```

初始化逻辑（`state.rs::AppState::init`）：
- 创建上述目录；迁移旧数据：根目录 `presets/`、`history/`、`data/custom_tags.json` → `user_data/`（仅目标为空/不存在时）
- `user_data/sync_data.json` 存在时迁移进 SQLite 并重命名为 `sync_data.json.bak`
- 读取 `comfyui_config.json` 的 `url`（默认 `http://127.0.0.1:8188`）

---

## 四、模块职责与关键实现

### `src/main.rs`
- 定义全部路由（见第五节）
- `static_fallback`：静态文件兜底服务，对应 Flask `static_url_path=""`
  - `/` → `static/index.html`；按 URL path（percent-decode，禁止 `..`）找 `static/` 下文件
  - Content-Type 由扩展名映射（`util::mime_for`）；`.js` 额外加 `Cache-Control: no-store, no-cache, must-revalidate, max-age=0`
  - 找不到文件返回 404 纯文本 `Not Found`

### `src/state.rs`
- `AppState` 字段：`base`、`static_dir`、`data_dir`、`user_dir`、`presets_dir`、`history_dir`、`tag_assets_dir`、`workflows_dir`、`comfyui_url: RwLock<String>`、`db: Mutex<Connection>`、`http`、`http_dl`
- `comfyui()` / `set_comfyui(url)`：读写 ComfyUI 地址并持久化到 `user_data/comfyui_config.json`

### `src/util.rs`
- `read_json` / `read_json_or`（自动去 BOM）、`write_json`（**原子写**：先写 `*.tmp` 再 `fs::rename` 覆盖）
- `parse_body(bytes)`：空 body / 非法 JSON → `Value::Null`（与原版 `request.get_json()` 容错一致）
- `str_field`（trim 取字符串，取不到返回 `""`）、`str_raw`、`bool_field`
- `quote(s)`：Python `urllib.parse.quote` 风格编码（字母数字和 `_.-~/` 不编码，其余 `%XX` 大写）
- `parse_url_query(url)`：支持相对 `/api/...` 与完整 URL，用 `url::Url` 解析并自动解码
- `now_datetime()`（`%Y-%m-%d %H:%M:%S`）、`now_compact()`（`%Y%m%d_%H%M%S`）、`unix_time_f64()`
- `md5_hex`、`meta_cache_key(path)` = `meta_` + md5(path)[..16]
- `random_i64()`（splitmix 风格，0..=i64::MAX）、`pseudo_uuid()`（v4 格式）
- `mime_for(ext)`、`copy_dir_all`、`remove_dir_all`、`walk_images(dir)`（递归收集 png/jpg/jpeg/webp/bmp，大小写不敏感）

### `src/resp.rs`
- `ok(v)` → `200 Json(v)`
- `status_json(code, v)` → `(StatusCode, Json(v))`
- `err(code, msg)` → `(StatusCode, Json({"error": msg}))`（注意：部分接口错误体是 `{"ok": false, "error": ...}`，不能直接用 `err`，例如 `/api/bind/delete`）

### `src/serve.rs`
- `serve_existing(req_headers, path, meta, content_type, no_store)`：流式发送（64KB 缓冲）、`ETag` / `Last-Modified` / `If-None-Match` / `If-Modified-Since` → 304、单段 Range → 206/416；`.js` 仍加 `no-store` + `Pragma: no-cache`
- 用于静态兜底、`/api/bind/img`、`/api/tag-img/serve`

### `src/logger.rs`
- `init(dir)` 在 `AppState::init` 调用，日志写到 `user_data/logs/app.log`；单文件 2MB 自动滚动保留 `app.log.1`~`.4`
- 宏 `log_info!` / `log_warn!` / `log_error!`（`main.rs` 中 `#[macro_use] mod logger;`）
- `read_tail(limit)` / `list_files()` / `clear()` 供诊断接口使用

### `src/diag.rs`
- `GET /api/diag`：应用信息（版本/启动时间/运行时长/PID/端口/系统/标签缓存）、路径、存储统计、ComfyUI 在线与延迟（1.5s 超时）、健康检查
- `GET /api/diag/logs?limit=200`：最近日志（limit 1~2000）+ 日志文件列表
- `POST /api/diag/logs/clear`：清空日志（写一条清空记录）


### `src/mcp.rs` + `src/mcp_tools.rs`
- `POST /mcp`：MCP Streamable HTTP（无状态 JSON-RPC 2.0），支持 `initialize`、`ping`、`notifications/*`（202）、`tools/list`、`tools/call`、`resources/list|read|templates/list`、`prompts/list|get`、`logging/setLevel` 与批量请求；`OPTIONS /mcp` 处理 CORS 预检
- 安全：`remote_allowed` 默认仅允许本机回环地址（`GRIMOIRE_MCP_ALLOW_REMOTE=1` 放开局域网）；`Origin` 仅允许 `http://127.0.0.1 / localhost / [::1]`
- `mcp_tools.rs`：55 个工具（标签查询/自定义标签增删改、预设、历史、同步、ComfyUI 工作流与生图/等待、绑定路径与标签图片、LLM、诊断），工具内部通过 `http://127.0.0.1:<port>/api/*` 复用现有接口（行为与 REST 一致，自动享有缓存刷新/日志/安全校验）；`generate_image` 支持 `negative` 自动拼接 `--neg`；`wait_for_generation` 内部轮询；`llm_translate` 缺省参数自动读取已保存 LLM 配置
- 资源：`grimoire://presets|custom-tags|workflows|history|diag|changelog`；提示词：`tag-pack-from-brief`、`generate-image-from-idea`
- 日志：`MCP 客户端连接`、`MCP tools/call: <name>` 写入运行日志

### `src/storage.rs`
- `merge_tags()`：读取 `data/tags.json`（默认 `{"categories":[],"presets":[]}`）+ `user_data/custom_tags.json`，按分类名合并：同名分类下按子类名合并（tags 数组追加），找不到则追加分类/子类
- `load_tags(mode)`：`single` → `data/tags_single.json`；否则 `merge_tags()`
- `/api/search`：空 q → `[]`；否则对 `en`/`zh` 均做 lowercase 包含匹配，返回 `[{category, subcategory, tags:[...]}]`
- 预设 / 历史 / 自定义标签 / 冲突规则的全部 CRUD（详见接口表）
- `safe_filename(name)`：保留 `char::is_alphanumeric()` 和 `._- `（等价 Python `c.isalnum() or c in "._- "`，中文保留）
- `truthy(Value)`：对齐 Python 真值判断（空串/0/null/false/空数组/空对象为假）
- 冲突规则编辑（`/api/tags/conflict-rules`）：
  - 只修改 `tags.json`（`mode=single` 时 `tags_single.json`）中 `categories[].randomMode`、`subcategories[].type`、`subcategories[].poolGroup`
  - 规则值为假 → **删除**对应字段；为真 → 写入

### `src/sync.rs`
- `load_sync`：`SELECT key, value FROM sync_data`，value 按 JSON 解析（失败保留原始字符串）
- `save_sync_entries`：值为 null → `DELETE`，否则 `INSERT OR REPLACE`
- `sync_merge_save`：`POST /api/user/sync` 语义 —— 对新旧都是对象的 key 做**浅合并**（新键覆盖），否则直接覆盖；最后整表写回（null 删除）
- `delete_sync_key`（供元数据缓存删除）

### `src/comfyui.rs`（最复杂模块）
- 请求工具 `http_get_json` / `http_post_json`（超时秒数参数；非 2xx 返回错误字符串）
- `load_workflow_raw(st, fname)`：读 `workflows/{fname}`（`read_json`，去 BOM；文件不存在/解析失败返回 None）
- 全部 16 个接口（见接口表）。关键逻辑：
  - `api_comfyui_generate`：
    1. 拉取 `{COMFYUI}/api/object_info`（失败忽略）
    2. 工作流格式转换：
       - **UI 格式含 `nodes` 数组**：解析 `links` 表 → 节点 inputs 中 link 转 `[srcNodeId, slot]`；按输入顺序用 `widgets_values` 填无 link 的参数；再用 `object_info.input.required` 为剩余 widget 型输入补值（跳过 `MODEL/CLIP/VAE/CONDITIONING/LATENT/IMAGE/MASK` 连线类型）；`required` 为空时再做一遍 inputs-widget 兜底
       - **API 格式 `{prompt: {...}}`** 或顶层直接是 prompt 字典：直接使用
    3. 拆分 prompt：优先 `\n--neg `，其次 `--neg `，得到 pos_part / neg_part
    4. 清理 CLIPTextEncode 节点的 `_meta` / `title` 字段并收集顺序 `clip_ids`
    5. 文本注入优先级：
       - `clip_mapping.pos` 与 `neg` 都为真 → 精确按节点 id 注入（neg 为空则用 `worst quality, low quality, blurry`；有 `neg_template` 时用 `", "` 拼接，负 part 为空则直接用模板）
       - 否则 ≥2 个 CLIP 节点：第 1 个注入 pos，最后 1 个注入 neg（含模板），中间不动
       - 否则 1 个 CLIP：注入 pos
    6. 第二轮遍历非 CLIP 节点：
       - `width`/`height` 覆盖（覆盖成功时从 wf_settings 删掉 width/height）
       - `overrides[class_type]` 覆盖同名字段
       - `load_image`（数组或单对象）：匹配 `node_id` 且 class_type 为 `LoadImage`/`Load Image` → 写 `inputs.image`
       - `wf_settings`：先按节点 id 对象覆盖（新版格式）；不是对象时走旧版扁平格式（`ckpt_name` / `EmptyLatentImage` 宽高 / KSampler 系列 steps,cfg,sampler_name,scheduler,denoise）
       - `rand_seed=true` 且 `seed` 存在且非 null → 随机 i64（0..=i64::MAX）
    7. `client_id`：请求体有则用，否则 `pseudo_uuid()`；POST `{COMFYUI}/prompt`，返回 `{ok, prompt_id, client_id, comfyui_url}`
  - `api_comfyui_result`：GET `{COMFYUI}/api/history/{prompt_id}`；不存在 → `{"status":"pending"}`；图片 URL 用 `/api/comfyui/proxy-image?filename=...&subfolder=...&type=...`
  - `proxy-image`：转发 `{COMFYUI}/api/view?...`，透传 Content-Type，失败 502 `{"error": ...}`
  - `image-meta`：读 `{COMFYUI}/api/view?...` 字节，解析 PNG `tEXt` chunk，取 `parameters` / `prompt` / `workflow` 之一
  - `tag-img/save`：直接走 `{COMFYUI}/view?...`（**注意不是 `/api/view`**，与原版一致），保存到 `tag_assets/{md5(fn+time)[..8]}_{fn}`，返回 `localUrl: /api/tag-img/serve/...`
  - `upload-image`：axum `Multipart` 读取 `file` 字段，转成 reqwest multipart 的 `image` 字段发往 `{COMFYUI}/api/upload/image`

### `src/llm.rs`
- `/api/llm/config*`、`/api/llm/presets*`：读写 `user_data/llm_config.json` / `llm_presets.json`
- `/api/llm/translate`：
  - 校验 prompt/url/model 非空（错误文案依次：`提示词为空` / `请配置API地址` / `请填写模型名`）
  - `url = api_url.rstrip('/') + "/chat/completions"`
  - 有 `image`（base64）→ OpenAI 多模态 `user_content` 数组（text + `data:image/jpeg;base64,...`）；`prompt == "[图片]"` 时替换为固定中文指令
  - 默认系统指令：`你是一个AI绘画提示词转换器，将标签式提示词转换成自然语言描述。`
  - payload：`temperature=0.7, max_tokens=4096, reasoning={enabled:false}`
  - 有 `key` 时加 `Authorization: Bearer {key}`
  - 返回 content 为空时尝试从 `reasoning_content` 反向找答案：按 `\n\n` 切块**倒序**收集，跳过以 `Thinking Process / Analyze / ** / 1.~8. / Wait / Check / Let' / Okay / Count / Total` 开头的块，累计 >500 字停止
  - 最终为空 → 500 `模型返回空内容，请换用非推理模型`
- `/api/llm/unload-model`：POST `{base_url}/api/v1/models/unload`，`{"instance_id": ...}`；失败返回 200 `{"ok":false,"error":...}`

### `src/bind.rs`
- Windows 回收站：`recycle_file(fp)` FFI 调用 `shell32!SHFileOperationW`，`wFunc=3(FO_DELETE)`，`fFlags=0x40|0x4|0x400`，UTF-16 双 null 结尾路径；非 Windows 编译时 fallback `fs::remove_file`
- `api_bind_subdirs`：每路径返回 `[{name:"(根目录)",path,count,root:true}, {name,path,count}, ...]`，子目录名排序，图片计数只统计当前目录直接文件
- `api_bind_scan`：`subfolder` 可选；递归收集图片（扩展名大小写不敏感）；按相对路径去重；按 mtime 降序；URL 用**文件所在父目录**作 `p`（比原版更稳，原版固定 base 会导致子目录图片 URL 失效）；`filename` 原样
- `api_bind_img`：`p/n` 读取文件返回（mime 按扩展名）；不存在 404 `not found`
- `api_bind_delete` / `delete-by-filename`：删除 `meta_cache_key(path)` 对应的 sync 缓存（`_save_sync({ck: None})` 等价删 key），然后送入回收站
- `api_bind_resolve_path`：按文件名（大小写不敏感）在 paths 中递归查找，返回完整 path
- `api_bind_meta`：
  - 缓存：`sync_data["meta_"+md5(fp)[..16]] = {mtime, pos, neg}`；命中（mtime 相等）返回 `cached:true`
  - 解析 PNG 全部 `tEXt` chunk → 取 `prompt`（工作流 JSON）：
    - 找 `CLIPTextEncode / CLIPTextEncodeSD3 / CLIPTextEncodeFlux` 且 `inputs.text` 非空的节点（记录 title）
    - 找 `KSampler / KSamplerAdvanced / KSamplerSelect / Sampler` 的 positive / negative 链路 → 定位对应 CLIP 文本
    - 单 CLIP → 作正面
    - 多 CLIP 无显式 KSampler 引用：按标题/文本前 80 字中是否含 `neg / negative / 负面` 分类，有则分别累加；否则字典序第一个作正面、其余 join `\n` 作负面
  - `parameters` 兜底：第一行正面、第二行负面
  - 结果 `positive/negative` 回写缓存
- `tag-img/serve/{filename}`：只取 basename 防路径穿越；不存在 404 空 body；存在读字节返回
- `tag-img/delete`：删除 `tag_assets/` 中文件；不存在 404 `{"error":"not found"}`

### `src/update.rs`
- `/api/update/changelog`：读 `CHANGELOG.md`，按 `## [` 切分，**取前 3 个非空段**（段 1 是 `# 更新日志` 标题段，与原版一致），每段拼 `"## [" + trim + "\n\n"`，最后整体 trim 返回 `{ok:true, html}`
- `/api/update/install`：对 `[url, ghproxy.com/url, gh.idayer.com/url]` 依次下载（UA `ComfyUI-Grimoire`，120s）；解压 zip 到临时目录，取第一个子目录（排序后）为源；跳 `{"user_data","data","$null",".git"}` 和 `.` 开头项；覆盖到项目根目录：覆盖前旧目录/文件备份到 `user_data/_backup/`；文件被占用（复制失败）时尝试存为 `*.new` 并加入 `warnings`；返回 `{"ok":true,"message":...}`（有 warnings 时 message 为「更新完成（部分文件被占用），请重启服务器」并附带 warnings 数组）；无 warnings 则删除 `_backup`

---

## 五、完整路由表（均可对照 `main.rs`）

### 标签 / 搜索 / 预设
| 方法 | 路径 | Handler | 对应原 Flask |
|---|---|---|---|
| GET | `/api/tags?mode=phrase\|single` | `storage::api_tags` | `/api/tags` |
| GET | `/api/search?q=&mode=` | `storage::api_search` | `/api/search` |
| GET | `/api/presets` | `storage::api_presets_get` | `/api/presets` |
| POST | `/api/presets/save` | `storage::api_presets_save` | `/api/presets/save` |
| DELETE | `/api/presets/delete/{name}` | `storage::api_presets_delete` | `/api/presets/delete/<name>` |
| DELETE | `/api/presets/delete-builtin/{name}` | `storage::api_presets_delete_builtin` | 同名 |
| GET | `/api/presets/export/{name}` | `storage::api_presets_export` | 同名 |
| POST | `/api/presets/import` | `storage::api_presets_import` | 同名 |

### 历史
| 方法 | 路径 | Handler |
|---|---|---|
| GET/POST | `/api/history` | `storage::api_history_get` / `api_history_add` |
| DELETE | `/api/history/clear` | `storage::api_history_clear` |
| DELETE | `/api/history/{name}` | `storage::api_history_delete` |

### 自定义标签 / 冲突规则
| 方法 | 路径 | Handler |
|---|---|---|
| GET | `/api/custom-tags` | `storage::api_custom_tags_get` |
| POST | `/api/custom-tags/save` | `storage::api_custom_tags_save` |
| POST | `/api/tags/conflict-rules` | `storage::api_tags_conflict_rules` |
| POST | `/api/custom-tags/add` | `storage::api_custom_tags_add` |
| POST | `/api/custom-tags/delete` | `storage::api_custom_tags_delete` |
| POST | `/api/custom-tags/edit` | `storage::api_custom_tags_edit` |
| POST | `/api/custom-tags/add-category` | `storage::api_custom_tags_add_category` |
| POST | `/api/custom-tags/delete-category` | `storage::api_custom_tags_delete_category` |
| POST | `/api/custom-tags/delete-subcategory` | `storage::api_custom_tags_delete_subcategory` |
| POST | `/api/custom-tags/add-subcategory` | `storage::api_custom_tags_add_subcategory` |

### ComfyUI（全部 `comfyui.rs`）
| 方法 | 路径 | Handler |
|---|---|---|
| GET | `/api/comfyui/status` | `api_comfyui_status` |
| POST | `/api/comfyui/test-conn` | `api_comfyui_test_conn` |
| POST | `/api/comfyui/set-url` | `api_comfyui_set_url` |
| POST | `/api/comfyui/free-memory` | `api_comfyui_free_memory` |
| GET | `/api/comfyui/workflows` | `api_comfyui_workflows` |
| GET | `/api/comfyui/workflow-size?file=` | `api_comfyui_workflow_size` |
| GET | `/api/comfyui/clip-nodes?file=` | `api_comfyui_clip_nodes` |
| GET | `/api/comfyui/workflow-info?file=` | `api_comfyui_workflow_info` |
| GET | `/api/comfyui/models` | `api_comfyui_models` |
| GET | `/api/comfyui/workflow-params?file=` | `api_comfyui_workflow_params` |
| POST | `/api/comfyui/generate` | `api_comfyui_generate` |
| GET | `/api/comfyui/result/{prompt_id}` | `api_comfyui_result` |
| GET | `/api/comfyui/proxy-image?filename=&subfolder=&type=` | `api_comfyui_proxy_image` |
| GET | `/api/comfyui/image-meta?filename=&subfolder=&type=` | `api_comfyui_image_meta` |
| GET | `/api/comfyui/loadimage-nodes?file=` | `api_comfyui_loadimage_nodes` |
| POST | `/api/comfyui/upload-image`（multipart `file`） | `api_comfyui_upload_image` |

### LLM（`llm.rs`）
| 方法 | 路径 | Handler |
|---|---|---|
| GET | `/api/llm/config` | `api_llm_config_get` |
| POST | `/api/llm/config/save` | `api_llm_config_save` |
| GET | `/api/llm/presets` | `api_llm_presets_get` |
| POST | `/api/llm/presets/save` | `api_llm_presets_save` |
| POST | `/api/llm/translate` | `api_llm_translate` |
| POST | `/api/llm/unload-model` | `api_llm_unload_model` |

### 同步（`sync.rs`）
| 方法 | 路径 | Handler |
|---|---|---|
| GET / POST | `/api/user/sync` | `api_user_sync_get` / `api_user_sync_save` |

### 绑定路径 / 图片 / 标签图片（`bind.rs`）
| 方法 | 路径 | Handler |
|---|---|---|
| POST | `/api/bind/subdirs` | `api_bind_subdirs` |
| POST | `/api/bind/scan` | `api_bind_scan` |
| GET | `/api/bind/img?p=&n=` | `api_bind_img` |
| POST | `/api/bind/delete` | `api_bind_delete` |
| POST | `/api/bind/delete-by-filename` | `api_bind_delete_by_filename` |
| POST | `/api/bind/resolve-path` | `api_bind_resolve_path` |
| POST | `/api/bind/meta` | `api_bind_meta` |
| POST | `/api/tag-img/save` | `api_tag_img_save` |
| GET | `/api/tag-img/serve/{filename}` | `api_tag_img_serve` |
| POST | `/api/tag-img/delete` | `api_tag_img_delete` |

### 更新（`update.rs`）
| 方法 | 路径 | Handler |
|---|---|---|
| POST | `/api/update/install` | `api_update_install` |
| GET | `/api/update/changelog` | `api_update_changelog` |

### MCP（`mcp.rs` + `mcp_tools.rs`）
| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/mcp` | MCP Streamable HTTP JSON-RPC 2.0（工具/资源/提示词；默认仅本机） |
| OPTIONS | `/mcp` | CORS 预检（仅本机 Origin） |

### 诊断 / 运行日志（`diag.rs` + `main.rs`）
| 方法 | 路径 | Handler |
|---|---|---|
| GET | `/diag` | 303 跳转到 `/diag.html` |
| GET | `/api/diag` | `diag::api_diag` |
| GET | `/api/diag/logs?limit=200` | `diag::api_diag_logs` |
| POST | `/api/diag/logs/clear` | `diag::api_diag_logs_clear` |


### 静态资源（`main.rs` fallback）
- `GET /` → `static/index.html`
- `GET /{file}` → `static/{file}`（如 `/app.js`、`/app-core.js`、`/i18n.js`、`/style.css`、`/three.min.js`、`/diag.html` 等）

---

## 六、原版行为对齐要点（踩坑记录）

1. **`serde_json` 必须 `preserve_order`**：`/api/comfyui/workflow-params` 及 generate 的 `widgets_values` 映射依赖 JSON 对象输入顺序，排序后映射会错位。
2. **`/api/tag-img/save` 用 `{COMFYUI}/view?...`**，而 `/api/comfyui/proxy-image` 与 `image-meta` 用 `{COMFYUI}/api/view?...`，两者不同，与原版保持一致（不要"修正"）。
3. **`/api/comfyui/result` 的图片 URL** 指向 `/api/comfyui/proxy-image?filename=...&subfolder=...&type=...`，参数需 `quote` 编码。
4. **错误体两种风格**：多数接口错误是 `{"error": "..."}`（`resp::err`/`status_json`）；但 `/api/bind/delete`、`/api/bind/delete-by-filename`、`/api/bind/resolve-path`、`/api/bind/meta`、`/api/llm/unload-model`、`/api/llm/translate` 局部场景、`/api/comfyui/status` 等有 `{"ok": false, "error": ...}`，别混用。
5. **HTTP 状态码**：原版不少接口用 200 + `{"error": ...}` 表示失败（如 bind 系列、`/api/comfyui/workflow-params` 缺参返回 400、`api_comfyui_status` 返回 200 等）。前端 `api()` 主要读 `r.ok`，不要随意改状态码。
6. **`write_json` 原子写**：`.tmp` + rename，防止并发/中断损坏 JSON（原版修复过批量删除把 tags.json 写坏的问题）。
7. **删除标签逻辑（`/api/custom-tags/delete`）**：先改并**无条件写** `custom_tags.json`，再改 `tags.json`；`tags.json` 命中时清理空子类（保留有 tags 的）和空分类（保留 subcategories 非空的）；只有 `deleted` 为真才写 `tags.json` 并返回 ok，否则 404。
8. **新建子分类回退**：`custom_tags.json` 找不到大类时从 `data/tags.json` 查找，存在则自动在 `custom_tags.json` 中创建 `{name, subcategories: []}` 骨架再添加子类；仍不存在才 404「大类不存在」。
9. **`/api/user/sync` 合并**：只对"新旧值都是对象"的键做浅合并，`null` 值最终删除该 key，不是存储 null。
10. **`/api/update/changelog`** 把 `# 更新日志` 标题也算作一段（取切分后前 3 个非空段），输出含 `## [# 更新日志` 字样是正常现象。
11. **`/api/bind/scan` 的 URL**：Rust 版用文件实际父目录生成 `p` 参数（修复原版子目录扫描后图片地址失效的问题），其余保持原版返回字段不变。
12. **回收站**：仅 Windows 使用 `SHFileOperationW`（`allowundo` 进回收站）；非 Windows fallback 直接删除（仅为可编译，未验证）。
13. **静态资源缓存**：仅 `.js` 返回 `no-store`（对应 Flask `after_request` 只对 javascript content-type 处理）。
14. **`/api/presets/save` 的文件名**：`safe_filename` 过滤非法字符，时间字段用 `now_datetime()`；预设结构 `{name, tags, weights, negative_tags, negative_weights, created}`。
15. **`/api/history`**：文件名 `%Y%m%d_%H%M%S.json`（同秒会覆盖，与原版一致）；GET 按文件名倒序，最多 50 条，附加 `_filename`。
16. **前端调用注意**：`static/app.js` 中大量 `fetch`/`api()` 依赖返回 JSON 字段名（如 `/api/tags` 返回 `{categories:[{name, subcategories:[{name, tags:[{en, zh,...}]}]}]}`），修改前先对照 `app.js` 的消费处。

---

## 七、已完成的验证

- `cargo build`（debug）与 `cargo build --release`：编译成功、零警告
- 手动/脚本冒烟（dev + release 二进制）：
  - `GET /`、`/app.js`、`/app-core.js`、`/i18n.js`、`/style.css`、`/three.min.js` → 200 且 MIME 正常（`/app.js` 255602 字节与源一致）
  - `/api/tags?mode=phrase`、`/api/tags?mode=single`、`/api/search` → 200 且数据正确（phrase 合并结果约 278KB）
  - `/api/presets`、保存/导出/删除；`/api/history` 增/查/清空
  - `/api/custom-tags/add`（成功 & 重复标签 400）、`edit`、`delete`、`add-category`、`add-subcategory`（内置大类回退成功）、`delete-subcategory`、`delete-category`
  - `/api/comfyui/workflows`、`workflow-size`、`clip-nodes`、`workflow-info`、`workflow-params`、`loadimage-nodes`（无 ComfyUI 情况下均 200 按预期输出）
  - `/api/comfyui/status`（离线 `{online:false}`）、`models`（无 ComfyUI 返回各字段空数组 + error 字符串）
  - `/api/bind/subdirs`、`scan`、`img`（读取 `screenshots/main.png` 成功 1.67MB image/png）、`resolve-path`、`meta`（PNG 无元数据返回 `{ok:true, positive:"", negative:""}`）
  - `/api/user/sync` POST/GET、浅合并语义、`null` 删除 key
  - `/api/tags/conflict-rules`（空规则写回成功，测试后已从原项目恢复 `data/tags.json`）
  - `/api/llm/translate` 缺参 400、`/api/llm/unload-model` 缺参 400、`/api/update/changelog` 200
- 测试产生的 `user_data/` 已删除，待运行时自建

### 尚未实测（有需要时配合真实服务测试）
- 真实 ComfyUI 下的 `/api/comfyui/generate`、`result`、`proxy-image`、`image-meta`、`upload-image`、`models`、`free-memory`
- 真实 LM Studio / Ollama 下的 `/api/llm/translate`、`unload-model`
- 回收站删除（建议用一个临时目录文件测试；注意不可对原项目文件操作）
- `/api/update/install`（需指向真实 zip 源，避免误覆盖本机项目）
- 完整前端页面操作（标签选择/随机/保存预设/相册/移动端适配等）——建议用浏览器实际跑一遍

---

## 八、后续待办 / 可继续方向（给新对话参考）

1. **启动脚本 / 打包**（已完成）：`start-rs.bat` 一键启动并自动打开浏览器；`package.bat` / `package.ps1` 生成 `dist/SuperGrimoire-Rust-v1.2.0.zip`（含 exe、static、data、workflows、启动脚本、文档）。
2. **日志与诊断**（已完成）：`src/logger.rs` 写 `user_data/logs/app.log`（2MB 滚动 × 5 份）；`/diag.html` 诊断页 + `/api/diag`、`/api/diag/logs`、`/api/diag/logs/clear`。
3. **前端**：`static/` 基于原版 v1.0.83，Rust 版已改动 `index.html`（标题/标题栏版本号、设置弹窗诊断入口、app.js 缓存参数）、`app.js`（`CURRENT_VERSION='1.2.0'`）并新增 `diag.html`；若后续原版前端改动需手工同步。可考虑把前端资源 `include_dir!` / `rust-embed` 嵌进二进制。
4. **版本更新同步**：当前版本 `1.2.0`；发版需同步 `Cargo.toml`、`static/index.html`（标题与标题栏）、`static/app.js`（`CURRENT_VERSION`）、`CHANGELOG.md`、`README.md`、`PROJECT_SUMMARY.md`、`DEV.md`、`新手必读.txt` 与 Git 标签 `vX.Y.Z`；运行时版本号由 `env!("CARGO_PKG_VERSION")` 读取。前端「检查更新」仍指向原仓库，后续可改为 Rust 分支 / Release 源。
5. **自动化测试**：接口回归/安全用例目前为临时脚本，建议沉淀为 `tests/`（纯函数单元测试 + `tower::ServiceExt` 路由集成测试）。
6. **接口一致性**：Rust 版已补齐原版差异与安全修复（详见 CHANGELOG）。
7. **可选新功能**：图片缩略图服务、生图任务服务端持久化与刷新恢复、出图参数一键复用、PWA、数据整体备份/迁移、局域网访问口令等。
8. **性能**：目录扫描已改 `spawn_blocking`、标签库已加内存缓存、文件已改流式；大目录/大量图片可进一步加缩略图缓存。
9. **代码整理**：`bind.rs` 中 `_unused_read_json`、`comfyui.rs` 中 `_now_suffix`、`storage.rs` 中 `_unused_map` 为占位函数，可清理。
10. **版本控制**：`超级魔导书-rs/` 已 `git init`，分支 `rust`；`.gitignore` 忽略 `/target`、`/user_data`、`/dist`、`*.tmp`。

---


## 九、调试速查

```bash
# 编译
cargo build
cargo build --release

# 启动（默认 5802）
cargo run --release
# 指定端口 / 根目录
GRIMOIRE_PORT=5803 GRIMOIRE_HOME="e:/AI 001/超级魔导书-rs" ./target/release/super-grimoire.exe
```

- 健康检查：`curl http://127.0.0.1:5802/api/tags?mode=phrase | head -c 200`
- ComfyUI 状态：`curl http://127.0.0.1:5802/api/comfyui/status`
- 工作流列表：`curl http://127.0.0.1:5802/api/comfyui/workflows`
- 前端页面：浏览器打开 `http://127.0.0.1:5802/`
- 注意：如果之前跑着原版 Python 服务（同一 5802 端口），先停掉再跑 Rust 版；测试完成后记得关闭后台测试进程。
- 原版源码只读参考：`e:/AI 001/超级魔导书/server.py`（1670 行）；原版前端 `e:/AI 001/超级魔导书/static/`。

---

## 十、启动 / 打包 / 日志 / 诊断（v1.1.0 新增）

### 一键启动 `start-rs.bat`
- 优先运行同目录 `super-grimoire.exe`，否则 `target\release\super-grimoire.exe`
- 延迟 1.5 秒自动打开浏览器（`GRIMOIRE_NO_BROWSER=1` 可关闭）；显示本机/局域网访问地址、诊断页与日志路径
- `GRIMOIRE_NO_PAUSE=1` 时进程退出后不暂停（自动化测试用）

### 打包分发 `package.bat` / `package.ps1`
- `powershell -NoProfile -ExecutionPolicy Bypass -File .\package.ps1 [-SkipBuild] [-Offline]`
- 读取 `Cargo.toml` 版本 → 阶段目录 `dist\SuperGrimoire-Rust-v<版本>\` → `dist\SuperGrimoire-Rust-v<版本>.zip`
- 包内容：`super-grimoire.exe`、`start-rs.bat`、`static/`、`data/`、`workflows/`、`CHANGELOG.md`、`README.md`、`PROJECT_SUMMARY.md`、`新手必读.txt`
- 解压后双击 `start-rs.bat` 即可运行（exe 自动探测同目录 `static/index.html`）

### 运行日志 `src/logger.rs`
- 文件：`user_data/logs/app.log`（单文件 2MB 自动滚动，保留 `app.log.1` ~ `app.log.4`）
- 记录点：启动参数与路径、标签缓存加载、生图提示词注入（正负节点）/宽高覆盖/随机种子/提交结果/失败、回收站删除、图片上传、标签图片保存/删除、LLM 请求与错误、更新安装、JSON 写盘失败等（不记录 API Key）

### 诊断页 `/diag.html` + 诊断接口
- 页面：`static/diag.html`（自包含页面），`/diag` 303 跳转；主界面「界面设置」弹窗内新增「🩺 诊断日志」入口
- `GET /api/diag`：应用信息（版本/启动时间/运行时长/PID/端口/系统/标签缓存）、路径、存储统计（user_data/标签图片/预设/历史/同步记录/日志文件）、ComfyUI 在线与延迟、健康检查列表
- `GET /api/diag/logs?limit=200`：最近日志行 + 日志文件信息
- `POST /api/diag/logs/clear`：清空日志并写入一条清空记录

---

## 十一、MCP 智能体接口（v1.2.0 新增，`src/mcp.rs` + `src/mcp_tools.rs`）

- 端点：`POST /mcp`（Streamable HTTP，无状态，响应 `application/json`；通知返回 `202 Accepted`）；`OPTIONS /mcp` 处理本机 CORS 预检
- 接入方式：MCP 客户端配置 URL `http://127.0.0.1:5802/mcp`；默认仅允许回环地址访问，`GRIMOIRE_MCP_ALLOW_REMOTE=1` 可开放给局域网；Origin 校验只允许本机来源（防 DNS rebinding）
- 能力：`tools`（55 个工具）、`resources`（6 个只读资源）、`prompts`（2 个提示词模板）；协议版本回显客户端 `protocolVersion`（默认 `2025-06-18`）
- 实现方式：工具内部通过 `st.http` 请求自身 `http://127.0.0.1:<GRIMOIRE_PORT>/api/*`，复用全部现有处理逻辑（标签缓存失效、严格 JSON 校验、路径穿越防护、运行日志、回收站等）；因此服务必须处于运行状态（stdio 模式未实现，仅 Streamable HTTP）
- 标签创建：`create_tag` 对应 `/api/custom-tags/add`（分类/子类不存在自动创建）；`create_subcategory` 支持内置大类回退；`list_tag_categories` 返回精简分类树摘要；`get_tags` 支持分类/子类过滤与分页
- 生图链路：`generate_image`（可自动拼接 `--neg`）→ `wait_for_generation`（内部轮询 `/api/comfyui/result/<id>`，默认 60s / 1.5s 间隔，超时返回 `status=timeout`）
- 测试：2026-12-19 完成 115 项 MCP 专项测试（协议握手、安全边界、批量请求、全部工具分组、假 ComfyUI/LLM 桩验证、资源/提示词、日志），全部通过
