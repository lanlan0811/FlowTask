# FCVM 架构设计 RFC

**项目：** FlowTask  
**名称：** FlowTask Cognitive Virtual Machine（FCVM，简程循环认知虚拟机）  
**状态：** Implemented（Phase 1-4；交付门禁见第 13 节）
**目标：** 在不改变 FlowTask 既有任务领域规则的前提下，引入可持久化、可解释、可恢复的双环认知调度机制。

## 1. 核心定位

FCVM 是 FlowTask 确定性任务运行时之上的认知控制层，不是 Agent Framework。

- 任务树：定义目标、子目标、顺序、依赖和验收条件。
- 内环：负责当前任务的领取、执行衔接、提交、验收和反馈。
- 外环：负责全局感知、评估、决策、调控和验证。
- Core：负责执行合法的领域操作，保证事务、审计、验收和权限边界。
- 外部执行者：可以是用户、外部 IDE 或外部 AI，FCVM 不接管其内部思考过程。

**核心原则：任务树定义工作，内环推进任务，外环理解并调控运行，Core 保证规则与事实。**

## 2. 外环架构

外环采用五阶段循环：

`PERCEIVE → EVALUATE → DECIDE → CONTROL → VERIFY`

### Perceive：感知

读取任务树、依赖、任务状态、验收结果、问题、证据、Git 关联和执行记录，形成不可变感知快照。

### Evaluate：评估

计算整体进度、依赖阻塞、运行停滞、连续失败、验收健康度、证据覆盖和人工审核要求。

第一版只使用确定性规则，不将 LLM 作为运行必要条件。

### Decide：决策

允许的决策：

- `CONTINUE`：继续内环。
- `WAIT`：等待外部执行者或事件。
- `RETRY`：在有限预算内重试。
- `REASSESS`：重新评估任务树和运行状态。
- `ESCALATE`：请求人工介入。
- `HALT`：终止认知会话。
- `COMPLETE`：根目标成功条件已满足，完成认知会话。此决策为实现时补充，用于让 `completed` 必须经过一次可追溯的成功条件检查。

### Control：调控

当前实现只把本轮认知状态与建议写入认知表（states / cycles / decisions / signals / checkpoints），不执行任何任务领域动作，也不修改任务事实。对外部执行者的建议通过认知页与 `get_next_task` 的只读 `cognitiveGuidance` 呈现。

### Verify：验证

写后一致性校验：在同一事务内回读刚写入的 session/state revision、cycle 与 decision 行是否一致，并对 `complete` 决策复核“子树全部 completed 且无未解决 open/in_progress 问题”的成功条件；根任务存在强制交付策略时，`completeSession` 还在同一事务实时核验当前快照/策略/最新 run/人工项（第 13 节）。它不宣称验证外部业务效果。

## 3. 内环架构

内环是任务事实的**只读认知投影**，不是任务执行器，也不驱动任务状态迁移。当前实现只产出以下 7 个状态：

`IDLE / READY / EXECUTING / FEEDBACK / BLOCKED / COMPLETED / FAILED`

状态含义：

- `COMPLETED`：任务级验收通过。
- `FEEDBACK`：验收失败或产生问题，反馈给外环。
- `BLOCKED`：依赖、权限或人工审核条件不满足。
- `FAILED`：执行过程发生不可继续的错误。
- `IDLE / READY / EXECUTING`：没有可执行任务 / 等待外部执行者领取 / 外部执行者执行中。

内环流程（FCVM 只推导内环状态并感知结果，不直接驱动领域写入，也没有“交付任务上下文/接收提交”的动作）：

1. FCVM 依据现有调度事实读取候选任务。
2. 读取任务详情、依赖、验收标准和问题，推导内环状态（`ready / executing / blocked / feedback` 等）。
3. 等待外部执行者通过现有 UI/MCP/REST 按既有领域规则将任务置为 `in_progress`。
4. 由外部执行者领取并执行任务。
5. 由外部执行者通过现有入口提交执行结果和证据，并调用现有任务级验收服务（`submitAcceptance`）。
6. FCVM 在下一次感知中读取任务状态、验收结果与问题，并反馈给外环。

