# MCP 工具参考

MCP 服务固定提供 8 个粗粒度工具，不提供删除任务、回滚、模板、头脑风暴采纳/拒绝/定稿/生成任务、交付策略的检查/命令/强制模式修改、人工审核裁决或强制通过等需要人判断/仅界面完成的操作。v2.6.4 起外部 AI 可通过两个窄动作绑定用户明确提供的项目工作区与已有 Git 仓库，绑定不授予改策略或绕过门禁的能力。所有规则在服务端强制，工具描述只写关键语义。

**调用节奏（强制）**：FlowTask MCP 工具必须严格串行，一轮只发起一个调用，收到结果后再发下一个；禁止并行、批量或循环轰炸。同一轮不要混发查询、写入、验收与证据；大结果先缩小范围或分页。服务端按 HTTP 会话或 stdio 桥实例提供单飞保护：已有调用在途时，新调用立即失败且不进入处理函数，返回 `CONCURRENT_CALL_REJECTED` 与中文建议；成功、异常、超时都在 `finally` 释放。遇到并发拒绝、超时或暂时失败时不要立即重试，先等待前一个调用结束并按需只读确认；禁止重复创建任务或风暴。

## 推荐工作流

```text
get_next_task → query_tasks → manage_tasks(in_progress/report_progress) → submit_acceptance → manage_issues
  → 读取回执 deliveryGate → manage_delivery_gate(get_request / submit_review / submit_check_result / get_status)
```

1. 用 `get_next_task` 领取下一个可执行任务（不改变状态）；
2. 用 `query_tasks(mode=detail)` 读取验收标准、依赖、问题、证据、Git 与验收历史；
3. 用 `manage_tasks(action=update, status=in_progress)` 开始执行，并立即用 `manage_tasks(action=report_progress)` 上报起步进度；
4. 执行中每完成一个可验证步骤就调用 `report_progress` 上报 `percent`（0–99）与 `note`，长耗时命令前后和遇到阻塞时也要上报，禁止结束时补报；
5. 完成后用 `submit_acceptance` 提交；
6. 未通过时用 `manage_issues` 读取/验收问题；
7. 可选：用 `record_evidence` 记录执行证据。仅当用户已明确说出种子想法时，才可用 `manage_brainstorms(action=create, title=..., seedIdea=...)` 新建一条风暴与已接受的用户种子根节点；标题可概括，种子内容必须来自用户，不得凭空编造。超时重试前先用 `list` 查询是否已创建；之后仍只能用 `manage_brainstorms(propose_nodes)` 提议。
8. 交付门禁默认自动强制：任务树达到完成条件后 Core 自动安装默认策略、创建并开始验证，无需用户启用或 AI 首次调用 start。最后一次验收等业务写操作会附带 `deliveryGate`，据其 status/runId 调用 `get_request` 读取当前清单并提交 AI/回归报告，再读取 `get_status`。只有当前 `status=passed` 且 `completionAllowed=true` 才能报告最终交付完成；workspace_unbound 时若用户已给出明确绝对路径，可用 `manage_delivery_gate(action=bind_workspace)`，不得猜路径；任务仓库可用 `manage_tasks(action=bind_git_repo)` 绑定。failed/blocked/repair_required 按修复关联继续处理。通过或用户手动取消后当前完成周期有终态锁：文件变化、普通字段变化与重复事件不会后台重开；旧 PASS 失效后只提示 `revalidationRequired`，由桌面用户主动“重新验证”，真实新完成周期或显式工作区变更才可自动再开。

## 1. get_next_task

输入：

```json
{ "rootTaskId": "可选 UUID" }
```

返回下一个可执行任务及从根/指定入口到该任务的路径，或 `null`。不修改任务状态。

若该任务的祖先任务上存在最近更新的活跃 FCVM 会话（`running / waiting / escalated`），非空结果会附加可选的只读 `cognitiveGuidance`：`sessionId / sessionStatus / decision / reasonCode / reason / taskId / waitReason / waitReasonText / wakeAt / requiresHuman`，反映该会话最后一次认知决策与等待原因。该字段只是建议，**不是任务状态或控制命令**；读取 guidance 不写库、不推进认知周期。无活跃会话或会话已终止时不出现该字段，任务原字段保持不变。

