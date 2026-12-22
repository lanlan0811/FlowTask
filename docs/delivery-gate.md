# FCVM Delivery Gate（简程交付门禁）

**版本：** v2.4.2

**状态：** Implemented

**技术依据：** [FCVM Delivery Gate RFC](<FCVM Delivery Gate（简程交付门禁）.md>)

交付门禁把“任务树完成”与“当前交付物真的可以交付”分开。任务验收、问题闭环和进度仍然由原有领域服务负责；FCVM 是否允许进入 `completed`，现在还要看绑定根任务的交付策略、当前快照、有效证据和验证结果。未配置策略的根任务保持旧行为。

门禁是本地信任边界内的确定性工程约束，不是恶意代码隔离沙箱，也不证明软件在业务上绝对正确。Runner 以当前操作系统用户的权限执行用户明确配置的验证命令；AI 不能创建、修改或豁免这些命令。

## 1. 核心对象

| 对象 | 说明 |
| --- | --- |
| DeliveryPolicy | 每个根任务最多一份策略。含 profile、版本、必检/选检、工作区、快照路径和受控命令。只有桌面 UI 能保存或移除。 |
| DeliveryRun | 一次 attempt，冻结本次 policy 快照与 DeliverySnapshot。每个根任务最多一个开放 run（pending/requested/validating/repair_required/blocked）。历史 attempt 保留。 |
| DeliveryCheck | run 内按 `checkKey` 唯一的一项检查；记录 kind、required、status、summary、details、时间与 revision。 |
| DeliveryEvidence | 证据与 run、可选 check、snapshot、content hash 和内容绑定。来源包括确定性命令、AI 报告、Core 验收事实、回归报告、UI 人工审核和环境信息。 |
| DeliveryRunnerExecution | 真实受控命令执行的命令指纹、状态、退出码、取消/超时标志、输出字节/完整散列、受控日志位置与环境标识。 |
| DeliveryRepair | 对失败必检项幂等关联原任务或新建修复任务，并保留问题 id、文件范围、说明与创建标记。 |

## 2. 策略与启用边界

`DeliveryPolicy.profile`：

| profile | 保存后的强制行为 | 基础必检项 |
| --- | --- | --- |
| `development` | 强制启用，客户端不能关闭 | `task_tree / acceptance_coverage / issue_closure / evidence_coverage / requirement_coverage / code_review` |
| `bugfix` | 强制启用；额外必须有 `regression_test` | development 基础项 + `regression_test` |
| `custom` | 显式 `enforced` 可强制或仅提示；只有桌面 UI 可配置 | 由用户勾选，至少一项 |

约束：

- 一个根任务没有配置时，FCVM 完成判定保持旧行为。保存策略是 UI 独占操作，外部 MCP/REST 不存在策略写入或删除入口。
- 策略绑定后根身份不可被外部写入绕过：已保存策略的根任务不能被 `move` 成其他任务的子树；认知会话以子任务为目标边界时，门禁与完成保护会向上解析实际顶层根任务的策略。
- `allowUnverifiedChecks` 只能是 `false`。强制策略的必检项不能被跳过，也不能用“待验证/运行中”当作通过。
- development/bugfix 的基础项由服务归一化强制存在；bugfix 的回归命令、报告、快照绑定都必需。
- 必检 Runner/回归项选中但未配置可执行命令时，策略仍可保存，以便先看到缺口；run 会明确进入 `blocked / configuration_missing`，不是 skipped。
- 每次保存重建派生 flags（`requireTaskAcceptance`、`requireIssueClosure`、`requireEvidenceCoverage`、`requireManualReview`、`requireCodeReview`、`requireRegressionTest`），它们必须与必检集合一致；版本递增，内容与命令进入规范化 fingerprint。
- 保存输入拒绝重复必检、重复选检以及同一项同时必检和选检，不再静默去重。
- `workspaceRoot` 必须是现存绝对目录，并在保存时规范化 realpath。include/exclude 路径是工作区相对路径，不能越界。
- 每条命令含 `checkKey / executable / args / cwd / timeoutMs / maxOutputBytes`。可执行文件必须是现存绝对文件，Windows 仅接受 `.exe` 或 `.com`（不会通过 cmd/bat/ps1 间接执行）；cwd 解析后必须在工作区内。默认超时 300000ms（范围 1000–3600000），默认输出上限 2MiB（范围 4096–8MiB），每策略最多 32 条命令，参数最多 128 个且每个最多 4096 字符。

