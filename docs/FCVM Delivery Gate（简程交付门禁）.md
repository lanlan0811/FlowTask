# FCVM Delivery Gate（简程交付门禁）

## 技术设计与开发实施 RFC

- **项目：** FlowTask
- **所属系统：** FCVM（简程循环认知虚拟机）
- **功能名称：** FCVM Delivery Gate（简程交付门禁）
- **文档类型：** 技术设计与开发实施 RFC
- **状态：** Proposed
- **优先级：** 核心功能
- **设计目标：** 将项目交付验证纳入 FCVM 的强制认知完成条件

---

# 1. 项目背景

## 1.1 背景

FlowTask 通过 FCVM（简程循环认知虚拟机）管理外部 AI 的任务执行过程。

FCVM 采用以下认知循环：

`PERCEIVE → EVALUATE → DECIDE → CONTROL → VERIFY`

FCVM 负责感知任务状态、评估目标进展、作出认知决策并调控外部执行过程，而不是直接承担 Agent 的任务执行职责。

目前 FlowTask 已经具备：

- 任务树与任务状态管理。
- 任务级验收与验收标准。
- 问题级验收与问题闭环。
- 验收证据记录。
- 任务依赖关系。
- Git 仓库与提交信息管理。
- FCVM 认知会话与自动唤醒。
- 认知评估、决策和恢复机制。

但是，当前任务树达到完成条件，并不意味着整个项目已经通过工程质量验证。

例如：

- 所有开发任务已经完成，但项目无法构建。
- Bug 修复任务已经验收，但原始 Bug 仍然存在。
- 代码修改完成，但引入了新的回归问题。
- AI 声称测试通过，却没有实际测试执行证据。
- 测试通过后代码再次发生修改，原测试结果已经不再有效。

因此，需要在 FCVM 中引入独立的交付验证机制。

## 1.2 核心问题

现有任务验收主要回答：

> 这个任务是否完成？

FCVM Delivery Gate 需要回答：

> 这个项目当前的实际交付结果，是否有充分、有效、可追溯的证据证明其满足交付要求？

这两个问题属于不同层次。

任务完成不能直接推导出项目交付完成。

## 1.3 设计目标

建立一套由 FCVM 强制触发、外部 AI 执行验证、FlowTask Core 管理证据并进行最终判定的交付门禁机制。

无论是新项目开发，还是已有项目的 Bug 修复，只要属于启用强制门禁的工作类型，在任务完成后都必须进入交付门禁。

只有所有强制交付条件通过，FCVM 才允许将认知会话标记为最终完成。

---

# 2. 核心设计理念

## 2.1 认知完成与交付完成分离

这是 FCVM Delivery Gate 最核心的设计原则。

传统工作流：

```text
任务完成
   ↓
项目完成
```

FCVM Delivery Gate：

```text
任务完成
   ↓
FCVM 确认工作目标已经达到任务层面的完成条件
   ↓
进入强制交付门禁
   ↓
执行交付验证
   ↓
收集并验证交付证据
   ↓
门禁判定通过
   ↓
FCVM 确认交付目标真正成立
   ↓
FCVM COMPLETE
```

需要区分三个不同概念：

| 概念                   | 含义               |
| -------------------- | ---------------- |
| Task Completed       | 单个任务已经通过任务级验收    |
| Delivery Gate Passed | 整个交付目标已经通过交付门禁   |
| FCVM Completed       | 认知目标及其强制交付条件均已满足 |

三者不能相互替代。

## 2.2 不引入 Agent

FCVM Delivery Gate 不是 Agent，不负责自主规划和执行整个项目。

它是 FCVM 内部的交付控制与验证子系统。

明确职责边界：

- FCVM 负责判断是否进入门禁。
- Delivery Gate 负责管理交付验证流程和判定规则。
- 外部 AI 负责执行测试、代码审查、问题分析和修复。
- DeliveryRunner 负责执行受信任的确定性验证命令。
- FlowTask Core 负责数据持久化、状态迁移、证据校验和权限控制。

FCVM 不需要拥有一个独立的 Agent Loop，也不需要接管外部 AI 的工具调用能力。

## 2.3 证据优先，而不是声明优先

AI 声称测试通过，不等于测试真实通过。

门禁必须根据证据作出判断，而不能只根据 AI 的自然语言报告作出判断。

例如：

```text
AI 声明：单元测试通过
         ↓
是否存在有效测试执行记录？
         ↓
是否有真实退出码？
         ↓
是否对应当前代码快照？
         ↓
是否满足当前门禁策略？
         ↓
才允许将该检查项标记为有效通过
```

对于无法通过确定性方式验证的代码审查、需求符合性等项目，可以接受 AI 的结构化审查报告，但必须明确记录其证据类型和可信等级。

## 2.4 门禁结果必须具有版本有效性

任何 PASS 结果都必须绑定一个明确的交付快照。

当代码、验收条件、任务范围或门禁策略发生影响验证结论的变化时，原有 PASS 结果必须失效或重新评估。

不能允许 AI 在验证通过后继续修改代码，却继续使用旧的通过结果。

## 2.5 失败应该进入修复闭环

门禁失败不是简单终止认知会话。

它应该形成：

```text
验证失败
   ↓
识别失败项
   ↓
定位关联任务
   ↓
生成修复要求
   ↓
外部 AI 执行修复
   ↓
重新执行交付验证
   ↓
重新判定
```

交付门禁不负责直接修改任务状态机，而是通过现有任务和问题管理机制形成修复闭环。

---

# 3. 总体架构

## 3.1 系统架构

FCVM Delivery Gate 位于 FCVM 认知决策体系与外部交付验证执行之间。

