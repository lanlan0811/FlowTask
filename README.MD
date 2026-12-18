# 简程 FlowTask

> 本地优先的 Vibe Coding 任务调度中心 — 不依赖云端、不泄露代码、完全可控的 AI 编程任务调度

---

## 📖 项目简介

FlowTask 是专为 **Vibe Coding / 独立开发者** 打造的任务调度平台。大型项目开发中，AI 模型常常因为流程过长而注意力涣散、遗漏关键步骤。FlowTask 的核心思路是：**将完整项目拆解为可独立执行的任务单元，让 Vibe Coding 按序获取、逐项完成、验收结果。**

与在线 AI 项目管理工具不同，FlowTask **本地运行、本地存储、本地调度** — 代码和数据完全掌控在你手中。

核心工作流：

```
模糊想法 → [头脑风暴构思] → 确认方案 → 项目拆解 → 任务分发 → Vibe Coding 逐项执行 → 任务级验收
                          (可选环节，↑需求明确可跳过)
                                                                        │
                                                               ┌── 通过 → 任务完成
                                                               │
                                                               └── 未通过 → 生成问题清单
                                                                              │
                                                                         (每个问题独立验收标准)
                                                                              │
                                                               ┌──── 全部已修复 ← 问题级验收 ← 逐个修复问题
                                                               │                    │
                                                               │                    └── 未通过 → 更新问题描述
                                                               └──→ 任务可重新验收
```

- **头脑风暴构思**（可选前置）— 当只有模糊想法时，和 AI 一起发散补充、对比方案、确认边界，再一键生成任务树；需求明确时直接跳过
- **拆解项目** — 将大型项目自动拆分为结构化的任务树，每个任务有明确的验收标准
- **调度执行** — Vibe Coding 直接调用 FlowTask 获取当前任务详情，逐项执行，不被长流程淹没
- **验收闭环** — 每项任务完成后对照验收标准检查，通过则继续，未通过则生成结构化的问题清单
- **问题验收** — 问题清单中的每个项附带独立的验收标准，修复后逐项验证，确保修复质量

---

## 🎯 为什么需要 FlowTask

| 痛点 | 场景描述 | FlowTask 解决方案 |
|------|---------|-----------------|
| **Vibe Coding 注意力涣散** | 长流程开发中，AI 模型容易遗漏关键步骤，反复跑偏 | 项目拆解为独立任务，逐项执行，不超上下文窗口 |
| **流程过长无法追踪** | 一次性让 AI 写整个项目，不知道哪些完成了、哪些有问题 | 任务树逐项验收，完成状态实时可见 |
| **验收标准缺失** | AI 执行完任务后，无法判断产出是否符合预期 | 每个任务预设验收标准，验收覆盖率 100% |
| **问题修复缺乏验收** | 记录的问题修复后无法确认是否真的修好了 | 每个问题附带独立验收标准，修复后逐项验证 |
| **问题积累无记录** | 开发中遇到的问题随时间遗忘，回头修复时找不到上下文 | 结构化问题清单，包含详细描述、严重级别、验收标准 |
| **多项目注意力分散** | 同时推进多个项目，无法快速掌握各项目状态 | 进度概览 + 滞后高亮 + 注意力提醒 |

### 预期价值

| 指标 | 说明 |
|------|------|
| **AI 跑偏返工率降低 60%+** | 任务拆解 + 验收标准强制 AI 聚焦当前任务，减少反复回退 |
| **任务验收覆盖率 100%** | 每个任务预设验收标准，执行后自动对照，避免遗漏功能点 |
| **问题可追溯率 100%** | 所有验收未通过的问题结构化记录，包含完整上下文和修复标准 |

---

## ✨ 核心功能（已实现）

### 1. 项目拆解与任务调度

FlowTask 的核心能力：将大型项目拆解为结构化任务树，并与 Vibe Coding 深度集成。

**工作流程：**

1. **创建任务** — 在 FlowTask 中手动创建项目，或通过 Vibe Coding 调用 FlowTask 接口直接生成任务树
2. **获取任务** — Vibe Coding 通过 API 获取当前待执行的任务详情（标题、描述、验收标准）
3. **逐项执行** — Vibe Coding 按任务顺序逐一执行，每次只关注一个任务，避免上下文过载
4. **验收结果** — 执行完成后，对照验收标准判断是否通过

```
Vibe Coding                     FlowTask
    │                               │
    ├── 调用创建项目 ──────────────→ │  创建任务树
    │                               │
    ├── 获取下一个任务 ────────────→ │  返回任务详情 + 验收标准
    │                               │
    ├── 执行任务...                  │
    │                               │
    ├── 提交验收结果 ──────────────→ │  对比验收标准
    │   ✅ 通过 ────────────────→ │  标记完成，推进下一任务
    │   ❌ 未通过 ──────────────→ │  生成问题清单（每项附验收标准）
    │                               │
    │          ● 问题修复阶段 ●      │
    │                               │
    ├── 获取问题列表 ──────────────→ │  返回问题清单（按优先级排序）
    │                               │
    ├── 逐个修复问题...              │
    │                               │
    ├── 提交问题修复结果 ──────────→ │  对比问题验收标准
    │   ✅ 修复成功 ────────────→ │  标记问题已验证
    │   ❌ 仍需修复 ────────────→ │  更新问题描述，补充上下文
    │                               │
    ├── 重新提交任务验收 ──────────→ │  所有问题已验证 → 任务通过
    │                               │
    └── 循环...                     │
```

**执行流程规划（已实现）：**
- **executionOrder** — 父任务可显式声明直接下级任务的执行顺序（UUID 数组），未配置时回退到 `order` 字段排序
- **blockDeep** — 阻塞深入标记，设置为 `true` 时查找算法不深入该任务的子任务，直接返回该任务本身
- **混合策略递归查找** — `get_next_task` 接口按"深度优先 + executionOrder 顺序 + blockDeep 阻塞"策略返回下一个待执行任务

### 2. 任务级验收

每个任务不仅包含执行内容，还包含明确的验收标准。任务执行完成后，FlowTask 对照验收标准判定通过/未通过：

- **验收标准管理** — 支持单条创建、批量保存（全量替换）、统计查询
- **状态管理** — 每条验收标准有 `pending` / `passed` / `rejected` 三种状态
- **通过** — 任务标记完成，自动推进到下一任务
- **未通过** — 触发问题清单生成，进入问题级修复与验收阶段

### 3. 任务问题清单与问题验收

当任务验收未通过时，FlowTask 自动生成**结构化的问题清单**，而非简单的文字记录。每个问题附带独立的验收标准，形成"任务级 → 问题级"双层闭环。

**问题清单结构：**

| 属性 | 说明 | 示例 |
|------|------|------|
| 标题 | 问题的简要描述 | "登录接口空密码返回 500" |
| 详细描述 | 问题的完整上下文 | "空字符串时应返回 400 Bad Request" |
| 严重级别 | 致命 / 严重 / 一般 / 建议 | 严重 |
| 状态 | 待修复 / 修复中 / 已验证 / 完成 | 待修复 |
| **问题验收标准** | 判定修复是否成功的具体条件 | "空密码请求返回 HTTP 400，响应体含 error 字段" |
| 关联任务 | 所属的任务 ID | task-001 |

**关键特性（已实现）：**
- **结构化问题清单** — 每个问题独立记录，可按 `taskId`、`status`、`severity` 筛选，按优先级排序
- **问题级验收标准** — 每个问题单独设定修复通过条件
- **增量修复** — Vibe Coding 每次只关注一个问题，修复完验证通过后再处理下一个
- **上下文累积** — 修复失败时通过 `append-context` 接口自动补充新的上下文信息
- **状态流转** — 严格校验 `pending → fixing → verified → completed` 流转规则
- **任务重新验收** — 所有问题状态为 `verified` 时，自动将任务状态回退为 `in_progress`，可重新验收