内环状态只是认知运行状态，不是任务状态。不得将内环状态写入任务的 `status` 字段；FCVM 不直接重写任务状态机，也不代替 `submitAcceptance`。

外部执行者可通过认知页或 `get_next_task` 的只读 `cognitiveGuidance` 查看当前建议；该建议不是任务状态或控制命令。`loading / submitting / accepting` 等无法由当前实现产出的状态不在契约中。

## 4. 双环协作时序

```mermaid
sequenceDiagram
    participant O as Outer Loop
    participant I as Inner Loop
    participant C as Core Services
    participant X as External Executor

    O->>C: 感知任务树与领域事实
    C-->>O: 返回事实数据
    O->>O: Evaluate + Decide
    O->>I: 依据本轮事实推导内环状态（只读投影）
    O->>C: CONTROL：写入认知状态、周期与建议（不改任务）
    O->>O: VERIFY：写后一致性校验 / complete 成功条件复核
    O-->>X: 认知页与 get_next_task 的只读 cognitiveGuidance
    X->>C: 按既有领域规则开始任务（UI/MCP/REST）
    X->>C: 提交结果与证据（经 Core 领域入口）
    X->>C: submitAcceptance
    C-->>X: 返回验收结果
    C-->>O: 领域事件（去抖批处理）或到期定时器唤醒
    O->>C: 重新感知
```

> 注：内环 `I` 只是本轮感知事实的只读投影，不投递任务、不接收提交、不驱动任务迁移。将任务置为 `in_progress`、上报进度、提交证据以及调用 `submitAcceptance` 均由外部执行者 `X` 通过现有 Core 领域入口完成；FCVM 不直接写任务状态。CONTROL 只写认知状态与建议；VERIFY 只做同事务写后自检与完成条件复核。

外环采用事件驱动，不使用无休止的高频轮询。进入 WAIT 后保存等待原因和唤醒条件。

## 5. 认知状态

建议状态包括：

- `objective`：根任务 ID、目标快照、成功条件快照。
- `progress`：总任务数、已完成、进行中、待处理、取消和阻塞数量。
- `execution`：当前任务、内环状态、迭代次数和重试次数。
- `perception`：动量、稳定性、风险等级、证据覆盖和依赖健康度。
- `control`：最近决策、决策时间、等待原因和下一次唤醒原因。

任务数据是事实，认知状态是对事实的解释。

进度必须从任务事实重新计算；风险、动量和稳定性不能冒充任务状态；认知状态与任务事实冲突时，以任务事实为准。

## 6. 状态机

### 认知会话

`created → running → waiting / paused / escalated / halted / completed / failed`

- `waiting` 可以在唤醒条件满足后恢复。
- `paused` 只能通过明确恢复操作继续。
- `completed` 必须经过根目标成功条件检查；存在强制交付门禁时还必须通过当前快照的 Delivery Gate。
- `halted` 只停止认知会话，不取消任务。
- `failed` 表示认知运行无法安全继续。

### 内环

当前只使用实际可产出的 7 个状态：`idle / ready / executing / feedback / blocked / completed / failed`。

重试必须经过外环授权，并保留新的 attempt 记录，不能覆盖此前失败记录。

## 7. 数据库 Schema

第一版建议新增六张表：

| 表 | 职责 |
|---|---|
| `cognitive_sessions` | 认知会话、根任务、目标快照、策略配置 |
| `cognitive_states` | 最新认知状态和 revision |
| `cognitive_cycles` | 外环每一轮感知、评估和执行记录 |
| `cognitive_decisions` | 决策、理由、动作和执行结果 |
| `cognitive_signals` | 进度、风险、依赖、证据等信号历史 |
| `cognitive_checkpoints` | 恢复所需的检查点 |

关键约束：

- 所有表通过 `packages/core` 的认知服务访问。
- JSON 字段必须包含 `schemaVersion`。
- 使用 revision 乐观锁，防止旧周期覆盖新状态。
- 决策记录不可被后续周期覆盖。
- 使用唯一幂等键防止重复执行控制动作。
- 认知历史不参与普通任务回滚快照。
- 认知会话不能因任务回滚而被静默删除。