## 3. 检查项目录

| checkKey | 标题 | kind | 可接受证据 | 通过含义 |
| --- | --- | --- | --- | --- |
| `task_tree` | 任务树完整 | core | acceptance | 根子树全部 completed，且没有未满足的阻塞依赖/未完子任务 |
| `acceptance_coverage` | 验收覆盖 | core | acceptance | 所有适用验收标准都有最新有效通过结果，人工标准仍遵守原有人工边界 |
| `issue_closure` | 问题闭环 | core | acceptance | 任务域内没有 open/in_progress 问题 |
| `evidence_coverage` | 证据覆盖 | core | acceptance | 每条验收标准有绑定 criterion 的证据；无标准的任务至少有任务证据 |
| `requirement_coverage` | 需求覆盖审查 | ai_review | ai_review | 结论 pass、无 missing，且逐条引用并 covered 根任务实际验收要求（无验收标准时引用根标题）；无关条目或 not_applicable 不算覆盖 |
| `code_review` | AI 交付审查 | ai_review | ai_review | 结构化审查报告结论为 pass，且没有 blocker/major finding |
| `regression_test` | Bug 回归验证 | regression | deterministic + regression | 真实回归命令退出码为 0，且 bugfix 报告完整 |
| `lint` | 代码规范检查 | runner | deterministic | 策略冻结命令真实退出码为 0 |
| `typecheck` | 类型检查 | runner | deterministic | 同上 |
| `unit_test` | 单元测试 | runner | deterministic | 同上 |
| `integration_test` | 集成测试 | runner | deterministic | 同上 |
| `e2e_test` | 端到端测试 | runner | deterministic | 同上 |
| `build` | 项目构建 | runner | deterministic | 同上 |
| `package` | 发布包检查 | runner | deterministic | 同上 |
| `dependency_audit` | 依赖风险检查 | runner | deterministic | 同上 |
| `manual_review` | 人工审核 | manual | manual | 未审时为 blocked；只能由桌面 UI 记录通过或拒绝与说明 |

### AI 审查报告

`submit_review` 提交 `{scope, filesReviewed?, findings[], requirements[], conclusion, summary?}`。每条 finding 必须有标题、严重度（blocker/major/minor/info）、位置、理由和修复建议；requirements 至少一项，状态为 covered/missing/not_applicable。

- `code_review`：结论 fail、存在 major/blocker finding 或报告不完整都不能 pass。
- `requirement_coverage`：结论 fail、存在 missing 需求或报告不完整都不能 pass。验证请求携带 `requirementChecklist`（根任务验收要求，缺失标准时为根标题）；服务把报告条目与该清单确定性比对，要求每条实际要求都有 `status=covered` 且 requirement/evidence/note 明确引用原文，缺项会以 `requirement_coverage_incomplete` 失败。仅提交无关项或 `not_applicable` 不再能通过。
- AI 自报的 `reportedStatus` 只是候选证据，最终 check/run 状态由 evaluator 派生，不能直接写库为最终 PASS。

### Bugfix 报告

`submit_check_result(evidenceType=regression)` 提交 `{bugSummary, reproductionSteps, expectedBehavior, actualBehavior, preFixEvidence, regressionScopes, limitations, conclusion}`。`preFixEvidence` 要么引用可核验的修复前证据，要么 `available:false` 并给出原因与替代验证方式；不要求伪造无法取得的 RED→GREEN 证据。`conclusion` 必须 pass，同时仍需真实回归 Runner 证据退出码 0。修复前证据不可得时会保留限制说明，不会假装存在。

## 4. DeliverySnapshot 与失效

快照包含：

- 根任务和子树的事实：任务结构/状态、依赖、验收标准与结果、问题、任务证据、Git 关联、策略事实；子树外被依赖任务的当前任务事实也会单独进入 `taskStructureHash`，否则重开外部依赖不会让旧 PASS 失效；
- 工作区：Git HEAD、已跟踪文件与未跟踪文件的实际内容散列（跳过 `.git` 与策略 exclude；显式 include 可把被 gitignore 的构建产物纳入）；Git 子模块按索引 gitlink、实际 HEAD 与工作树/未跟踪内容进入快照；非 Git 工作区按文件系统内容构建；
- 路径、文件大小、内容 SHA-256（以及适用时的可执行位/符号链接信息）；内容不是只取 mtime。
- 工作区内的文件符号链接、目录符号链接和 Windows Junction 会解析到真实目标并把目标内容纳入当前快照。链接目标必须留在绑定工作区内，断链、循环、不可读目标和 32 层以上的链接链都会使工作区快照不可用。链接自身被显式排除时不参与快照，链接目标被显式排除时阻断验证，Git 忽略的目标可通过显式 include 或工作区内链接纳入快照。重复指向同一目标的链接在同一次采集中复用内容指纹，但每条链接仍保留独立关系指纹。