### 4. 混合验收模式（已实现）

支持三种验收方式，灵活适配不同严重级别的问题：

| 模式 | 接口 | 适用场景 | 说明 |
|------|------|---------|------|
| **AI 自验（高效模式）** | `POST /api/issues/:id/self-check` | 文案、简单逻辑、结构类任务 | Vibe Coding 根据验收标准自查后上报结果，非核心问题直接通过 |
| **用户抽查（可信模式）** | `POST /api/issues/:id/spot-check` | AI 自验通过的核心问题 | 用户查询 AI 自验记录后，标记抽查结果（确认/打回） |
| **人工验收（可信模式）** | `POST /api/issues/:id/manual-verify` | `fatal`、`serious` 级别问题 | 强制人工验收，配置可通过 `issue-verify-config` 接口修改 |

**验收记录查询：** 支持按 `taskId`、`issueId`、`method`（`ai_self` / `user_spot` / `user_manual`）、`passed`、时间范围筛选验收记录。

### 5. 无限层级任务架构

```
项目（主任务）
├── 阶段一（子任务）
│   ├── 任务 1.1
│   │   └── 子任务 1.1.1
│   └── 任务 1.2
├── 阶段二（子任务）
│   └── 任务 2.1
└── 阶段三（子任务）
    ├── 任务 3.1
    └── 任务 3.2
```

每个任务节点支持：
- **基础属性**：标题、描述、优先级、状态、进度
- **验收标准**：预设通过条件，Vibe Coding 执行后对照判定
- **问题清单**：验收未通过时生成的结构化问题列表，每项附带独立验收标准
- **时间管理**：预计/实际开始时间、截止时间、耗时
- **分类标签**：任务标签（JSON 数组存储）、关联项目
- **依赖关系**：前置/后置任务（`TaskDependency` 实体）
- **执行流程**：`executionOrder`（子任务执行顺序）、`blockDeep`（阻塞深入标记）

### 6. 批量操作（已实现）

任务数量增多后，单个操作效率低下。FlowTask 提供基础批量操作能力：

- **批量修改优先级** — `POST /api/tasks/batch/priority`
- **批量删除** — `POST /api/tasks/batch/delete`（含二次确认机制）
- **批量调整标签** — `POST /api/tasks/batch/tags`（支持 `replace` / `add` / `remove` 三种模式）
- **批量移动任务** — `POST /api/tasks/batch/move`（修改 `parentId`）

### 7. 项目导入导出（已实现）

支持将整个项目（根任务及其所有子任务、验收标准、问题清单）导出为 JSON 格式，方便备份和迁移：

- **导出项目** — `GET /api/tasks/:id/export`，递归导出项目为 JSON
- **导入项目** — `POST /api/tasks/import`，追加导入项目（生成新项目，含事务保护和 ID 映射重建）
- **引用关系保留** — 导入时自动重建 `executionOrder` 引用关系

### 8. 多渠道任务创建

- **手动新增任务** — 通过 UI 创建（标题、描述、验收标准、优先级、截止时间）
- **AI 对话生成任务** — 自然语言 → 任务树，AI 拆解预览后可编辑调整
- **头脑风暴生成** — 先进入发散构思模式，和 AI 聊透想法，确认后再一键生成带验收标准的任务树
- **Vibe Coding 通过 API 创建** — 调用 `POST /api/tasks` 直接创建任务树
- **MCP 接口调用** — 通过 MCP Server 的 `create_task` 工具触发任务创建

### 9. AI 智能能力（已实现）

#### 多厂商大模型接入

通过统一的适配器层支持 10+ 主流大模型厂商：

| 厂商 | 标识 | 说明 |
|------|------|------|
| Agnes AI | `agnes` | 默认厂商，使用 `agnes-2.0-flash` 模型 |
| OpenAI | `openai` | GPT 系列模型 |
| Anthropic | `anthropic` | Claude 系列模型 |
| Google Gemini | `gemini` | Gemini 系列模型 |
| DeepSeek | `deepseek` | DeepSeek 系列模型 |
| 通义千问 | `qwen` | 阿里云通义千问 |
| 文心一言 | `wenxin` | 百度文心一言 |
| 智谱 GLM | `zhipu` | 智谱 AI GLM 系列模型 |
| 月之暗面 | `moonshot` | Kimi 系列模型 |
| 自定义 | `custom` | 兼容 OpenAI 格式的任意厂商 |

**核心能力：**
- **流式/非流式对话** — 支持 SSE 流式输出，实时显示 AI 思考过程
- **思考链支持** — 统一 `reasoning_content` 字段输出思考链内容
- **工具调用** — 统一 function calling 格式，屏蔽各厂商差异
- **多厂商配置管理** — 支持配置多个厂商 API Key，设置默认厂商，测试连接，导入导出配置
- **模型参数配置** — 支持配置 `temperature`、`maxTokens` 等参数

#### AI 对话与拆解控制

- **对话式交互** — 类似 ChatGPT 的对话框，直接说"帮我创建一个项目"
- **AI 拆解预览** — 先生成预览，用户可编辑调整后再确认
- **文件上传解析** — 支持上传文本、Word、Excel、PowerPoint、图片等文件作为对话上下文

典型对话示例：

> **你**：帮我创建一个"个人博客重构"项目，拆分成技术选型、前端开发、后端 API、测试上线四个阶段
>
> **AI**：好的，已为您生成以下任务树结构，请确认：
> - [ ] 个人博客重构（主任务）
>   - [ ] 技术选型（子任务）
>   - [ ] 前端开发（子任务）
>   - [ ] 后端 API（子任务）
>   - [ ] 测试上线（子任务）

### 10. 头脑风暴构思（已实现）

FlowTask 不仅帮你管任务，还能帮你**想清楚**。当只有模糊想法时，可以直接进入头脑风暴模式，和 AI 一起发散补充细节、对比方案、对齐边界，确认后再一键生成结构化任务树。

**三种内置风暴模式：**

| 模式 | 标识 | 能力 | 适用场景 |
|------|------|------|---------|
| 拓展细化 | `expand_refine` | 将一句话补全为完整需求说明，补充功能细节、用户场景、边界条件 | 需求模糊，需要帮你想清楚 |
| 多方案对比 | `compare_alternatives` | 针对同一目标输出 2-3 种实现路径，分别分析优缺点和技术成本 | 技术选型拿不准 |
| 风险补全 | `risk_complement` | 专门找漏洞，挖掘潜在技术坑、边界 case、非功能需求 | 功能规划时怕遗漏 |

**核心能力：**
- **节点树管理** — 头脑风暴内容以节点树结构组织，支持更新节点树
- **AI 历史记录** — 多轮对话历史持久化存储，支持追加记录
- **最终方案保存** — 确认后保存最终方案，支持一键映射到任务属性
- **衍生新版本** — 基于已有方案 fork 新版本，保留历史方案可回溯
- **任务关联** — 支持按任务查询关联的风暴方案

**一键映射任务属性：** 生成任务时，风暴内容自动对应到各字段：
- 方案核心目标 → 任务描述
- 拆分功能模块 → 子任务标题
- 功能验收条件 → 任务验收标准
- 风险点 / 注意事项 → 任务备注
- 预估难度 → 任务优先级 / 预估工时

### 11. Vibe Coding 调度安全机制（已实现）

Vibe Coding 调用 FlowTask 接口时遵循严格安全限制：

