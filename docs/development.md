# 开发与测试

## 环境

- Node.js >= 22.12（CI 使用 Node 24）
- npm >= 10
- Windows 10/11 为桌面主要平台
- Git（证据/Git 关联功能需要；缺少 Git 时单测会自动跳过 Git 集成用例，应用仍可启动）

## 安装

```bash
npm install
```

根 `postinstall` 运行 `scripts/setup-native.cjs`：

1. 检查/下载 Electron 二进制；
2. 检查 `better-sqlite3` 的 N-API 预构建二进制是否覆盖当前平台（当前锁定 Electron 45.8.2 + better-sqlite3 13.2.0，跨 ABI）。

测试与开发统一使用 Electron 内置 Node 运行，与桌面运行时保持一致；N-API 二进制不依赖 Node/Electron ABI。`npm test` 会自动设置 `ELECTRON_RUN_AS_NODE=1`。

`better-sqlite3` 的安装脚本在根 `package.json` 的 `allowScripts` 中显式禁止，避免 npm 自动触发 `node-gyp`。应用直接使用包内 `prebuilds/<platform>-<arch>.node`；如果该平台没有预构建文件，`setup-native.cjs` 会给出警告。

## 常用脚本

```bash
npm run dev          # 构建工作区包并启动 Electron + Vite 开发
npm run build        # 构建所有包与桌面应用
npm run typecheck    # 构建工作区包类型后逐包严格类型检查
npm run lint         # ESLint 全部源码
npm test             # 构建工作区包并运行 Vitest（Electron 内置 Node）
npm run test:e2e     # 构建并运行 Playwright Electron E2E
npm run check:desktop-runtime-deps  # 校验桌面端生产依赖闭包覆盖所有必需 peer
npm run package:win  # 构建 Windows 安装包并执行打包态隔离启动冒烟
npm run db:generate  # drizzle-kit 根据 core schema 生成迁移 SQL
```

数据库迁移由 drizzle-kit 生成后同步到 `packages/core/src/db/migrations.ts` 的 TS 常量；启动时先备份再强制事务迁移。修改 schema 后必须同步该文件。

## 测试分层

### 领域与服务测试

位于 `packages/core/src/__tests__` 与 `packages/core/src/services/scheduler.test.ts`，覆盖：

- 调度：深度优先、blockDeep、依赖跳过、回溯、多根、cancelled；
- 任务状态机、移动/级联/成环；
- 任务验收、人工验收边界、失败自动建问题、问题级验收；
- 验收标准重置与任务重开；
- 模板、大纲解析、解析失败不写入；
- 头脑风暴提议、采纳/拒绝/子树采纳、定稿准备度、生成任务/批次幂等、Fork、漂移、版本差异、轮次提示、投票/合并/重挂/软删/撤销/追溯；
- 审计快照、回滚、级联删除恢复、冲突拒绝；
- 证据与附件、Git 绑定与提交元数据；
- 到期通知去重、迁移幂等、备份保留。
- FCVM：核心六张认知表迁移（V2 自动编排另加根控制/outbox/作业三表）、从 `0000_init`/`0001_cognitive`/`0002_task_progress` 旧库升级到最新迁移（自动备份与旧数据保留，含 `0003_cognitive_auto_trigger` 来源字段回填与活跃自动会话唯一约束）、任务删除/回滚后的认知历史保留、外环五阶段周期、7 个只读内环状态、确定性评估/决策、人工复核边界、事件幂等、状态 revision 乐观锁、状态缺失时从最新检查点恢复、周期预算、重启恢复与游标分页；2.3.1 起还包括：`event-scope.test.ts`（DomainEvent id/scope 与 move/delete/rollback/outline/git）、`cognitive-batch.test.ts`（作用域过滤、每批一会话一轮、反向依赖/移动删除上下文、同事实抑制、丢事件启动自愈）、`cognitive-metrics.test.ts`（任务级/标准级证据口径、0 分母、旧状态兼容）、`cognitive-retry.test.ts`（retryByTask、retry_awaiting_activity/retry_not_attempted、每任务预算、默认 3/60000/900000/1000）、`cognitive-governance.test.ts`（7 状态契约、500 周期保留与级联、重叠会话单主规则）、`cognitive-guidance.test.ts`（只读 guidance）。旧 v2.3.0 认知 JSON 状态缺 `factsHash`/`retryByTask`/标准级字段时按缺省兼容。
- 2.4.1 交付门禁加固：`delivery-gate-policy.test.ts`（5 用例：策略归一化/强制/非法来源/重复与交叉必检选检拒绝/迁移 0004 自动备份/旧库完整性）、`delivery-gate-evaluator.test.ts`（10 用例：纯函数全部证据/状态矩阵、execution 与策略命令指纹溯源、需求覆盖审计）、`delivery-gate-snapshot.test.ts`（6 用例：时间/平台/Git 文件/任务事实/子树外依赖状态/Git 子模块 HEAD 与工作树哈希，含 Windows 8.3 短路径 native realpath 规范化回归）、`delivery-gate-runner.test.ts`（6 用例：真实子进程退出/超时/取消/输出上限/路径与环境边界、脱离进程组后代的超时清理与限时落库、全局并发 1 串行）、`delivery-gate-service.test.ts`（16 用例：生命周期/幂等/失效/修复/恢复/取消/来源无关触发；策略版本变化/移除策略仅 UI且保留历史、根任务删除失效、人工拒绝进入修复、并发 start 只执行一条真实命令）、`delivery-gate-completion.test.ts`（4 用例：决策矩阵/完成 guard 回滚与补偿/DB trigger、真实代码变化后 stale 与重新请求、自定义非强制提示语义）、`delivery-gate-hardening.test.ts`（7 用例：外部依赖重开失效、事务回滚补偿、移动根/子任务会话门禁解析、取消后人工审核与重试、validating 无 execution 恢复、事件作用域与 interrupted、requirement_coverage 绑定）。`system.test.ts` 迁移断言更新为 `0004_delivery_gate`。
- 2.4.2 交付门禁刷新与链接加固：新增 `delivery-gate-links.test.ts`（6 用例：Git 忽略目录经目录链接/Junction 纳入且目标内容变化改哈希、工作区外 Junction 阻断且不泄露外部路径、文件符号链接绑定 Git 忽略目标内容、链接目标被排除/断链/循环阻断、多级链接内容变化、嵌套目录相对链接解析）；`delivery-gate-snapshot.test.ts` 的子模块用例补充测试内 Git 身份配置以适配 CI。桌面端交付门禁概览以 1 秒轮询 + `delivery_gate.changed` 事件刷新，桌面 IPC `overview` 经 `refreshOverview` 协调已变化快照；快照不可用时返回 `workspaceError` 并阻断新/活动运行，Runner 排队启动前以 `beforeStart` 二次校验快照。
- 2.4.3 Codex（ChatGPT）一键接入：新增 `apps/desktop/src/main/codex-config.ts`，使用 `toml-eslint-parser` 对 `mcp_servers.flowtask` 做 AST 范围局部编辑（标准表、`[mcp_servers]` 下 flowtask 内联表、env/http_headers 内联表或子表、隐式父表；父级内联表、dotted assignment、数组表报 conflict），写后重新解析并核对必需字段、enabled 与除 FlowTask 条目外的语义不变，保留注释/空行/BOM/CRLF/自定义选项并清理旧传输字段。`mcp-agents.test.ts` 新增 14 项 Codex 用例（状态矩阵、轮换、切换传输、内联/子表与引号键名、冲突/无效、符号链接、缺失目录、`CODEX_HOME`、幂等与令牌不泄漏）；`agent-skills.test.ts` 新增 4 项 Codex 用例（第三项与目标路径、按需创建 skills、重复/旧版更新/未托管冲突、各级链接与文件拒绝、`CODEX_HOME` 同时移动 MCP 与 Skill、不写 `.agents/skills` 与 `.system`）；`e2e/mcp-agent-config.spec.ts` 扩展为在临时 HOME 中验证 Trae CN、DSH、Codex 三 Agent 的 MCP 与 Skill 一键接入，断言 Codex 原生 TOML 内容、状态徽标、成功提示与 `.codex/skills/flowtask/SKILL.md`。
- 2.4.4 门禁默认自动强制：`delivery-gate-auto-enforcement.test.ts` 复现无手动启用场景，验证创建即安装自动策略、无工作区自动阻断、唯一 Git 绑定后自动升级/开始、自动执行用户命令只一次、缺配置 DB 触发器拒绝、legacy 历史不补 PASS；`delivery-gate-auto-guidance.test.ts` 验证业务 MCP 回执的 `deliveryGate` 指引与关闭 FCVM 自动触发仍强制；并更新 `delivery-gate-*.test.ts` 的自动 attempt/版本基线、用户策略可覆盖自动设置、恢复自动默认后仍强制、系统迁移 `0005_delivery_gate_auto_enforcement` 断言。E2E 改为保存设置后自动开始，无启用/开始前置按钮。
- 2.4.5 侧栏活动计数：新增 `apps/desktop/src/renderer/src/lib/nav-counts.test.ts`（5 用例：任务 4 状态、头脑风暴 2 状态、认知 8 状态矩阵；0/undefined/负数不显示；本机 44 完成 / 2 归档 / 6 完成+1 终止数据复现），`vitest.config.mts` 纳入 renderer 纯函数测试。新增 `e2e/sidebar-counts.spec.ts`（2 用例，真实 Electron）：初始空库不渲染计数徽标，REST 创建/完成/取消/重开任务实时切换未结束数量，UI 新建/归档/恢复头脑风暴实时切换；MCP 自动触发 FCVM 会话后提交验收，任务完成后任务徽标消失、认知徽标保留，UI 终止会话后隐藏，新建手动会话重新显示后终止隐藏。全程不刷新页面。
- MCP 自动触发 V2：`cognitive-automation-v2.test.ts`（outbox 事务语义、提交后只注册 created/工作器异步首轮、全局/根 manual、人工接管/交还、目标重开 `goalEpoch`、失败退避替代、启动重试/恢复、手动结束再自动、跨树 move/删除 superseded、同作用域互斥、多事件同批合并）；`cognitive-automation-migration.test.ts`（0005 旧库含 manual/auto/paused/completed/created 会话升级、旧数据保留、隐式跳过根显式 manual、再次打开幂等）；更新 `cognitive.test.ts` / `cognitive-batch.test.ts` / `cognitive-guidance.test.ts` / `system.test.ts` 的 V2 行为与迁移断言。新增状态与详细限制见 `docs/fcvm-auto-trigger-v2.md`。
- V2 最终源码树本地验收：`npm run lint`、`npm run typecheck`、`npm test`（44 个测试文件通过、1 个既有 live 测试跳过；319 项通过、1 项跳过）、`npm run build`、`npm run test:e2e`（全量 17 项 Electron E2E 全通过；随后的重试耗尽恢复边界修复后定向重跑认知/侧栏 4 项再次通过，最终 CI 再跑全量）。
- 2.4.6 发布：FCVM 自动触发 V2 正式进入安装包；版本号/锁文件/运行时回退统一 2.4.6，发布说明 `release/release-2.4.6.md`。最终源码树复验 lint/typecheck/audit（0 vulnerabilities）、单测 319 passed/1 skipped、全量 E2E 17 passed、`package:win` 生成 FlowTask-2.4.6-x64.exe（132,412,504 字节，SHA-256 3A264235…AEA4）；win-unpacked 隔离数据目录 `/health` 返回 version=2.4.6。
- 2.5.0 头脑风暴三批增强：新增 `brainstorms-v25.test.ts`（10 项：drift/快照权威/归档只读、准备度、轮次、编辑后采纳/子树/拒绝理由、生成幂等/重复保护、可调生成与约束风险描述、版本 diff、投票/合并/移动/软删/撤销/追溯、updatedAt 分页计数）与 `brainstorm-migration-v25.test.ts`（2 项：0006→0009 备份/回填、旧快照/旧 links 可读、重复打开幂等）；新增 `e2e/brainstorm-v25.spec.ts`。设计细节见 [头脑风暴设计](brainstorm.md)。
- 2.5.1 头脑风暴画布优先界面：页头移除重复种子摘要，阶段/说明/漂移/归档只读/单步撤销迁入右侧“阶段与进度”区，四类筛选收进 Popover，底部常驻说明改为“画布说明”，右侧栏可收放并在 1280px 以下无偏好时默认收起；收起后仍可从“阶段与进展”Popover 使用同一组阶段与撤销操作。新增 `e2e/brainstorm-v251.spec.ts`（3 项：1366×705 页头去重与右侧阶段/漂移/撤销/归档只读、筛选/画布说明/侧栏/Esc 焦点与状态保持、1180×720 默认收起与长标题长种子）。本版本只改桌面端呈现，不改数据模型、契约、MCP、REST 或 FCVM。
- 任务进度：仅进行中任务可上报、完成自动置 100、重开清空、审计回滚、旧快照缺少进度字段兼容。

