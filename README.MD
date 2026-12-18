# 简程 FlowTask

> 本地优先的 Vibe Coding 任务调度中心 — 不依赖云端、不泄露代码、完全可控的 AI 编程任务调度

本项目现在只包含 **Electron 本地桌面端**：桌面应用内嵌完整的 NestJS 后端与本地 SQLite 数据库，无需部署服务器即可离线运行全部功能。

---

## 📖 项目简介

FlowTask 专为 **Vibe Coding / 独立开发者** 打造。它将大型项目拆解为可独立执行的任务单元，让 AI 通过 REST API 或 MCP 按序获取任务、逐项执行，并对照验收标准逐层验收：

```
模糊想法 → [头脑风暴构思] → 确认方案 → 项目拆解 → 任务分发
                                              → Vibe Coding 逐项执行
                                              → 任务级验收
                                                   ├── 通过 → 任务完成
                                                   └── 未通过 → 生成问题清单
                                                                  ↓
                                                            逐问题修复与验收
                                                                  ↓
                                                            全部修复 → 重新验收任务
```

- **头脑风暴构思**：需求模糊时先与 AI 发散补充、对比方案、确认边界，再一键生成任务树
- **任务树拆解**：无限层级任务、优先级、标签、依赖、执行顺序（`executionOrder`）与阻塞深入（`blockDeep`）
- **双层验收闭环**：任务级验收标准 + 问题级验收标准
- **问题清单与混合验收**：AI 自验、用户抽查、人工验收三种方式
- **MCP 集成**：内置 MCP Server（stdio / http / sse），可直接接入 Cursor、Trae 等 AI IDE
- **多厂商大模型**：OpenAI、Anthropic、Gemini、DeepSeek、通义千问、文心一言、智谱 GLM、Kimi、Agnes 等

---

## ✨ 核心功能

### 任务管理与调度

- 任务树 CRUD、批量修改优先级/状态、批量移动、批量删除（二次确认）
- 验收标准的管理与统计
- 项目 JSON 导入导出（含 ID 映射与 `executionOrder` 引用重建）
- `GET /api/tasks/next` 按「深度优先 + executionOrder + blockDeep」返回下一个待执行任务
- 任务依赖 CRUD、问题清单 CRUD、状态流转校验

### 验收与问题闭环

- 任务验收未通过时生成结构化问题清单，每个问题带独立验收标准
- 问题状态流转：`pending → fixing → verified → completed`
- 混合验收接口：`self-check` / `spot-check` / `manual-verify`
- 验收记录查询、配置管理与上下文追加
- 任务验收支持 `criteriaCheckResult` 硬校验，阻止跳过未通过标准

### AI 能力

- 统一适配器层接入 10+ 大模型厂商，支持流式/非流式对话、思考链、工具调用
- AI 对话拆解预览与任务树生成
- 头脑风暴节点树、方案 fork、AI 历史、最终方案与任务映射
- 语音会话：WebSocket 实时 ASR 与 TTS（Edge TTS / Piper）
- 文件上传解析：文本、Word、Excel、PowerPoint、图片

### 桌面体验与安全

- 本地 SQLite（better-sqlite3，零配置）
- 系统托盘、桌面悬浮窗/悬浮球、到期提醒与系统通知
- 自动更新（electron-updater，支持跳过版本、关键更新）
- 开放本地服务 API 开关（127.0.0.1 / 0.0.0.0）
- AI 安全机制：接口白名单/黑名单、调用限流、操作日志、快照与回滚、字段级更新限制
- MCP 服务管理、日志与 AI IDE 配置生成

---

## 🏗️ 系统架构

```
┌──────────────────────────────────────────────────────────┐
│                   Electron 桌面端                         │
│                                                          │
│  ┌──────────────┐   IPC / HTTP   ┌───────────────────┐   │
│  │ Vue 3 渲染进程 │ ◄───────────► │  Electron 主进程    │   │
│  │ (Element Plus)│               │  托盘 / 悬浮窗 / 更新 │   │
│  └──────────────┘               └─────────┬─────────┘   │
│                                           │ 进程内启动       │
│                                 ┌─────────▼─────────┐     │
│                                 │ 内嵌 NestJS 服务    │     │
│                                 │ (electron/src/server)│    │
│                                 └─────────┬─────────┘     │
│                                           │               │
│                                 ┌─────────▼─────────┐     │
│                                 │  本地 SQLite       │     │
│                                 └───────────────────┘     │
└──────────────────────────────────────────────────────────┘
          ▲                                      │
          │ MCP (stdio/http/sse)                 │ REST API
          │                                      ▼
   AI IDE (Cursor / Trae / Windsurf)     大模型厂商 API
```

- 渲染进程通过 `window.api`（preload）调用主进程能力，通过 HTTP 访问内嵌服务（`http://localhost:{port}/api`）
- 业务代码位于 `electron/src/server`，由 TypeScript 独立编译到 `out/server`，Electron 主进程通过 `require('../server/bootstrap')` 启动

---

## 🛠️ 技术栈