| 层级 | 机制 | 实现 | 作用 |
|------|------|------|------|
| 🔐 接口白名单 | `AIWhitelistGuard` 守卫 | 白名单内接口允许 AI 调用，黑名单接口屏蔽 | 阻止高危操作（如删除主任务、修改核心配置） |
| ⏱️ 调用限流 | `AIRateLimitMiddleware` 中间件 | 每个接口设置单位时间内调用次数限制 | 防止 AI 异常循环调用导致系统过载 |
| 📋 操作日志 | `AIOperationLogInterceptor` 拦截器 | 所有 AI 操作自动记录（时间、类型、对象、前后数据对比） | 完整可追溯，随时查看 AI 做了什么 |
| ⏪ 快照与回滚 | `AISnapshot` 实体 + 回滚接口 | 每次 AI 操作前自动保存快照，用户可一键回滚 | 数据永远可控，不满意随时撤销 |
| 🛡️ 字段级控制 | `allowedUpdateFields` 配置 | 限制 AI 可修改的字段范围 | 防止 AI 修改任务关键属性 |

**白名单配置管理：**
- `GET /api/ai-whitelist-config` — 查询当前白名单/黑名单配置
- `PUT /api/ai-whitelist-config` — 修改白名单/黑名单配置（校验路由格式、写入配置文件、刷新内存）

### 12. MCP Server（已实现）

内置 MCP（Model Context Protocol）Server，向 AI IDE 暴露任务管理工具，支持 Vibe Coding 直接调用：

**三种传输方式：**
- **stdio** — 通过 stdin/stdout 传输（默认，本地集成）
- **http** — 双端点 POST /mcp + GET /mcp（长轮询获取服务端推送）
- **sse** — 标准 MCP SSE 协议 GET /sse + POST /messages

**6 个内置工具：**

| 工具名 | 说明 |
|--------|------|
| `create_task` | 创建一个新任务，可指定父任务 ID 实现嵌套层级，可设置标题、描述、优先级、验收标准 |
| `get_task` | 获取任务详情，含验收标准、问题清单 |
| `list_tasks` | 列出任务，支持按父任务、状态、优先级筛选 |
| `update_task` | 更新任务属性（受白名单字段限制） |
| `get_next_task` | 获取下一个待执行任务（混合策略递归查找） |
| `submit_acceptance` | 提交任务验收结果 |

**MCP 配置管理：**
- 支持多 MCP 服务配置，每个服务可独立启用/停止
- 可配置暴露的工具列表（`exposedTools`）
- 可配置调用限流（`rateLimit`）、日志开关（`logEnabled`）、白名单开关（`useWhitelist`）
- 支持生成 AI IDE 配置 JSON（一键导入 Cursor / Windsurf / Trae 等）
- 完整的进程管理（启动/停止/状态查询）和日志记录

### 13. 桌面端双模式运行（已实现）

| 模式 | 服务 | 数据库 | 适用场景 |
|------|------|--------|---------|
| **本地模式** 🏠 | 内嵌 NestJS 本地服务 | SQLite | 离线使用、注重数据隐私、无网络环境 |
| **在线模式** ☁️ | 公网 NestJS 服务 | PostgreSQL | 多设备同步、远程手机监控、云端存储 |
| **Demo 模式** 🌐 | 独立 NestJS 服务 | SQLite | Linux 服务器部署、浏览器访问、功能演示 |

- 桌面端可手动配置公网服务地址，随时切换模式
- 本地模式支持对接线上数据库（网络连通时）
- Demo 模式通过环境变量 `DEMO_MODE=true` 启用，屏蔽桌面专属功能（悬浮窗、系统托盘、自动更新），使用 HTTP 接口替代 IPC 通信

### 14. 数据同步（已实现）

智能混合模式同步本地与云端数据：

- **本地变更获取** — `GET /api/sync/changes?since=时间戳`，获取指定时间后的增量变更
- **全量数据获取** — `GET /api/sync/full`，获取本地全部数据
- **云端数据合并** — `POST /api/sync/merge`，合并云端数据到本地，支持冲突解决
- **同步状态查询** — `GET /api/sync/status`
- **触发同步** — `POST /api/sync/run`，执行一次完整同步（本地→云端→本地）
- **冲突解决** — `POST /api/sync/resolve-conflicts`，用户手动选择保留本地或云端版本

### 15. 多项目进度监控（已实现）

- **桌面悬浮窗** — 始终置顶显示当前项目进度，不切屏即可查看
- **多项目概览** — 所有项目以卡片排列，完成状态一目了然
- **滞后自动高亮** — 进度落后于预期的项目自动标红
- **进度加权计算** — 子任务完成比例自动汇总，真实反映整体进展（`GET /api/tasks/:id/progress`）

### 16. 实时事件推送（已实现）

通过 SSE（Server-Sent Events）实现实时事件推送，替代 Electron IPC 的实时通信：

- **事件流订阅** — `GET /api/events`，客户端使用 `EventSource` 订阅
- **任务变更事件** — `tasks-changed`，任务状态变化时推送
- **同步状态事件** — `sync-status-change`，同步状态变化时推送
- **网络状态事件** — `network-status-change`，网络状态变化时推送
- **心跳保活** — 每 30 秒发送一次注释行，防止连接超时

### 17. 文件上传与解析（已实现）

支持上传文件作为 AI 对话上下文：

- **接口** — `POST /api/files/parse`
- **支持格式：**
  - **文本文件** — `.txt`、`.json`、`.md`、`.csv`、`.xml`、`.yaml`、`.yml`、`.log`、`.js`、`.ts`、`.py`、`.html`、`.css`
  - **Word 文档** — `.docx`（使用 mammoth 解析）
  - **Excel 文件** — `.xlsx`、`.xls`（使用 xlsx 解析，支持多工作表）
  - **PowerPoint 文件** — `.pptx`、`.ppt`（使用 JSZip 解析）
  - **图片文件** — `.png`、`.jpg`、`.jpeg`、`.gif`、`.bmp`、`.webp`、`.svg`（返回 base64）
- **大小限制** — 20MB

---

## 🛡️ 核心壁垒：本地优先 + Vibe Coding 深度调度

FlowTask 区别于在线 AI 项目管理工具的核心差异：

| 维度 | FlowTask | 在线 AI 工具 |
|------|----------|------------|
| **数据隐私** | 代码和任务数据完全本地存储，不经过任何第三方 | 任务数据上传到云端，存在泄露风险 |
| **网络依赖** | 本地模式零网络依赖，离线也能完整运行 | 断网即废，无法使用 |
| **AI IDE 兼容** | 通过 API + MCP 对接任意 AI IDE（Cursor / Windsurf / Trae 等） | 通常绑定特定平台，无法跨 IDE 使用 |
| **完全可控** | 用户拥有全部数据和调度逻辑，可自定义工作流 | 调度逻辑黑盒，无法定制 |
| **轻量化** | 桌面端内嵌完整后端，下载即用，无需部署 | 通常需要注册、配置、付费 |

---

## 🔄 竞品对比

### vs Devin / 全自动 AI 编程工具

| 对比维度 | FlowTask | Devin 等全自动工具 |
|----------|----------|-----------------|
| 定位 | 任务调度 + 验收平台，AI 仍是执行者 | 全自动编程，AI 替代开发者 |
| 轻量化 | 桌面应用，本地运行，零配置 | 云端 SaaS，需要注册和付费 |
| 可控性 | 用户拆解任务、设定标准、审核结果，完全可控 | 黑盒生成，用户难以干预中间过程 |
| AI IDE 兼容 | 支持任意 AI IDE，你用什么都可以 | 绑定自有平台，无法迁移 |
| 适用场景 | 适合已有开发习惯、需要精准控制的需求 | 适合快速原型、一次性小项目 |

### vs 普通任务管理工具（Todoist / Notion / TAPD）