```text
                 FlowTask
                    │
                    ▼
          FCVM Cognitive Runtime
                    │
                    ▼
             FCVM Cognitive Loop
                    │
      ┌─────────────┴─────────────┐
      │                           │
  PERCEIVE                     EVALUATE
      │                           │
      └─────────────┬─────────────┘
                    │
                    ▼
                  DECIDE
                    │
          检测到工作目标完成
                    │
                    ▼
          FCVM Delivery Gate
                    │
      ┌─────────────┼──────────────┐
      │             │              │
      ▼             ▼              ▼
    Policy        Snapshot       Gate State
      │             │              │
      └─────────────┼──────────────┘
                    │
                    ▼
             Validation Request
                    │
                    ▼
              外部 AI 执行
                    │
       ┌────────────┴────────────┐
       │                         │
       ▼                         ▼
  AI 审查与分析             DeliveryRunner
       │                         │
       └────────────┬────────────┘
                    │
                    ▼
              Evidence Records
                    │
                    ▼
             Gate Evaluator
                    │
                    ▼
             FCVM VERIFY
                    │
        ┌───────────┼───────────┐
        │           │           │
        ▼           ▼           ▼
      PASSED      FAILED      BLOCKED
        │           │           │
        ▼           ▼           ▼
    COMPLETE     修复闭环     等待人工
```

## 3.2 模块职责

| 模块                     | 主要职责               |
| ---------------------- | ------------------ |
| FCVM Cognitive Runtime | 监听领域事件并驱动认知周期      |
| FCVM Decision          | 决定是否进入交付门禁         |
| DeliveryGateService    | 管理交付门禁生命周期         |
| DeliveryPolicy         | 定义门禁策略和强制检查项       |
| DeliverySnapshot       | 生成交付验证快照           |
| DeliveryRunner         | 执行确定性验证命令          |
| DeliveryEvidence       | 保存验证证据             |
| DeliveryGateEvaluator  | 根据策略和证据作出判定        |
| MCP Interface          | 向外部 AI 提供门禁请求和报告接口 |
| FlowTask Skill         | 指导外部 AI 遵守门禁流程     |

## 3.3 与现有 FCVM 的关系

FCVM 原有认知循环保持不变：

`PERCEIVE → EVALUATE → DECIDE → CONTROL → VERIFY`

Delivery Gate 作为目标完成阶段的强制子系统接入。

不新增一套独立认知循环，不替代现有任务验收系统。

---

# 4. 交付门禁触发机制

## 4.1 触发条件

当 FCVM 评估发现目标任务树满足工作完成条件时，进入交付门禁判断。

默认条件：

1. 根任务存在。
2. 所有必要任务均已完成。
3. 不存在未解决的问题。
4. 任务依赖关系满足要求。
5. 任务级验收满足要求。
6. 不存在尚未完成的强制人工验收。

对于启用强制交付门禁的目标，以上条件满足后不能直接 COMPLETE。

必须先创建或恢复 Delivery Gate 流程。

## 4.2 强制门禁范围

第一版默认支持：

```ts
type DeliveryProfile =
  | 'development'
  | 'bugfix'
  | 'custom'
```

说明：

| Profile     | 适用场景            |
| ----------- | --------------- |
| development | 新功能开发、项目开发、工程改造 |
| bugfix      | 已有项目 Bug 修复     |
| custom      | 用户自定义交付规则       |

对于 `development` 和 `bugfix`，默认强制进入交付门禁。

是否启用门禁由 FlowTask 的项目或根任务策略确定，不能由外部 AI 在执行过程中自行关闭。

对于不适用的任务类型，可以通过明确的项目策略配置为非强制门禁，但不得通过伪造验证结果绕过门禁。

## 4.3 触发覆盖范围

门禁候选检测不能只依赖 MCP 自动创建认知会话的路径。

必须覆盖所有能够影响目标任务完成状态的写入来源，包括：

- MCP。
- 桌面 UI。
- REST/API。
- 内部 Core 服务。
- 应用恢复和重新启动。

推荐以 Core 领域事件为统一入口。

---

# 5. Delivery Gate 状态机

## 5.1 状态定义

```ts
type DeliveryGateStatus =
  | 'pending'
  | 'requested'
  | 'validating'
  | 'passed'
  | 'failed'
  | 'repair_required'
  | 'blocked'
  | 'stale'
```

状态说明：

| 状态              | 说明                   |
| --------------- | -------------------- |
| pending         | 已达到门禁触发条件，等待创建验证请求   |
| requested       | 已生成验证请求，等待外部 AI 开始验证 |
| validating      | 正在执行交付验证             |
| passed          | 所有强制检查通过             |
| failed          | 存在验证失败项              |
| repair_required | 需要执行修复并重新验证          |
| blocked         | 环境、权限或人工审核等因素导致无法继续  |
| stale           | 原有验证结果不再适用于当前交付快照    |

## 5.2 状态流转

```text
PENDING
   │
   ▼
REQUESTED
   │
   ▼
VALIDATING
   │
   ├───────────────┬───────────────┐
   │               │               │
   ▼               ▼               ▼
PASSED           FAILED          BLOCKED
   │               │               │
   ▼               ▼               │
COMPLETE     REPAIR_REQUIRED       │
                   │               │
                   ▼               │
              REVALIDATING         │
                   │               │
                   └───────┬───────┘
                           │
                           ▼
                        PASSED

PASSED 状态发生有效快照变化：
                           │
                           ▼
                         STALE
                           │
                           ▼
                       REQUESTED
```

## 5.3 状态迁移约束

必须由 Core 服务统一控制状态迁移。

外部 AI 不允许直接提交任意状态。

例如：

