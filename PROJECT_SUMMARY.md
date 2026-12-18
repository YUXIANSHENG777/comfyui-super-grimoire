# 超级无敌魔导书 — 项目架构总结（Rust 版 v1.2.0）

面向 Stable Diffusion / ComfyUI 的标签浏览、随机组合、AI 润色、批量生图全功能 Web 工具。桌面/手机双端适配，数据通过后端 JSON 文件 + SQLite 同步存储。

- 仓库分支：`rust` 为 Rust 后端版本（本分支），`main` 为 Python + Flask 原版
- 当前版本：**v1.2.0**（2026-12-19）
- 监听地址：`0.0.0.0:5802`（`GRIMOIRE_PORT` 可覆盖）

---

## 一、技术栈

| 层 | 技术 | 说明 |
|---|---|---|
| 后端 | Rust + axum 0.8 + tokio 1 | 单可执行文件 `super-grimoire.exe`，模块化后端 |
| 前端 | 原生 JS（零框架） | `static/` 基于原版 v1.0.83 前端，新增 `diag.html` 诊断页与入口 |
| 存储 | SQLite（rusqlite bundled）+ JSON 文件 | `user_data/sync.db` + `user_data/*.json`，兼容原版数据格式 |
| AI 润色 | OpenAI 兼容 API | 支持 LM Studio / Ollama / 自定义，配置与预设存 `user_data/` |
| 生图 | ComfyUI REST API | 工作流解析、正负提示词注入、轮询历史、图片代理、上传 |
| HTTP 客户端 | reqwest 0.12 | `http`（no_proxy，本地直连）/ `http_dl`（遵循系统代理，更新下载） |
| 其他依赖 | serde_json（preserve_order）、tokio-util、httpdate、zip、chrono、md5、url | 流式文件/条件缓存、自动更新、时间、MD5、URL 编码 |
| 平台 | Windows 回收站 | `shell32!SHFileOperationW` FFI（非 Windows 退化为直接删除） |

---

## 二、目录结构

```
超级魔导书-rs/
├── Cargo.toml / Cargo.lock
├── src/                      # Rust 后端源码
├── static/                   # 前端（原版静态资源 + diag.html）
├── data/                     # 标签库（tags.json / tags_single.json / custom_tags.json）
├── workflows/                # ComfyUI 工作流 JSON
├── user_data/                # 运行时自动创建的用户数据（不随包分发）
├── start-rs.bat              # 一键启动（自动打开浏览器）
├── package.bat / package.ps1 # 打包分发脚本（产物在 dist/）
├── CHANGELOG.md              # 更新日志（/api/update/changelog 读取）
├── README.md                 # 使用与构建说明
├── DEV.md                    # 开发/交接文档
├── PROJECT_SUMMARY.md        # 本文件
└── 新手必读.txt               # 新手上手教程
```

---

## 三、后端模块

| 文件 | 职责 |
|---|---|
| `src/main.rs` | 入口、路由注册、静态文件兜底、`/diag` 跳转、启动日志 |
| `src/state.rs` | AppState（路径、端口、ComfyUI URL、SQLite、HTTP 客户端、标签缓存、启动时间）、旧数据迁移 |
| `src/util.rs` | JSON 原子读写（`parse_body_strict` 严格解析）、quote、时间、MD5、随机数、文件遍历 |
| `src/resp.rs` | 响应辅助（`ok` / `ok_bytes` / `err` / `status_json`） |
| `src/serve.rs` | 文件响应：流式发送、ETag/Last-Modified/304、单段 Range 206/416 |
| `src/logger.rs` | 运行日志：`user_data/logs/app.log`，2MB 滚动保留 4 份历史，读取尾部与清空 |
| `src/diag.rs` | 诊断接口 `/api/diag`、`/api/diag/logs`、`/api/diag/logs/clear` |
| `src/storage.rs` | 标签库缓存/搜索、预设、历史、自定义标签、冲突规则 |
| `src/sync.rs` | SQLite 同步数据（`/api/user/sync`，对象浅合并、null 删除） |
| `src/comfyui.rs` | ComfyUI 全部接口（工作流/生成/轮询/代理/上传） |
| `src/llm.rs` | LLM 配置/预设/润色/卸载模型 |
| `src/bind.rs` | 绑定路径扫描、回收站删除、PNG 元数据解析、标签图片持久化 |
| `src/update.rs` | 自动更新安装、更新日志 |

---

## 四、主要能力与新增特性（v1.2.0）

- 兼容原版全部 `/api/*` 接口、返回结构与错误体风格；SQLite / user_data 目录格式兼容
- 标签库内存缓存 + 预序列化 JSON；静态与图片文件流式发送、ETag/304/Range
- 运行日志：启动、标签缓存加载、生图注入/宽高覆盖/随机种子/提交结果/错误、回收站、上传、LLM 请求、更新、写盘失败等
- 诊断页 `/diag.html`（设置弹窗「🩺 诊断日志」入口）：应用信息、路径、存储统计、标签缓存、ComfyUI 延迟、健康检查、日志查看/清空
- 一键启动 `start-rs.bat`；打包分发 `package.bat` / `package.ps1` → `dist/SuperGrimoire-Rust-v1.2.0.zip`
- 智能体接入 MCP：`POST /mcp`（Streamable HTTP），55 个工具（标签查询/自定义标签增删改/预设/历史/同步/ComfyUI/绑定图片/LLM/诊断）+ 6 个资源 + 2 个提示词，默认仅本机可访问
- 安全与健壮性：静态/预设/历史/工作流路径穿越防护，非法 JSON 不写盘，请求体上限 256MB，回收站删除修复

---

## 五、数据目录

```
user_data/
├── custom_tags.json     # 自定义标签
├── comfyui_config.json  # ComfyUI 地址
├── llm_config.json      # LLM 配置
├── llm_presets.json     # 润色预设
├── sync.db              # SQLite 同步数据
├── presets/             # 预设组合
├── history/             # 生图记录
├── tag_assets/          # 标签卡片图片持久化
├── logs/                # 运行日志 app.log(.1~.4)
└── _backup/             # 自动更新时的临时备份（成功后删除）
```

---

## 六、构建、运行与打包

```bash
cargo build --release
cargo run --release
# 或双击 start-rs.bat
# 打包：双击 package.bat 或 powershell -File .\package.ps1 [-SkipBuild] [-Offline]
```

环境变量：`GRIMOIRE_HOME`（项目根目录）、`GRIMOIRE_PORT`（默认 5802）、`GRIMOIRE_NO_BROWSER`、`GRIMOIRE_NO_PAUSE`。

版本同步位置：`Cargo.toml`、`static/index.html`（标题与标题栏 span）、`static/app.js`（`CURRENT_VERSION`）、`CHANGELOG.md`、`README.md`、`PROJECT_SUMMARY.md`、`DEV.md`、`新手必读.txt`、Git 标签 `vX.Y.Z`；运行时版本由 `env!("CARGO_PKG_VERSION")` 读取。