`snapshotHash` 排除 `capturedAt`，相同内容重复捕获得到相同哈希。策略内容/版本和命令指纹进入快照；运行日志保存在数据目录的 `delivery-gate-logs/`，不在工作区中，不改变快照。快照不可读取时不能判通过，策略保存时不可读工作区会被拒绝。

桌面端通过 `deliveryGate.overview` 读取概览时，若已满足工作完成条件但当前快照与最新 run 不一致，会经 `refreshOverview` 主动同步根任务（失效旧结果并按当前快照重建 attempt 或 blocked 状态）。外部 REST GET 与 MCP 查询保持只读，不会触发写操作。

有效性规则：

- 证据必须 `valid=true`、绑定本次 run/check 与 `snapshotHash`，并重算 `contentHash` 等于保存值。旧快照、无效证据、标记为 passed 但证据验证失败的检查都阻断 PASS。
- Core 验收证据必须来源为 `core`，人工证据必须来源为 `ui`；确定性/回归证据必须来源为 `delivery_runner`，并由 evaluator 对照同一 run/check 的 execution 记录、快照、真实 exited/exitCode=0/未取消未超时、stdout/stderr 散列以及按冻结策略命令重算的命令指纹。单写一条伪 deterministic JSON 不再能通过。
- 代码、任务、依赖、验收、问题、证据、策略变化会让旧 PASS 失效：旧 run 与证据保留但标 `stale`/`invalidated`，系统为当前根任务创建新 attempt。
- `evaluateDeliveryGate` 是纯函数：有必检项 pending/running 时结果 `incomplete`（run 保持 validating）；必检人工审核未提交时为 blocked（`check_blocked` / `manual_review_pending`），快照/策略不一致或工作区不可用也先 blocked；所有必检项终态后按 missing → failed → blocked → passed 的优先级判定。失败不因另有 blocked 而消失。
- 工作区快照不可用（`workspaceAvailable=false`）时，新 run 直接进入 `blocked` 并记录 `workspaceError`；已有 run 会被取消或失效，不能继续判通过。DeliveryRunner 在真正启动排队命令前以 `beforeStart` 再次同步当前根任务，若 run 已不在 validating、已被取代或快照不可用，则取消该 execution 且不执行命令。
- 选检项的结果保存在 run 中供查看，但不阻断 PASS；必检项 skipped 也不等于通过。

## 5. 生命周期与修复闭环

| 状态 | 含义 |
| --- | --- |
| `pending` | 已选择要验证，但请求尚未持久化为可提交状态 |
| `requested` | 已冻结快照/策略并等待开始；外部只能看到当前最新请求 |
| `validating` | 已开始验证；确定性命令、AI 审查或人工项仍在推进 |
| `passed` | 当前快照上全部必检项有效通过；仍受实时一致性约束 |
| `failed` | 验证存在失败项，进入失败处理 |
| `repair_required` | 已为失败必检项建立修复关联，修复后需要新快照/新 attempt |
| `blocked` | 配置缺失、环境/工作区问题、执行被取消/中断、人工未决等不能通过的情形 |
| `stale` | 已被新快照、策略变化、重试或显式失效替代 |

服务路径为 `create/ensure → request → startValidation → evaluate → invalidate / retry / recover`：