| 对比维度 | FlowTask | 普通任务管理 |
|----------|----------|------------|
| 任务验收 | 双层验收标准（任务级 + 问题级） | 仅有完成/未完成状态 |
| 调度集成 | 提供 API + MCP，Vibe Coding 直接获取任务、上报结果 | 无 API 或仅支持基础 CRUD |
| 开发流程打通 | 验收标准可对接代码检查、测试用例 | 与开发流程完全割裂 |
| 问题追踪 | 结构化问题清单，与任务关联，附带验收标准 | 仅有评论或备注，无结构化追踪 |
| AI 安全 | 接口白名单 + 调用限额 + 操作日志 + 快照回滚 | 无 AI 调用安全机制 |

---

## 📊 典型场景前后对比

### 场景：开发一个完整的后台管理系统（用户管理 + 权限管理 + 日志管理）

**❌ 纯 Vibe Coding 直接开发：**

```
用户：帮我写一个后台管理系统，包含用户管理、权限管理、操作日志

AI 一次性生成大量代码...
- 用户管理模块大致完成，但缺少分页和搜索
- 权限管理只做了角色，没做细粒度权限
- 日志管理忘记做导出功能
- 三个模块耦合在一起，改一处影响多处

用户发现遗漏 → 重新描述 → AI 再次生成 → 再次遗漏...
反复 3-4 轮，最终交付时间 3-4 小时，仍有遗漏
```

**✅ 使用 FlowTask 调度开发：**

```
1. 在 FlowTask 中创建项目"后台管理系统"
2. AI 拆解为任务树：
   ├── 用户管理模块
   │   ├── CRUD 接口 [验收标准：所有接口返回 200，含分页和搜索]
   │   ├── 前端页面 [验收标准：列表/新增/编辑/删除功能正常，分页可用]
   │   └── 数据校验 [验收标准：空字段返回 400，非空字段校验通过]
   ├── 权限管理模块
   │   ├── 角色管理 [验收标准：角色 CRUD 接口正常，返回标准格式]
   │   ├── 权限分配 [验收标准：角色-权限绑定接口正常，查询结果正确]
   │   └── 前端页面 [验收标准：角色列表/权限树正常渲染，保存后刷新正确]
   └── 日志管理模块
       ├── 日志记录 [验收标准：操作日志写入成功，包含时间/用户/操作]
       └── 日志查询 [验收标准：分页查询正常，支持按时间筛选，支持导出]

3. Vibe Coding 逐任务执行：
   - 每次只关注一个任务，验收标准明确
   - 通过 → 自动推进下一任务
   - 未通过 → 生成问题清单，逐问题修复

结果：所有任务验收通过，零遗漏功能点，总耗时约 2 小时
```

| 对比维度 | 纯 Vibe Coding | FlowTask 调度 |
|----------|---------------|--------------|
| 功能遗漏 | 多次遗漏，反复回退 | 验收标准覆盖，零遗漏 |
| 交付时间 | 3-4 小时 | 约 2 小时 |
| 问题可追溯 | 靠记忆，容易遗忘 | 结构化问题清单，完整记录 |
| 代码质量 | 模块耦合，难维护 | 逐任务独立开发，模块清晰 |

---

## 👥 目标用户

### MVP 核心用户：Vibe Coder / 独立开发者

> **场景**：用 Cursor / Windsurf / Trae 等 AI IDE 开发项目
>
> 在 FlowTask 中创建项目并拆解为任务树，每个任务预设验收标准。Vibe Coding 通过 API 逐个获取任务，按序执行，完成后对照验收标准判定通过/未通过。通过则推进下一任务，未通过则自动生成结构化问题清单，每个问题附带独立的验收标准。Vibe Coding 进入修复模式，逐个获取问题、修复、验证，全部验证通过后重新验收任务。
>
> **收益**：Vibe Coding 不再是"一次性全流程盲写"，而是逐任务精准执行 + 逐问题精准修复。双层验收机制确保每个环节都有明确的质量标准，问题可追溯、可独立验证、可增量修复。减少 AI 跑偏返工率 60% 以上，任务验收覆盖率 100%。

### 远期扩展（模板化能力）

以下场景待核心编程开发场景跑通后，通过**模板化能力**扩展覆盖：

- **通用任务管理** — 生活待办、购物清单、旅行计划等（通过模板引擎适配）
- **学习计划管理** — 按科目、章节拆分复习计划（通过知识模板适配）
- **内容创作管理** — 选题 → 大纲 → 素材 → 写作 → 发布（通过流程模板适配）

---

## 🗺️ 发展路线

| 阶段 | 目标 | 核心功能 | 状态 |
|------|------|---------|------|
| **Phase 1 · MVP** | 头脑风暴 + 任务调度闭环 | 树形任务管理 + 任务验收标准 + 问题清单 + 问题验收标准 + 头脑风暴构思 + 批量操作 + AI 对话 + 本地 SQLite + 安全机制 + 桌面悬浮窗 | ✅ 已完成 |
| **Phase 2 · 体验完善** | Vibe Coding 深度集成 | 任务调度 API + 双层自动验收 + 问题修复追踪 + 增量修复手柄 + MCP Server | ✅ 已完成 |
| **Phase 3 · 云端同步** | 多设备 + 远程协作 | NestJS 公网服务 + PostgreSQL 部署 + 多端数据同步 + 移动端 uni-app x | 🚧 部分完成（同步已实现，移动端规划中） |
| **Phase 4 · 生态扩展** | 任务共享平台 + 实施插件平台 | 任务共享平台（模板发现/分享/复制） + 实施插件平台（TypeScript 插件/Lifecycle Hook/自定义验收） | 📋 概念规划 |

### 方向一：任务共享平台

通过搭建中心化平台 + 本地文件导入导出的混合模式，让任务模板在开发者社区中流动起来：

- **模板市场** — 中心化 Web 平台，用户可以浏览、搜索、收藏社区分享的项目模板（包含完整的任务树、验收标准、依赖关系、标签等元数据）
- **一键复制** — 浏览到合适的模板后，一键 Fork 到自己的 FlowTask 中，自动生成可执行的任务树
- **分享模板** — 将自己打磨完成的项目导出为共享模板，附带使用说明和标签分类，供社区发现和使用
- **本地离线交换** — 不依赖中心服务时，通过 JSON 文件导入导出实现模板交换，同事或朋友之间直接传递文件
- **模板版本管理** — 支持模板版本迭代，分享者更新模板后，已 Fork 的用户可收到更新通知
- **模板评分与评论** — 社区评价体系，帮助筛选高质量模板，降低重复造轮子的成本

### 方向二：实施插件平台

通过基于 TypeScript 的插件扩展机制，让 FlowTask 不仅调度任务，还能通过插件来实际"执行"任务：

- **TypeScript 插件 SDK** — 提供标准化的插件开发框架，定义清晰的接口契约（输入/输出/生命周期），第三方开发者可编写插件让 FlowTask 加载运行
- **任务执行引擎** — 每个任务可关联一个插件，FlowTask 调度到该任务时调用插件来执行具体实施动作（如代码生成、部署、测试运行等），执行结果反馈到任务验收
- **生命周期钩子** — 插件可在任务的关键节点自动触发：`beforeCreate`（创建前预处理）、`afterComplete`（完成后后处理）、`beforeVerify`（验收前校验）等
- **自定义验收逻辑** — 插件可提供自定义的验收判定逻辑，超越简单的标准对照，执行更复杂的验证（如编译检查、集成测试、性能基准对比）
- **HTTP / MCP 双模调用** — 插件既可以通过 HTTP Webhook 被 FlowTask 调用，也可以注册为 MCP 工具暴露给外部 AI IDE，实现双向集成
- **插件市场** — 与任务共享平台配合，用户可发布和发现插件，形成"模板 + 插件"的完整生态闭环
- **沙箱安全** — 插件运行在隔离沙箱中，限制文件系统/网络访问权限，确保不影响 FlowTask 核心系统稳定性

---

## 🔮 未来规划（Phase 4+ 逐步实现）

