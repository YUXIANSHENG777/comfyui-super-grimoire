# 超级无敌魔导书 — Rust 版（v1.1.0）

> AI 绘画提示词组合器：标签浏览、随机组合、AI 润色、批量生图，后端使用 Rust（axum + tokio）重写，前端与原版发布版功能一致并扩展了运行日志、诊断页、一键启动与打包分发。

- 本仓库 `rust` 分支为 Rust 版本；`main` 分支为 Python(Flask) 原版。
- 服务监听 `0.0.0.0:5802`（手机同 WiFi 可访问），默认数据全部保存在本目录 `user_data/`。

## 快速开始

### 方式一：分发包（推荐给普通用户）

下载/获取 `SuperGrimoire-Rust-v1.1.0.zip`，解压后双击 `start-rs.bat` 即可（无需安装 Python）：

1. 自动打开浏览器访问 <http://127.0.0.1:5802>
2. 关闭命令行窗口或按 `Ctrl+C` 停止服务
3. 首次运行会自动创建 `user_data/`（用户数据），覆盖升级不会丢失

### 方式二：从源码构建运行

```bash
cargo build --release
cargo run --release
# 或直接运行：target\release\super-grimoire.exe
```

启动后访问 <http://127.0.0.1:5802>，诊断页 <http://127.0.0.1:5802/diag.html>。

### 一键启动脚本 `start-rs.bat`

- 优先运行同目录 `super-grimoire.exe`，否则运行 `target\release\super-grimoire.exe`
- 启动后延迟 1.5 秒自动打开浏览器（设置 `GRIMOIRE_NO_BROWSER=1` 可跳过）
- 自动显示本机与局域网（手机）访问地址
- `GRIMOIRE_NO_PAUSE=1` 时退出后不暂停（供脚本/自动化使用）

### 打包分发