- 外部 AI 可以提交检查结果。
- 外部 AI 可以提交验证报告。
- 外部 AI 不能直接把门禁设置为 `passed`。
- 外部 AI 不能修改门禁策略。
- 外部 AI 不能跳过强制检查项。
- 外部 AI 不能将人工审核标记为已通过。

`passed` 只能由 DeliveryGateEvaluator 根据完整、有效的证据计算得出。

## 5.4 并发与幂等

同一根任务在同一交付快照和同一策略版本下，不应重复创建多个有效门禁运行实例。

需要支持：

- 幂等创建。
- 重复事件去重。
- 同一时刻只允许一个活动验证运行。
- 旧运行结果不得覆盖新运行结果。
- 重试不得丢失历史失败记录。

---

# 6. 交付验证项目

## 6.1 验证层次

交付门禁由四个主要验证层组成。

### 第一层：任务与需求完整性

由 FlowTask Core 和 FCVM 根据已有领域数据进行确定性检查。

检查项目：

| 检查项                  | 通过条件         |
| -------------------- | ------------ |
| Task Tree            | 所有必要任务已完成    |
| Acceptance Criteria  | 所有强制验收标准通过   |
| Issue Closure        | 不存在未解决问题     |
| Manual Review        | 所有强制人工审核已完成  |
| Evidence Coverage    | 重要验收标准具有有效证据 |
| Requirement Coverage | 交付目标不存在明确遗漏  |

复用现有任务级验收、问题级验收和证据记录机制。

不得重新构建一套与现有验收体系冲突的验收模型。

### 第二层：工程验证

根据项目的 Delivery Profile 和项目配置执行。

候选检查项：

| Check Key        | 检查内容   |
| ---------------- | ------ |
| lint             | 代码规范检查 |
| typecheck        | 类型检查   |
| unit_test        | 单元测试   |
| integration_test | 集成测试   |
| e2e_test         | 端到端测试  |
| build            | 项目构建   |
| package          | 发布包检查  |
| dependency_audit | 依赖风险检查 |

不同项目允许配置不同的必检项目。

没有配置的检查项不能自动判定为通过。

对于必检项，如果缺少可执行配置，应判定为配置缺失或 BLOCKED，而不是跳过后放行。

### 第三层：Bug 修复专项验证

`bugfix` Profile 必须额外检查修复有效性。

检查要求：

1. 明确原始 Bug 的表现和复现条件。
2. 尽可能建立可重复的原始问题复现方式。
3. 建立针对原始问题的回归测试。
4. 修复后回归测试通过。
5. 检查相关功能是否产生新的回归问题。
6. 对无法自动复现的问题明确记录验证限制。

理想验证过程：

```text
修复前：
原始 Bug 可以复现
回归测试失败

修复后：
原始 Bug 不再复现
回归测试通过
相关测试通过
```

如果无法获得修复前的复现证据，必须记录原因和替代验证方式，不能伪造 RED → GREEN 过程。

### 第四层：AI 交付审查

由外部 AI 根据交付目标、代码变更和测试结果执行审查。

检查内容：

- 功能是否符合原始需求。
- 是否存在遗漏实现。
- 是否存在硬编码、假实现或临时绕过。
- 是否破坏原有功能。
- 是否存在明显安全风险。
- 是否存在异常路径未处理。
- 测试覆盖是否与实际修改范围匹配。
- 是否存在测试通过但实际功能不符合要求的情况。

AI 必须提交结构化审查报告，至少包含：

- 审查范围。
- 发现的问题。
- 问题严重程度。
- 关联文件或代码位置。
- 判断依据。
- 建议修复方式。
- 最终审查结论。

AI 审查报告属于审查证据，不应与确定性测试执行证据混为一谈。

---

# 7. Delivery Profile 与策略系统

## 7.1 策略设计

建议通过 DeliveryPolicy 统一管理不同项目类型的门禁规则。

示意结构：

```ts
interface DeliveryPolicy {
  profile: 'development' | 'bugfix' | 'custom'

  version: number

  requiredChecks: string[]

  optionalChecks: string[]

  requireTaskAcceptance: boolean

  requireIssueClosure: boolean

  requireEvidenceCoverage: boolean

  requireManualReview: boolean

  requireCodeReview: boolean

  requireRegressionTest: boolean

  allowUnverifiedChecks: boolean
}
```

注意：该结构为设计示例，实际实现应采用 Zod Schema 并纳入 `@flowtask/contracts`。

## 7.2 策略快照

每次创建 DeliveryGateRun 时，必须保存本次实际使用的策略快照。

门禁执行过程中，不允许外部 AI 修改本次运行的强制检查要求。

策略发生变化时：

- 已完成的历史运行保留原策略。
- 新运行使用新策略。
- 如果新策略影响当前交付目标的有效性，应重新验证。

## 7.3 默认策略

建议初始策略：

**development**

```text
必检：
- acceptance_coverage
- lint（项目配置时）
- typecheck（项目配置时）
- unit_test（项目配置时）
- build（项目配置时）
- code_review

根据项目能力配置：
- integration_test
- e2e_test
- package
- dependency_audit
```

**bugfix**

```text
必检：
- acceptance_coverage
- issue_closure
- regression_test
- code_review

根据项目能力配置：
- unit_test
- integration_test
- build
```

这里的“项目配置时”不意味着允许 AI 自行跳过。项目在启用强制门禁时，必须确定哪些工程检查是必检项；配置缺失时应阻断放行。

---

# 8. 交付快照与证据有效性

## 8.1 Delivery Snapshot

每一次交付验证都必须绑定一个不可歧义的交付快照。

建议记录：