以下能力在核心场景跑通后逐步引入，当前阶段仅做技术预留：

### 验收标准可验证性校验
AI 生成验收标准后，自动过滤主观描述（如"界面美观"），强制要求可量化、可执行的判断条件

### 拆解粒度配置
支持按「功能模块 / 单文件 / 函数级」三个层级指定拆解深度，AI 生成任务树预览后，支持可视化拖拽调整层级和顺序

### 并行任务调度
- 引入「任务阶段」概念：同一阶段内的任务无依赖、可并行，阶段之间串行
- 调度接口支持「获取所有就绪任务」，可分配给多个 Vibe Coding 会话并行执行
- 依赖关系可视化视图，清晰展示任务前置后置关系

### 上下文快照与注入
- 每个任务完成后，自动关联对应的代码变更范围（文件、函数）
- Vibe Coding 获取任务时，可同时拿到关联的历史代码、问题记录、验收标准，减少重复理解成本

### 关联任务回归校验
问题修复提交验收时，支持触发「关联任务回归校验」，自动重新执行所属任务的全部验收标准，确保修复不引入新问题

### 问题知识库
- 验证通过的问题自动归档到知识库
- 同类问题再次出现时，自动推荐修复方案

---

## 🏗️ 系统架构

```
┌──────────────────────────────────────────────────────────────┐
│                    客户端层                                    │
│                                                               │
│  ┌────────────────┐  ┌────────────────┐  ┌────────────────┐  │
│  │  Electron      │  │   Web 浏览器    │  │   移动端 H5    │  │
│  │  桌面端        │  │  (Demo 模式)    │  │  (进度监控)    │  │
│  └───────┬────────┘  └───────┬────────┘  └───────┬────────┘  │
│          │                    │                   │          │
│    ┌─────┴─────┐              │                   │          │
│    │ 内嵌服务   │              │                   │          │
│    │ NestJS     │              │                   │          │
│    └─────┬─────┘              │                   │          │
└──────────┼────────────────────┼───────────────────┼──────────┘
           │                    │                   │
           └────────────────┐   │                   │
                            │   │                   │
                            ▼   ▼                   ▼
┌──────────────────────────────────────────────────────────────┐
│                    API 服务层（NestJS）                        │
│                                                               │
│   ┌─────────────────────────────────────────────────────┐    │
│   │  任务模块 · 验收标准模块 · 问题模块 · 头脑风暴模块    │    │
│   │  AI 代理模块 · AI 配置模块 · AI 日志模块             │    │
│   │  MCP 模块 · 同步模块 · 系统模块 · 网络模块           │    │
│   │  设置模块 · 文件上传模块 · 事件模块                  │    │
│   └─────────────────────────────────────────────────────┘    │
│                                                               │
│   ┌─────────────────────────────────────────────────────┐    │
│   │  安全层：白名单守卫 · 限流中间件 · 操作日志拦截器     │    │
│   │  数据层：快照与回滚                                  │    │
│   └─────────────────────────────────────────────────────┘    │
└──────────────────────────────────────────────────────────────┘
                            │
                            ▼
┌──────────────────────────────────────────────────────────────┐
│                    数据层                                      │
│                                                               │
│  ┌────────────────┐          ┌──────────────────────────┐    │
│  │    SQLite      │          │        PostgreSQL         │    │
│  │ （本地存储）    │          │      （云端存储）          │    │
│  └────────────────┘          └──────────────────────────┘    │
│                    TypeORM 统一 ORM                           │
└──────────────────────────────────────────────────────────────┘
                            │
                            ▼
┌──────────────────────────────────────────────────────────────┐
│                    Vibe Coding 调度层                          │
│                                                               │
│   ┌─────────────────────────────────────────────────────┐    │
│   │  MCP Server（stdio / http / sse）                    │    │
│   │  6 个内置工具：create_task · get_task · list_tasks   │    │
│   │  update_task · get_next_task · submit_acceptance     │    │
│   └─────────────────────────────────────────────────────┘    │
│                                                               │
│   ┌─────────────────────────────────────────────────────┐    │
│   │  多厂商大模型 API 接入                                │    │
│   │  Agnes · OpenAI · Anthropic · Gemini · DeepSeek      │    │
│   │  Qwen · Wenxin · Zhipu · Moonshot · Custom           │    │
│   └─────────────────────────────────────────────────────┘    │
└──────────────────────────────────────────────────────────────┘
```

### 数据同步策略

- **智能混合模式**：在线时实时同步到云端，离线时写入本地 SQLite 缓存，上线后自动同步
- **冲突处理**：检测到数据冲突时弹出提示，用户手动选择保留本地或云端版本

---

## 🛠️ 技术栈

### 后端

| 组件 | 技术 | 说明 |
|------|------|------|
| 运行时 | **Node.js** >= 18 | 统一后端运行时 |
| 框架 | **NestJS** 11 | 模块化 API 开发 |
| ORM | **TypeORM** 1.0 | 同时支持 PostgreSQL 和 SQLite |
| 数据库（线上）| **PostgreSQL** | 支持递归查询，适配无限层级树结构 |
| 数据库（本地）| **better-sqlite3** | Electron 内嵌，零配置离线存储 |
| AI | **多厂商大模型 API** | 10+ 厂商统一适配器层 |
| 文件解析 | **mammoth** / **xlsx** / **jszip** | Word / Excel / PowerPoint 解析 |
| 实时通信 | **SSE**（Server-Sent Events） | 替代 Electron IPC 的实时事件推送 |

### 桌面端（Electron）

| 组件 | 技术 |
|------|------|
| 应用框架 | **Electron** 33 |
| 前端视图 | **Vue 3** + **Vite** 6 |
| 语言 | **TypeScript** 5.7 |
| UI 组件 | **Element Plus** 2.9 |
| 状态管理 | **Pinia** 2.3 |
| 路由 | **Vue Router** 4.5 |
| 可视化 | **Vue Flow**（头脑风暴画布）+ **Mind-elixir**（思维导图） |
| 打包 | **electron-builder**（NSIS 安装包） |

### 移动端（规划中）

| 组件 | 技术 | 说明 |
|------|------|------|
| 跨端框架 | **uni-app x** | 基于 UTS，一套代码编译到 H5 / 安卓 / iOS / 鸿蒙 |
| UI | uni-ui / uView（待定） |
| （MVP 阶段） | **Web 响应式页面** | 直接通过浏览器访问，零安装 |

### 部署

- **VPS 自建**：国内轻量云服务器（2核2G）
- **进程守护**：PM2
- **数据库**：PostgreSQL 独立部署（在线模式）/ SQLite（本地/Demo 模式）
- **反向代理**：Nginx（含 SSE 特殊配置）

---

## 📁 项目结构