具体 SQL 类型、外键删除策略、索引和迁移编号，需要在实现前对照现有 Drizzle Schema 确认。

## 8. 必须守住的设计边界

### B1：任务事实与认知解释分离

认知推断不能覆盖任务事实。

### B2：任务树仍是唯一工作结构

不得维护第二套独立的任务图或调度真相。

### B3：不得改变任务状态机

继续使用现有 `pending / in_progress / completed / cancelled` 及既有合法迁移。

### B4：验收与交付门禁是完成边界

任务完成必须经过现有 `submitAcceptance` 逻辑。不能通过认知判断直接宣布任务完成；根任务默认自动受强制交付策略约束，FCVM 的 `complete` 还必须通过当前有效派生的 Delivery Gate，二者不能互相代替。

### B5：人工审核不可绕过

`requireManualReview=true` 必须遵循现有 UI 人工验收规则。`fatal / serious` 问题不得使用 `ai_self`。

### B6：Core 是唯一写入口

所有领域写操作经 `packages/core`，并通过 `CoreContext.runWrite`。

### B7：外部接口权限不能扩大

不得借 FCVM 暴露原本仅 UI 可执行的删除、回滚、头脑风暴采纳/拒绝、定稿或人工验收操作。

### B8：不得自动修改用户目标

不得自动重写目标、降低验收标准或改变成功条件。

### B9：重试必须有限

每类失败必须有最大重试次数、退避策略和升级条件。

### B10：决策与执行分离

Decide 产生决策，Control 执行动作，Verify 验证结果。

### B11：认知状态必须可恢复

重启后从数据库检查点恢复；状态不一致时重新感知事实。

### B12：事件处理必须幂等

不能假设内存事件总线可靠，必须处理重复、延迟和进程退出。

### B13：HALT 不等于取消任务

终止 FCVM 不得自动取消任务或回滚用户工作。

### B14：认知日志遵循数据最小化

不得记录 API Token、环境变量秘密或不必要的完整外部提示词。

## 9. 分阶段实施

**Phase 0：设计冻结**

核对现有 Drizzle Schema、迁移、CoreContext、领域事件和任务服务。

**Phase 1：认知状态基础**

新增 DTO、认知表、感知快照、进度信号、检查点和恢复测试。

**Phase 2：双环最小闭环**

实现内环生命周期适配器、外环五阶段调度、事件唤醒和 WAIT 状态。

**Phase 3：风险与受限控制**

增加停滞、重试压力、证据覆盖、人工门禁和升级策略。

**Phase 4：可观测性**

展示认知周期、决策理由、等待原因和历史检查点。LLM 辅助归因仅作为可选能力。

## 10. 最终验收原则

- 外环和内环拥有独立状态机。
- 不污染任务状态字段。
- 所有领域写操作经过 Core。
- 任务级验收仍是完成门禁。
- 人工审核与 MCP 权限边界不可绕过。
- 重复事件不会重复执行控制动作。
- 外环等待时不忙轮询。
- 重启后可以恢复或安全重评估。
- HALT 不取消任务、不回滚数据。
- 每个决策都能追溯到周期、信号、策略和执行结果。

**最终原则：认知可以提出决策，但只有领域服务可以改变事实；自动化可以推进流程，但不能越过用户设定的目标与人工验收边界。**

## 11. 实现说明（Phase 1-4）

