# 简程 FlowTask v2.3.1

本次更新是对 FCVM（FlowTask Cognitive Virtual Machine，简程循环认知虚拟机）的可靠性加固版本。依据 `.dsh/plans/fcvm-v2.3.1-hardening.md` 修复 6 个设计问题；不改变任务状态机、任务级验收与人工复核边界，MCP 仍固定 7 个工具，不提供 REST 认知控制端点，不引入 LLM。

## 本次更新

### 事件作用域、批处理与恢复自愈

- `DomainEvent` 新增稳定 `id` 与可选 `scopeTaskIds`。任务、验收、问题、证据、Git、模板/大纲/头脑风暴等写事件由发送点携带受影响任务范围；`move` 带旧/新父、`delete` 带被删任务与旧祖先链及外部依赖者，`rollback` 等影响面难界定的写操作显式全局。
- 桌面 `CognitiveRuntime` 仍 40ms 去抖，但一次调用 `handleDomainEvents`：Core 按会话子树、根任务 id、外部直接依赖反向、移动/删除旧上下文筛选相关会话；同一批次每个会话最多推进一轮 `event` 周期，`waiting` 用 `eventTypes ∩ wakeEvents` 唤醒；批次幂等键改为事件 id 排序哈希。
- 新增 `perceptionFingerprint`（排除 `observedAt`）与 `state.perception.factsHash`：`event` / `recovery` 未看到新事实时不写周期、决策、信号、检查点或审计，不增加 `cyclesRun` 与 revision。旧状态缺指纹时首次照常跑一轮补齐。事件幂等不再由 `type/entity/createdAt` 拼接，修复同毫秒同实体同 action 被误合并。
- `recover` 对全部 `running / waiting` 会话重新感知（不再要求 `wakeAt` 已到期），状态缺失仍先按最新检查点恢复；由此兜住“事务已提交但内存事件尚未消费即退出”的丢失唤醒。无事实变化时由指纹抑制，不空转耗预算。
- 感知查询优化：仅完整读取会话子树任务，外部依赖目标与祖先链轻量读取；evidence/commit/issue 活动按 Map 聚合，删除逐任务遍历全量数组的嵌套循环。

### 每任务重试预算与活动门控

- `CognitiveExecution.retryByTask?` 按任务持久化 `retriesUsed / nextRetryAt / basisFingerprint`；`attempt` 与当前任务账本一致，活动任务 A→B→A 切换不再重置其他任务的预算；旧状态缺账本时按旧 execution 当前任务字段初始化；手动恢复 escalated 只重置当前任务条目。
- 只有事实相对上次重试授权（basis 指纹）发生变化才消耗重试预算。退避到期仍无新事实时不再反复“授权重试”：上一轮为 `retry` 则进入 `wait retry_awaiting_activity`（事件唤醒 + `now + stallThresholdMs` 的新观察窗 + `resetStallBaseline`），观察窗内仍无活动且已停滞才升级 `retry_not_attempted`；有新活动则恢复继续，新的失败/停滞才可消耗下一预算。预算耗尽原因仍为 `retry_budget_exhausted` / `stalled_retry_budget_exhausted`。
- 新会话默认策略调整为：`maxRetriesPerTask = 3`、`retryBaseDelayMs = 60_000`（60 秒）、`stallThresholdMs = 900_000`（15 分钟）、`maxCyclesPerSession = 1000`。已创建会话保留各自快照策略，不追溯修改。

### 决策消费通道与提醒

- 新增只读 `CognitiveService.guidanceForTask(taskId)` 与 `CognitiveGuidanceSchema`：在任务祖先中取最近更新的 `running / waiting / escalated` 会话，返回最后决策、理由、等待原因、wakeAt 与 `requiresHuman`。`get_next_task` 非空结果按需附加可选 `cognitiveGuidance`（字段：`sessionId / sessionStatus / decision / reasonCode / reason / taskId / waitReason / waitReasonText / wakeAt / requiresHuman`）；任务字段、工具入参与 7 个工具数量不变，读取不写库、不推进周期，`null` 仍为 `null`。
- 桌面 main 在 `CognitiveRuntime.start()` 之前注册升级监听：仅 `cognitive.changed` 且 `action = cognitive.cycle.escalate`，并遵守 `notificationsEnabled` 与 `Notification.isSupported()` 时弹出桌面通知，标题“FCVM 需要人工介入”，正文含根目标标题与 `waitReasonText`（最长 220 字符）。点击通知经新增 `IPC_OPEN_COGNITIVE_CHANNEL` 置前窗口并打开 `/cognitive?session=<id>` 选中对应会话。
- 侧栏单独查询 `escalated` 会话并显示“待人工 N”徽标；认知页支持按 URL 查询参数选择会话。