```
FlowTask/
├── electron/                       # Electron 桌面端
│   ├── src/
│   │   ├── main/                   # 主进程
│   │   │   ├── mcp/                # MCP Server
│   │   │   │   └── mcp-server.ts   # JSON-RPC 2.0 协议实现
│   │   │   ├── server/             # 内嵌 NestJS 服务
│   │   │   │   ├── database/       # 数据库配置（SQLite / PostgreSQL）
│   │   │   │   ├── entities/       # 数据实体
│   │   │   │   │   ├── task.entity.ts              # 任务
│   │   │   │   │   ├── task-dependency.entity.ts   # 任务依赖
│   │   │   │   │   ├── acceptance-criterion.entity.ts  # 验收标准
│   │   │   │   │   ├── issue.entity.ts             # 问题
│   │   │   │   │   ├── issue-acceptance-criterion.entity.ts  # 问题验收标准
│   │   │   │   │   ├── issue-verify-log.entity.ts  # 问题验收记录
│   │   │   │   │   ├── brainstorm.entity.ts        # 头脑风暴
│   │   │   │   │   ├── ai-operation-log.entity.ts  # AI 操作日志
│   │   │   │   │   ├── ai-snapshot.entity.ts       # AI 快照
│   │   │   │   │   ├── mcp-config.entity.ts        # MCP 配置
│   │   │   │   │   ├── mcp-log.entity.ts           # MCP 日志
│   │   │   │   │   └── project.entity.ts           # 项目
│   │   │   │   ├── guards/         # 接口守卫（AI 白名单）
│   │   │   │   ├── interceptors/   # 拦截器（操作日志记录）
│   │   │   │   ├── middleware/     # 中间件（调用限流）
│   │   │   │   ├── modules/        # 业务模块
│   │   │   │   │   ├── task/               # 任务模块
│   │   │   │   │   ├── acceptance-criteria/ # 验收标准模块
│   │   │   │   │   ├── issue/              # 问题模块（含混合验收）
│   │   │   │   │   ├── brainstorm/         # 头脑风暴模块
│   │   │   │   │   ├── ai-proxy/           # AI 代理模块（多厂商适配器）
│   │   │   │   │   ├── ai-config/          # AI 配置模块（白名单）
│   │   │   │   │   ├── ai-log/             # AI 操作日志模块
│   │   │   │   │   ├── mcp/                # MCP 模块
│   │   │   │   │   ├── sync/               # 数据同步模块
│   │   │   │   │   ├── system/             # 系统模块
│   │   │   │   │   ├── network/            # 网络模块
│   │   │   │   │   ├── settings/           # 设置模块
│   │   │   │   │   ├── file-upload/        # 文件上传模块
│   │   │   │   │   └── events/             # 事件模块（SSE）
│   │   │   │   ├── bootstrap.ts    # Electron 模式启动
│   │   │   │   ├── main.ts         # Demo 模式独立启动入口
│   │   │   │   ├── paths.ts        # 路径处理（含 Demo 模式判断）
│   │   │   │   └── app.module.ts   # 模块装配
│   │   │   ├── demo-stub.ts        # Demo 模式 Electron 桩文件
│   │   │   ├── electron-stub.ts    # 浏览器环境 Electron 桩文件
│   │   │   └── index.ts            # Electron 主入口
│   │   ├── preload/                # 预加载脚本（含 HTTP 适配层）
│   │   └── renderer/               # 渲染进程（Vue 3）
│   │       ├── src/
│   │       │   ├── api/            # API 请求
│   │       │   │   ├── task.ts     # 任务 API
│   │       │   │   ├── brainstorm.ts # 头脑风暴 API
│   │       │   │   ├── issue.ts    # 问题 API
│   │       │   │   ├── mcp.ts      # MCP API
│   │       │   │   └── ai-log.ts   # AI 日志 API
│   │       │   ├── components/     # 组件
│   │       │   │   ├── TaskBoard.vue         # 任务看板
│   │       │   │   ├── TaskTree.vue          # 任务树
│   │       │   │   ├── TaskNode.vue          # 任务节点
│   │       │   │   ├── TaskDetail.vue        # 任务详情
│   │       │   │   ├── TaskCreateDialog.vue  # 任务创建对话框
│   │       │   │   ├── TaskImportDialog.vue  # 任务导入对话框
│   │       │   │   ├── TaskMindMapDialog.vue # 任务思维导图
│   │       │   │   ├── TaskPreviewCard.vue   # 任务预览卡片
│   │       │   │   ├── IssueList.vue         # 问题列表
│   │       │   │   ├── IssueDetail.vue       # 问题详情
│   │       │   │   ├── IssuePanel.vue        # 问题面板
│   │       │   │   ├── IssueCreateDialog.vue # 问题创建对话框
│   │       │   │   ├── IssueFixFlow.vue      # 问题修复流程
│   │       │   │   ├── IssueVerify.vue       # 问题验收
│   │       │   │   ├── GlobalIssueList.vue   # 全局问题列表
│   │       │   │   ├── BrainstormCanvas.vue  # 头脑风暴画布
│   │       │   │   ├── BrainstormNodeComponent.vue # 头脑风暴节点
│   │       │   │   ├── BrainstormSchemeDialog.vue  # 头脑风暴方案
│   │       │   │   ├── BrainstormSidebar.vue # 头脑风暴侧边栏
│   │       │   │   ├── AIConfigPanel.vue     # AI 配置面板
│   │       │   │   ├── AIOperationLog.vue    # AI 操作日志
│   │       │   │   ├── FloatWidget.vue       # 桌面悬浮窗
│   │       │   │   ├── SyncConflictDialog.vue # 同步冲突对话框
│   │       │   │   ├── ContextMenu.vue       # 上下文菜单
│   │       │   │   ├── NotificationToast.vue # 通知提示
│   │       │   │   └── logs/                 # 日志组件
│   │       │   ├── stores/         # Pinia 状态管理
│   │       │   │   ├── task.ts     # 任务状态
│   │       │   │   ├── ai.ts       # AI 状态
│   │       │   │   ├── brainstorm.ts # 头脑风暴状态
│   │       │   │   ├── mcp.ts      # MCP 状态
│   │       │   │   ├── app.ts      # 应用状态
│   │       │   │   ├── theme.ts    # 主题状态
│   │       │   │   ├── notification.ts # 通知状态
│   │       │   │   ├── tools.ts    # 工具状态
│   │       │   │   ├── ai-log.ts   # AI 日志状态
│   │       │   │   └── request-log.ts # 请求日志状态
│   │       │   ├── views/          # 页面视图
│   │       │   │   ├── TaskView.vue        # 任务看板页
│   │       │   │   ├── TaskDetailView.vue  # 任务详情页
│   │       │   │   ├── AIChatView.vue      # AI 对话页
│   │       │   │   ├── BrainstormView.vue  # 头脑风暴页
│   │       │   │   ├── McpView.vue         # MCP 管理页
│   │       │   │   ├── LogView.vue         # 日志查看页
│   │       │   │   └── SettingsView.vue    # 设置页
│   │       │   ├── router/         # 路由
│   │       │   ├── composables/    # 组合式函数
│   │       │   ├── utils/          # 工具函数
│   │       │   ├── styles/         # 样式
│   │       │   └── main.ts         # 渲染入口
│   │       ├── index.html
│   │       └── widget.html         # 桌面悬浮窗
│   ├── resources/                  # 图标资源
│   ├── deploy.sh                   # Linux Demo 部署脚本
│   ├── package.json
│   ├── tsconfig.json
│   ├── tsconfig.mcp.json           # MCP Server 编译配置
│   ├── tsconfig.node.json          # 主进程编译配置
│   ├── tsconfig.web.json           # 渲染进程编译配置
│   └── electron.vite.config.ts
│
├── docs/                           # 文档
│   ├── execution-flow-design.md    # 执行流程设计
│   └── risk-analysis.md            # 风险分析
│
├── resources/                      # 全局资源
│   └── icon.png
│
└── README.MD
```

---

## 🚀 快速开始

### 环境要求

- **Node.js** >= 18
- **npm** >= 9

### 运行桌面端（本地模式）

```bash
# 进入桌面端目录
cd electron

# 安装依赖
npm install

# 启动开发模式（编译本地服务 + MCP Server + Electron 热重载）
npm run dev
```

### 构建与打包

```bash
# 类型检查 + 编译服务端 + 编译 MCP + 构建前端
npm run build

# 打包 Windows 安装包（NSIS）
npm run build:win

# 打包 Windows x64 安装包
npm run build:win:x64
```

构建产物位于 `dist/release/` 目录。

### 运行 Demo 模式（本地测试）

```bash
# 编译服务端（Demo 模式）
npm run build:demo

# 启动 Demo 服务
npm run start:demo

# 或开发模式（编译后直接启动）
npm run dev:demo
```