使用真实临时 SQLite；Git 用例创建真实临时仓库。

### API / 契约测试

位于 `packages/api/src/__tests__`：

- Fastify inject：鉴权、错误码、错误包、分页、请求体过大；
- 完整 REST 验收闭环与调用日志；
- 官方 MCP SDK 客户端验证恰好 8 个工具、schema、actions 与关键错误；
- `delivery-gate-api.test.ts`：第 8 工具五 action、`runId`/`rootTaskId` 严格二选一（混用返回 `VALIDATION_FAILED`）、get_status 最新 run 语义、伪造 core/set_status 被拒、认证 REST 的 current/history/start/reviews 与无策略/人工端点；确定性与人工证据的服务层来源/权限由 `delivery-gate-service.test.ts`、`delivery-gate-evaluator.test.ts` 覆盖；
- Streamable HTTP 真连接；
- stdio 桥以真实子进程（Electron 可执行文件 + `ELECTRON_RUN_AS_NODE=1`）启动并对真实 HTTP 做冒烟。
- `packages/mcp-stdio/src/__tests__/installer-guard.test.ts`：覆盖 Windows `LOCALAPPDATA` 标记路径与回退、无标记/非法内容/死亡 PID 忽略并清理、存活安装器 PID 命中、启动时与轮询命中及销毁监听；`apps/desktop/src/main/__tests__/app-identity.test.ts`：覆盖安装版与 dev/E2E 的 AUMID 隔离。
- MCP 自动触发 V2（`mcp-auto-trigger.test.ts` + `mcp.test.ts`）：写后同步只有 `created`（spy `start` 未调用）、工作器异步首轮，全部任务写入路径后续复用同一会话；只读/`manage_brainstorms`/失败/UI/REST 不产生 outbox；注册提交后钩子抛错时 MCP 仍成功、outbox 留待重放；Streamable HTTP 与 stdio 桥断言来源、规范化 cause 与客户端。
- MCP 只读 guidance（`mcp-guidance.test.ts`）：`get_next_task` 有活跃祖先会话时附加 `cognitiveGuidance`、无会话/终止后不出现、读取不改 cycleCount/revision/state revision、null 结果不变、固定 8 个工具。
- 桌面通知（`apps/desktop/src/main/__tests__/cognitive-notification.test.ts`）：仅 escalate + 通知开 + 平台支持时通知，标题/正文含根目标与等待原因且 220 截断；main 在 CognitiveRuntime.start 前注册监听并把点击导航到认知会话（E2E 回归）。
- 交付门禁 IPC/任务/技能：`delivery-gate-ipc.test.ts`（13 方法白名单、非法 executionId/额外 path/source/空人工说明拒绝）、`delivery-gate-completion.test.ts`（真实 SQLite trigger/rollback）、`agent-skills.test.ts`（8 工具和任务完成≠交付完成等关键句子）。

