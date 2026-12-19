# FCVM 架构设计 RFC

**项目：** FlowTask  
**名称：** FlowTask Cognitive Virtual Machine（FCVM，简程循环认知虚拟机）  
**状态：** Implemented（Phase 1-4；桌面端内部能力）  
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

只允许通过 Core 领域服务执行白名单动作。Decide 不直接修改业务事实。

### Verify：验证

重新读取事实，验证调控是否生效，记录结果并更新认知状态。

## 3. 内环架构

内环负责单个任务的生命周期：

`IDLE → LOADING → READY → EXECUTING → SUBMITTING → ACCEPTING`

后续分支：

- `COMPLETED`：任务级验收通过。
- `FEEDBACK`：验收失败或产生问题，反馈给外环。
- `BLOCKED`：依赖、权限或人工审核条件不满足。
- `FAILED`：执行过程发生不可继续的错误。

内环流程（FCVM 认知侧只推导内环状态并感知结果，不直接驱动领域写入）：

1. FCVM 依据现有调度事实读取候选任务。
2. 读取任务详情、依赖、验收标准和问题，推导内环状态（`ready / executing / blocked / feedback` 等）。
3. 等待外部执行者通过现有 UI/MCP/REST 按既有领域规则将任务置为 `in_progress`。
4. 由外部执行者领取并执行任务。
5. 由外部执行者通过现有入口提交执行结果和证据，并调用现有任务级验收服务（`submitAcceptance`）。
6. FCVM 在下一次感知中读取任务状态、验收结果与问题，并反馈给外环。

内环状态只是认知运行状态，不是任务状态。不得将内环状态写入任务的 `status` 字段；FCVM 不直接重写任务状态机，也不代替 `submitAcceptance`。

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
    O->>I: CONTINUE
    I->>C: 读取下一项可执行任务与上下文（只读）
    C-->>I: 返回任务上下文
    I->>X: 交付任务上下文，等待外部执行
    X->>C: 按既有领域规则开始任务（UI/MCP/REST）
    X-->>I: 提交结果与证据（经 Core 领域入口）
    X->>C: submitAcceptance
    C-->>X: 返回验收结果
    I-->>O: 反馈认知内环状态
    O->>C: 重新感知并验证
```

> 注：图中内环 `I` 只负责读取事实、推导认知状态并向外部执行者交付上下文；将任务置为 `in_progress`、提交证据以及调用 `submitAcceptance` 均由外部执行者 `X` 通过现有 Core 领域入口完成，FCVM 不直接写任务状态。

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
- `completed` 必须经过根目标成功条件检查。
- `halted` 只停止认知会话，不取消任务。
- `failed` 表示认知运行无法安全继续。

### 内环

`idle → loading → ready → executing → submitting → accepting`

验收后进入 `completed`、`feedback` 或 `blocked`。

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

### B4：验收是唯一完成门禁

任务完成必须经过现有 `submitAcceptance` 逻辑。不能通过认知判断直接宣布任务完成。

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
- 内环状态由任务事实推导（`ready/executing/feedback/blocked/completed/failed` 等），与任务 `status` 分离；每次重试在周期记录中保留新的 `attempt`，旧尝试不被覆盖。重试采用指数退避，受 `maxRetriesPerTask` 与 `maxCyclesPerSession` 限制，预算耗尽升级为 `escalated`。
- 外环由桌面 main 的 `CognitiveRuntime` 驱动：领域事件短去抖后触发周期，`cognitive.changed`/`logs.changed` 只用于重算下一次定时唤醒时间；定时器只存在于明确的 `wakeAt`，不使用高频轮询。启动时调用 `recover` 重感知运行中会话并处理到期等待；若状态行缺失，先从最新检查点恢复认知状态，再重新感知任务事实。
- `WAIT` 同时保存等待原因、唤醒事件与停滞复核时间；事件可提前唤醒，超过停滞阈值未恢复则升级人工。
- 只通过桌面 IPC 暴露查询与控制（`cognitive.*`），不新增 MCP 工具、REST 控制面或外部执行者回调；外部执行者继续通过现有 UI/MCP/REST 提交验收与证据。
- 认知写入使用 `source: 'fcvm'`。人工复核仍只接受 `ui` 来源；FCVM 不能把 `requireManualReview` 标准或 `fatal/serious` 问题伪装成人工通过。
- 桌面端新增「认知」页面展示会话、进度、内环状态、周期、决策理由、等待原因、信号与检查点，并提供开始/暂停/恢复/推进一轮/重新评估/终止操作。