访问 `http://localhost:3456` 即可使用。

---

## 🌐 Demo 模式部署（Linux 服务器）

Demo 模式允许将 FlowTask 部署到 Linux 服务器，通过浏览器访问，无需 Electron 桌面端。

### 部署脚本

项目提供 `deploy.sh` 一键部署脚本，支持宝塔面板 Git 部署或手动执行：

```bash
# 手动执行
bash deploy.sh
```

### 环境变量

| 变量名 | 说明 | 默认值 |
|--------|------|--------|
| `DEMO_MODE` | 启用 Demo 模式（必填） | `true` |
| `FLOWTASK_DATA_DIR` | 数据目录（SQLite 数据库、配置文件） | `/www/wwwroot/flowtask/data` |
| `PORT` | 监听端口 | `3456` |
| `FRONTEND_DIST` | 前端构建产物目录 | `../out/renderer` |

### 部署流程

1. **安装依赖** — `npm ci --ignore-scripts`（跳过 Electron 原生模块）
2. **重新编译 better-sqlite3** — 适配当前 Node ABI
3. **编译服务端** — `npm run build:server`
4. **编译 MCP Server** — `npm run build:mcp`
5. **构建前端** — `DEMO_MODE=true npx electron-vite build`
6. **清理 devDependencies** — `npm prune --omit=dev`
7. **PM2 启动** — `pm2 start out/server/main.js --name flowtask`
8. **健康检查** — 自动检测 `http://localhost:$PORT/api/system/info`

### Nginx 反向代理配置

```nginx
# 常规反向代理
location / {
    proxy_pass http://127.0.0.1:3456;
    proxy_set_header Host $host;
}

# SSE 特殊配置（必须）
location /api/events {
    proxy_pass http://127.0.0.1:3456;
    proxy_set_header Connection '';
    proxy_http_version 1.1;
    chunked_transfer_encoding off;
    proxy_buffering off;
    proxy_cache off;
}
```

### Demo 模式屏蔽的功能

- 桌面悬浮窗
- 系统托盘
- 自动更新
- IPC 通信（替换为 HTTP 接口）

---

## 📡 API 接口

FlowTask 提供完整的 RESTful API，所有接口以 `/api` 开头：

### 任务管理

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/tasks` | 查询任务列表（支持分页、筛选） |
| `GET` | `/api/tasks/next` | 获取下一个待执行任务 |
| `GET` | `/api/tasks/:id` | 获取任务详情 |
| `GET` | `/api/tasks/:id/tree` | 获取任务树 |
| `GET` | `/api/tasks/:id/children` | 获取直接子任务 |
| `GET` | `/api/tasks/:id/progress` | 获取任务进度 |
| `POST` | `/api/tasks` | 创建任务 |
| `PUT` | `/api/tasks/:id` | 更新任务 |
| `PUT` | `/api/tasks/:id/progress` | 更新任务进度 |
| `PUT` | `/api/tasks/:id/execution-flow` | 更新执行流程（executionOrder / blockDeep） |
| `DELETE` | `/api/tasks/:id` | 删除任务 |
| `GET` | `/api/tasks/:id/export` | 导出项目为 JSON |
| `POST` | `/api/tasks/import` | 导入项目 |

### 批量操作

| 方法 | 路径 | 说明 |
|------|------|------|
| `POST` | `/api/tasks/batch/priority` | 批量修改优先级 |
| `POST` | `/api/tasks/batch/delete` | 批量删除（含二次确认） |
| `POST` | `/api/tasks/batch/tags` | 批量调整标签 |
| `POST` | `/api/tasks/batch/move` | 批量移动任务 |

### 任务依赖

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/tasks/:id/dependencies` | 获取前置依赖 |
| `GET` | `/api/tasks/:id/dependents` | 获取后置依赖 |
| `POST` | `/api/tasks/:id/dependencies` | 添加依赖 |
| `DELETE` | `/api/dependencies/:id` | 删除依赖 |

### 验收标准

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/tasks/:taskId/acceptance-criteria` | 列出验收标准 |
| `POST` | `/api/tasks/:taskId/acceptance-criteria` | 创建验收标准 |
| `PUT` | `/api/tasks/:taskId/acceptance-criteria` | 批量保存（全量替换） |
| `PUT` | `/api/acceptance-criteria/:id` | 更新单条 |
| `DELETE` | `/api/acceptance-criteria/:id` | 删除单条 |
| `GET` | `/api/tasks/:taskId/acceptance-criteria/stats` | 验收标准统计 |

### 问题管理

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/issues` | 查询问题列表 |
| `GET` | `/api/issues/:id` | 获取问题详情 |
| `POST` | `/api/issues` | 创建问题 |
| `PUT` | `/api/issues/:id` | 更新问题 |
| `DELETE` | `/api/issues/:id` | 删除问题 |
| `PATCH` | `/api/issues/:id/status` | 状态变更 |
| `POST` | `/api/issues/:id/verify` | 提交问题修复结果 |
| `POST` | `/api/issues/:id/self-check` | AI 自验 |
| `POST` | `/api/issues/:id/spot-check` | 用户抽查 |
| `POST` | `/api/issues/:id/manual-verify` | 人工验收 |
| `POST` | `/api/issues/:id/append-context` | 追加上下文 |
| `GET` | `/api/tasks/:taskId/issues` | 获取任务的问题列表 |
| `GET` | `/api/tasks/:taskId/issues-status` | 检查任务问题是否全部通过 |
| `POST` | `/api/tasks/:taskId/generate-issues` | 任务验收未通过时生成问题清单 |
| `POST` | `/api/tasks/:taskId/check-reacceptance` | 检查并触发任务重新验收 |
| `GET` | `/api/tasks/:taskId/issue-stats` | 获取任务的问题统计 |
| `GET` | `/api/issue-verify-logs` | 查询验收记录 |
| `GET` | `/api/issue-verify-config` | 获取混合验收配置 |
| `PUT` | `/api/issue-verify-config` | 更新混合验收配置 |

### 头脑风暴

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/brainstorms` | 列表查询 |
| `GET` | `/api/brainstorms/:id` | 获取详情 |
| `POST` | `/api/brainstorms` | 创建头脑风暴 |
| `PUT` | `/api/brainstorms/:id` | 更新 |
| `DELETE` | `/api/brainstorms/:id` | 删除 |
| `POST` | `/api/brainstorms/:id/fork` | 衍生新版本 |
| `PUT` | `/api/brainstorms/:id/node-tree` | 更新节点树 |
| `POST` | `/api/brainstorms/:id/ai-history` | 追加 AI 历史记录 |
| `PUT` | `/api/brainstorms/:id/final-scheme` | 保存最终方案 |
| `PUT` | `/api/brainstorms/:id/mapped-tasks` | 更新映射的任务 ID |
| `GET` | `/api/tasks/:taskId/brainstorms` | 按任务查询关联风暴 |

### AI 代理

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/ai/providers` | 获取支持的厂商列表 |
| `POST` | `/api/ai/chat/completions` | 非流式对话 |
| `POST` | `/api/ai/chat/stream` | 流式对话（SSE） |
| `GET` | `/api/ai/provider-config` | 获取厂商配置 |
| `PUT` | `/api/ai/provider-config/default` | 设置默认厂商 |
| `PUT` | `/api/ai/provider-config/:id` | 更新厂商配置 |
| `DELETE` | `/api/ai/provider-config/:id` | 删除厂商配置 |
| `PUT` | `/api/ai/provider-config/params` | 更新模型参数 |
| `POST` | `/api/ai/provider-config/test` | 测试厂商连接 |
| `GET` | `/api/ai/provider-config/export` | 导出配置 |
| `POST` | `/api/ai/provider-config/import` | 导入配置 |