## 2. query_tasks

按 `mode` 区分：

- `detail`：`{ mode, taskId }`，返回任务、父/子、验收标准、依赖、被依赖、问题、证据、Git 仓库/提交、验收提交历史。
- `tree`：`{ mode, rootTaskId?, maxDepth? }`，`maxDepth` 默认 20、上限 50。
- `list`：`{ mode, status?, priority?, parentId?, rootOnly?, search?, tag?, dueBefore?, cursor?, limit? }`。

树与列表受结果大小上限约束；超过上限会返回 `RESULT_TOO_LARGE`，需降低深度或分页。

## 3. manage_tasks

`action` 可辨识联合：

| action | 关键参数 | 说明 |
| --- | --- | --- |
| `create` | title、parentId?、description?、priority?、dueAt?、blockDeep?、tags?、acceptanceCriteria? | 新建待办任务 |
| `update` | taskId + 任意字段/status | 状态机、验收与问题约束在服务端强制 |
| `move` | taskId、parentId(null 表示根)、position? | 不得移入自身子树 |
| `set_dependencies` | taskId、dependsOnTaskIds | 完整替换，拒绝自依赖/成环/不存在 |
| `update_criteria` | taskId、operations | 批量 add/update/delete；重置已通过标准规则同界面 |
| `report_progress` | taskId、percent、note | 执行中实时上报；仅 `in_progress` 任务可调用 |
| `bind_git_repo` | taskId、path | 绑定用户明确提供的已有 Git 仓库绝对路径；解析真实仓库根，幂等，不写工作树，不改门禁豁免 |

不提供删除任务。

`bind_git_repo` 沿用“任务自身绑定优先、否则继承最近祖先”的现有规则；同一路径重复绑定无副作用。绑定实际改变自动发现的门禁唯一工作区时会解除当前终态锁并交由后台协调一次完整验证；显式门禁工作区不被覆盖，子树出现多个不同仓库时门禁仍保持未绑定阻断。

`report_progress` 的 `percent` 为 0–99 的整数、`note` 为 1–500 字；100 只在任务完成时由系统写入。上报会写审计并立即触发界面刷新，但不改变任务状态、不参与调度，也不能替代验收。待办、已完成或已取消任务调用会返回 `STATE_CONFLICT`。

## 4. submit_acceptance

输入：

```json
{
  "taskId": "UUID",
  "passed": true,
  "mode": "ai_self | user_spot | user_manual",
  "notes": "可选",
  "criteriaResults": [
    { "criterionId": "UUID", "result": "passed | rejected | pending", "evidence": "可选" }
  ],
  "issues": [
    { "title": "草稿标题", "description": "可选", "severity": "normal", "criterionId": "可选，只能是本次失败标准", "criteria": ["问题标准"] }
  ]
}
```

结果必须覆盖每条标准。通过要求全部标准 passed 且无未解决问题；失败会为未覆盖的 rejected 标准自动建问题并在结果中返回。

需人工复核的标准只能由界面标记通过；外部来源使用 `user_manual/user_spot` 或把人工标准标记通过会被拒绝。

## 5. manage_issues

`action`：

- `list`：taskId?、status?、severity?、cursor?、limit?
- `get`：issueId
- `create`：taskId、title、description?、severity?、acceptanceMode?、criteria?
- `verify`：issueId、passed、mode、notes?、results（问题标准结果 passed/failed/pending）

`fatal/serious` 禁止 `ai_self`，默认 `user_manual`。问题验收通过需全部标准 passed；失败会置 `in_progress`。不提供编辑/删除。

## 6. record_evidence

按 `kind` 区分：

- `note`：taskId、title、content、issueId?、criterionId?
- `link`：同上，content 必须是 http/https URL
- `git_commit`：taskId、sha（十六进制），要求任务或其祖先已绑定 Git 仓库

附件只能由界面选择文件上传，MCP 不提供文件上传。

## 7. manage_brainstorms

`action`：

