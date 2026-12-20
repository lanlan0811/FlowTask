# 简程 FlowTask v2.3.0

本次更新新增「AI 通过 MCP 操作任务时自动触发 FCVM」。AI 正常使用现有 FlowTask MCP 工具执行任务时，系统会自动为对应任务树创建并启动 FCVM 会话，不再需要用户在「认知」页手动选择根任务、创建并启动；MCP 仍固定 7 个工具，不改变任务状态机、验收门禁与人工复核边界。

## 本次更新

### FCVM 自动触发

- 触发入口位于 MCP 工具执行成功之后：`executeTool` 在工具成功且结果大小校验通过后调用 Core 的内部认知自动编排，覆盖 stdio 桥使用的 `/api/mcp/call` 与 Streamable HTTP `/mcp` 两个入口；不新增 MCP 工具或 REST 认知控制端点，不改变工具入参与返回结构，也不增加新的超时预算。
- 触发范围为任务相关的成功写操作：`manage_tasks` 的 `create / update / move / set_dependencies / update_criteria / report_progress`、`submit_acceptance`、`record_evidence`、能定位到任务的 `manage_issues(create/verify)`；`get_next_task`、`query_tasks`、`manage_issues(list/get)`、`manage_brainstorms`、失败或参数校验失败调用与普通 UI/REST 写入不触发。
- 根任务取受影响任务在本次操作后的最顶层祖先；子任务操作归入同一根任务树与同一会话；父链成环或任务缺失时跳过并写入跳过原因；`move` 按移动后的归属触发，旧树不因移动新建自动会话。
- 会话策略以根任务最近会话为准：无会话时创建 `mcp-auto` 会话并立即启动；自动来源 `created` 会话只补启动；`running/waiting` 复用且不重复创建；最近会话为 `paused / halted / failed / escalated / completed` 时永久跳过；已有手动会话不抢占、不自动启动、不另建；根目标已达成时不自动新开。
- 同一根任务至多一个处于 `created/running/waiting` 的自动会话，由事务查重与部分唯一索引兜底；启动失败后会话保持 `created`，下次触发或应用启动恢复只重试启动，不重复建会话，也不会被领域事件误启动。
- 设置页新增「FCVM 自动触发」分区与全局开关「AI 通过 MCP 操作任务时自动触发 FCVM」，默认开启，切换即时生效并持久化到 `config.json`；关闭后不创建/启动自动会话，不影响手动 FCVM。
- 认知会话增加来源元数据：`origin(manual/mcp-auto)`、`triggerTool`、`triggerClient`、`triggeredAt`。认知页会话列表与详情显示「MCP 自动触发」或「手动」标识、触发工具与 MCP 客户端，并支持按来源筛选（全部/手动/MCP 自动）。
- 每次自动触发写审计（`cognitive.auto_trigger.created/started/reused/skipped/failed`，来源 `fcvm`），包含工具、客户端、根任务、会话与跳过/失败原因；自动编排失败不会回滚任务写入，也不会改变已成功的 MCP 返回，并会留下审计与集成日志。
- 说明：同一次 MCP 写操作会先同步执行启动的首轮认知周期，其领域事件还会由桌面认知运行时去抖后推进一轮周期；现有幂等键不同，因此可能多一条周期/决策记录。该行为与既有事件驱动 FCVM 一致，已在架构文档与测试中写明。

### 数据迁移

- 新增迁移 `0003_cognitive_auto_trigger`：在 `cognitive_sessions` 增加 `origin`、`trigger_tool`、`trigger_client`、`triggered_at`，旧会话回填 `origin = manual`；新增部分唯一索引 `cognitive_sessions_active_auto_unique` 约束同一根任务最多一个 `created/running/waiting` 自动会话。
- 迁移沿用启动前自动备份、事务应用与幂等约定，保留全部历史认知数据；旧库（`0000_init` / `0001_cognitive` / `0002_task_progress`）可升级到最新结构。

### 桌面端

- 设置页新增全局开关与说明文字，旧 `config.json` 缺少该字段时按默认开启加载。
- 认知页会话卡片与详情展示来源与触发信息；新增来源筛选与筛选无结果空状态。
- 内置 FlowTask Skill 与 MCP 服务说明补充：AI 正常调用现有 7 个工具即可，自动触发由 FlowTask 内部完成，无需也不能通过额外工具显式开启 FCVM。

### 工程与验收

- Core 新增 10 组自动触发测试：根任务解析、父链循环保护、开关、无会话创建并启动、auto created 补启动、running/waiting 复用、手动会话不抢占、paused/halted/failed/escalated/completed 跳过、根目标已完成不新开、启动失败保留与恢复补启动、审计来源 `fcvm` 等。
- API 新增 4 项测试与 stdio 入口断言：范围 A 全部写操作路径、只读/头脑风暴/失败/校验失败/UI-REST 排除、自动编排抛错与启动失败隔离、Streamable HTTP 与 stdio 桥一致触发及 MCP 7 工具契约回归。
- 新增 Electron E2E「MCP 自动触发 FCVM」：覆盖开关默认开启与持久化、关闭后 MCP 写操作不触发、认知页出现自动会话与来源标识、REST 写入不触发、手动会话不被抢占、来源筛选、暂停/终止后后续 MCP 操作不自动恢复或新建。
- 本地验收通过：`npm run lint`、`npm run typecheck`、`npm test`（19 个测试文件通过、1 个既有 live 测试默认跳过，180 项通过）、`npm run build`、`npm run test:e2e`（9 项 Electron E2E 通过）。
- 版本号从 `2.2.5` 升级到 `2.3.0`，根 `package.json`、各工作区 `package.json`、`package-lock.json` 与运行时版本回退值已同步；`docs/`、`README` 与内置 Skill 模板同步更新。

## 升级兼容

- 第一次以 2.3.0 打开旧数据目录时，会先自动备份数据库，再应用迁移 0003；历史认知会话保持可读且来源显示为手动。
- 自动触发开关对现有用户默认开启；可在「设置 → FCVM 自动触发」关闭，关闭后仅保留手动 FCVM，其他功能不受影响。
- 不改变任务状态机、任务级验收与人工复核规则、问题验收边界、MCP 工具数量与输入输出契约，也不新增 REST 认知控制端点。
- 既有 MCP/stdio 客户端配置无需更新；AI 继续正常调用现有 MCP 工具即可。

## 安装

运行 `FlowTask-2.3.0-x64.exe`，按 NSIS 安装向导安装即可。CI 通过后，release workflow 会构建并校验 Windows 安装包与 SHA-256 文件，创建 GitHub Release，并同步到 GitCode Release。

开发或自行打包：

```bash
npm install
npm run build
npm run package:win
```

## 说明

- 本版本的功能范围、开关默认值与用户控制策略来自 FlowTask 头脑风暴《MCP 调用自动触发 FCVM》定稿版本 v1 生成的 5 个开发任务。
- 迁移编号说明：仓库中 `0002_task_progress` 已被任务进度使用，本次自动触发字段迁移顺延为 `0003_cognitive_auto_trigger`。