```ts
interface DeliverySnapshot {
  rootTaskId: string

  gitHeadSha: string | null

  workingTreeFingerprint: string

  untrackedFilesFingerprint: string

  taskStructureHash: string

  acceptanceHash: string

  issueStateHash: string

  policyVersion: number

  capturedAt: string
}
```

以上字段为设计建议。

对于没有 Git 仓库的项目，也必须通过文件内容指纹形成可比较的工作区快照。

## 8.2 快照一致性

交付验证通过后，FCVM 应重新获取当前快照。

如果当前快照与验证快照不一致：

```text
旧快照 != 当前快照
        ↓
原有 PASS 不再有效
        ↓
DeliveryGate = STALE
        ↓
重新创建验证请求
```

快照计算应避免把不影响交付结果的临时运行日志等文件误判为代码变更，同时不能遗漏实际参与构建和交付的文件。

## 8.3 证据类型

建议将证据分为：

| 证据类型          | 来源             | 说明         |
| ------------- | -------------- | ---------- |
| deterministic | DeliveryRunner | 真实命令执行结果   |
| ai_review     | 外部 AI          | 代码审查和需求分析  |
| acceptance    | FlowTask Core  | 任务验收结果     |
| regression    | 外部 AI / Runner | Bug 回归验证   |
| manual        | 用户             | 人工确认       |
| environment   | DeliveryRunner | 环境、依赖和执行限制 |

## 8.4 证据有效性

每条证据必须能够关联：

- 对应门禁运行 ID。
- 对应检查项。
- 对应交付快照。
- 证据来源。
- 证据生成时间。
- 执行状态。
- 有效性状态。

旧快照的证据不能自动用于新快照。

---

# 9. 数据模型设计

建议新增独立的交付门禁领域表，不直接把门禁状态混入任务表或验收表。

## 9.1 delivery_gate_runs

记录每一次交付验证运行。

建议字段：

```ts
interface DeliveryGateRun {
  id: string

  rootTaskId: string

  sessionId: string

  status: DeliveryGateStatus

  profile: DeliveryProfile

  snapshotHash: string

  snapshot: unknown

  policyVersion: number

  policySnapshot: unknown

  attempt: number

  createdAt: string

  startedAt: string | null

  completedAt: string | null

  invalidatedAt: string | null

  invalidationReason: string | null
}
```

## 9.2 delivery_gate_checks

记录单次门禁运行中的各项检查。

```ts
interface DeliveryGateCheck {
  id: string

  runId: string

  checkKey: string

  required: boolean

  status:
    | 'pending'
    | 'running'
    | 'passed'
    | 'failed'
    | 'blocked'
    | 'skipped'

  evidenceType: string | null

  exitCode: number | null

  startedAt: string | null

  completedAt: string | null

  summary: string | null

  details: unknown
}
```

`skipped` 只允许用于非强制检查项，并且必须记录跳过原因。

强制检查项不能通过 `skipped` 获得放行。

## 9.3 delivery_gate_evidence

记录门禁证据。

```ts
interface DeliveryGateEvidence {
  id: string

  runId: string

  checkId: string | null

  source: string

  evidenceType: string

  snapshotHash: string

  content: unknown

  contentHash: string

  createdAt: string

  valid: boolean
}
```

证据内容可以采用结构化 JSON 和受控输出摘要。

大体积原始日志不建议直接写入 SQLite，可以保存为受控文件或日志附件，并在数据库记录其内容哈希和存储位置。

## 9.4 历史记录

每次重验都创建新的运行记录。

不能直接覆盖之前的失败结果。

需要能够追踪：

- 第一次为什么失败。
- 外部 AI 修复了什么。
- 第二次验证结果。
- 哪些证据被旧快照淘汰。
- 最终使用哪个快照完成交付。

---

# 10. DeliveryGateService 设计

建议新增目录：

```text
packages/
  contracts/
    src/
      delivery-gate.ts

  core/
    src/
      services/
        delivery-gate/
          index.ts
          policy.ts
          snapshot.ts
          evidence.ts
          evaluator.ts
          transitions.ts
```

## 10.1 职责

DeliveryGateService 负责：

1. 创建门禁运行实例。
2. 获取当前门禁状态。
3. 生成验证请求。
4. 初始化强制检查项。
5. 接收结构化验证结果。
6. 保存验证证据。
7. 进行证据有效性检查。
8. 执行门禁最终判定。
9. 处理失败、阻塞和过期状态。
10. 触发相关领域事件。
11. 提供恢复和历史查询能力。

## 10.2 服务接口建议

```ts
interface DeliveryGateService {
  createRun(input: CreateDeliveryGateInput): DeliveryGateRun

  getRun(runId: string): DeliveryGateRun

  getCurrentRun(rootTaskId: string): DeliveryGateRun | null

  getRequest(runId: string): DeliveryGateRequest

  startValidation(runId: string): DeliveryGateRun

  submitCheckResult(
    input: SubmitDeliveryCheckInput
  ): DeliveryGateCheck

  submitEvidence(
    input: SubmitDeliveryEvidenceInput
  ): DeliveryGateEvidence

  evaluate(runId: string): DeliveryGateEvaluation

  invalidate(
    runId: string,
    reason: string
  ): DeliveryGateRun

  retry(runId: string): DeliveryGateRun

  recover(): void
}
```

以上为职责接口示意，最终 API 应遵循 FlowTask 当前 Core 服务和 Contracts 的命名规范。

## 10.3 事务原则

以下操作必须保证事务一致性：

- 创建门禁运行和检查项。
- 提交检查结果及证据。
- 最终门禁判定。
- 门禁状态迁移。
- 门禁通过与认知会话完成状态的协调。