- `list`：status?、cursor?、limit?
- `get`：brainstormId
- `create`：title、seedIdea。仅当用户已明确给出种子想法时调用；标题可概括，种子内容必须来自用户。创建 `active / idea` 风暴与“已接受的用户种子”根节点，审计记录真实外部来源与客户端身份并刷新界面；不提供修改状态、采纳其他节点或生成任务的能力。若调用超时，重试前先 `list` 查询避免重复创建。
- `propose_nodes`：brainstormId、roundId?、nodes（type/content/parentId?/tempId?/positionX?/positionY?）

提议节点固定为 `proposed + source=external`，可引用同批 `tempId` 作为父节点；未传 `roundId` 时若存在开放轮次则归入该轮，否则归未分轮，显式传入已关闭/其他风暴轮次会被拒绝。每次调用生成唯一 `proposalBatchId`，返回节点带 `roundId/proposalBatchId`。`get` 还返回 `rounds`、`drift`、`readiness`、`generations`、`links` 等只读信息。除用户已说出种子时的 `create` 外，外部 AI 始终只能提议：不能采纳、拒绝、定稿、投票、合并、移动、删除、撤销或生成任务。界面“轮次”页提供可复制的主持提示词（diverge/clarify/risk/structure/five_whys/first_principles/user_journey/devil_advocate/custom）。

## 8. manage_delivery_gate

仅在第 8 个工具中为外部 AI 提供**提交候选证据和读取验证状态**的能力；不提供任何策略修改、人工审核、跳过检查、强制通过或直接设置最终状态的 action。参数和返回均通过严格 Zod schema。

`action` 可辨识联合：

| action | 关键参数 | 说明 |
| --- | --- | --- |
| `bind_workspace` | `rootTaskId`、`workspaceRoot` | 外部 AI 用用户明确提供的绝对目录绑定根任务工作区。只更新工作区与来源，保留全部检查项、命令、强制模式和策略归属；路径存在且为目录，不变更则幂等；有效工作区改变会失效旧快照并允许后台协调一次新验证。 |
| `get_request` | `rootTaskId` 或 `runId`（严格二选一） | 读取当前最新验证请求：runId/rootTaskId/sessionId/attempt/profile/status/snapshotHash/policyVersion/workspaceRoot、必检/选检项的 kind、允许 evidenceTypes、runnerConfigured、冻结 command、requirementChecklist、instructions。没有请求时返回 `{ request: null, available: false }`；旧 run 不作当前请求。 |
| `start_validation` | `runId` | 正常首次验证已由系统自动开始；该 action 仅作恢复/重试路径的幂等入口。deterministic 项由 DeliveryRunner 执行策略中冻结的命令；AI 不能传命令/路径/参数。 |
| `submit_check_result` | `runId`、`snapshotHash`、`checkKey`、`reportedStatus`、`evidenceType`、`report`、`relatedTaskIds?`、`filePaths?`、`idempotencyKey` | 只能提交 `ai_review`（结构化审查）或 `regression`（bugfix 报告）候选证据；`reportedStatus` 只是报告，最终状态由 evaluator 派生。 |
| `submit_review` | `runId`、`snapshotHash`、`review`、`summary?`、`relatedTaskIds?`、`filePaths?`、`idempotencyKey` | 提交 `code_review` / `requirement_coverage` 的 AI 结构化审查报告。 |
| `get_status` | `rootTaskId` 或 `runId`（严格二选一） | 只读 overview，含当前判定、门禁摘要、completionAllowed、检查/证据/修复等；按 runId 时仅接受该根最新 run，旧 run 返回 `DELIVERY_GATE_STALE`，不会用旧 run 拼当前 completionAllowed。 |

`review` 字段：`{scope, filesReviewed?, findings[{title, severity(blocker/major/minor/info), location, rationale, suggestedFix}], requirements[{requirement, status(covered/missing/not_applicable), evidence?, note?}], conclusion(pass|fail|blocked), summary?}`。`conclusion=fail`、major/blocker finding、`missing` 需求或证据结构不完整会被 evaluator 判不能通过。提交 `requirement_coverage` 时，requirements 必须逐条覆盖请求 `requirementChecklist` 中根任务实际验收要求（无验收标准时为根标题）：每条需要 `status=covered` 并在 requirement/evidence/note 引用原文，缺失会以 `requirement_coverage_incomplete` 失败；只是填无关项或 not_applicable 不能通过。

