# 简程 FlowTask

本地优先的 Vibe Coding 任务调度中心。用一个桌面应用管理“想法 → 需求 → 任务树 → 外部 AI 执行 → 双层验收 → 问题闭环”，所有数据保存在本机，不内置任何模型。

## 核心能力

- **任务树与调度**：同级任务只由 `position` 决定顺序；依赖未满足的任务及其子树跳过；`blockDeep` 先执行任务自身，再进入子任务。
- **侧栏活动计数**：任务徽标只统计待办与进行中任务（完成、含 FCVM 验收完成以及取消都不计入），头脑风暴徽标只统计未归档风暴，认知徽标只统计未结束会话；数量为 0 时隐藏，新增、恢复或重开工作后实时显示。
- **执行进度实时上报**：Agent 在执行过程中通过 `manage_tasks(action=report_progress)` 在每个可验证步骤上报进度，任务详情与任务树即时刷新；进度不参与调度或验收门禁，任务完成时自动置为 100%。
- **双层验收**：任务级验收 + 问题级验收。验收失败按失败标准自动生成问题，问题全部解决后仍需重新提交任务级验收。
- **人工边界由领域硬约束**：`requireManualReview` 的标准只能由界面标记通过；`fatal/serious` 问题禁止 AI 自验；REST / MCP 不能把外部的人工验收伪装成自验。
- **头脑风暴画布**：种子想法 → 问题/回答 → 需求/验收要点，React Flow 画布 + dagre 自动布局；画布优先布局、可收放右侧栏、右侧阶段与漂移进度、Popover 筛选和画布说明让主要空间留给节点图。另有行为提示词轮次、完整提议审阅、定稿准备度、版本查看/差异与 Fork。外部 AI 只能提议，人采纳/编辑/合并后才进入正式内容；生成任务有持久批次、requestKey 幂等、重复保护和需求↔任务↔验收追溯。详见 [头脑风暴设计](docs/brainstorm.md)。
- **FCVM 认知虚拟机**：任务树定义目标结构，内环是任务事实的只读认知投影（不推进任务），外环按 `PERCEIVE → EVALUATE → DECIDE → CONTROL → VERIFY` 持续感知、评估、写入认知建议并做写后一致性校验；Core 领域服务保证规则与事实可信。认知状态、周期、决策、信号与检查点可持久化、可恢复、可追溯；查询与控制只通过桌面 IPC 暴露，不改变任务状态机与人工验收边界。AI 通过 MCP 成功写入任务相关数据时，系统会自动为对应任务树创建并启动 FCVM 会话（无需手动添加、无需新增 MCP 工具）；设置页提供全局开关（默认开启），认知页显示手动/MCP 自动来源、触发工具与客户端并支持按来源筛选。用户暂停或终止的会话不会被自动恢复，已有手动会话不会被抢占。
- **FCVM 交付门禁**：默认自动强制，无需手动启用策略或开始验证。系统为顶层根任务自动安装版本化开发默认策略，在任务事实达到完成条件时创建并开始验证；把当前代码/任务事实快照、真实受控 Runner 命令、结构化 AI 审查、人工审核、问题闭环与修复 attempt 绑在一起。只有当前快照上全部必检项有效通过，FCVM 才能将会话标记为完成（数据库触发器 fail-closed 兜底）；缺工作区、缺策略或旧 PASS 都会阻断。旧策略变更或代码/任务变化会让旧 PASS 立即失效。**Runner 仍只执行桌面用户显式配置的受信命令，以当前操作系统用户权限运行，不是 OS 沙箱。** 详见 [交付门禁](docs/delivery-gate.md)。
- **外部 AI 接入**：内置 Fastify 本地 REST 服务与 MCP 服务（stdio + Streamable HTTP），固定 8 个粗粒度 MCP 工具；支持一键配置 Trae CN / DSH / Codex（ChatGPT）的 MCP 配置，并安装 `flowtask` Skill 让 AI 知道如何使用；同一套服务层、同一套审计与调用日志。
- **模板与批量拆解**：任务子树可另存为模板；Markdown 列表/缩进大纲可预览后批量写入。
- **证据与 Git 关联**：笔记、链接、文件附件时间线；任务树继承仓库绑定，只读 Git 命令记录提交元数据。
- **审计与回滚**：所有写操作可审计；任务相关操作保存任务聚合快照，可在日志页预览差异并回滚。
- **桌面运维**：托盘、到期提醒、令牌轮换、本地服务端口、MCP 配置生成、数据目录与备份。
- **自动更新**：启动后自动检查、每 24 小时定期检查与设置页手动检查。并发探测 GitHub（境外源）与 GitCode（国内源）的 Release，取可达源中的最高稳定版本，按响应延迟优选下载源并在失败时回退；发现新版本弹窗展示该版本 Release 的完整更新日志，安装包只从白名单 HTTPS 域名下载并强制校验 SHA-256（双源哈希交叉核对），确认后退出应用并打开 NSIS 安装向导。设置页可切换更新源与关闭自动检查。