| 层 | 技术 |
|---|---|
| 桌面 | Electron 33、Vue 3.5、Vite 6、Pinia 2.3、Element Plus 2.9、Vue Router 4 |
| 后端 | NestJS 11、TypeORM 1.0、better-sqlite3、WebSocket、multer |
| 可视化 | Vue Flow（头脑风暴画布）、Mind-elixir（思维导图） |
| AI | 多厂商适配器、OpenAI 兼容协议、SSE 流式 |
| 语音 | Edge TTS、Piper TTS、FunASR / Whisper ASR |
| 打包 | electron-builder（Windows NSIS） |

---

## 📁 项目结构

```
FlowTask/
├── electron/                       # 桌面端（唯一应用）
│   ├── src/
│   │   ├── main/                   # 主进程
│   │   │   ├── index.ts            # 窗口、托盘、悬浮窗、IPC、生命周期
│   │   │   ├── mcp/                # MCP Server（stdio/http/sse）
│   │   │   └── updater/            # 自动更新
│   │   ├── preload/                # 预加载脚本（contextBridge API）
│   │   ├── renderer/               # Vue 3 渲染进程
│   │   │   └── src/{api,components,composables,router,stores,styles,utils,views}
│   │   └── server/                 # 内嵌 NestJS 后端
│   │       ├── app.module.ts       # 模块装配（SQLite 数据源）
│   │       ├── bootstrap.ts        # 启动/停止/监听地址切换
│   │       ├── paths.ts            # 数据目录解析
│   │       ├── server-config.ts    # 监听地址持久化
│   │       ├── common/             # 守卫、拦截器、中间件
│   │       ├── database/           # SQLite 配置
│   │       ├── entities/           # TypeORM 实体
│   │       └── modules/            # 业务模块
│   ├── scripts/                    # 更新发布脚本
│   ├── resources/                  # 应用图标
│   └── package.json
├── docs/                           # 设计文档与更新发布文档
│   ├── execution-flow-design.md
│   ├── voice-brainstorm-design.md
│   └── updates/                    # 自动更新协议与部署文档
├── resources/                      # 图标资源
└── README.MD
```

---

## 🚀 快速开始

### 环境要求

- Node.js >= 18
- npm >= 9

### 运行桌面端

```bash
cd electron
npm install
npm run dev     # 编译内嵌后端 + MCP，启动 Electron 热重载
```

### 构建与打包

```bash
cd electron
npm run typecheck
npm run build          # 类型检查 + 编译 server + 编译 MCP + 构建前端
npm run build:win      # 打包 Windows 安装包（NSIS）
npm run build:win:x64  # 打包 Windows x64 安装包
```

构建产物位于 `electron/dist/release/`。

> 内嵌后端使用独立 tsconfig（`electron/src/server/tsconfig.json`）编译到 `electron/out/server/`，因此修改后端代码后需要重新执行 `npm run build:server`。

---

## 💾 数据存储

- 数据库：SQLite，默认位于 Electron `userData` 目录下的 `flowtask.db`
- 可通过环境变量覆盖：
  - `FLOWTASK_DATA_DIR`：数据目录（数据库与配置文件）
  - `DB_SQLITE_PATH`：SQLite 数据库完整路径
  - `DB_LOGGING=true`：开启 SQL 日志
- 配置文件：`server-config.json`、`update-config.json`、`ai-whitelist-config.json` 等均保存在数据目录
- 历史版本若曾使用 PostgreSQL 数据库，升级前请先在旧版本中通过项目导出 JSON 备份数据；桌面端只使用本地 SQLite

---

## 🔄 自动更新

自动更新协议、`latest.json` Schema、Nginx 部署、Webhook 与发布/回滚流程见：

- [docs/updates/latest-spec.md](docs/updates/latest-spec.md)
- [docs/updates/release-workflow.md](docs/updates/release-workflow.md)
- [docs/updates/nginx-deployment.md](docs/updates/nginx-deployment.md)
- [docs/updates/webhook-deployment.md](docs/updates/webhook-deployment.md)

发布辅助脚本位于 `electron/scripts/`：`validate-latest-json.mjs`、`deploy-release.sh`、`rollback-release.sh`、`webhook-server.mjs`。

---

## 📡 API 与 MCP

内嵌服务默认监听 `http://127.0.0.1:3456`，所有 REST 接口以 `/api` 开头，主要分组：

- `/api/tasks`：任务、批量操作、进度、依赖、导入导出
- `/api/tasks/:taskId/acceptance-criteria`、`/api/acceptance-criteria/:id`：验收标准
- `/api/issues/*`、`/api/tasks/:taskId/issues*`：问题清单与验收
- `/api/brainstorms/*`：头脑风暴
- `/api/ai/*`：多厂商 AI 代理与配置
- `/api/mcp/*`：MCP 配置、日志、进程与 IDE 配置生成
- `/api/files/parse`：文件解析
- `/api/ai-logs`、`/api/operation-logs`、`/api/request-logs`、`/api/settings/*`：日志与设置

MCP Server 默认 13 个工具：`create_task`、`get_task`、`list_tasks`、`get_task_tree`、`update_task`、`update_acceptance_criteria`、`update_execution_flow`、`get_next_task`、`submit_acceptance`、`create_issue`、`list_issues`、`get_issue`、`verify_issue`。可在应用的 MCP 页面创建服务并生成 AI IDE 配置 JSON。

> AI 请求通过 `x-ai-request: true` 标识并受限流与白名单约束；MCP 工具调用以用户身份执行（`x-mcp-source: true`）。

---

## 📝 License

MIT License
