# 简程 FlowTask v2.4.6

v2.4.6 正式发布 **FCVM 自动触发 V2**。这次升级不再由 MCP 工具名清单在写请求内同步启动认知周期，而是把根任务授权、会话控制权、运行状态和目标周期分开，使用事务 outbox 与可恢复的异步工作器完成自动注册和首轮启动，并补齐动态任务树、AI 只读建议、桌面诊断与旧库迁移。

## 主要更新

### 显式授权与会话控制

- 根级 `cognitive_root_controls.mode = auto | manual`、会话 `controller = auto | user`、创建来源 `origin = manual | mcp-auto` 与运行状态分离；`origin` 只表示来源，不再作为永久跳过依据。
- 根目标周期 `goalEpoch / goalPhase`：目标从已达成或不可用重新变为进行中时自动推进周期、归档旧周期未结束会话并重置自动尝试预算。
- 新增桌面治理动作：切换根自动/人工模式、人工接管自动会话、交还自动、显式重新启用自动（rearm）。全部经桌面 IPC 白名单并写审计；没有新增 MCP 工具或 REST 认知控制入口。
- `paused` 只等待用户恢复，`escalated` 等待人工处理，`halted` 需重新启用自动或进入新周期，`completed` 本周期不再开新会话，`failed` 在预算与退避内替代；不再把这些运行结果混成永久授权状态。
- 每个周期最多 3 个自动会话；首轮 `start` 最多自动重试 5 次（2 秒起指数退避、上限 60 秒），耗尽后进入失败待处理，必须显式重新启用，不会被重启恢复无限补建。

### 事务 outbox 与异步工作器

- Core 任务写事务内的 `source=mcp` 实质任务事实（创建、更新、进度、范围/依赖/验收标准、验收、证据、问题等）写入 `cognitive_trigger_outbox`；同一事务多个事件共享 `batchId`、合并为一次注册。只读、头脑风暴、失败/回滚、Delivery Gate 更新与普通 UI/REST 写入不产生 outbox。
- 提交后同步阶段只做根解析、授权判断、目标观察、查重及创建 `created`/复用/跳过，不执行认知周期；MCP 写请求不再因首轮认知周期而阻塞或变更已成功结果。
- `cognitive_automation_jobs` 持久化注册结果、原因码、尝试次数、下次重试时间与租约；首轮 `start` 幂等，失败保留 `created`，工作器/重启恢复只补缺失作业的自动 `created` 会话，不启动手动 `created`。全局待处理队列限额为 1000，超限只写诊断不建会话。
- 根级人工模式暂停该树的自动事件/定时推进；自动控制的 `running/waiting` 会话继续按既有事件/定时/恢复机制推进，`paused`/`escalated` 等继续遵守既有决策与人工门禁。

### 动态树、互斥与迁移 0006

- 新建会话（手动/自动）只允许以当前顶层根任务为锚点；跨树 `move` 或改父级使未结束会话锚点不再是顶层时，会话转为终态 `superseded`（`goal_scope_changed`），不改 `rootTaskId`；删除根/子树归档为 `superseded`（`goal_removed`）并取消排队作业；同根普通重排不影响。
- 任意祖先/后代关系的未结束会话（含手动、paused、escalated）至多一个；自动冲突跳过并写诊断（`scope_occupied` / `user_controlled` / `manual_session`），手动新建冲突仍为 `STATE_CONFLICT`；历史重叠只读保留且不自动推进。
- 迁移 `0006_cognitive_automation_v2`：新增 `cognitive_root_controls`、`cognitive_trigger_outbox`、`cognitive_automation_jobs`，`cognitive_sessions` 增加 `controller`、`goal_epoch`。旧会话按来源回填（manual→user、mcp-auto→auto，`goal_epoch=1`）；v1 下会因最近会话为 manual/paused/halted/failed/escalated/completed 而被隐式永久跳过的根显式写入 `mode=manual`，升级后不静默恢复自动化，用户可在界面显式恢复；迁移沿用启动前自动备份、事务应用与幂等约定，旧周期/检查点/审计保留。

### 桌面端与 AI 指引