## 快速开始

环境要求：Node.js >= 22.12、npm >= 10；Windows 为主要目标平台；Git 功能需要本机安装 `git`。

```bash
npm install
npm run dev
```

`npm install` 会准备 Electron 二进制，并检查 `better-sqlite3` 的 N-API 预构建二进制；这一步通过 `scripts/setup-native.cjs` 完成。

开发完成后可以直接运行：

```bash
npm run lint
npm run typecheck
npm test
npm run test:e2e
npm run build
npm run package:win
```

`package:win` 生成 Windows NSIS 安装包，输出在 `apps/desktop/release/`，文件名为 `FlowTask-<版本>-x64.exe`。

## 数据与安全

- 数据目录默认是 Electron `userData`，可用 `FLOWTASK_DATA_DIR` 覆盖。
- 新版只使用独立文件：`flowtask-v2.db`、`config.json`、`server.json`、`artifacts/`、`backups/`。旧版数据库与文件不读取、不写入、不迁移。
- 本地 API 只监听 `127.0.0.1`。除 `GET /health` 外，`/api/*` 与 `/mcp` 都需要 `Authorization: Bearer <token>`（也兼容 `x-flowtask-token`）；令牌首次启动生成，可在设置页查看、复制、轮换。
- Electron 启用 `contextIsolation`、`sandbox`、CSP，关闭 `nodeIntegration`；禁止任意导航和 webview 附加，外链只允许 http/https 并交给系统浏览器打开。
- 所有跨边界输入（IPC、REST、MCP）使用 Zod 校验；IPC 方法有白名单与来源窗口校验；请求体/返回值与工具结果均有大小限制。
- Git 只通过 `execFile('git', [...])` 执行 `rev-parse`、`log`、`show` 等只读命令，不经过 shell。
- 附件会复制到数据目录 `artifacts/`，记录 SHA-256、大小与 MIME，限制单文件 25MB；删除证据或任务时清理无引用附件。
- `stdio` MCP 配置不写令牌，桥进程根据 `FLOWTASK_DATA_DIR` 读取 `config.json`，再经本地 REST 调用主进程。Windows 安装、更新或卸载时，安装器会写入 `%LOCALAPPDATA%\flowtask-installer-stop.pid`（安装器 PID）；stdio 桥看到存活的安装器 PID 后退出，释放被占用的 `简程 FlowTask.exe`；正常退出或失效标记不会阻止桥启动。
- 自动更新只访问 GitHub / GitCode 白名单 HTTPS 地址与预期 Release 路径；校验文件与安装包哈希不一致、两源哈希不一致或下载内容校验失败时拒绝更新并清理临时文件；启动安装向导前再次校验 SHA-256。

## MCP 与 REST

MCP 恰好提供 8 个工具：

| 工具 | 用途 |
| --- | --- |
| `get_next_task` | 获取下一个可执行任务及路径 |
| `query_tasks` | detail / tree / list 查询 |
| `manage_tasks` | create / update / move / set_dependencies / update_criteria / report_progress |
| `submit_acceptance` | 任务级验收，失败时自动生成问题 |
| `manage_issues` | list / get / create / verify |
| `record_evidence` | note / link / git_commit |
| `manage_brainstorms` | list / get / propose_nodes（只能提议） |
| `manage_delivery_gate` | get_request / start_validation / submit_check_result / submit_review / get_status（不能改策略、人工裁决或直接设置 PASS） |

推荐工作流与完整动作说明见 [docs/mcp-tools.md](docs/mcp-tools.md)。本地 REST 端点、错误格式与调用日志见 [docs/architecture.md](docs/architecture.md)。

AI 只需正常调用上述现有工具。当用户在设置页开启「AI 通过 MCP 操作任务时自动触发 FCVM」（默认开启）且任务树处于自动模式时，任务相关的 MCP 成功写入会在 Core 事务内写 outbox，提交后先注册 `created`/复用/跳过，首轮由桌面工作器异步启动；人工模式、人工接管、暂停、等待人工、终止与目标周期有显式状态，不抢占用户控制。只读、头脑风暴、失败/校验失败调用与普通 UI/REST 写入不自动触发，自动注册/执行失败不会改变已成功的 MCP 返回。详见 [FCVM 自动触发 V2](docs/fcvm-auto-trigger-v2.md)。

在应用的「MCP 配置」页可以直接生成两种客户端配置（独立页面位于「设置」上方）：

- stdio：Electron 可执行文件 + `ELECTRON_RUN_AS_NODE=1` 启动单文件桥；
- Streamable HTTP：`http://127.0.0.1:<实际端口>/mcp`，请求头携带令牌。

「MCP 配置」页还提供 Agent 一键接入，覆盖 Trae CN、DSH 与 Codex（ChatGPT）：