不能出现门禁已经 PASS，但 FCVM 会话仍然因为部分写入失败而错误完成的情况。

---

# 11. FCVM 认知循环接入

## 11.1 DECIDE 接入

当前认知决策中，目标成功后存在直接返回 `complete` 的路径。

需要将其改为先判断交付门禁。

设计逻辑：

```ts
if (evaluation.success) {
  const gate = getDeliveryGateState(
    perception.rootTaskId
  )

  if (!gate.required) {
    return completeGoal()
  }

  if (gate.status === 'passed') {
    if (gate.matchesCurrentSnapshot) {
      return completeGoal()
    }

    return requestDeliveryRevalidation(gate)
  }

  if (gate.status === 'failed') {
    return repairDeliveryGate(gate)
  }

  if (gate.status === 'blocked') {
    return waitForDeliveryResolution(gate)
  }

  return waitForDeliveryGate(gate)
}
```

这段代码仅表达设计意图。

实际实现必须将门禁评估与决策策略分离，不允许在 `decide.ts` 内直接操作数据库或执行测试命令。

## 11.2 CONTROL 接入

当 FCVM 决定进入门禁时：

1. 创建或恢复 DeliveryGateRun。
2. 生成当前验证请求。
3. 设置认知会话等待交付验证。
4. 向外部 AI 暴露门禁请求。
5. 等待外部 AI 提交验证结果。

FCVM 不应因为已经生成请求，就将门禁标记为通过。

## 11.3 VERIFY 接入

收到外部 AI 验证结果或 DeliveryRunner 执行结果后：

1. 验证结果是否属于当前运行。
2. 检查快照是否一致。
3. 检查强制检查项是否完整。
4. 检查证据是否有效。
5. 检查人工审核是否满足要求。
6. 运行 DeliveryGateEvaluator。
7. 更新门禁状态。
8. 触发认知周期重新评估。

## 11.4 领域事件

建议新增：

```ts
type DeliveryGateEvent =
  | 'delivery_gate.created'
  | 'delivery_gate.requested'
  | 'delivery_gate.started'
  | 'delivery_gate.check_changed'
  | 'delivery_gate.evidence_changed'
  | 'delivery_gate.passed'
  | 'delivery_gate.failed'
  | 'delivery_gate.blocked'
  | 'delivery_gate.stale'
```

将 `delivery_gate.*` 纳入 CognitiveRuntime 相关事件处理。

事件必须具有稳定的运行 ID 和关联根任务 ID，便于过滤、去重和恢复。

## 11.5 COMPLETE 保护

必须在最终完成状态写入路径设置硬性保护。

不能只依靠 DECIDE 中的一次判断。

所有将认知会话置为 `completed` 的路径，都必须检查：

- 当前目标是否要求 Delivery Gate。
- 当前门禁是否为 `passed`。
- PASS 是否绑定当前有效快照。
- 是否存在未完成的强制人工审核。
- 是否存在新的未处理门禁运行。

这是防止其他代码路径绕过门禁的关键措施。

---

# 12. 外部 AI 与 MCP 协议

## 12.1 设计原则

外部 AI 继续使用自身的执行环境、工具和模型能力。

FlowTask 通过 MCP 提供交付验证请求与报告提交能力。

不引入新的 Agent。

## 12.2 MCP 工具

建议新增：

`manage_delivery_gate`

建议支持以下操作：

```ts
type DeliveryGateAction =
  | 'get_request'
  | 'start_validation'
  | 'submit_check_result'
  | 'submit_review'
  | 'get_status'
```

也可以根据现有 MCP 工具设计规范拆分为多个更小的工具。

外部 AI 不得拥有：

- 直接修改门禁最终状态的能力。
- 修改本次运行策略快照的能力。
- 删除门禁历史的能力。
- 将强制检查项改为可选的能力。
- 伪造 DeliveryRunner 执行记录的能力。

## 12.3 验证请求示例

```json
{
  "gateId": "gate-001",
  "rootTaskId": "root-task-id",
  "status": "requested",
  "profile": "development",
  "snapshotHash": "snapshot-hash",
  "requiredChecks": [
    "acceptance_coverage",
    "typecheck",
    "unit_test",
    "build",
    "code_review"
  ]
}
```

真实请求应包含完整的检查项定义、项目执行说明和允许使用的证据类型。

## 12.4 验证报告示例

```json
{
  "gateId": "gate-001",
  "snapshotHash": "snapshot-hash",
  "checks": [
    {
      "checkKey": "typecheck",
      "status": "passed",
      "evidenceType": "deterministic"
    },
    {
      "checkKey": "unit_test",
      "status": "passed",
      "evidenceType": "deterministic"
    },
    {
      "checkKey": "build",
      "status": "failed",
      "evidenceType": "deterministic"
    },
    {
      "checkKey": "code_review",
      "status": "passed",
      "evidenceType": "ai_review",
      "summary": "未发现阻断交付的问题"
    }
  ]
}
```

以上报告只是一组输入。

最终状态仍然由 FlowTask Core 根据实际证据和门禁规则计算。

## 12.5 Skill 工作流

FlowTask Skill 应增加交付门禁行为规范：

```text
当目标任务树全部完成时：

1. 查询 FCVM Delivery Gate 状态。
2. 如果尚未创建门禁，等待 FCVM 生成门禁请求。
3. 获取完整验证清单。
4. 按照要求执行全部强制检查。
5. 提交结构化检查结果和证据。
6. 查询门禁最终判定。
7. 如果失败，按照失败项修复。
8. 修复后等待重新验证。
9. 只有 FCVM Delivery Gate 明确 PASSED，
   才能向用户报告项目最终交付完成。
```