双击 `package.bat` 或执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\package.ps1
# 可选：-SkipBuild 跳过编译；-Offline 离线编译
```

产物在 `dist/`：

```
dist/
├── SuperGrimoire-Rust-v1.1.0/        # 免安装目录（解压即用）
└── SuperGrimoire-Rust-v1.1.0.zip     # 分发压缩包
```

包内包含：`super-grimoire.exe`、`start-rs.bat`、`static/`、`data/`、`workflows/`、`CHANGELOG.md`、`README.md`、`新手必读.txt`、`PROJECT_SUMMARY.md`。

## 环境变量

| 变量 | 默认 | 说明 |
|------|------|------|
| `GRIMOIRE_HOME` | 自动探测 | 项目根目录（探测顺序：环境变量 → 当前目录含 `static/index.html` → 可执行文件向上 4 级） |
| `GRIMOIRE_PORT` | `5802` | 监听端口 |
| `GRIMOIRE_NO_BROWSER` | 未设置 | 设置后 `start-rs.bat` 不自动打开浏览器 |
| `GRIMOIRE_NO_PAUSE` | 未设置 | 设置后 `start-rs.bat` 退出时不等待按键 |

## 运行日志与诊断页

- 日志文件：`user_data/logs/app.log`（单文件 2MB 自动滚动，保留 `app.log.1` ~ `app.log.4`）
- 记录内容：服务启动/监听、标签缓存加载、生图提示词注入（正负节点）、宽高覆盖、随机种子、提交结果与 ComfyUI 错误、回收站删除、图片上传、LLM 请求与错误、更新安装、写盘失败等（不记录 API Key）
- 诊断页：<http://127.0.0.1:5802/diag.html>（`/diag` 自动跳转；主界面「界面设置」弹窗内也有「🩺 诊断日志」入口）
  - 展示：版本/启动时间/运行时长/PID/端口/系统、路径、存储统计（user_data、标签图片、预设、历史、同步记录、日志文件）、标签缓存状态、ComfyUI 在线状态与延迟、健康检查
  - 日志：可切换最近 100/200/500/1000 行、自动刷新（5s）、自动滚动、清空日志
- 诊断接口：
  - `GET /api/diag` — 汇总诊断信息
  - `GET /api/diag/logs?limit=200` — 最近日志行与日志文件列表（limit 范围 1~2000）
  - `POST /api/diag/logs/clear` — 清空日志（会写一行清空记录）

## 构建与依赖

- [axum](https://github.com/tokio-rs/axum) 0.8 + tokio 1（HTTP 服务）
- serde_json（需 `preserve_order`，保证工作流 widget 映射顺序）
- rusqlite（bundled SQLite，兼容原版 `user_data/sync.db`）
- reqwest 0.12（ComfyUI / LLM / 更新下载）
- zip 2（更新解压）、chrono、md5、url、tokio-util（流式文件）、httpdate（HTTP 缓存头）
- Windows 回收站：`shell32!SHFileOperationW` FFI
- 发布配置：`opt-level=3`、`lto="thin"`、`strip=true`

## 模块结构

| 文件 | 职责 |
|------|------|
| `src/main.rs` | 入口、路由注册、静态文件兜底、启动参数与日志 |
| `src/state.rs` | 全局状态（路径、端口、ComfyUI URL、SQLite、HTTP 客户端、标签缓存、启动时间） |
| `src/util.rs` | JSON 原子读写（严格解析）、URL 编码、时间、MD5、随机数、文件遍历 |
| `src/resp.rs` | 响应辅助（`ok` / `ok_bytes` / `err` / `status_json`） |
| `src/serve.rs` | 文件响应：流式发送、ETag/Last-Modified/304、单段 Range |
| `src/logger.rs` | 轻量文件日志（2MB 滚动、读取尾部、清空） |
| `src/diag.rs` | 诊断接口（`/api/diag*`） |
| `src/storage.rs` | 标签库缓存/搜索、预设、历史、自定义标签、冲突规则 |
| `src/sync.rs` | SQLite 同步数据（`/api/user/sync`） |
| `src/comfyui.rs` | ComfyUI 全部接口（工作流解析/生成/轮询/代理/上传） |
| `src/llm.rs` | LLM 配置/预设/润色/卸载模型 |
| `src/bind.rs` | 绑定路径扫描、回收站删除、PNG 元数据解析、标签图片持久化 |
| `src/update.rs` | 更新安装与更新日志 |

## 接口概览

在保持原版全部 `/api/*` 路由兼容的基础上，新增：

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/diag` | 303 跳转到 `/diag.html` |
| GET | `/api/diag` | 诊断汇总（应用/路径/存储/ComfyUI/健康检查/标签缓存） |
| GET | `/api/diag/logs?limit=200` | 最近运行日志与日志文件信息 |
| POST | `/api/diag/logs/clear` | 清空运行日志 |

## 数据目录

运行时自动创建 `user_data/`：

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
├── logs/                # 运行日志（app.log 及滚动文件）
└── _backup/             # 自动更新时的临时备份（成功后删除）
```

## 前端说明

`static/` 基于原版 v1.0.83 前端，Rust 版新增：
- `static/diag.html` 诊断与日志页
- `static/index.html` 设置弹窗内「🩺 诊断日志」入口、标题/版本号更新
- `static/app.js` 中 `CURRENT_VERSION='1.1.0'`

> 注意：前端工具栏「检查更新」目前仍请求原仓库（`YUXIANSHENG777/comfyui-super-grimoire`）的版本源；Rust 分支请以 GitHub `rust` 分支 / Release 分发包为准，避免直接使用旧更新通道覆盖程序文件。

## 已知事项

- 完整开发/交接说明见 `DEV.md`，架构概览见 `PROJECT_SUMMARY.md`，新手上手见 `新手必读.txt`。
- 更新安装接口保留原版逻辑，以 zip 分发结构直接覆盖程序文件；正在运行的 exe 被占用时会存为 `.new` 并提示。