- `packages/contracts` 新增 `cognitive.ts`：会话、状态、周期、决策、信号、检查点 DTO 与 IPC 输入 schema；`Source` 新增 `fcvm`。
- `packages/core` 新增六张认知表与 `0001_cognitive` 迁移；认知表对任务只保存 `taskId`/标题快照，不建立级联删除外键，因此任务删除与回滚不会静默删除认知历史。
- `packages/core/src/services/cognitive/` 实现确定性 `evaluatePerception`、`decideCognitive` 与 `CognitiveService`。外环每个周期按 `PERCEIVE → EVALUATE → DECIDE → CONTROL → VERIFY` 执行并写入周期、决策、信号与检查点；控制只写认知状态与决策记录，不改任务状态机，不代替 `submitAcceptance`。
- 内环是任务事实的只读认知投影，只产出 `idle / ready / executing / feedback / blocked / completed / failed` 7 个状态，与任务 `status` 分离；不执行交付/领取/提交动作，`loading / submitting / accepting` 已从契约与 UI 标签删除。每一次认知重试在周期记录中保留新的 `attempt`，旧尝试不被覆盖。重试采用指数退避，受每任务账本 `maxRetriesPerTask` 与 `maxCyclesPerSession` 限制；预算耗尽升级为 `escalated`。
- 外环的 CONTROL 只写入本轮认知状态与建议，不改变任务事实；VERIFY 是同一事务内的写后一致性校验与 `complete` 的成功条件复核，不验证外部业务效果。
- 每会话保留最近 500 个认知周期，更早周期及其 `cycle_id` 关联的决策、信号、cycle 检查点通过外键级联清理；`audit_logs`、任务、会话与当前状态不受影响。`seq` 不回退。
- 未结束会话（`created/running/waiting/paused/escalated`）在同一任务树内按祖先/后代子树互斥，只允许一个；终止/完成/失败后可新建。
- **事件契约与作用域**：`DomainEvent` 增加必填稳定 `id`（`CoreContext.emitEvent` 用 UUID 生成）与可选 `scopeTaskIds`。四类 FCVM 相关事件的产出点带作用域；`task.move` 带 task.id + 旧/新父，`task.delete` 带被删任务 + 删除前祖先链 + `dependentIds`，模板/大纲/头脑风暴批量新建带全部新任务 id；rollback 等影响面难界定的写操作显式传 `[]`（全局、保守唤醒）。`undefined` 仅作为旧式/手写事件的回退，按 entityId 解析，解析不到按全局处理。
- **批量与过滤**：桌面 `CognitiveRuntime` 仍 40ms 去抖，但只调用一次 `CognitiveService.handleDomainEvents(events, now)`。Core 按事件 id 去重，为每个 `running/waiting` 会话筛选自身相关子集（作用域任务在当前子树内、`session.rootTaskId ∈ 范围`、子树内任务直接依赖范围任务，或 move/delete 带旧上下文），每个会话每批最多推进一轮 `event` 周期。批次 `triggerKey = events:sha256(排序事件id)`；`trigger.eventTypes` 与等待态的 `wakeEvents` 取交集决定是否唤醒。`handleDomainEvent` 保留为单事件兼容包装。
- **事实指纹与空转抑制**：`perceptionFingerprint(perception)` 对除 `observedAt` 外的全部感知事实做规范化哈希；`state.perception.factsHash` 每个周期写入。`event` 与 `recovery` 周期若指纹与上次相同直接返回，不写周期/决策/信号/检查点/审计，不增加 `cyclesRun` 或 revision。旧状态缺 `factsHash` 时首次照常跑一轮补齐。事件幂等键改用稳定 `event.id`，不再由 type/entity/createdAt 拼接（解决同毫秒同实体同 action 误合并）。
- **启动自愈**：`recover` 对**全部** `running/waiting` 会话重新感知（不再要求 `wakeAt` 已到期；waiting 的 recovery 始终允许）。状态行缺失先按最新检查点恢复；随后用 `recovery:${session.id}:${nextSeq}` 触发一轮，事实指纹未变化则不写周期。这兜住“事务已提交、内存事件尚未消费时进程退出”的丢失唤醒；`auto created` 补启动逻辑不变。定时器仍只存在于明确的 `wakeAt`，不使用高频轮询；`cognitive.changed`/`logs.changed` 只重算下一次定时唤醒时间。
- **每任务重试账本**：`CognitiveExecution.retryByTask?` 保存 `Record<taskId,{retriesUsed,nextRetryAt,basisFingerprint}>`，新周期写入；`execution.retriesUsed/nextRetryAt` 为当前任务镜像，`attempt = 该任务 retriesUsed + 1`。active task A→B→A 切换不丢其他任务账本；旧状态缺账本时按旧 execution 当前任务字段初始化；`resume` 从 escalated 恢复只重置当前任务条目。
- **活动门控重试**：只有事实指纹相对该任务上次重试授权的 `basisFingerprint` 发生变化才消耗重试预算（`retry` 写入新退避 `nextRetryAt = now + retryDelayMs(policy, 旧计数)` 并更新 basis）。同事实时：上一轮 `lastDecision === 'retry'` → `wait / retry_awaiting_activity`（`wakeKind='event'`、事件监听四类、`wakeAt=now+stallThresholdMs`、`resetStallBaseline=true`，不增计数）；否则若 `stalled` → `escalate / retry_not_attempted`；否则等待到停滞复核点。预算耗尽仍为 `retry_budget_exhausted` / `stalled_retry_budget_exhausted`。默认策略：`maxRetriesPerTask=3`、`retryBaseDelayMs=60_000`（60s）、`stallThresholdMs=900_000`（15min）、`maxCyclesPerSession=1000`；已存在会话保留其快照策略。
- **指标口径**：`evidenceCoverage` 新增可选 `criteriaWithEvidence`、`criteriaCoverageRatio`（按 `evidence.criterionId` 去重；标准数分母为 0 时 0）。原 `coverageRatio` 明确定义为任务级（至少一条任意证据的任务 / 有验收标准的任务；分母 0 时 0，不再取 1）。认知页同时展示任务级与标准级覆盖；风险/稳定性是规则启发式信号，不是任务状态。`perceive` 仅完整读取子树任务，外部依赖目标/祖先用轻量读取，evidence/commit 活动用 Map 聚合而非逐任务嵌套遍历。
- `WAIT` 同时保存等待原因、唤醒事件与停滞复核时间；事件可提前唤醒，超过停滞阈值未恢复则升级人工。新增等待原因 `retry_awaiting_activity` 与升级原因 `retry_not_attempted`。
- 只通过桌面 IPC 暴露认知查询与控制（`cognitive.*`），不新增认知 MCP 工具或 REST 控制面；第 8 个工具 `manage_delivery_gate` 仅用于交付验证证据/状态，外部执行者继续通过现有 UI/MCP/REST 提交验收与证据。
- **只读建议消费通道**：`CognitiveService.guidanceForTask(taskId)` 取该任务祖先中最近更新的 `running/waiting/escalated` 会话，返回最后一个周期的决策、理由、等待原因、唤醒时间与 `requiresHuman`；`get_next_task` 非空结果按需附加可选 `cognitiveGuidance`（`CognitiveGuidanceSchema`），读取不写库、不推进周期、不改任务原字段；2.4.0 起共固定 8 个 MCP 工具，交付门禁不是认知控制面。桌面 main 在 `CognitiveRuntime.start()` 前注册 `cognitive.changed / cognitive.cycle.escalate` 监听：遵守 `notificationsEnabled` 与 `Notification.isSupported()`，以“FCVM 需要人工介入”标题发送包含根目标标题与 `waitReasonText`（最长 220 字符）的桌面通知；点击后经 `IPC_OPEN_COGNITIVE_CHANNEL` 导航到 `/cognitive?session=<id>` 并选中该会话。侧栏查询 `status=escalated` 显示“待人工 N”徽标。
- 认知写入使用 `source: 'fcvm'`。人工复核仍只接受 `ui` 来源；FCVM 不能把 `requireManualReview` 标准或 `fatal/serious` 问题伪装成人工通过。
- 桌面端新增「认知」页面展示会话、进度、内环状态、周期、决策理由、等待原因、信号与检查点，并提供开始/暂停/恢复/推进一轮/重新评估/终止操作。