### E2E

> **v2.6.0 起以本节下方“v2.6.0 E2E 收敛”为准**：旧的多文件 E2E 描述是 v2.5.9 及之前的历史记录；当前 `e2e/` 只有五条真实 Electron 用户旅程，旧 50 条逐项去向见 `docs/e2e-2.6.0-migration.md`。

位于 `e2e/flowtask.spec.ts`。Playwright 启动 Electron，使用临时 `FLOWTASK_DATA_DIR`，走通：

```text
建树 → 批量拆解 → 模板另存/应用 → 外部 REST 写入与实时刷新
→ 验收失败生成问题 → 问题修复/验收 → 任务验收通过
→ 日志回滚 → 头脑风暴（含 MCP 外部提议采纳）→ 定稿 → 生成任务
→ MCP 创建任务进入任务树
```

单次 E2E 只启动一个 Electron 实例，避免单实例锁冲突。

`e2e/task-progress.spec.ts` 通过 MCP 在任务未完成时连续上报进度，断言任务详情与任务树实时刷新且页面未重载；`e2e/cognitive.spec.ts` 覆盖认知页面的会话创建、事件驱动周期、暂停/恢复、手动推进与终止；`apps/desktop/src/main/__tests__/cognitive-runtime.test.ts` 使用假时钟验证 main 运行时的启动恢复、事件去抖与定时唤醒。

`e2e/cognitive-auto-trigger.spec.ts` 覆盖设置页开关持久化、关闭后不触发、MCP 写后 created→异步首轮、来源/cause/客户端、顶层根新建与来源筛选、手动会话不被抢占、暂停恢复/终止需 rearm、重新启用自动产生新周期会话、人工接管/交还自动、根人工模式与自动触发诊断过滤。

`e2e/delivery-gate.spec.ts` 真实启动 Electron：第一个场景实际初始化并提交临时 Git 工作区（其余场景为非 Git 临时目录），在 UI 配置 workspace 和 development 策略，启动真实 node Runner 执行 unit_test 并通过、查看验证请求、提交结构化审查 → PASS → 查看日志；UI-only 人工审核通过/说明；custom 必检缺命令 → blocked/configuration_missing；失败审查 → 修复关联/任务详情跳转/历史 attempt 展示；取消后人工批准保持 blocked 并通过 UI 重新验证生成 attempt 2；策略对话框可显式配置选检项。所有测试断言 renderer 无 console error。

### 桌面自动更新测试

- `apps/desktop/src/main/__tests__/updater-core.test.ts` 覆盖版本比较、GitHub / GitCode Release 解析、并发探测与延迟排序、下载回退、URL 白名单、哈希交叉校验、下载超时/中断/超限清理与安装包篡改检测。
- `apps/desktop/src/main/__tests__/updater.test.ts` 使用假时钟验证启动延迟检查、24 小时周期、自动检查开关、下载进度、失败重试与安装前二次校验。
- `scripts/__tests__` 使用本地 HTTP 模拟 GitCode API / OBS 与 GitHub 资产下载，覆盖 SHA-256 生成、Release 创建/更新、附件上传与幂等、缺令牌、摘要冲突、接口失败与泄漏防护。
- `e2e/auto-update.spec.ts` 通过环境变量（仅未打包态生效）把更新源指向本地模拟服务：GitHub 不可达、GitCode 提供 v9.9.9，验证偏好持久化、探测结果显示、完整 Release 更新日志弹窗与 HTML 清理、下载 SHA-256 校验、并记录“安装向导”启动路径。

### 桌面外观与壁纸测试

- 主进程：`apps/desktop/src/main/__tests__/wallpaper-codec.test.ts` 用真实字节验证 PNG/JPEG/WebP/AVIF/GIF/BMP/ICO/TIFF/HEIC/SVG 规范化、首帧、EXIF 方向、透明、元数据清除和拒绝矩阵；`wallpaper-service.test.ts` 验证内置/导入、ID 哈希去重、删除、缓存与元数据恢复、缺失回退、并发、容量和路径约束；`wallpaper-worker-client.test.ts` 验证隔离解码超时终止。
- 渲染层：`apps/desktop/src/renderer/src/appearance/tokens.test.ts` 校验 6 套配色的浅/深令牌、最坏合成玻璃底对比度（正文/链接 ≥4.5:1、焦点环 ≥3:1）。`e2e/journey-appearance.spec.ts` 使用真实 Electron 覆盖默认外观、主题与配色、毛玻璃、壁纸切换、GIF 与 MP4 视频播放、减少动态效果回退、重启持久化和删除回退。
- 外观偏好字段（`theme` 已有，新增 `colorPalette`、`glassEnabled`、`glassBlurPx`、`wallpaper`）只写 `config.json`；旧配置由 Zod 默认值补齐，不新增数据库迁移，也不新增 REST/MCP 入口。规范化壁纸与元数据存于 `<dataDir>/appearance/`。
- 仅未打包态可用 `FLOWTASK_WALLPAPER_TEST_DIR` 指向空的测试内置壁纸目录（用于空库 E2E），不会进入安装版行为。打包态验证必须以隔离 `FLOWTASK_DATA_DIR` / user data 启动 `win-unpacked`，不能使用真实用户数据。
- 外观改动随 v2.5.5 发布：版本号已同步至根、各 workspace、锁文件与 DSH 插件 host；发布说明为 `release/release-2.5.5.md`。推送到 main 后由 CI 成功触发 Release workflow，构建 Windows 安装包与 `.sha256` 文件，创建 GitHub Release 并同步 GitCode；正式结果以最终版本提交的 CI/Release workflow 为准。
- v2.7.6 视频壁纸补充：`mp4-inspector.test.ts` 验证真实 H.264 样本与无视频轨、加密、外部引用、超时长/尺寸/帧率拒绝；`wallpaper-video.test.ts` 验证 50 MiB 边界、去重、原子清理、封面/缩略图、删除标记、重启与回退；`wallpaper-range.test.ts` 验证单段、开放尾段、后缀、越界与多段拒绝；`VideoWallpaper.test.tsx` 验证静音循环、无控件、播放事件、低内存/减少动态效果/隐藏时卸载。真实 Electron 旅程补充实际导入、解码播放、206 Range、重启保持、删除回退和已撤销设备记录删除。打包态用 `scripts/acceptance-v276/packaged-video.mjs` 对 `win-unpacked` 做同样验证，证据写入 `.dsh/evidence/v2.7.6/`。
- v2.7.7 安装器补充：`installer-custom-directory-upgrade.test.ts` 校验 NSIS `.onInit` 在 `initMultiUser` 解析已登记位置后再刷新自定义目录存在性；`scripts/acceptance-v277/nsis-presence-harness.mjs` 用真实 `makensis` 编译并执行目录场景。该回归覆盖“自定义旧目录存在”“解析后目录缺失”“默认目录临时创建后同路径刷新”，并继续由 `installer-shell.test.ts` 覆盖 WPF 外壳。
- v2.7.8 安装器补充：`flowtask-rename.nsh` 提供唯一备份路径与换名重试；`scripts/acceptance-v277/nsis-presence-harness.mjs` 进一步创建同名备份目标，验证会自动换名并把旧目录成功重命名到新备份路径。
- v2.7.9 安装器补充：更新器启动安装包时使用更新包所在目录作为 `cwd`，外层 WPF 安装器启动后把当前目录切换到系统临时目录，避免继承安装目录导致 Windows 拒绝重命名；`installer-state.test.ts` 与安装器源码回归覆盖这两处。
- v2.7.10 安装器补充：`flowtask-rename.nsh` 新增 `FlowTaskCloseInstallDirExplorerWindows` 与 `FlowTaskClassifyRenameFailure`，切换、回滚与恢复重命名前只关闭位于安装目录内的资源管理器窗口，并按文件系统状态而非过期的 `GetLastError()` 记录失败原因；`scripts/acceptance-v2710/nsis-explorer-handle-harness.mjs` 用真实 `makensis` 与资源管理器窗口复现“子目录被打开导致父目录无法改名”，验证关闭后重命名成功。
- v2.7.11 安装器补充：`flowtask-update.nsh` 新增 `FlowTaskHoldAppExecutable` / `FlowTaskRestoreHeldAppExecutable`，更新停止应用后临时占住 `FlowTask.exe` 文件名，阻止 DSH 等 MCP stdio 客户端自动重连反复拉起旧进程；取消、失败、回滚、中断恢复和下一次安装均还原。`scripts/acceptance-v2711/dsh-respawn-update.mjs` 用 DSH 同款 500ms 重连节奏在隔离安装目录验证“保持重连仍更新成功”与“目录切换失败后回滚还原”。