外部 AI 不得将任务级完成状态解释为最终交付完成。

---

# 13. DeliveryRunner 确定性验证执行器

## 13.1 设计目的

为了避免门禁只依赖 AI 自我报告，需要引入一个受控的确定性验证执行器。

DeliveryRunner 不是 Agent。

它只负责执行用户或项目配置允许的验证命令，并记录真实执行结果。

## 13.2 执行配置

示例：

```json
{
  "profile": "development",
  "commands": [
    {
      "key": "typecheck",
      "command": "npm",
      "args": ["run", "typecheck"],
      "required": true
    },
    {
      "key": "unit_test",
      "command": "npm",
      "args": ["test"],
      "required": true
    },
    {
      "key": "build",
      "command": "npm",
      "args": ["run", "build"],
      "required": true
    }
  ]
}
```

项目配置必须经过校验。

外部 AI 不得通过报告接口临时指定任意命令。

## 13.3 安全要求

执行器必须满足：

1. `shell: false`。
2. 只执行用户配置的命令及参数。
3. 工作目录限制在已绑定的项目仓库。
4. 不允许任意访问其他项目目录。
5. 配置超时限制。
6. 限制标准输出和错误输出大小。
7. 支持取消执行。
8. 记录实际退出码。
9. 记录执行环境信息。
10. 记录执行时的代码快照。
11. 对应用重启后的执行中断进行恢复处理。
12. 不允许 AI 直接伪造执行器产生的证据记录。

## 13.4 执行结果

真实执行结果至少包括：

```ts
interface RunnerResult {
  checkKey: string

  commandFingerprint: string

  snapshotHash: string

  startedAt: string

  completedAt: string

  exitCode: number | null

  timedOut: boolean

  cancelled: boolean

  stdoutHash: string | null

  stderrHash: string | null

  outputLocation: string | null
}
```

退出码为 0 并不意味着整个交付一定通过。

它只代表该条命令成功执行。

最终结论由 DeliveryGateEvaluator 结合其他条件决定。

---

# 14. 失败处理与修复闭环

## 14.1 FAIL 处理

存在强制检查项失败时：

```text
DeliveryGate = FAILED
        ↓
FCVM 识别失败检查项
        ↓
生成修复要求
        ↓
定位关联任务
        ↓
外部 AI 执行修复
        ↓
形成修复记录
        ↓
重新进入交付门禁
```

## 14.2 失败归属

建议每个失败检查项尽可能关联：

- 根任务 ID。
- 关联子任务 ID。
- 相关问题 ID。
- 相关文件路径。
- 失败证据 ID。

对于无法直接关联现有任务的失败项，可以创建新的修复任务或问题。

## 14.3 不破坏现有任务状态机

Delivery Gate 不直接接管任务状态机。

原有任务状态仍然表示任务本身的完成情况。

如果门禁失败，需要修复：

- 优先将失败项关联到原有任务。
- 根据现有任务规则恢复待修复任务。
- 必要时创建新的修复任务。
- 修复后重新执行对应验收。
- 最终重新进入交付门禁。

不得为了门禁失败而无差别地将整棵任务树全部重置。

## 14.4 BLOCKED 处理

以下情况可以进入 BLOCKED：

- 测试环境不可用。
- 缺少必要依赖。
- 外部服务不可访问。
- 缺少必要权限。
- 强制人工审核尚未完成。
- 验证无法在当前环境可靠执行。

BLOCKED 不是 PASS。

在强制门禁尚未解决时，FCVM 不得最终完成。

系统应提供明确的阻塞原因和恢复条件。

---

# 15. 交付门禁评估规则

## 15.1 判定原则

建议采用三种最终结果：

| 结果      | 条件                 |
| ------- | ------------------ |
| PASSED  | 所有强制检查项有效通过        |
| FAILED  | 至少一个强制检查项明确失败      |
| BLOCKED | 存在无法继续验证或必须人工介入的条件 |

如果同时存在失败项和阻塞项，系统应保留所有问题，并优先根据明确失败项进入修复流程；不能把阻塞解释成通过。

## 15.2 必检项完整性

假设当前策略定义：

```text
requiredChecks:
- acceptance_coverage
- typecheck
- unit_test
- build
- code_review
```

只有所有五项都满足有效通过条件，才能 PASS。

缺少任何一项都不能默认通过。

## 15.3 最终判定伪代码

```ts
function evaluateDeliveryGate(
  policy: DeliveryPolicy,
  checks: DeliveryGateCheck[],
  evidence: DeliveryGateEvidence[],
  snapshot: DeliverySnapshot
): DeliveryGateEvaluation {

  // 1. 检查快照一致性
  // 2. 检查强制检查项是否齐全
  // 3. 检查证据来源及有效性
  // 4. 检查强制人工审核
  // 5. 检查失败项
  // 6. 检查阻塞项
  // 7. 计算最终结果

  return {
    status: 'passed',
    blockingReasons: [],
    failedChecks: [],
    missingChecks: []
  }
}
```

以上是逻辑示意，正式实现必须覆盖失败、阻塞、证据过期和策略变化等情况。

---

# 16. 运行时恢复与异常处理

Delivery Gate 必须能够应对应用关闭、崩溃和重复事件。

## 16.1 应用启动恢复

CognitiveRuntime 启动时，需要恢复：

- 尚未开始的门禁请求。
- 正在执行的门禁。
- 已经提交但尚未完成判定的证据。
- 需要重新验证的过期门禁。
- 等待人工审核的门禁。

## 16.2 执行中断

如果 DeliveryRunner 在执行过程中应用退出：

- 不能直接标记为 PASS。
- 不能假设命令已经成功。
- 必须记录执行中断。
- 必要时重新执行该检查项。
- 重新执行时必须关联新的执行记录。