### 模型收敛、指标与治理

- 内环契约删除从未产出的 `loading / submitting / accepting`，只保留实际可产出的 7 个状态：`idle / ready / executing / feedback / blocked / completed / failed`；同步删除 UI 标签。文档明确内环是任务事实的只读认知投影，CONTROL 只写认知状态与建议，VERIFY 是写后一致性校验 + `complete` 成功条件复核，不宣称验证外部业务效果；认知页同步文案与“写后校验通过/失败”标识。
- 证据覆盖口径：`evidenceCoverage` 新增可选 `criteriaWithEvidence / criteriaCoverageRatio`（按 `evidence.criterionId` 去重，标准数分母为 0 时 0）；原 `coverageRatio` 明确为任务级，分母为 0 时由 1 改为 0。`CognitiveTaskFacts.criteria.withEvidence` 记录每个任务有证据的标准数；认知页同时显示任务级与标准级覆盖，并注明风险/稳定性是规则启发式信号。
- 保留治理：每会话最多保留最新 500 个认知周期（按 `seq`），更早周期及其 `cycle_id` 关联的 decisions / signals / cycle 检查点通过外键级联清理；`audit_logs`、任务、会话、当前状态保留；`seq` 单调不回退。升级本身不立即删除历史，新周期写入时才修剪。现有检查点 100 个上限保留。
- 单主会话：`created / running / waiting / paused / escalated` 会话按任务树祖先/后代子树互斥。手动 `createSession` 与既有未结束会话重叠时抛 `STATE_CONFLICT` 并提示先继续、终止或恢复；自动触发在无最近会话但存在重叠未结束会话时 skip `overlapping_session` 并写审计，不新建不启动。兄弟子树允许、halted/completed/failed 不阻塞、历史已重叠会话仍可读。

## 兼容与升级

- **无数据库表结构迁移**：新增的 `factsHash`、`retryByTask`、标准级证据字段、`cognitiveGuidance` 均为可选 JSON/DTO 扩展，`COGNITIVE_SCHEMA_VERSION` 仍为 1；旧 v2.3.0 认知状态缺字段时按缺省兼容，首次事件/恢复/周期会补齐。
- 新默认策略只影响新创建的会话；已有会话继续使用保存的 policy。
- 500 周期保留在升级后的下一次新周期写入时生效；旧认知明细超过上限时被修剪，普通审计日志不受影响。
- 同一任务树未结束会话只能一个：已有 paused/escalated 会话时新建手动会话会被拒绝，请先继续或终止原会话；历史已存在的重叠会话不强制清理。
- `get_next_task` 仅成功非空结果新增可选 `cognitiveGuidance` 字段（无活跃会话时不出现），不新增 MCP 工具、不改变入参与任务原字段，不改变任务状态机、验收门禁或人工复核边界。
- 自动触发跳过原因新增 `overlapping_session`（另保留 `paused/halted/failed/escalated/completed` 等既有原因）。

## 验证

- 新增/更新回归测试：`event-scope`、`cognitive-batch`、`cognitive-metrics`、`cognitive-retry`、`cognitive-governance`、`cognitive-guidance`、`mcp-guidance`、`cognitive-notification` 等（先红后绿，覆盖作用域/批处理/丢事件恢复/重试门控/每任务账本/指标口径/500 保留/重叠会话/只读 guidance/通知门控）。
- 本地验收通过：`npm run lint`、`npm run typecheck`、`npm test`（27 个测试文件通过、1 个 live 跳过；214 项通过、1 项跳过）、`npm run build`、`npm run test:e2e` 均通过（最终数字以本次发布 CI 为准）。
- 推送到 main 后 GitHub CI 必须全绿，随后 release workflow 构建并校验 Windows 安装包与 SHA-256 文件，创建 GitHub Release，并同步到 GitCode Release。

## 安装

运行 `FlowTask-2.3.1-x64.exe`，按 NSIS 安装向导安装即可。

开发或自行打包：

```bash
npm install
npm run build
npm run package:win
```

## 说明

- 本版本的计划 source of truth 为 `.dsh/plans/fcvm-v2.3.1-hardening.md`（已按批准计划原样落盘，`.dsh/` 不进入仓库）。
- 迁移编号说明：本版本不新增迁移；`0003_cognitive_auto_trigger` 仍为最新迁移。