## 12. MCP 自动触发（实现说明）

- **触发入口**：`packages/api/src/tool-registry.ts` 的 `executeTool`。MCP 工具成功执行且结果大小校验通过后、返回结果前，调用 `core.cognitive.autoTriggerFromMcpWrite({ taskId, tool, client })`。只读工具、`manage_brainstorms`、参数校验失败、业务失败与普通 UI/REST 写入都不触发。自动编排位于现有工具调用超时作用域内，不新增超时预算。
- **覆盖入口**：stdio 桥使用的 `POST /api/mcp/call` 与 Streamable HTTP `/mcp` 共享同一工具注册表，因此触发行为一致。
- **触发范围（范围 A）**：`manage_tasks` 的 `create / update / move / set_dependencies / update_criteria / report_progress`、`submit_acceptance`、`record_evidence`、能定位到任务的 `manage_issues(create/verify)`；`get_next_task`、`query_tasks`、`manage_issues(list/get)`、`manage_brainstorms` 不触发。
- **受影响任务解析**：`manage_tasks` 取入参 `taskId` 或 `create` 成功结果的 `id`；`submit_acceptance`、`record_evidence` 取入参 `taskId`；`manage_issues create` 取入参 `taskId`，`verify` 取成功结果的 `taskId`。无法定位任务时不进入自动编排。
- **根任务归属**：从受影响任务沿 `parentId` 向上解析操作后的最顶层祖先；操作子任务归入同一根任务树与同一会话；父链成环或任务缺失时跳过并在审计中记录原因。`manage_tasks(move)` 按移动后的根归属触发，旧树不因这次移动新建自动会话。
- **全局开关**：`config.json` 的 `preferences.fcvmAutoTriggerOnMcp`（默认 `true`）。设置页「FCVM 自动触发」分区可切换并即时持久化；关闭时不创建、不启动，也不影响手动 FCVM。旧配置缺少该字段时按默认值补齐。
- **会话策略（以根任务最近会话为准）**：
  - 无会话：创建 `origin=mcp-auto` 的会话并立即 `start`（首轮认知周期）；
  - 最近会话为自动来源且 `created`：只补 `start`；
  - 自动来源且 `running/waiting`：复用，不新建、不额外推进周期；
  - 最近会话为 `paused / halted / failed / escalated / completed`：跳过，不自动恢复也不新建，直到用户手动恢复或显式新建；
  - 已有手动会话（`origin=manual`）：不抢占、不自动启动、不另建；
  - 根目标已达成且无会话：不自动新开；
  - 无最近会话但存在祖先/后代重叠的未结束会话（`created/running/waiting/paused/escalated`）：跳过并写 `overlapping_session` 原因，不新建不启动。