### v2.6.6 MCP、资源与安装器测试

- 头脑风暴外部新建：`brainstorm-external-create.test.ts` 覆盖仅用户种子可建、`active/idea`、已接受根节点、外部来源审计与事件；`mcp-brainstorm-create.test.ts` 覆盖 8 工具不变、标题/种子校验、超时重试语义与后续仍只能提议；`e2e/journey-brainstorm.spec.ts` 扩展真实 MCP 创建与界面刷新。`docs/brainstorm.md` 与 `docs/mcp-tools.md` 已同步该边界。
- MCP 并发保护与提示词：`mcp-concurrency.test.ts` 覆盖真实并行请求改前/改后复现、HTTP 会话与 stdio 实例隔离、成功/异常/超时释放、拒绝日志；`McpConfigPage.test.tsx` 覆盖无硬编码工具目录/数量、提示词随传输变化、不含令牌与路径、复制失败重试。`packages/contracts/src/mcp.ts` 定义统一错误码与调用节奏规则，Skill、HTTP/Streamable HTTP、stdio 桥与页面文案一致。
- 内置模板：`builtin-templates.test.ts` 覆盖 5 个固定 UUID、Schema 校验、首次列表前置、不写 `task_templates`、分页、只读拒绝、应用生成待办与审计；`TemplatesPage.test.tsx` 与 `TemplateApplyDialog.test.tsx` 覆盖分组、搜索、来源筛选、阶段预览、内置无编辑/删除、应用预选与用户模板重命名。
- 技能页与 ZIP：`skill-docs.test.ts` 覆盖 Skill 与落盘文件逐字节一致、确定性 ZIP 结构/UTC 固定时间/UTF-8 标志/标准 CRC32/stored/唯一安全条目、Windows 原生 `Expand-Archive` 解压、取消保存、写入失败清理与哈希；`packages/contracts/src/ipc.test.ts` 确认 `skillDocs` 只接受空对象；`SkillsPage.test.tsx`、`Markdown.test.tsx`、`markdown-headings.test.ts` 覆盖安全 Markdown、目录、跳转聚焦、原文复制、下载成功/取消/失败与读取重试。
- 启动页倾斜：`startup-tilt.test.ts` 覆盖轴边缘 5°、四角合成量 5°、越界/非有限/负零归一、视差方向与幅度；`BackendGate.test.tsx` 覆盖主框轴边缘真实样式变量、四角约束、离开/取消/失焦/隐藏/减少动态/恢复复位与失败态禁用。`scripts/acceptance-v266/visual-capture.mjs` 在真实 Electron 中测得轴边缘 `4.786°`、四角合成 `5.00006°`（三位小数显示舍入），并保存截图。
- WPF 安装外壳：`scripts/__tests__/installer-shell.test.ts` 调用 `installer-shell/tests/run-tests.ps1`，在 Windows 上编译假内层与真实外壳源码，覆盖参数转发（含带空格 `/D=` 与显式模式）、哈希不匹配拒绝、失败清理、真实退出码 23、C# 5 WARN AS ERROR 编译；`installer-shell/tests/render-screens.ps1` 生成准备/安装中/完成/失败四态截图。
- 真实安装冒烟：`scripts/acceptance-v266/installer-smoke.mjs` 备份并恢复现有 HKCU 安装登记、快捷方式与自启动值，在临时目录验证 `/S` 新安装默认当前用户、安装包与可执行文件 PE 版本、`/health`、任务创建、`/S /currentuser` 同目录升级后任务保留、`/S` 静默卸载与 AppData/隔离数据保留；报告写入 `.dsh/evidence/v2.6.6/installer-smoke/report.json`。本机 Windows Defender 服务 `WinDefend` 为 Stopped，`MpCmdRun.exe` 返回 `Product/Feature disabled (0x80004005)`，已记录为扫描器不可用，不视为误报通过。

## 约定

- 项目只在 `main` 分支开发、提交与推送，不创建其他分支。
- commit 使用中文；完成一个功能后提交并推送。
- 图标使用 SVG（lucide）；不使用 emoji 作为图标。
- 所有写操作必须经 `packages/core` 与 `runWrite`，并写审计。
- MCP 工具固定 8 个；新增能力优先放入现有工具的 action，或只通过 UI/REST 暴露细粒度端点。`manage_delivery_gate` 只能提交验证证据/读取状态，不得扩展出策略、人工或强制完成能力。
- FCVM 认知查询与控制只通过桌面 IPC 暴露；除交付门禁证据提交/状态读取外不新增 FCVM 认知 MCP 工具与 REST 控制端点。MCP 成功写操作后的 Core 内部自动编排是唯一自动入口，外部执行者复用现有验收通道并只能按交付请求提交候选证据。交付门禁的策略/人工审核仅 UI，Runner 只执行用户冻结命令（不是 OS 沙箱）。
- 跨边界输入必须补 Zod schema；新 IPC 方法必须加入 `packages/contracts/src/ipc.ts` 的输入 schema 白名单，并在 main 的处理器表中实现。
- 不引入内置模型、Project 实体、SSE 传输、0.0.0.0 监听或旧数据迁移。
- 自动更新只由桌面 main 访问白名单内的 GitHub / GitCode HTTPS 源，不新增 MCP 工具或 REST 更新控制端点；新增 `updater.*` IPC 必须加入 `packages/contracts/src/ipc.ts` 白名单并保持 Zod schema 校验。安装包只有通过 Release SHA-256 校验（双源哈希交叉核对、下载完成后与启动安装前各校验一次）才能交给 NSIS 安装向导。
- 更新偏好 `autoCheckUpdates` 与 `updateSource`（`auto` / `github` / `gitcode`），以及 `fcvmAutoTriggerOnMcp` 写入 `config.json` 的 `preferences`；读取旧配置时必须靠 schema 默认值补齐（前两者分别为 `true`、`auto`，FCVM 自动触发默认 `true`），不得让应用启动失败。
- 外观偏好与壁纸选择同样只写入 `config.json` 的 `preferences`；`glassBlurPx` 必须是 0–32 的整数，`wallpaper` 只接受 none / bundled / imported 三种来源。主进程只通过原生对话框接收文件，渲染层不得获得任意路径；壁纸协议只服务规范化 WebP。

## 依赖安全

- CI 会对生产依赖执行 `npm audit --omit=dev --audit-level=high`；当前生产依赖审计为 0。
- `electron-builder`、`drizzle-kit` 等构建/开发工具的传递依赖不随安装包分发，其上游审计项由工具链更新处理，不通过降级构建工具规避。
- `better-sqlite3` 13.2.0 使用随包分发的 N-API 预构建二进制，不依赖本机编译链或 Electron ABI 重建。

## DSH 画布同步与一键安装