## 16.3 重复提交

同一门禁运行收到重复报告时：

- 应根据请求 ID 或幂等键去重。
- 不得重复生成互相冲突的证据。
- 不得让旧报告覆盖更新的检查结果。
- 不得绕过快照一致性检查。

---

# 17. UI 与用户可见性

Delivery Gate 应在 FlowTask 桌面端提供独立的交付门禁展示区域。

建议展示：

## 17.1 项目交付状态

显示：

- 当前 Delivery Profile。
- 当前门禁状态。
- 当前交付快照。
- 验证进度。
- 已通过检查项数量。
- 失败检查项数量。
- 阻塞检查项数量。

## 17.2 检查项列表

每个检查项展示：

- 检查名称。
- 是否强制。
- 当前状态。
- 执行时间。
- 证据来源。
- 失败摘要。
- 关联文件或任务。

## 17.3 历史验证

用户可以查看：

- 历史门禁运行。
- 每次失败的原因。
- 每次修复的结果。
- 快照变化。
- 证据失效记录。
- 最终通过的运行。

## 17.4 人工操作

必要时提供：

- 人工审核。
- 解除环境阻塞。
- 查看执行日志。
- 重新验证。
- 查看失败关联任务。

用户不能通过普通 UI 操作直接将失败门禁改为 PASS。

---

# 18. 安全与权限

交付门禁属于项目最终完成的关键控制点。

必须确保：

1. 外部 AI 不能修改强制门禁策略。
2. 外部 AI 不能伪造确定性执行证据。
3. 外部 AI 不能直接修改门禁最终状态。
4. 外部 AI 不能删除历史门禁记录。
5. 强制人工审核不能由 AI 代替。
6. 不可信的命令参数不能直接交给 Shell。
7. 门禁报告必须验证运行 ID。
8. 门禁报告必须验证快照 ID。
9. 旧运行结果不能覆盖新运行结果。
10. 所有状态变更都应有审计记录。

此外，门禁验证执行器应继承项目仓库的安全边界，不应因为引入自动化测试就获得无限制的本机访问能力。

---

# 19. 与现有 FlowTask 模块的集成点

实现时优先复用现有能力。

| 现有模块                                               | 集成方式            |
| -------------------------------------------------- | --------------- |
| `packages/contracts/src/cognitive.ts`              | 增加必要的门禁认知数据类型   |
| `packages/contracts/src/acceptance.ts`             | 复用现有验收规则        |
| `packages/core/src/services/cognitive/evaluate.ts` | 继续评估工作目标完成条件    |
| `packages/core/src/services/cognitive/decide.ts`   | 增加门禁完成保护决策      |
| `packages/core/src/services/issues.ts`             | 复用问题管理与修复闭环     |
| `packages/core/src/services/shared.ts`             | 复用领域数据和任务快照能力   |
| `packages/core/src/services/git.ts`                | 扩展仓库快照和变更检测能力   |
| `apps/desktop/src/main/cognitive-runtime.ts`       | 接入门禁领域事件和恢复机制   |
| `packages/api`                                     | 暴露门禁 MCP/API 接口 |
| FlowTask Skill                                     | 增加强制门禁工作流       |

实际开发前，应以仓库当前分支的真实文件和类型定义为准，避免根据本文示例直接覆盖现有实现。

---

# 20. 开发实施计划

建议分四个阶段实施。

## Phase 1：核心门禁与 COMPLETE 保护

目标：建立最小可运行的门禁体系。

开发内容：

1. 新增 Delivery Gate Contracts。
2. 新增数据库迁移。
3. 新增 DeliveryGateService。
4. 新增门禁状态机。
5. 新增 DeliveryPolicy。
6. 接入 FCVM DECIDE。
7. 在所有会话完成路径增加门禁硬性保护。
8. 接入 CognitiveRuntime。
9. 实现门禁状态恢复。

验收条件：

- 所有任务完成后，强制门禁项目不能直接 COMPLETE。
- 没有门禁记录时不能 COMPLETE。
- 门禁失败时不能 COMPLETE。
- 门禁通过且快照有效时允许 COMPLETE。
- 应用重启后可以恢复门禁状态。

## Phase 2：外部 AI 验证协议

目标：让外部 AI 可以按照 FCVM 门禁要求执行验证。

开发内容：

1. 新增门禁请求接口。
2. 新增 MCP 工具。
3. 实现结构化检查报告提交。
4. 实现证据持久化。
5. 实现报告校验。
6. 更新 FlowTask Skill。
7. 实现失败项与任务关联。
8. 实现重新验证流程。

验收条件：

- 外部 AI 可以获取门禁请求。
- 外部 AI 可以提交结构化验证报告。
- 缺少强制检查项不能通过。
- AI 不能直接伪造 PASS。
- 验证失败能够进入修复闭环。

## Phase 3：DeliveryRunner 与快照有效性

目标：让门禁具备真实、可复现的工程验证能力。

开发内容：

1. 新增受限命令执行器。
2. 实现命令白名单和参数校验。
3. 实现超时、取消和输出限制。
4. 实现真实退出码记录。
5. 实现 Git HEAD 和工作区快照。
6. 实现证据快照绑定。
7. 实现 PASS 后变更检测。
8. 实现 STALE 自动失效和重新验证。

验收条件：

- 测试命令由受控执行器实际执行。
- 真实退出码可以追溯。
- 执行证据与快照绑定。
- PASS 后修改代码会使门禁失效。
- 旧快照的证据不能用于新快照。

## Phase 4：完整交付审查与 UI

目标：形成完整的交付验证体验。

开发内容：