- **幂等与恢复**：查重与创建在同一写事务内完成，并由 `cognitive_sessions_active_auto_unique` 部分唯一索引保证同一根任务至多一个处于 `created/running/waiting` 的自动会话。`start` 失败的事务回滚后会话保持 `created`，下次触发或启动恢复只重试 `start`；`recover` 只为自动来源的 `created` 会话补启动，不改变其他会话恢复语义，也不会被领域事件误启动。
- **来源元数据与审计**：`cognitive_sessions` 新增 `origin(manual/mcp-auto)`、`trigger_tool`、`trigger_client`、`triggered_at`（迁移 `0003_cognitive_auto_trigger` 内嵌于 `migrations.ts`；仓库此前已有 `0002_task_progress`）。旧会话回填 `manual`。认知页会话列表与详情显示来源、触发工具与客户端，可按来源（全部/手动/MCP 自动）筛选。每次自动触发写 `cognitive.auto_trigger.created/started/reused/skipped/failed` 审计，包含工具、客户端、根任务、会话与跳过/失败原因；认知写入与审计来源均为 `fcvm`。
- **失败隔离**：`autoTriggerFromMcpWrite` 捕获自身异常并返回结构化结果；API 层任何异常都不会回滚已提交的任务写入，也不会把已成功的 MCP 调用变成 `isError`。自动编排失败写审计，并由 API 写 `integration_logs`（`requestSummary` 含 `autoTrigger: true`、`reason`、`detail`）。
- **与领域事件的关系**：一次 MCP 写操作会先同步执行 `start` 的首轮周期，其领域事件随后由桌面 `CognitiveRuntime` 去抖并批量处理。`start` 已写入包含该次写入事实的 `factsHash`，因此同一批事件若不再改变事实会被事实指纹抑制（不写周期、不耗预算）；若期间事实再次变化，才会产生新的 `event` 周期。批处理按事件 id 排序哈希生成幂等键，与 `start` 的键不同。
- **会话互斥**：除自动会话的 `cognitive_sessions_active_auto_unique` 部分唯一索引外，`createSession` 与自动触发都用 `findOverlappingUnfinishedSession` 检查祖先/后代子树重叠；手动新建冲突抛 `STATE_CONFLICT`（提示先继续/终止/恢复既有会话），自动触发跳过并审计。历史已重叠会话仍可读，不强制清理。
- **边界不变**：不因自动触发新增 MCP 工具、不提供 REST 认知控制端点、不改变任务状态机、不代替 `submitAcceptance`、不越过 `requireManualReview` 与 `fatal/serious` 问题人工验收边界。AI 正常使用 8 个工具；`manage_delivery_gate` 只提交交付验证候选证据/读状态，不能显式开启、修改或豁免 FCVM 门禁。