- 共享工作台 `@flowtask/brainstorm-workbench`；桥协议与 DTO `packages/contracts/src/dsh-bridge.ts`；桥服务 `packages/api/src/canvas-bridge.ts`；配对存储 `packages/core/src/services/dsh-canvas-bridge.ts`；DSH bundle `packages/dsh-brainstorm-plugin`，由 `scripts/build-dsh-plugin.mjs` 构建。
- `npm run build` 先构建桌面再构建 `flowtask-brainstorm-dsh` 的自包含 dist。`npm run typecheck` 已包含 DSH 插件源码；`manager.test.ts` 覆盖 M7 Host 配对、查询/命令、事件长轮询、解除配对与协议不兼容；`canvas-bridge.test.ts` 覆盖独立鉴权、哈希保存、超期/尝试耗尽、失效事件与跨服务拒绝；`brainstorm-revision.test.ts` 覆盖修订 CAS 与迁移 0010。
- 一键安装由主进程 `dsh-desktop-status.ts`（运行 Host/唯一安装发现、插件状态、同安装校验、旧安装目录链接识别）、`dsh-desktop-installer.ts`（复制到独立内容寻址目录、固定参数无 shell 调 DSH Desktop CLI、环境白名单、单飞、超时清树、零退出后回读）、`dsh-desktop-controller.ts` 与只读的 `dsh.desktopStatus` / `dsh.installPlugin` IPC 组成。`dsh-desktop-status.test.ts`、`dsh-desktop-installer.test.ts` 和 `dsh-desktop-controller.test.ts` 覆盖状态分类、多目标、DSH_HOME 匹配、旧链接迁移、独立副本复用、受信任参数、并发、锁冲突和进程树超时；显式 live 环境变量才运行 `dsh-desktop-live.test.ts` 与 `dsh-desktop-installer-live.test.ts`。`dsh-one-click.spec.ts` 用开发态状态夹具覆盖页面流转、更新、修复、禁用、不兼容、目标阻断与失败重试；夹具仅在 `!app.isPackaged` 下读取环境变量，打包版不提供该入口。
- 真实双端联调使用隔离 `DSH_HOME` 与 web profile，2.5.4 分别在 DSH `0.2.2-rc.5`、`0.3.0-rc.1` 上完成官方安装、配对、画布、主题与双向同步冒烟；不能把桌面真实 profile 写入测试步骤。2.6.2 在 DSH `0.4.0-alpha.2` 的隔离 desktop profile 上用官方 DSH Desktop CLI 完成安装、侧栏/完整工作台、配对、同源鉴权、画布读写与重启后凭据回读验收；2.6.3 起 `dsh-compat.test.ts` 断言插件无 `engines` 且无 DSH peer 版本范围，`scripts/acceptance-v263/dsh-version-audit.mjs` 用隔离官方 CLI 对照旧上界拒绝/去声明接受，`dsh-live-load-audit.mjs` 验证真实页面侧栏入口；`mindmapLayout.test.ts` 覆盖 0/1/31、多根、孤立、环、深链与手工坐标；`e2e/brainstorm-v254.spec.ts` 覆盖共享画布几何、中性主题、搜索几何、筛选稳定性和拖动持久化。共享工作台表单打开时锁定基础修订，远端刷新不会让旧表单悄悄覆盖新内容。
- 接入与配置的“DSH 插件”页面提供一键安装/更新、配对码、已配对客户端与撤销，对应 E2E `e2e/dsh-plugin-page.spec.ts`。配对码和其他桌面复制走主进程只写剪贴板 IPC，`e2e/clipboard.spec.ts` 与 `e2e/dsh-plugin-page.spec.ts` 用真实 Electron 回读验证；Chromium 权限仍全部拒绝，IPC 不提供读取。真实 DSH Host/Client 的安装与双向同步验证使用独立 `DSH_HOME`/profile；安装器拒绝不匹配的 `DSH_HOME`、多目标和 DSH 自身拒绝的不兼容版本，不在测试中写入真实用户 profile。DSH 不在普通 CI runner 的依赖内。

## v2.6.0 E2E 收敛与新增测试

- `e2e/` 只保留 5 条真实 Electron 用户旅程（任务闭环、头脑风暴与整条删除、液态外观、交付门禁、生命周期与开机自启动），旧 50 条去向见 `docs/e2e-2.6.0-migration.md`。`npm run test:e2e:budget` 解析 Playwright `--list --reporter=json`，要求恰好 5 文件 5 用例并拒绝 `test.only/skip/fixme`；CI 在 Electron E2E 前执行。
- 渲染层新增 jsdom + React Testing Library 入口（`vitest.config.mts` 纳入 `.test.tsx` 与 `@` 别名），当前有 `ThemeSegmentedSelect.test.tsx`；外观样式契约在 `apps/desktop/src/main/__tests__/liquid-glass-css.test.ts`。真实像素/计算样式由 `scripts/acceptance-v260/visual-audit.mjs` 生成，不注册为 E2E 测试。
- 液态玻璃：`data-liquid="on"` 的材质独立于 `data-glass`（背景模糊开关）。毛玻璃关闭后不渲染 `.ft-glass-plate` 且弹层/选择器显式 `backdrop-filter:none`，但液态光层与表面仍保留。`contrast-audit.mjs` 对浅/深×6 配色×毛玻璃开/关×纯黑/纯白壁纸做 108 个实际像素样本，要求全部 ≥4.5:1。
- 头脑风暴整条删除：`brainstorm-soft-delete.test.ts` 覆盖 active/archived、UI-only、过期修订、迟到提议、计数/列表/版本隐藏、历史行与任务来源保留；`e2e/journey-brainstorm.spec.ts` 覆盖归档画布删除、进行中列表删除、来源已删除标记、深链接错误页与刷新不复活；API 测试验证删除后 REST 404 与 MCP 工具仍为 8。
- 开机自启动：`autostart.test.ts` 覆盖默认关闭、opt-in 持久化、启动校正、持久化失败回滚、读取失败明确报错（v2.6.1）、不支持环境与真实 Electron 适配器参数；`AutoStartSetting.test.tsx` 覆盖读取中取消禁用、不支持/失败重试、保存中取消重复提交、切换失败不假开（v2.6.1）；`e2e/journey-lifecycle.spec.ts` 使用仅未打包态可用的临时文件适配器验证开关、带固定参数隐藏启动、真实第二个 Electron 进程唤窗（v2.6.1）、关闭后带参数正常显示；不修改验收机真实启动项。真实安装版 Windows 登录项在打包态验收中单独验证。

## 发布流程