`regression` 报告字段：`{bugSummary, reproductionSteps[], expectedBehavior, actualBehavior, preFixEvidence, regressionScopes[], limitations?, conclusion}`；`preFixEvidence` 必须诚实：`{available:true, evidenceRefs[], summary}` 或 `{available:false, reason, alternativeVerification}`，不得伪造修复前 RED→GREEN。bugfix 还必须有真实回归 Runner 退出码 0。

权限/边界：

- 证据必须绑定当前 run、snapshotHash、checkKey、证据类型并带 content hash；`idempotencyKey` 同内容重复提交返回原证据，同 key 不同内容报 `DELIVERY_GATE_IDEMPOTENCY_CONFLICT`。旧 run/旧快照报 `DELIVERY_GATE_STALE`。`runId` 与 `rootTaskId` 必须且只能提供一个，否则返回 `VALIDATION_FAILED`。
- 对 core/runner/manual 项提交、传 `deterministic`/`manual`/`environment`、伪造 passed 最终状态或任何策略/人工/强制通过操作都会被 schema 拒绝或返回 `DELIVERY_GATE_FORBIDDEN`。
- `bind_workspace` 只接受已认证 MCP 来源，不接受 REST/普通写操作；它不能改工作类型、强制/提示模式、必检/选检项、命令、快照包含/排除项或人工审核。同步只校验路径、落库与审计，完整快照扫描由后台协调，不在 MCP 请求内执行。
- 当前有效 PASS 之前或之后的历史永远可审计；通过后快照/策略变化会把旧运行标为 `stale`、旧证据失效并令 `completionAllowed=false`，但终态锁阻止后台自动再开。`revalidationRequired=true` 时由桌面主动“重新验证”，AI 不得自行恢复、伪造证据或报告旧 PASS 有效。
- 请求只返回当前最新 run；不提供任意文件读取、命令执行或日志读取的 MCP 入口。Runner 执行日志只在桌面 UI 按 executionId 查看。
- `start_validation`、`submit_check_result`、`submit_review` 的写入来源由传输层记为 `mcp`/`rest`，不接受客户端指定；该工具不会自动豁免人工边界，也不会把“任务完成”变成“交付通过”。

完整语义与状态机见 [交付门禁](delivery-gate.md)。外部 AI 推荐顺序：业务回执 `deliveryGate → get_request → submit_review / submit_check_result → get_status`；正常流程不要等待或代替用户点击开始。failed/repair_required 时按修复任务或问题继续修复，等待新 attempt 后重验。

## FCVM 自动触发（内部行为，不新增工具）

AI 正常使用 8 个工具即可；交付门禁默认自动强制，由 Core 自动安装策略、创建并开始验证，不能用 `manage_delivery_gate` 开启、修改或豁免门禁。MCP 全局开关「AI 通过 MCP 操作任务时自动触发 FCVM」（`preferences.fcvmAutoTriggerOnMcp`，默认开启）与根级自动化模式共同决定是否自动编排，**不控制系统级交付门禁**：

- 触发：仅 `source=mcp` 的任务事实在 Core 事务内写 outbox，不再按工具名单在 API 同步触发。覆盖 `manage_tasks` 创建/更新/进度/移动/依赖/标准、`submit_acceptance`、`record_evidence`、能定位任务的 `manage_issues` create/verify 等；同一事务多事件合并，提交后同步只注册 `created` 会话（或复用/跳过），首轮认知周期由桌面工作器异步启动与重试。只读、`manage_brainstorms`、失败/参数校验失败/回滚与普通 UI/REST 写入不产生 outbox。Delivery Gate watcher 独立覆盖所有来源，开关关闭仍自动强制；
- 根任务取受影响任务操作后的最顶层祖先；新会话（手动/自动）只以当前顶层根为锚点；跨树 move/改父级归档旧锚点会话 `superseded`，同根重排不影响；删除根/子树归档并取消排队任务；
- 授权/控制：根 `mode=auto|manual`、会话 `controller=auto|user` 与 `origin(manual|mcp-auto)` 分离。`manual` 树不自动创建/补启动/复用并暂停自动事件/定时推进；人工接管自动会话后自动触发跳过，交还自动需根 auto。`paused` 等待恢复、`escalated` 等待人工、`halted` 需显式 rearm、`failed` 在预算/退避内替代、`completed` 本周期不新开；目标重新打开推进 `goalEpoch` 并允许新周期。每个周期最多 3 个自动会话，启动重试 5 次指数退避，待处理队列上限 1000；
- 同一祖先/后代作用域未结束会话（含手动/paused/escalated）至多一个；自动冲突跳过，手动新建 `STATE_CONFLICT`；历史重叠只读不自动执行；
- 自动注册/执行故障只写作业、审计与日志，不回滚任务写入，不改变已成功的 MCP 返回；认知写入/审计来源为 `fcvm`；
- 认知页显示来源（手动 / MCP 自动触发）、控制者、根模式与自动触发诊断（原因、结果、原因码、重试时间），可按来源/作业状态筛选；`get_next_task` 的只读 `cognitiveGuidance` 增加控制者/根模式/目标周期，`requiresHuman` 或人工控制时 AI 不绕过；新会话只选顶层根。