- 每次根任务同步在写事务中等价于 CAS/revision 检查；同快照/同策略只会复用当前 run，不重复尝试。每个根任务一个开放 run 与 `(root, attempt)` 唯一由部分唯一索引/唯一约束兜底。
- start 幂等：重复开始不会再次启动同一条命令。旧 run、旧快照、旧 revision 与迟到 execution 回调不能污染新 run。DeliveryRunner 在实例内使用全局队列，同一时刻只实际执行一个项目命令（全局并发 1）；超时/取消/输出上限会终止主进程及按 Win32_Process 父子链补杀的脱离后代，并在限时内落成非通过终态，不能因后代持有管道而永久悬挂。
- 证据提交按 `(run, idempotencyKey)` 幂等：同内容返回原结果，同 key 不同内容返回 `DELIVERY_GATE_IDEMPOTENCY_CONFLICT`。Runner 按同 run/check 未完成 execution 去重，避免一个回归报告循环触发命令。
- 失败后 `prepareRepairs` 对每个失败必检项幂等建立一条 repair：优先关联同一任务域中的原任务/相关文件所属任务；找不到时创建 pending 的 `delivery-gate-repair` 子任务并创建问题。不会把已完成任务重置为 in_progress。修复与问题验收完成后 `readiness.ready` 重新为真，同步生成新 attempt 与新快照。
- 审计与 `delivery_gate.changed` 事件覆盖请求、开始、评估、失效、修复、取消、重试与恢复；`check_changed` 携带根任务作用域，恢复中断额外发 `delivery_gate.interrupted`。Core watcher 直接订阅任务域事件，不依赖 MCP 自动触发路径。
- `recover`：pending → requested；validating 时仍在运行的 execution 标为 `interrupted`、必检项/运行进入 blocked；validating 但没有运行中 execution 且仍有待启动 Runner 检查时同样置 blocked（`runner_interrupted`），不自动重跑命令；其他状态残留的 running execution 也清理为 interrupted。所有已终态的 validating 在启动时重评；passed 会重新捕获当前快照/策略并失效过期结果；已有修复继续保留。旧记录从不删除。
- `cancel` 会取消在跑/排队进程，记录 timed_out/cancelled/interrupted 等真实状态，run 为 blocked；被取消的 Runner 检查保持 blocked，之后人工批准也不会把它直接变回 pending 或跳过，仍须由用户显式 `retry` 创建新 attempt。取消不是跳过，不是通过。`retry` 只对满足前提的 blocked/repair_required 生成新 attempt。
- 门禁没有“强制通过”“把某项标为 skipped”“忽略失败”按钮或 API。

### FCVM COMPLETE 硬保护

- Core 认知服务在 `PERCEIVE` 后同步根任务门禁并读取只读 summary；`cognitiveGuidance`/感知/指纹包含门禁摘要，不新增可被外部 AI 滥用的完成端点。
- 决策遇到强制门禁未通过时返回 `wait`（等待原因 `delivery_gate_*`，唤醒事件含 `delivery_gate.changed`）；只有强制门禁的当前有效 PASS 才允许 `complete`。
- 所有认知会话的 `completed` 写入只经 `completeSession`：在同一事务内实时重验当前快照、策略版本、最新 run 与人工项，失败抛出 `DELIVERY_GATE_REQUIRED/STALE`，整个事务回滚。若 guard 在事务内发现过期并触发失效，会登记 `afterRollback` 补偿，在回滚后以独立事务重新同步并持久化 stale/新 attempt。verify 也记录门禁通过事实。
- 认知会话的目标边界可以是子任务，但门禁解析到实际根任务策略：子任务会话不能绕过已启用根门禁，必须等待并复用该根当前有效 PASS；已绑定策略的根任务也不能通过 move 变成其他根的子树。
- SQLite `0004_delivery_gate` 迁移含 `cognitive_sessions` BEFORE UPDATE 触发器，直接 SQL 把 enabled policy 根任务会话写成 completed 也会被 `DELIVERY_GATE_REQUIRED` 阻断。
- 人工审核、任务验收和问题的人工约束不因门禁放松；UI-only 的策略/人工边界由 Core 再校验，不能只靠界面禁用。
- 启动时 Core 先完成门禁恢复再进入认知运行时恢复，旧 execution 先标记中断，避免旧 PASS 复活。

## 6. 桌面 UI

侧栏“工作 → 交付门禁”（路由 `/delivery-gate`）按根任务查看：