- Trae CN：MCP 写入 `%APPDATA%\Trae CN\User\mcp.json`，Skill 安装到 `%USERPROFILE%\.trae-cn\skills\flowtask\SKILL.md`；
- DSH：MCP 写入 `%DSH_HOME%\profiles\desktop\cordis.patch.yml`（`DSH_HOME` 未设置时为 `%USERPROFILE%\.dsh`），Skill 安装到 `%USERPROFILE%\.dsh\skills\flowtask\SKILL.md`；
- Codex（ChatGPT）：MCP 写入 `<codexHome>/config.toml`（Codex 原生 TOML），Skill 安装到 `<codexHome>/skills/flowtask/SKILL.md`；`<codexHome>` 遵循 `CODEX_HOME`，未设置时为 `%USERPROFILE%\.codex`，不写入 `.agents/skills`，也不改动 `.codex/skills/.system`。

Codex 的 MCP 一键配置只局部更新 `mcp_servers.flowtask` 的传输字段：stdio 写 `command` / `args` / `env`，Streamable HTTP 写 `url` / `http_headers.Authorization`；保留其他 MCP 服务器、顶层配置、注释与自定义选项，切换传输方式时清理旧传输字段；遇到无法安全局部更新的 TOML 写法会提示冲突而不写入。写入或安装后请按页面提示新开对话，未出现时重启 ChatGPT/Codex。写入只更新 FlowTask 自己的条目，不会覆盖其他 MCP、用户自建 Skill 或关联文件。

## 仓库结构

```text
package.json                  # npm workspaces
apps/desktop/                 # Electron main / preload / React renderer
packages/contracts/           # Zod schema、DTO、IPC 通道、错误码
packages/core/                # SQLite/Drizzle、领域服务、调度、审计回滚
packages/api/                 # Fastify REST + 8 个 MCP 工具 + Streamable HTTP
packages/mcp-stdio/           # stdio 桥接进程（单文件 CJS bundle）
docs/                         # 架构、领域规则、MCP 参考、开发与测试
e2e/                          # Playwright for Electron E2E
release/                      # release-<版本>.md 发布说明
.github/workflows/            # CI 与发布流程
```

## 技术栈

Electron、electron-vite、React、TypeScript 严格模式、Tailwind CSS、shadcn 风格的 Radix 组件、React Router、TanStack Query、Zustand、React Hook Form + Zod、sonner、react-markdown、@xyflow/react + dagre、better-sqlite3、Drizzle ORM、Fastify、官方 `@modelcontextprotocol/sdk`。

关键依赖固定版本；Electron 使用 45.8.2，`better-sqlite3` 使用 13.2.0（N-API 预构建二进制，跨 Node/Electron ABI），`@modelcontextprotocol/sdk` 使用 1.32.3。

## 测试

- 领域单测与集成：Vitest，使用真实临时 SQLite、真实临时 Git 仓库、真实子进程 Runner 与交付快照。
- 契约与接口：Fastify inject、MCP SDK 客户端、真实 HTTP 的 stdio 子进程冒烟。
- 桌面 E2E：Playwright for Electron，走完整闭环并模拟外部 REST/MCP 写入；交付门禁 E2E 真实启动 Electron，配置临时 workspace、执行真实命令、覆盖 AI 审查/人工审核/失败修复/缺命令阻断；自动更新 E2E 用本地模拟更新源验证双源探测、完整更新日志、SHA-256 校验与安装入口。
- 打包：electron-builder Windows NSIS。

详细测试入口与开发约定见 [docs/development.md](docs/development.md)。

## 发布

发布说明写在 `release/release-<版本>.md`。CI 通过后，release workflow 会校验说明文件、构建 Windows 安装包、生成 SHA-256 校验文件并创建 GitHub Release（安装包与 `.sha256` 一并上传），再通过仓库 Secret `GITCODE_TOKEN` 将安装包、SHA-256 与完整发布说明同步到 GitCode Release；GitCode 已有同摘要附件时跳过，缺失时补齐。详见 [docs/development.md](docs/development.md)。

## 文档

- [架构说明](docs/architecture.md)
- [领域规则](docs/domain-rules.md)
- [MCP 工具参考](docs/mcp-tools.md)
- [开发与测试](docs/development.md)
- [交付门禁](docs/delivery-gate.md)
- [v2.3.2 发布说明](release/release-2.3.2.md)
- [v2.3.1 发布说明](release/release-2.3.1.md)
- [v2.3.0 发布说明](release/release-2.3.0.md)
- [v2.2.5 发布说明](release/release-2.2.5.md)
- [v2.2.4 发布说明](release/release-2.2.4.md)
- [v2.2.3 发布说明](release/release-2.2.3.md)
- [v2.2.2 发布说明](release/release-2.2.2.md)
- [v2.2.1 发布说明](release/release-2.2.1.md)
- [v2.2.0 发布说明](release/release-2.2.0.md)
- [v2.1.0 发布说明](release/release-2.1.0.md)
- [v2.0.0 发布说明](release/release-2.0.0.md)
- [FCVM 架构设计](docs/fcvm-architecture.md)

## License

本项目基于 [MIT License](LICENSE) 开源。