完整规则见 [FCVM 架构设计](fcvm-architecture.md) 第 12 节。

## 传输与鉴权

### Streamable HTTP

- 端点：`POST /mcp`（以及会话用的 `GET /mcp`、`DELETE /mcp`）
- 地址：`http://127.0.0.1:<实际端口>/mcp`
- 请求头：`Authorization: Bearer <token>` 或 `x-flowtask-token: <token>`
- 可附加 `x-flowtask-client: <客户端标识>` 用于调用日志
- `GET /health` 不需要 token
- 同一 MCP 会话已有调用在途时，并行/批量发起的新调用立即返回 `CONCURRENT_CALL_REJECTED`，不排队、不执行；按依赖逐次调用。

### stdio

MCP 配置页生成的配置以 Electron 可执行文件启动单文件桥：

```json
{
  "mcpServers": {
    "flowtask": {
      "command": "C:\\Users\\<user>\\AppData\\Local\\Programs\\简程 FlowTask\\简程 FlowTask.exe",
      "args": ["C:\\...\\resources\\mcp-stdio\\index.cjs"],
      "env": {
        "ELECTRON_RUN_AS_NODE": "1",
        "FLOWTASK_DATA_DIR": "C:\\Users\\<user>\\AppData\\Roaming\\flowtask-desktop",
        "FLOWTASK_CLIENT": "flowtask-mcp-stdio"
      }
    }
  }
}
```

stdio 配置不含令牌。桥进程每次调用读取 `config.json` 的令牌与 `server.json` 的实际端口，通过本地 REST 转发到主进程。主程序必须正在运行。

stdio 桥为每个桥进程生成稳定实例标识，API 服务据此识别同一桥的在途调用；并行/批量调用同样立即返回 `CONCURRENT_CALL_REJECTED`，不排队、不执行。调用结束或异常时释放单飞状态。

Windows 上，安装、更新或卸载 FlowTask 时，NSIS 安装器会在 `%LOCALAPPDATA%\flowtask-installer-stop.pid` 写入自身 PID。stdio 桥从启动起每 250ms 检查该标记，发现存活的安装器 PID 就退出以释放被其占用的 `简程 FlowTask.exe`，让安装器能替换可执行文件；安装成功后标记被删除。标记缺失、内容非法或 PID 已退出的陈旧标记不会阻止桥启动。2.3.1 的旧桥不认识此标记，首次升级到 2.3.2 前需先结束旧桥或退出持有它的 MCP 客户端；2.3.2 起更新会中断 stdio MCP 连接，安装后由客户端重新连接。

## 错误与日志

- 工具错误以 `isError: true` 的 CallToolResult 返回，内容是 JSON 错误包 `{ error: { code, message, details? } }`；
- 未知工具、参数校验失败、领域错误都走同一格式；
- 并发拒绝返回 `CONCURRENT_CALL_REJECTED` 并写入集成日志；不要立即重试或并行补发，先等待并只读确认。
- 每次调用都写入 `integration_logs`，包含客户端、耗时、成功与否、错误码和参数摘要；
- 结果超过 512KB 时返回 `RESULT_TOO_LARGE`，需收窄查询条件。