## 13. FCVM Delivery Gate（v2.4.0 实现，v2.4.1/2.4.2 加固，v2.4.4 默认自动强制）

完整产品/协议/安全说明见 [交付门禁](delivery-gate.md)，领域规则见 [领域规则](domain-rules.md) 第 14 节。

- **范围与默认强制**：Core 为每个顶层根任务自动安装 `development` 默认策略（`policy_origin=automatic`），必检基础六项，不自动猜命令。缺配置在摘要、完成保护和 DB 触发器中均 fail-closed；`development/bugfix` 强制且基础必检锁定，`custom` 仅由桌面用户显式保存时可设非强制，`allowUnverifiedChecks=false`。自动策略只从根/子树唯一 Git 绑定解析工作区，0 个或多个保持未绑定并阻断；用户保存后 `policy_origin=user`，系统不覆盖；恢复默认不再删除成“未配置”。策略/人工审核只经桌面 IPC，外部 AI 只有 8 个 MCP 工具与认证 `/api/delivery-gates/*` 证据协议。
- **数据模型**：迁移 `0004_delivery_gate` 创建六表，`0005_delivery_gate_auto_enforcement` 增加策略/工作区来源并重建 fail-closed 完成触发器。run 不随任务删除级联，保留验证历史。每根一个开放 run 的部分唯一索引、attempt 唯一、`(run,checkKey)` 唯一、证据 `(run,idempotencyKey)` 唯一；状态更新走 CAS/revision 与审计/事件。
- **策略/快照**：`DeliveryPolicy` 冻结必检/选检、基础 flags、可为空的工作区、include/exclude、命令（绝对 exe、args、cwd、timeout、输出上限）；重复/交叉检查集合拒绝保存。用户策略根任务仍禁止被 move；自动策略根变成子任务时先失效旧运行并解除自动配置。`DeliverySnapshot` 对 Git HEAD/跟踪/未跟踪或非 Git 文件内容、Git 子模块 HEAD 与工作树、子树外被依赖任务状态、任务树/依赖/验收/问题/证据/Git/策略事实做 SHA-256；哈希不依赖 capturedAt/mtime，日志在数据目录且排除，运行中内容变化会使候选结果 stale。
- **检查与证据**：16 个 checkKey 包括 4 个 Core 事实检查、2 个 AI 审查（code_review/requirement_coverage）、9 个 Runner/回归命令、1 个 manual_review。证据绑定 run/check/snapshot，重算 contentHash；Core/AI/manual 来源与 Runner execution、快照、策略命令指纹均被核验；requirement_coverage 报告必须逐条引用并 covered 冻结请求中的 `requirementChecklist`。evaluator 是纯函数；pending/running → incomplete，必检人工待审 → blocked；终态后 missing → failed → blocked → passed；skipped/invalid/旧快照不能 PASS。AI 报告是有结构候选，Runner 结果来自真实执行，人工只 UI。
- **Runner**：`DeliveryRunner` 使用 `spawn(...,{shell:false})`、绝对 exe（Windows 仅 .exe/.com）、realpath cwd 在工作区内、最小环境白名单（不继承 NODE_OPTIONS/FlowTask token）、超时/取消/输出字节上限、输出散列、固定数据目录日志（按 executionId 读取）。实例内全局并发 1；Windows 终止主进程、taskkill /T 与 Win32_Process 后代补杀，超时/取消有 750ms 落库兜底；命令指纹与执行记录可查，崩溃/重启由 recover 标 interrupted，绝不复活旧 PASS。Runner 依赖用户 OS 权限，不是安全沙箱。
- **生命周期与修复**：同快照/策略复用 run；同幂等 key 同内容返回原证据、不同内容冲突；旧 run/快照/迟到 execution 不污染新 run。失败项幂等关联原任务或新建 pending `delivery-gate-repair` 子任务并创建问题；不重置已完成任务树。修复完成/工作 ready 后新 attempt 重验；blocked/cancelled/interrupted/failed/repair_required/stale 永不等于 passed。取消后的 Runner/人工检查保持 blocked，重试才创建新 attempt；validating 无运行 execution 的重启窗口转为 blocked 或重评；完成 guard 在事务内触发的 stale 通过 afterRollback 补偿独立落盘。全部审计与 `delivery_gate.changed` 事件（含 interrupted 与正确根作用域）见交付门禁文档。
- **刷新与链接边界**：桌面概览 IPC 通过 `refreshOverview` 协调与当前快照不一致的根任务（外部 REST GET/MCP 查询仍只读）；快照不可用时新 run 直接 blocked，活动 run 取消或阻断，Runner 的 `beforeStart` 在排队命令真正执行前再次同步校验。工作区内文件/目录符号链接与 Windows Junction 的目标内容纳入快照；目标越界、被排除、断链、循环、不可读或链接链超过 32 层时快照不可用，且错误提示不泄露工作区外目标路径。
- **感知/决策/控制**：`executeCycle` 在 PERCEIVE 后调用 `deliveryGate.syncForRoot` 并加入可选 `deliveryGate` 摘要（只读），摘要参与 state factsHash。强制门禁未通过时 `decideCognitive` 返回 `wait`，等待原因 `delivery_gate_*`，`wakeEvents` 含 `delivery_gate.changed`；`requiresHuman` 在需要人工时保留。事件唤醒桌面运行时与 Core watcher 不依赖 MCP 自动触发。
- **自动流程与 COMPLETE 硬保护**：watcher 枚举所有顶层根，覆盖 MCP/UI/REST/内部写入与启动恢复；新 run 请求自动开始并执行已冻结命令（已完成调用幂等），正常流程不依赖 UI/AI start。外部 AI 仍需提交 AI/回归证据；没有当前有效 PASS 时 FCVM 等待。所有 `completed` 写入只经 `completeSession`；同事务先幂等补装默认策略、同步并按会话目标解析实际根策略，重验快照、最新 run、evaluator 与人工项，任何失败抛出并整体回滚。`0005` BEFORE UPDATE trigger 按实际顶层根判断：只有用户显式非强制策略可放行，缺配置或强制策略无当前 PASS 直接 SQL 也拒绝。启动恢复补 start requested，但 interrupted 不自动重跑。
- **桌面**：侧栏“交付门禁”页 `/delivery-gate` 默认展示“自动强制”，正常流程无启用/开始按钮；可查看请求、检查/证据/修复/历史/日志，执行取消、阻断后的安全重试与人工审核；设置只调整要求，恢复自动默认不解除强制；历史未门禁记录与通过明确区分。全部图标为 lucide SVG，无 emoji；`deliveryGate.*` IPC 白名单严格 schema，日志仅 UUID executionId。
- **测试与验收**：见 [交付门禁 §10](delivery-gate.md)、[开发与测试](development.md)；最终真实执行结果与发布证据见 `release/release-2.4.4.md`。这一阶段不改变任务状态机，不引入 OS 沙箱声明，不用门禁代替既有验收/人工边界。