- 策略 profile、强制/提示模式、版本、工作区快照一致性与当前 run 状态；
- 概览每秒轮询并监听 `delivery_gate.changed`（按当前根任务过滤），外部验证、Runner 或人工审核推进状态后自动更新概览与历史；工作区快照不可用时显示“不可用”与 `workspaceError` 详情，不提供人工通过/拒绝或重新验证入口；
- 必检/选检标识、check 状态、证据类型、退出码、失败/阻断原因、是否仍为当前快照；
- 可展开的证据内容（JSON 转义显示，不执行其中内容）、修复关联与“在任务详情查看”跳转；
- 受控 execution 状态、真实退出码、截断提示与 stdout/stderr 日志对话框（仅按 executionId 从数据目录固定路径读取，不接受任意文件路径）；
- “查看验证请求”对话框展示当前 run 冻结的 requirementChecklist、必检/选检项、evidenceTypes、配置命令、instructions 与完整请求；
- 历史 attempt 列表、失效原因与只读历史检查详情；
- 开始验证、取消验证、满足条件后的重新验证、人工通过/拒绝（必须填写说明并绑定当前 run/snapshot）；人工操作没有跳过、强制 PASS 或 AI 代理入口。

“配置策略”对话框可编辑 profile、强制开关（custom）、工作区（目录选择器）、必检项、仅记录的选检项、命令（可执行文件选择器、逐行 args、cwd、超时、输出上限）、快照 include/exclude。development/bugfix 强制与基础项锁定；未配置命令的必检项明确警告运行时会阻断。移除策略需二次确认并保留历史。

界面图标全部为 lucide 内联 SVG，不使用 emoji；色值使用现有浅/深色 CSS 变量。

## 7. IPC 与外部协议

### 桌面 IPC（仅本机界面）

白名单域 `deliveryGate`：`overview / history / run / request / savePolicy / removePolicy / start / cancel / retry / manualReview / executionLog / pickWorkspace / pickExecutable`。

所有请求使用严格 Zod schema；来源由 main 的窗口上下文写入 `{source:'ui', actor}`，不接受客户端提供。路径选择器只返回用户选择的路径，保存/执行仍由 Core 复核边界。`executionLog` 只接受 UUID executionId，不接受文件路径，不把任意读取暴露给 renderer。

### MCP：第 8 个粗粒度工具 `manage_delivery_gate`

不改变原有 7 个工具的 schema/行为。五个 action：

| action | 用途 |
| --- | --- |
| `get_request` | 按 rootTaskId（或 runId，严格二选一）读取最新验证请求、必检/选检项、允许证据类型、配置命令、requirementChecklist 与 instructions；没有则返回 null/不可用。 |
| `start_validation` | 对当前合法 requested run 幂等开始验证；不会把请求当成通过。 |
| `submit_check_result` | 提交 `ai_review` 或 `regression` 结构化候选证据，触发 evaluator；不会直接设置最终状态。 |
| `submit_review` | 提交代码审查或需求覆盖报告，可映射到对应 ai_review 必检项。 |
| `get_status` | 按 runId 或 rootTaskId（严格二选一）只读 overview 与当前判定；按 runId 只接受该根最新 run，旧 run 返回 `DELIVERY_GATE_STALE`，不混拼新旧或跨根状态。 |

权限边界：`deterministic`、`manual`、`environment` 以及直接 status/最终 pass 的提交对 MCP/REST 均不存在或返回 `DELIVERY_GATE_FORBIDDEN`。没有策略修改、人工审核、强制通过或豁免入口。旧 run/快照返回 `DELIVERY_GATE_STALE`；跨根任务/未知 run 被拒绝；重复 idempotencyKey 同内容返回原结果、不同内容冲突。`get_status` 的 `passed` 只是服务端派生结果，AI 必须用它核实而不是自宣。

### 认证 REST

所有路由沿用 `/api/*` 的 Bearer 鉴权、请求/响应大小限制、错误包与集成日志：

```text
GET  /api/delivery-gates/current?rootTaskId=...
GET  /api/delivery-gates/runs?rootTaskId=...&limit=...
GET  /api/delivery-gates/runs/:runId
GET  /api/delivery-gates/runs/:runId/request
POST /api/delivery-gates/runs/:runId/start
POST /api/delivery-gates/runs/:runId/check-results
POST /api/delivery-gates/runs/:runId/reviews
POST /api/delivery-gates/runs/:runId/cancel
```

POST body 的 `runId` 来自路径；`source` 由传输层写入，不接受客户端伪造。没有人工审核、策略、强制完成或任意日志端点。外部 AI 的约定流程：`get_request → start_validation → 提交证据 → get_status`，只有 `status=passed` 且 `completionAllowed=true` 才可向用户报告最终交付完成。

## 8. DeliveryRunner 信任与限制