- 认知页新增根任务自动化控制条、会话控制权标签、人工接管/交还、显式重新启用自动；新增自动触发诊断区，展示最近记录的原因、结果、原因码、尝试次数、退避重试时间、声明的 MCP 客户端，并支持按作业状态筛选。
- `get_next_task` 仍可选返回只读 `cognitiveGuidance`，新增可选 `controller`、`automationMode`、`goalEpoch`；`requiresHuman=true` 或人工控制时 AI 等待用户处理，不尝试绕过；读取 guidance 不写库、不推进周期。
- 内置 FlowTask Skill、MCP server/stdio 说明同步更新；仍固定 8 个 MCP 工具，`manage_delivery_gate` 不属于自动触发事实，Delivery Gate 默认强制独立于 FCVM 自动触发开关。
- 新增设计/实现说明 `docs/fcvm-auto-trigger-v2.md`，同步重写 FCVM 架构第 12 节及架构、领域规则、MCP 工具、开发、README、Skill 文档。

## 兼容与升级

- 版本号统一升至 `2.4.6`：根 `package.json`、全部 workspace `package.json`、`package-lock.json` 与 core/api/mcp-stdio 运行时版本回退一致。
- 无新增 MCP 工具、无 REST 认知控制入口、无新依赖；任务状态机、验收、人工复核与 Delivery Gate 强制策略不变。新增治理与诊断仅通过桌面 IPC 暴露。
- 旧版本会话的来源/控制者由迁移回填；v1 的“最近会话决定永久跳过”已被 V2 显式状态取代。旧 `triggerTool` 字段继续存在，但写入规范化事实 cause（如 `task_created`、`task_updated`），不再记录 MCP 工具名；完整触发信息在诊断作业与审计中。
- 当前正在运行的系统进程不会热更新代码；安装或更新到 v2.4.6 后需完全退出并重新打开 FlowTask/桌面应用，迁移 0006、新控制条与异步编排才会生效。

## 验证

以下为最终源码树（版本 2.4.6）实际运行的本地结果：

- `npm run lint`：通过，0 warning。
- `npm run typecheck`：contracts / core / api / mcp-stdio / desktop 全部通过。
- `npm audit --omit=dev --audit-level=high`：`found 0 vulnerabilities`。
- `npm test`：**44 个测试文件通过、1 个既有 live 测试 skipped（45 个）；319 项通过、1 项跳过（320 项）**。包含 V2 纯决策矩阵/异步注册/失败隔离/重试耗尽/租约/取消重排/动态树/历史重叠等 `cognitive-automation-v2.test.ts` 15 项、`cognitive-automation-migration.test.ts` 2 项；API 与接口契约、Delivery Gate、迁移和既有功能全量回归通过。
- `npm run test:e2e`：**17 passed（约 3.9 分钟）**。覆盖 `cognitive-auto-trigger.spec.ts` 的开关持久化、created→异步首轮、来源/原因/客户端、顶层根新建、来源筛选、手动会话保护、暂停恢复/终止/rearm、人工接管/交还、根人工模式、诊断过滤，以及认知、交付门禁、自动更新、侧栏计数、MCP 配置等既有流程；renderer 无 console error。
- `npm run build`：通过（由全量 E2E 与打包前置构建覆盖）。
- `npm run package:win`：通过，生成 `FlowTask-2.4.6-x64.exe`（**132,412,504 字节**），FileVersion 与 ProductVersion 均为 `2.4.6`；本地安装包 SHA-256 为 `3A264235F6D4DC7FADAE99040E56FA515D9E3C6593F5F9412DD3F2D8E283AEA4`（正式下载以 GitHub Release 附件 `.sha256` 为准）；`win-unpacked/简程 FlowTask.exe` FileVersion=2.4.6、ProductVersion=2.4.6.0。
- 打包版隔离数据目录冒烟：清除 `ELECTRON_RUN_AS_NODE` 并以独立 `--user-data-dir` 与 `FLOWTASK_DATA_DIR` 启动 `win-unpacked`，服务成功写入 `server.json`；`/health` 返回 HTTP 200、`status=ok`、`name=FlowTask`、`version=2.4.6`。

本地构建、测试与打包均在提交 `2.4.6` 版本号的最终 `main` 源码树执行。发布由 `.github/workflows/release.yml` 在 CI 对最终 main 提交全绿后执行：构建 `FlowTask-2.4.6-x64.exe` 与 `.sha256`，发布 GitHub Release 并同步 GitCode；tag 指向通过 CI 的最终 main 提交。