### AI 安全与日志

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/ai-whitelist-config` | 查询白名单/黑名单配置 |
| `PUT` | `/api/ai-whitelist-config` | 修改白名单/黑名单配置 |
| `GET` | `/api/ai-logs` | 查询 AI 操作日志 |
| `GET` | `/api/ai-logs/:id` | 获取日志详情 |
| `POST` | `/api/ai-logs` | 创建日志（自动保存快照） |
| `POST` | `/api/ai-logs/:id/rollback` | 回滚操作 |
| `POST` | `/api/ai-logs/:id/undo` | 撤销操作 |
| `DELETE` | `/api/ai-logs` | 清空日志 |
| `GET` | `/api/ai-snapshots` | 查询快照列表 |
| `GET` | `/api/ai-snapshots/:id` | 获取快照详情 |
| `POST` | `/api/ai-snapshots/:id/rollback` | 回滚到指定快照 |

### MCP 管理

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/mcp/configs` | 获取 MCP 配置列表 |
| `GET` | `/api/mcp/configs/:id` | 获取配置详情 |
| `POST` | `/api/mcp/configs` | 创建配置 |
| `PUT` | `/api/mcp/configs/:id` | 更新配置 |
| `DELETE` | `/api/mcp/configs/:id` | 删除配置 |
| `GET` | `/api/mcp/logs` | 查询 MCP 日志 |
| `POST` | `/api/mcp/logs` | 创建日志 |
| `DELETE` | `/api/mcp/logs` | 清空日志 |
| `GET` | `/api/mcp/stats` | 获取统计信息 |
| `POST` | `/api/mcp/services/:id/start` | 启动 MCP 服务 |
| `POST` | `/api/mcp/services/:id/stop` | 停止 MCP 服务 |
| `GET` | `/api/mcp/services/:id/status` | 查询服务状态 |
| `POST` | `/api/mcp/generate-config` | 生成 AI IDE 配置 JSON |

### 数据同步

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/sync/changes` | 获取本地增量变更 |
| `GET` | `/api/sync/full` | 获取本地全量数据 |
| `POST` | `/api/sync/merge` | 合并云端数据 |
| `GET` | `/api/sync/status` | 获取同步状态 |
| `POST` | `/api/sync/run` | 触发完整同步 |
| `POST` | `/api/sync/resolve-conflicts` | 解决同步冲突 |

### 系统与网络

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/system/info` | 获取系统信息 |
| `POST` | `/api/system/test-db` | 测试 PostgreSQL 连接 |
| `POST` | `/api/system/db-mode` | 切换数据库模式 |
| `GET` | `/api/network/status` | 检测公网连通性 |
| `POST` | `/api/network/test` | 测试指定 URL 连接 |
| `GET` | `/api/settings/notifications` | 获取通知设置 |
| `PUT` | `/api/settings/notifications` | 更新通知设置 |
| `POST` | `/api/files/parse` | 上传并解析文件 |
| `GET` | `/api/events` | SSE 事件流订阅 |

---

## 🧪 开发调试

### 目录概览

| 路径 | 作用 |
|------|------|
| `electron/src/main/` | Electron 主进程 + 内嵌 NestJS 服务 |
| `electron/src/main/server/` | NestJS 服务端 |
| `electron/src/main/mcp/` | MCP Server |
| `electron/src/main/server/entities/` | TypeORM 数据实体定义 |
| `electron/src/main/server/modules/` | NestJS 业务模块 |
| `electron/src/main/server/guards/` | 接口守卫（AI 白名单） |
| `electron/src/main/server/interceptors/` | 拦截器（操作日志记录） |
| `electron/src/main/server/middleware/` | 中间件（调用限流） |
| `electron/src/renderer/` | Vue 3 渲染进程界面 |
| `electron/src/renderer/src/components/` | UI 组件 |
| `electron/src/renderer/src/views/` | 页面视图 |
| `electron/src/renderer/src/stores/` | Pinia 状态管理 |

### 核心模块说明

- **Task 模块**：任务 CRUD、树形结构查询、验收标准管理、问题清单管理、问题验收判定、批量操作、进度加权计算、执行流程规划、项目导入导出
- **Issue 模块**：问题 CRUD、状态流转、验收判定、混合验收模式（AI 自验 / 用户抽查 / 人工验收）、任务验收联动
- **AcceptanceCriteria 模块**：验收标准 CRUD、批量保存、统计查询
- **Brainstorm 模块**：头脑风暴 CRUD、衍生新版本、节点树管理、AI 历史记录、最终方案保存、任务映射
- **AI-Proxy 模块**：多厂商大模型适配器（10+ 厂商）、流式/非流式对话、思考链支持、工具调用
- **AI-Config 模块**：白名单/黑名单配置、允许更新字段配置
- **AI-Log 模块**：AI 操作日志记录、快照管理、回滚/撤销
- **MCP 模块**：MCP 配置管理、进程管理、日志记录、AI IDE 配置生成
- **Sync 模块**：本地与云端数据同步（增量/全量、冲突检测与解决）
- **Events 模块**：SSE 实时事件推送（任务变更、同步状态、网络状态）
- **File-Upload 模块**：文件上传与解析（文本、Word、Excel、PowerPoint、图片）
- **System 模块**：系统信息、数据库连接测试、数据库模式切换
- **Network 模块**：公网连通性检测、URL 连接测试
- **Settings 模块**：通知设置管理

### 编译命令

```bash
# 类型检查（主进程 + 渲染进程）
npm run typecheck

# 仅编译服务端
npm run build:server

# 仅编译 MCP Server
npm run build:mcp

# 完整构建（类型检查 + 服务端 + MCP + 前端）
npm run build
```

---

## 💰 价值与意义

### 效率提升

通过项目拆解 + 任务调度 + 双层验收闭环，将 Vibe Coding 从"一次性全流程盲写"变为"逐任务精准执行 + 逐问题精准修复"。每个任务独立执行、独立验收，任务未通过时自动生成问题清单，每个问题附带验收标准供增量修复——AI 注意力始终聚焦在当前任务或当前问题上，彻底解决长流程开发中模型注意力涣散的问题。

### 核心壁垒

- **本地优先**：代码和任务数据完全本地存储，不依赖云端、不泄露隐私
- **任意 AI IDE 兼容**：通过 API + MCP 对接，不绑定特定平台
- **完全可控**：用户自定义调度逻辑，非黑盒操作

### 技术创新点

- **「先发散、后收敛」的完整任务创建链路**：区别于市面上直接生成任务的 AI 工具，FlowTask 提供「头脑风暴构思 → 结构化拆解 → 逐任务执行 → 双层验收」的完整路径，更符合真实项目从想法到落地的思考流程
- **Vibe Coding 双层验收闭环**：任务级验收 → 问题级验收 → 问题追溯，形成"任务-问题"双层质量保障体系
- **混合验收模式**：AI 自验（高效）+ 用户抽查（可信）+ 人工验收（核心问题强制）三种模式灵活组合
- **结构化问题清单**：每个问题独立记录（标题、描述、严重级别、验收标准），支持增量修复和分级排序
- **调度安全机制**：接口白名单、调用限制、操作日志、快照回滚、字段级控制五层防护
- **多厂商大模型统一适配**：10+ 厂商通过统一适配器层接入，屏蔽各厂商 API 差异
- **MCP 协议集成**：内置 MCP Server，支持 stdio / http / sse 三种传输方式，无缝对接任意 AI IDE
- **桌面端内嵌完整后端**：Electron 内嵌 NestJS + SQLite，无需部署即可本地运行完整功能
- **Demo 模式部署**：支持 Linux 服务器部署，通过浏览器访问，适合在线演示和远程使用
- **跨端统一架构**：桌面端的本地服务与公网服务采用完全一致的 API 规范

---

## 📝 License

MIT License