1. Bugfix 专项验证。
2. AI 代码审查报告。
3. 需求覆盖检查。
4. 门禁历史记录。
5. 桌面端交付门禁 UI。
6. 人工审核流程。
7. 阻塞处理。
8. 交付报告展示。

验收条件：

- 开发项目和 Bug 修复项目均可使用门禁。
- 用户可以查看每项检查的结果。
- AI 审查和确定性执行证据能够区分。
- 失败项能够定位和修复。
- 最终交付报告可以追溯完整验证过程。

---

# 21. 必须覆盖的测试场景

这是本功能的核心测试清单。

## 21.1 完成判定测试

- [ ] 所有任务完成，但没有门禁记录，FCVM 不得 COMPLETE。
- [ ] 所有任务完成，门禁尚未请求，FCVM 不得 COMPLETE。
- [ ] 所有任务完成，门禁正在验证，FCVM 不得 COMPLETE。
- [ ] 所有任务完成，门禁 FAILED，FCVM 不得 COMPLETE。
- [ ] 所有任务完成，门禁 BLOCKED，FCVM 不得 COMPLETE。
- [ ] 所有任务完成，门禁 PASSED 且快照一致，FCVM 可以 COMPLETE。

## 21.2 验证完整性测试

- [ ] 缺少强制检查项不能通过。
- [ ] 强制检查项被标记为 skipped 不能通过。
- [ ] 强制检查项失败不能通过。
- [ ] 缺少有效证据不能通过。
- [ ] 过期证据不能通过。
- [ ] 人工审核未通过不能通过。
- [ ] AI 自己提交 PASS 状态不能直接通过。

## 21.3 快照测试

- [ ] Git HEAD 变化后原 PASS 失效。
- [ ] 已跟踪文件修改后原 PASS 失效。
- [ ] 未跟踪文件变化后原 PASS 失效。
- [ ] 验收标准变化后重新评估。
- [ ] 门禁策略变化后按策略版本重新评估。
- [ ] 新运行的结果不能被旧运行覆盖。

## 21.4 修复闭环测试

- [ ] 门禁失败后可以关联原任务。
- [ ] 无法关联原任务时可以生成修复任务。
- [ ] 修复后可以重新验证。
- [ ] 历史失败记录得到保留。
- [ ] 新验证通过后允许完成。

## 21.5 恢复与并发测试

- [ ] 创建门禁时重复事件不会产生重复有效运行。
- [ ] 验证过程中应用退出，不会错误通过。
- [ ] 应用恢复后可以继续处理门禁。
- [ ] 重复提交报告具有幂等性。
- [ ] 并发提交不能造成状态回退。
- [ ] UI、MCP、API 不同写入来源均能触发门禁。

---

# 22. 非目标与明确不做的事情

FCVM Delivery Gate 第一阶段不做以下事情：

1. 不把 FCVM 升级为 Agent。
2. 不新增独立的 Agent Loop。
3. 不接管外部 AI 的任务执行能力。
4. 不重新设计现有任务树。
5. 不替换任务级验收系统。
6. 不替换问题级验收系统。
7. 不要求所有项目执行完全相同的测试命令。
8. 不允许 AI 自行决定是否跳过强制门禁。
9. 不以自然语言声明代替真实验证证据。
10. 不把所有任务状态和交付状态合并为一个状态。

Delivery Gate 只负责项目交付验证、证据管理和最终完成判定。

---

# 23. 最终设计原则

FCVM Delivery Gate 的设计必须始终遵守以下原则：

### 原则一：任务完成不等于交付完成

任务树全部完成只是进入交付门禁的条件，不是最终完成的充分条件。

### 原则二：AI 声明不等于验证证据

交付门禁必须依据结构化、可追溯、可校验的证据作出判定。

### 原则三：强制门禁不能被绕过

只要项目启用了强制门禁，FCVM 就不能在门禁通过前标记最终完成。

### 原则四：验证结果必须绑定版本

任何 PASS 都必须对应明确的代码、任务和策略快照。

### 原则五：失败必须形成闭环

验证失败后应定位、修复、重新验证，而不是直接结束流程。

### 原则六：职责边界必须清晰

FCVM 负责认知和调控，外部 AI 负责执行验证，Core 负责证据和状态判定，DeliveryRunner 负责确定性命令执行。

### 原则七：不改变 FCVM 的本质

FCVM Delivery Gate 是简程循环认知虚拟机的交付控制子系统，不是 Agent，不是新的任务执行框架，也不是另一个独立的自动化智能体。

---

# 24. 最终目标

FCVM Delivery Gate（简程交付门禁）的最终目标，是让 FlowTask 从任务完成管理进一步具备可信交付判定能力。

最终工作流程：

```text
外部 AI 执行任务
       ↓
FlowTask 管理任务与验收
       ↓
FCVM 持续感知和评估
       ↓
任务树达到工作完成条件
       ↓
FCVM 自动触发 Delivery Gate
       ↓
外部 AI 执行严格交付验证
       ↓
DeliveryRunner 提供确定性验证证据
       ↓
FlowTask 校验所有交付证据
       ↓
DeliveryGateEvaluator 作出最终判定
       ↓
     ┌─┴─────────────┐
     │               │
   FAILED          PASSED
     │               │
     ▼               ▼
   修复闭环       FCVM COMPLETE
     │
     └──重新进入门禁
```

**FCVM Delivery Gate 的核心价值：**

让 FCVM 不再仅仅根据任务状态判断目标是否完成，而是通过一套强制、可验证、可追溯、可恢复的交付协议，判断实际交付结果是否真正满足目标。

最终原则：

**没有通过交付门禁，就没有真正完成交付。**