- 版本号在根 `package.json` 与各工作区 `package.json` 中保持一致（当前 2.7.5；2.7.5 变更见 `release/release-2.7.5.md`，验收记录见 `docs/v2.7.5-acceptance.md`）。
- 2.5.0 最终源码树验收：`npm run lint` 通过、`npm run typecheck` 全包通过、`npm audit --omit=dev --audit-level=high` 为 0 vulnerabilities、`npm test` 46 个测试文件通过/1 个既有 live 测试跳过（331 项通过/1 项跳过）、`npm run test:e2e` 18 passed（约 3.7 分钟）、`npm run package:win` 生成 `FlowTask-2.5.0-x64.exe`（132,428,555 字节，SHA-256 `D341ADD0…E28AE`）；win-unpacked 隔离数据目录 `/health` 返回 `version=2.5.0`，FileVersion=2.5.0、ProductVersion=2.5.0.0。
- 2.5.1 最终源码树验收：`npm run lint` 通过（0 warning）、`npm run typecheck` 全包通过、`npm audit --omit=dev --audit-level=high` 为 0 vulnerabilities、`npm test` 46 个测试文件通过/1 个既有 live 测试跳过（331 项通过/1 项跳过）、`npm run test:e2e` **21 passed（约 6.7 分钟）**、`npm run package:win` 生成 `FlowTask-2.5.1-x64.exe`（130,949,192 字节，SHA-256 `D437F34BD0BE52D9B02B7A5924CBD8C502FCD1C1E59113D747B1CB9BEB442B17`，FileVersion=2.5.1、安装包 ProductVersion=2.5.1、win-unpacked ProductVersion=2.5.1.0）；win-unpacked 隔离数据目录 `/health` 返回 `status=ok`、`name=FlowTask`、`version=2.5.1`。
- 2.5.2 最终源码树验收：`npm run lint` 通过（0 warning）、`npm run typecheck`（含 flowtask-brainstorm-dsh）全通过、`npm audit --omit=dev --audit-level=high` 为 0 vulnerabilities、`npm test` **49 个测试文件通过 / 1 个既有 live 测试 skipped（50 个）；340 项通过 / 1 项 skipped（341 项，约 7 分钟）**、`npm run test:e2e` **22 passed（约 6.2 分钟）**、`npm run package:win` 生成 `FlowTask-2.5.2-x64.exe`（132,719,875 字节，SHA-256 `0E786AEBACDFB73F828C06026C445AF2629B3BAD79865A20CBFBD86ADB2BCEA1`，FileVersion=2.5.2、win-unpacked ProductVersion=2.5.2.0）；NSIS 安装包包含 9 个 `resources\resources\dsh-plugin` 文件；win-unpacked 隔离数据目录 `/health` 返回 `version=2.5.2`，DSH 插件页读到打包目录与插件版本 2.5.2。真实 Electron 与隔离真实 DSH 的双向同步、旧表单 409 零覆盖、撤销重配、桌面重启重连通过。`npm test` 将 Vitest 并发上限设为 4，避免真实子进程计时测试在本机高负载下误伤。
- 2.5.3 最终源码树验收：`npm run lint` 通过（0 warning）、`npm run typecheck`（含 flowtask-brainstorm-dsh）全通过、`npm audit --omit=dev --audit-level=high` 为 0 vulnerabilities、`npm test` **53 个测试文件通过 / 3 个显式 live 测试 skipped（56 个）；365 项通过 / 3 项 skipped（368 项，约 4.6 分钟）**、`npm run test:e2e` **28 passed（约 5.2 分钟）**、`npm run package:win` 生成 `FlowTask-2.5.3-x64.exe`（132,717,542 字节，SHA-256 `151CD146002369320329F54D816F092F4CA2657FC8C7C6274F9DBA7300AC607E`，FileVersion=2.5.3、win-unpacked ProductVersion=2.5.3.0）；NSIS 安装包与解包目录均含 9 个 DSH 插件文件（1,824,633 字节），插件版本 2.5.3。win-unpacked 隔离数据目录 `/health` 返回 `version=2.5.3`；打包版针对隔离 DSH profile 从旧版 0.0.1 一键更新到 2.5.3，并回读复制配对码一致。隔离真实 DSH 0.3.0-rc.4 中，一键安装后热加载侧栏、配对、双端节点同步、撤销与重配通过；真实用户 DSH profile 哈希保持不变。
- 2.5.4 最终源码树验收：`npm run lint` 通过（0 warning）、`npm run typecheck`（含 flowtask-brainstorm-dsh）全通过、`npm audit --omit=dev --audit-level=high` 为 0 vulnerabilities、`npm test` **55 个测试文件通过 / 3 个显式 live 测试 skipped（58 个）；380 项通过 / 3 项 skipped（383 项，约 4.9 分钟）**、`npm run test:e2e` **30 passed（约 7.7 分钟）**、`npm run package:win` 生成 `FlowTask-2.5.4-x64.exe`（132,642,910 字节，SHA-256 `B64C6ACF5609354DCB5E3C4176C02219E11EA14E5ED706FAC117A5F743945368`，FileVersion=2.5.4、win-unpacked ProductVersion=2.5.4.0）；NSIS 安装包与解包目录均含 9 个 DSH 插件文件（1,596,560 字节），插件版本 2.5.4、双线 `engines.dsh`，并确认随包 Client 含新画布和搜索样式。win-unpacked 隔离数据目录 `/health` 返回 `status=ok`、`name=FlowTask`、`version=2.5.4`；只读 IPC 回读打包插件版本 2.5.4、双线范围、桥运行和协议版本 1。隔离真实 DSH `0.2.2-rc.5` 与 `0.3.0-rc.1` 均完成官方安装、侧栏/面板、配对、5 节点画布、搜索几何、浅深主题和 DSH 写入回读；未认证路由 401、登录后同源 200，未写入用户 profile。最终由 CI 绿后的发布工作流生成正式安装包与校验摘要。
- 2.5.5 发布基线：外观功能与 CI 稳定性修复提交 `7f04a80` 的 GitHub CI run `51539450649` 全流程成功（lint/typecheck/audit/单测/Electron E2E/build）。此前修复了滑块 E2E 的 offscreen 鼠标坐标、共享画布初始视角异步断言和浅色焦点环颜色预期；`docs/appearance.md` 记录 10 项外观 E2E、完整打包态隔离矩阵与最坏壁纸对比度。正式 `FlowTask-2.5.5-x64.exe`、SHA-256 与 GitHub/GitCode Release 由最终 2.5.5 提交的 Release workflow 生成。
- 2.5.8 补齐 v2.5.6 计划审计缺口（公平调度/RPC、启动状态机、查询治理、内存迟滞与低内存档、轮换 CAS/时钟、日志 URL 筛选与按需快照）；逐项实现、测量与回归数据见 `docs/v2.5.8-acceptance.md`。交付门禁页原先按每个领域事件重复 refetch 的 IPC 风暴已改为统一走 App 级 120ms 合并失效。
- 2.5.9 修复启动恢复：`BackendHost` 按代隔离子进程和计时器，调用级等待超时不再改写全局状态；重试必须确认旧进程真实退出，无法确认时进入安全阻断；后台打开数据库前取得数据目录独占端点，API/画布桥启动超时可取消并收束迟到监听。新增 `backend-host`、单写者锁、诊断日志、故障注入、状态版本和可取消启动单测；E2E 只在 GitHub CI 执行，验证慢恢复与并发重试。详细结果见 `docs/v2.5.9-acceptance.md`。
- 2.6.1 审计补正：补齐 13 个 renderer 下层测试文件与 `scripts/acceptance-v261` 四类非功能审计；修复液态玻璃泄漏进共享画布、1180×720 日志操作列溢出、自启动读取失败重试、已删除风暴 similarGroups 读路径；E2E 加入侧栏计数、真实第二实例与超时修正。全量结果与发布核验见 `docs/v2.6.1-acceptance.md`。
- 2.6.2 DSH 0.4.0-alpha.2 兼容适配：`flowtask-brainstorm-dsh` 的 `engines.dsh` 扩为 `>=0.2.2-rc.5 <0.3.0-0 || >=0.3.0-rc.1 <0.4.0-0 || ^0.4.0-alpha.2`，三线边界门禁与隔离真实 DSH 0.4.0-alpha.2 验证详见 `docs/v2.6.2-acceptance.md`。
- 2.6.2 最终源码树验收：`npm run lint` 通过（0 warning）、`npm run typecheck` 全 workspace 通过、`npm run build` 通过、`npm audit --omit=dev --audit-level=high` 0 vulnerabilities、`npm test` **96 passed | 3 skipped（99 文件）；537 passed | 3 skipped（540 项，627.11s）**、`npm run test:e2e` **5 passed（3.0m）**、`npm run package:win` 生成 `FlowTask-2.6.2-x64.exe`（150,736,125 字节，SHA-256 `9b8c3545eb9cc1bf5d8778e1d68df76450c50a58eb734cc7b1c7c13e8dd80647`，FileVersion 2.6.2 / win-unpacked ProductVersion 2.6.2.0）；win-unpacked `resources/dsh-plugin` 为 2.6.2 三线范围（9 文件 1,632,146 字节），隔离打包态 `/health` 返回 version 2.6.2。实测细节与一次本地超时抖动的复核见 `docs/v2.6.2-acceptance.md`。
- 2.6.3 界面/通知/DSH 改动：设置页三组导航与统一面板、日志页统一页壳/筛选栅格/通知时间线、启动工作台与 `appearance.bootstrap` 首帧液态外观同步、`notification_logs` 0012 通用迁移及 FCVM 升级通知落库、DSH 插件删除 `engines.dsh` 与旧硬编码默认范围。新增 `notification-log*.test.ts`、`BackendGate.test.tsx`、`SettingsPage.test.tsx` 与日志/外观/DSH 回归；`scripts/acceptance-v263/` 的 ui-layout / contrast-settings / contrast-logs / startup / dsh-version / dsh-live-load / packaged-smoke 全部可重跑。
- 2.6.3 最终源码树验收：`npm run lint` 通过（0 warning）、`npm run typecheck` 全 workspace 通过、`npm run build` 通过、`npm audit --omit=dev --audit-level=high` 0 vulnerabilities、`npm test` **100 passed | 3 skipped（103 文件）；554 passed | 3 skipped（557 项，636.56s）**、`npm run test:e2e` **5 passed（7.2m）**、`npm run test:e2e:budget` 5 文件/5 用例；`npm run package:win` 生成 `FlowTask-2.6.3-x64.exe`（150,745,117 字节，SHA-256 `2d3f207ecebfb90b78b9865fcfb9d4e9316a7fad853f85b7ead320501ce157b2`，FileVersion 2.6.3 / win-unpacked ProductVersion 2.6.3.0）；win-unpacked `resources/resources/dsh-plugin` 为 2.6.3 且无 `engines`（9 文件 1,663,294 字节），隔离打包态 `/health` 返回 version 2.6.3。完整细节见 `docs/v2.6.3-acceptance.md`。
- 2.6.4 MCP 工作区绑定、门禁稳态与界面交互：`0013_delivery_gate_terminal_latch` 回填通过/取消终态锁并把非终态旧默认 FCVM 每任务重试预算升为 5；MCP 以 `manage_delivery_gate(bind_workspace)` 与 `manage_tasks(bind_git_repo)` 窄动作绑定用户明确提供的绝对工作区/已有仓库（仍 8 个工具）；侧栏折叠与底部状态块移除、启动页轻幅景深与卡片悬浮、选中任务行高对比。新增 `workspace-bindings.test.ts`、`delivery-gate-terminal-repeat.test.ts`、`delivery-gate-terminal-migration.test.ts`、`startup-tilt.test.ts`、`TaskTreePanel.test.tsx`、`cognitive-policy.test.ts`，并扩展 `BackendGate.test.tsx`、`LayoutNavigation.test.tsx`、迁移基线断言；`scripts/acceptance-v264/` 的 `ui-audit` / `startup-audit` / `migration-fixture` / `packaged-smoke` 可在真实 Electron 与打包态重跑。完整数字见 `docs/v2.6.4-acceptance.md`。
- 2.6.4 最终源码树验收：`npm run lint` 通过（0 warning）、`npm run typecheck` 全 workspace 通过、`npm run build` 通过、`npm audit --omit=dev --audit-level=high` 0 vulnerabilities、`npm test` **106 passed | 3 skipped（109 文件）；572 passed | 3 skipped（575 项，377.48s）**、`npm run test:e2e:budget` 5 文件/5 用例、`npm run test:e2e` **5 passed（2.8m）**；`npm run package:win` 生成 `FlowTask-2.6.4-x64.exe`（150,752,377 字节，SHA-256 `94ed03e9a130db6ae22721fee753a6f57860462f2866680bbf701f98f790ee40`，FileVersion/ProductVersion 2.6.4）；win-unpacked FileVersion 2.6.4 / ProductVersion 2.6.4.0，随包 DSH 插件 2.6.4（9 文件 1,670,316 字节，无 `engines`），打包态 `/health` 返回 2.6.4；0012 旧库夹具实测升级备份、0013 回填、旧终态锁保留且不补开新 run、FCVM 会话预算升级与自定义/终态不变、MCP 8 工具与两个绑定动作在打包态可用。`ui-audit` 24 状态 `failures=0`（选中行最小对比 6.51:1）、`startup-audit` 24 状态 + 失败态 `failures=0`（最小文字对比 4.5041:1、空闲 rAF=0）。完整细节与 CI/Release 回填见 `docs/v2.6.4-acceptance.md`。
- 2.6.5 门禁取消终态修复：取消终态且含必检 `manual_review` 时不再隐藏桌面“重新验证”，也不显示后端必然拒绝的人工审核入口；非取消待人工审核、未 ready/快照不可用、旧 PASS `stale` 与 `repair_required` 边界保持不变。新增 `DeliveryGatePage.test.tsx` 4 个边界用例，扩展 `delivery-gate-hardening.test.ts` 与真实 Electron journey 4；不新增迁移/契约/MCP 变更。改前红测 3 失败 3 通过，改后组件+Core 13 项通过；`npm run lint`（0 warning）、`npm run typecheck`、`npm run build`、`npm audit --omit=dev --audit-level=high` 0 vulnerabilities、`npm test` **106 passed | 3 skipped（109 文件）；576 passed | 3 skipped（579 项，394.12s）**、`npm run test:e2e:budget` 5 文件/5 用例、`npm run test:e2e` **5 passed（4.3m，journey 4 覆盖取消→重验→人工通过）**；`npm run package:win` 本地生成 `FlowTask-2.6.5-x64.exe`（150,752,223 字节，SHA-256 `a8bab5e99850461fbcfad07d9154f1cf8e3a381b7d844b6411bf8f17ae417796`，FileVersion/ProductVersion 2.6.5），win-unpacked FileVersion 2.6.5 / ProductVersion 2.6.5.0，随包 DSH 插件 2.6.5；隔离打包冒烟 `/health=2.6.5`、8 个 MCP 工具、`failures=[]`。完整细节与 CI/Release 核验见 `docs/v2.6.5-acceptance.md`。
- 2.6.5 发布核验：发布提交 `30fd850`；修复提交 CI run `52078976751`、发布提交 CI run `52079866290` 与 Release workflow run `52080592792` 均 success；正式 GitHub/GitCode 资产 `FlowTask-2.6.5-x64.exe` 为 150,752,966 字节、SHA-256 `1fe3cae6161dc3f76b6f55e8389736c4ac11a90fd18b71c6214ccad0599bccd2`，`.sha256` 与下载复算一致；tag `v2.6.5` 保持指向发布提交，发布时三远端 `main` 同 SHA，之后仅追加验收记录回填提交，发布正文与 `release/release-2.6.5.md` 一致。完整证据见 `docs/v2.6.5-acceptance.md`。
- 2.6.6 接入、资源与安装体验：外部 AI 在用户明确给出种子时经 `manage_brainstorms(create)` 新建风暴；MCP 服务端单飞保护并统一严格串行规则；MCP 页重做并生成无秘密配置提示词；新增 5 个只读内置模板、只读技能页与确定性 ZIP、启动页 5° 景深以及 WPF 外壳内嵌 NSIS 安装器。仍为 8 个 MCP 工具、5 条 E2E 与既有数据库迁移。
- 2.6.6 最终源码树验收：用户确认全部视觉通过后冻结版本；`npm run lint` 通过（0 warning）、`npm run typecheck` 全 workspace 通过、`npm run build` 通过、`npm audit --omit=dev --audit-level=high` 0 vulnerabilities、`npm test` **117 passed | 3 skipped（120 文件）；617 passed | 3 skipped（620 项，455.40s）**、`npm run test:e2e:budget` 5 文件/5 用例、`npm run test:e2e` **5 passed（3.0m）**；`npm run package:win` 生成 `FlowTask-2.6.6-x64.exe`（150,988,288 字节，SHA-256 `9aab902abd04d9e9e6df0f649d1600e72f3c3dcd28537e742a8485c5573ca9aa`，FileVersion/ProductVersion 2.6.6.0），干净 `/S` 安装/升级/卸载冒烟 `failures=[]`、`environmentRestored=true`，升级前后 `/health=2.6.6`，任务数据与卸载后的 AppData 保留。本机 Defender 服务停止导致扫描器不可用，已如实记录，未视为扫描通过。完整细节与 CI/Release 核验见 `docs/v2.6.6-acceptance.md`。
- 2.6.6 首次 CI 修复：版本冻结提交 `b894a83` 的 CI run `52135975644` 在 `skill-docs.test.ts` 失败，原因为 Windows 检出将内置 `SKILL.md` 转为 CRLF，以及 Windows PowerShell 5.1 在 CI 误加载 PowerShell 7 归档模块导致 `Expand-Archive` 空解压。修复提交 `3e199a3` 用 `.gitattributes` 固定 Skill 为 LF，测试显式加载 Windows PowerShell 自带归档模块并启用终止错误；以 `core.autocrlf=true` 检出与伪造错误模块环境复验，最终 CI 全量门禁通过。
- 2.6.6 发布核验：最终发布提交 `3e199a3`；CI run `52137264706`、Release workflow run `52138097796` 及两个 job（`161220355900` 构建发布、`161221458334` GitCode 同步）均 success；正式 GitHub/GitCode 资产 `FlowTask-2.6.6-x64.exe` 为 150,988,800 字节、SHA-256 `7c92bcebb77f781bd7861b1c1dc7ea061d23dd1857d5193ad189564d28461b05`，`.sha256` 与下载复算一致且两源一致；PE FileVersion/ProductVersion 2.6.6.0；tag `v2.6.6` 指向发布提交，发布时三远端 `main` 同 SHA；发布正文与 `release/release-2.6.6.md` 一致，之后仅追加验收记录回填提交。完整证据见 `docs/v2.6.6-acceptance.md`。
- 2.7.1 桌面端启动修复：`@peculiar/x509` 的必需 peer `@peculiar/asn1-schema` 与传递 peer `asn1js` 改为桌面端显式生产依赖，修复 electron-builder 只沿普通 `dependencies` 收集导致 2.7.0 安装包缺少模块的问题；新增生产依赖闭包检查并接入 CI 与 `package:win`，打包后自动隔离启动 `win-unpacked` 核对 `/health` 与 8 个 MCP 工具。完整本地与正式发布核验见 `docs/v2.7.1-acceptance.md`。
- 2.7.2 移动端访问界面美化：仅调整桌面设置页展示层，新增状态主面板与指标概览、二维码配对卡片、待审批与设备卡片、分组权限选择器和危险操作区；保持移动网关协议、权限模型、安全边界与既有 `data-testid`/交互语义不变。完整本地与正式发布核验见 `docs/v2.7.2-acceptance.md`。
- 2.7.3 覆盖式更新与品牌化卸载：WPF 卸载前端四态界面与临时目录运行/自清理，Windows 卸载入口指向该前端；NSIS 更新事务（同卷暂存、清单与关键文件校验、目录重命名切换、丢失恢复、启动保护与首次启动清理备份），安装/更新/卸载共用操作互斥；会话隔离的本地进度文件和长等待/UAC 提示；桌面更新器显式传递 `/update`、预期版本、一次性就绪令牌与应用 PID，安装器就绪后应用才退出，UAC 取消或失败时应用保持运行。安装器外壳退出码新增 4（更新参数校验）、12（目录权限不足）、13（另一安装/更新/卸载进行中）。完整本地与正式发布核验见 `docs/v2.7.3-acceptance.md`。
- 2.7.4 卸载残留与长等待界面修复：卸载恢复入口迁至 `resources\FlowTaskUninstallEngine.exe`（内嵌经 SHA-256 校验的 NSIS 引擎），WPF 卸载前端同样内嵌 NSIS 引擎并优先解压内嵌引擎，安装目录引擎仅兼容回退；直接运行恢复入口时交互委托 WPF、静默先自迁移到同卷可写位置，WPF 静默卸载支持同卷 TEMP/安装目录父级私有目录迁移，两处不可写时在修改前返回 14。安装外壳识别损坏安装与缺失版本/卸载入口并进入修复/重新安装；更新准备只硬性要求登记位置一致，注册表快照条件导出/恢复，无旧目录/无备份分支失败时删除新目录并恢复条件快照，回滚失败才保留 `update.active`；成功后清理 `uninstall.active`、旧根目录引擎、暂存与快照。进行中视图固定顶部状态、可滚动两列阶段、固定底部等待操作区；失败页日志路径只读可选中并换行；离屏 harness 覆盖 940×650/900×620、更新 8 阶段、8/25 秒提示、卸载等待与超长日志路径失败页。完整本地与正式发布核验见 `docs/v2.7.4-acceptance.md`。
- 2.7.5 初次安装自定义目录：未检测到已有安装时，WPF 准备页提供“默认安装 / 自定义安装”选择、可编辑路径与文件夹浏览；默认目录分别为 `%LOCALAPPDATA%\Programs\简程 FlowTask` 与 `%ProgramFiles%\简程 FlowTask`。`InstallerArguments.TryNormalizeInstallLocation` 复用路径安全与归属校验并拒绝非空无关目录；交互式初次安装把规范化路径作为最后无引号 `/D=` 传给内嵌 NSIS，静默与更新/修复保持原参数转发。新增离屏默认/自定义/非法路径断言、真实 WPF UI 自动化验收与所有用户自定义路径回归。完整本地与正式发布核验见 `docs/v2.7.5-acceptance.md`。
- 发布前在 `release/release-<版本>.md` 写发布说明。
- CI workflow 在 push 到 main 时运行 lint、typecheck、单元/契约测试、构建与 Electron E2E。
- `.github/workflows/release.yml` 由 CI 成功事件触发：校验版本与发布说明、执行 `npm run package:win`、用 `scripts/release-checksum.mjs` 生成 `FlowTask-<版本>-x64.exe.sha256`、创建 `v<版本>` GitHub Release 并同时上传安装包与 SHA-256 文件；同版本 tag 已存在时跳过 GitHub 构建与发布。
- 同一 workflow 的 `gitcode` job 在 `release` 成功后运行：`scripts/publish-gitcode-release.mjs` 从 GitHub Release 下载 `FlowTask-<版本>-x64.exe` 与 `.sha256`，确认两者一致后调用 `scripts/sync-gitcode-release.mjs`。历史版本（v2.2.2 及更早）的 GitHub Release 没有 `.sha256` 资产时，脚本仅在明确收到 HTTP 404 时从下载到的安装包计算 SHA-256 并补传到 GitCode，校验文件格式非法或哈希不一致会直接中止。`sync-gitcode-release.mjs` 通过 GitCode API v5（`Authorization: Bearer`，令牌只从仓库 Secret `GITCODE_TOKEN` 读取，不写入 URL）创建或更新 Release 名称与完整发布说明，上传缺失的安装包与 SHA-256 附件，并在上传后核对附件名称与摘要；已存在且摘要一致的附件跳过。缺少 `GITCODE_TOKEN` 时该 job 明确失败并提示配置 Secret。
- GitCode 同步失败时 GitHub Release 已经创建，修复问题（例如补配 Secret）后可在 Actions 重新运行失败的 `gitcode` job：同版本 tag 已存在时 `release` job 会跳过构建，而 `gitcode` job 仍会从 GitHub Release 下载资产补齐 GitCode。
- 未通过 CI 的提交不会进入发布流程。