- 只执行保存时由桌面用户明确配置的冻结命令，不从 AI 报告、提示、环境变量或任务文本生成任意命令。
- 使用 `spawn(executable, args, {shell:false, cwd, env: 最小环境, stdio:['ignore','pipe','pipe'], windowsHide:true})`，参数原样传递，不解释 shell 元字符。
- `cwd` 经 realpath 后必须位于绑定工作区内；可执行文件必须绝对、存在且为普通文件；Windows 只允许 `.exe/.com`。无法绕过路径/参数校验。
- 不继承 `NODE_OPTIONS`、FlowTask/DSH 令牌等敏感环境；只保留白名单系统环境与工作区定位必需项。
- 同时限制 stdout/stderr 字节，超限终止并记录 `output_limit`；超时记录 `timed_out`，取消记录 cancelled；真实退出码保留。Windows 在 `taskkill /T /F` 之外按 Win32_Process 父子链补杀已脱离进程组的后代，Unix 使用进程组 kill；超时/取消/输出上限还有 750ms 落库兜底，即使后代仍持有 stdio 也不会让 execution 永久 running。应用被强制杀死/宿主崩溃仍可能留下子进程，`recover` 会把未完成 execution 标为 interrupted 而非通过。
- stdout/stderr 完整流 SHA-256 与受限日志保存在数据目录 `delivery-gate-logs/<run>/<execution>/stdout.log|stderr.log`，权限收紧；输出内容不会被当作 HTML/命令执行，UI 转义显示。
- `commandFingerprint`、策略指纹、快照哈希、执行开始/结束时间、environment 标记与退出信息可查。命令执行前后重新捕获快照，期间任何代码/任务事实变化都会使本次结果失效，不能把候选通过写入新 run。

这不是 OS 级沙箱：配置者可以在自己权限范围内运行任意可执行文件并修改工作区/主目录。需要 OS 隔离、网络限制或不可信代码执行时，应使用外部容器/沙箱及最小权限账户；门禁只约束“什么结果可被视为当前交付的验证证据”。

## 9. 数据库与迁移

迁移 `0004_delivery_gate`（内嵌于 `packages/core/src/db/migrations.ts`，Drizzle 生成 SQL 审核后附加完成保护 trigger）创建六张表：

`delivery_gate_configs / delivery_gate_runs / delivery_gate_checks / delivery_gate_evidence / delivery_gate_runner_executions / delivery_gate_repairs`。

关键约束：每根一份策略；每根一个开放 run 的部分唯一索引；`(root, attempt)` 与 `(run, checkKey)` 唯一；运行证据 `(run, idempotencyKey)` 唯一；运行/检查/执行/修复随 run 级联清理，但 run 自身不随任务删除级联消失，保留审计历史；完成保护触发器见上。旧库在应用迁移前自动 `VACUUM INTO` 备份，`PRAGMA integrity_check=ok`，原任务数据不变。

## 10. 验证

门禁相关自动化覆盖位于：

- `packages/core/src/__tests__/delivery-gate-*.test.ts`：策略归一化/迁移/权限、快照与内容哈希、evaluator 纯函数矩阵、Runner 真实子进程、生命周期/幂等/修复/恢复、FCVM 决策与 COMPLETE 硬保护；
- `delivery-gate-links.test.ts`：6 项符号链接回归（工作区内文件/目录链接与 Windows Junction 目标内容入快照、目标变化改哈希、工作区外/目标被排除/断链/循环阻断、多级链接与嵌套相对链接解析）。
- `packages/api/src/__tests__/delivery-gate-api.test.ts`：第 8 MCP 工具与 REST 权限、来源绑定、无人工/策略路由；
- `apps/desktop/src/main/__tests__/delivery-gate-ipc.test.ts`、`agent-skills.test.ts`：IPC 白名单、严格输入、Skill 工作流；
- `e2e/delivery-gate.spec.ts`：真实 Electron + 临时 Git/非 Git workspace + 真实 Runner → UI PASS、UI 人工审核、缺命令 blocked、失败修复/历史/任务跳转、查看验证请求、取消后人工复核保持 blocked 并重试，以及策略对话框显式配置选检项；恢复/中断/并发/外部依赖与根身份加固由 Core 交付门禁加固测试覆盖。

完整验收结果、命令、基线与发布记录见 `release/release-2.4.2.md`。门禁不替代 CI、代码审查、测试设计或发布资产校验；它是本地 FCVM 完成决策的必要条件，不是所有验证的替代品。
