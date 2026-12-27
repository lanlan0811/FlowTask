# FCVM Delivery Gate（简程交付门禁）

**版本：** v2.6.4

**状态：** Implemented

**技术依据：** [FCVM Delivery Gate RFC](<FCVM Delivery Gate（简程交付门禁）.md>)

交付门禁把“任务树完成”与“当前交付物真的可以交付”分开。任务验收、问题闭环和进度仍然由原有领域服务负责；FCVM 是否允许进入 `completed`，还必须通过根任务当前有效的强制门槛。v2.4.4 起门禁默认自动强制：系统自动安装策略、创建请求并开始验证，不再需要用户点击“启用交付策略”或“开始验证”。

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
| `development` | 默认自动安装且强制，客户端不能关闭 | `task_tree / acceptance_coverage / issue_closure / evidence_coverage / requirement_coverage / code_review` |
| `bugfix` | 强制启用；额外必须有 `regression_test` | development 基础项 + `regression_test` |
| `custom` | 显式 `enforced` 可强制或仅提示；只有桌面 UI 可配置 | 由用户勾选，至少一项 |

约束：

- 顶层根任务由 Core 自动安装 `development` 默认策略（`policy_origin=automatic`），默认必检为 §3 的基础六项，不自动加入人工项、回归项或 Runner 命令。无配置的完成判定、认知摘要与数据库完成触发器全部 fail-closed，不再存在“缺配置保持旧行为”的放行路径。
- 自动策略只从根任务或子树内的 Git 仓库绑定解析工作区：唯一路径自动绑定；0 个或多个不同仓库保持 `workspaceRoot=null`，运行进入 `blocked/workspace_unbound`，不能完成。不会从进程 cwd、任务文字或 AI 报告猜路径；显式绑定确实改变有效工作区时升级策略版本、失效旧 run，并在当前完成周期未锁定或由显式操作解除锁定时生成新 attempt。桌面 UI 保存的策略（`policy_origin=user`）拥有自己选择的工作区，不被自动覆盖；显式门禁工作区绑定后即使 Git 自动发现变化也不会改回。
- 外部 MCP/REST 仍不存在策略整体写入、删除或豁免入口；v2.6.4 仅新增窄绑定：MCP `manage_delivery_gate(action=bind_workspace)` 只修改工作区路径与来源，MCP `manage_tasks(action=bind_git_repo)` 只登记已有 Git 仓库，均不授予修改检查项、命令、强制模式或人工裁决的能力。桌面端“门禁设置”只修改要求，不充当启用开关；只有桌面用户显式保存 custom 非强制策略才表示本任务不适用强制门禁（必须留审计），缺配置永远不是这一例外。恢复自动默认会替换用户工作区/检查项/命令但仍保持强制，旧 PASS 失效，历史保留。
- 自动策略不阻止正常调整任务层级：根任务变成子任务时先失效旧运行并解除其自动策略，由新的顶层根统一接管。用户明确保存的策略仍绑定根任务，不能经 `move` 逃逸；认知会话以子任务为目标边界时，门禁与完成保护会向上解析实际顶层根任务的策略。
- `allowUnverifiedChecks` 只能是 `false`。强制策略的必检项不能被跳过，也不能用“待验证/运行中”当作通过。
- development/bugfix 的基础项由服务归一化强制存在；bugfix 的回归命令、报告、快照绑定都必需。
- 必检 Runner/回归项选中但未配置可执行命令时，策略仍可保存，以便先看到缺口；run 会明确进入 `blocked / configuration_missing`，不是 skipped。
- 每次保存重建派生 flags（`requireTaskAcceptance`、`requireIssueClosure`、`requireEvidenceCoverage`、`requireManualReview`、`requireCodeReview`、`requireRegressionTest`），它们必须与必检集合一致；版本递增，内容与命令进入规范化 fingerprint。
- 保存输入拒绝重复必检、重复选检以及同一项同时必检和选检，不再静默去重。
- 用户保存策略或 MCP 绑定工作区时 `workspaceRoot` 必须来自用户明确提供的现存绝对目录，并在落库前规范化 realpath；Windows 比较忽略大小写，符号链接解析到真实目录，盘符根/UNC 根拒绝；重复绑定同一真实路径为无副作用成功，失败不留下半成品。只有自动默认策略可以为 `null` 表示尚未绑定。include/exclude 路径是工作区相对路径，不能越界。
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

桌面端通过 `deliveryGate.overview` 读取概览时，若已满足工作完成条件但当前快照与最新 run 不一致，会经 `refreshOverview` 主动同步根任务：旧 PASS 标记失效并保留历史；通过或用户取消后的当前完成周期受终态锁保护，只进入需要重新验证，不自动重建 attempt。外部 REST GET 与 MCP 查询保持只读，不会触发写操作。

有效性规则：

- 证据必须 `valid=true`、绑定本次 run/check 与 `snapshotHash`，并重算 `contentHash` 等于保存值。旧快照、无效证据、标记为 passed 但证据验证失败的检查都阻断 PASS。
- Core 验收证据必须来源为 `core`，人工证据必须来源为 `ui`；确定性/回归证据必须来源为 `delivery_runner`，并由 evaluator 对照同一 run/check 的 execution 记录、快照、真实 exited/exitCode=0/未取消未超时、stdout/stderr 散列以及按冻结策略命令重算的命令指纹。单写一条伪 deterministic JSON 不再能通过。
- 代码、任务、依赖、验收、问题、证据、策略变化会让旧 PASS 失效：旧 run 与证据保留但标 `stale`/`invalidated`。首次达到完成条件、失败/待修复后的重试仍自动创建新 attempt；通过或用户取消后的当前完成周期由终态锁阻止后台自动重开，旧 PASS 失效时 `completionAllowed=false` 且概览给出 `revalidationRequired=true` 与 `autoRevalidationSuppressedReason`，只有桌面主动“重新验证”、用户/AI 明确改变有效工作区或保存门禁策略，或工作先真实退出完成态再形成新的完成周期，才可再次自动创建运行。文件编辑和普通任务字段变化不算新的完成周期。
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

服务路径为 `ensurePolicy → create/request → 自动 startValidation → evaluate → invalidate / retry / recover`：

- 每次根任务同步在写事务中等价于 CAS/revision 检查与完成周期准入；同快照/同策略只会复用当前 run，不重复尝试；多个事件并发时在同一事务内判断终态锁，最多产生一个运行。每个根任务一个开放 run 与 `(root, attempt)` 唯一由部分唯一索引/唯一约束兜底。
- 系统创建 `requested` 后会在微任务中自动调用内部 `startValidation`，无需用户点击或外部 AI 首次调用；自动启动与显式/并发 start 共用同一幂等入口，同一条命令仍只会有一个 execution。旧 run、旧快照、旧 revision 与迟到 execution 回调不能污染新 run。DeliveryRunner 在实例内使用全局队列，同一时刻只实际执行一个项目命令（全局并发 1）；超时/取消/输出上限会终止主进程及按 Win32_Process 父子链补杀的脱离后代，并在限时内落成非通过终态，不能因后代持有管道而永久悬挂。
- 证据提交按 `(run, idempotencyKey)` 幂等：同内容返回原结果，同 key 不同内容返回 `DELIVERY_GATE_IDEMPOTENCY_CONFLICT`。Runner 按同 run/check 未完成 execution 去重，避免一个回归报告循环触发命令。
- 失败后 `prepareRepairs` 对每个失败必检项幂等建立一条 repair：优先关联同一任务域中的原任务/相关文件所属任务；找不到时创建 pending 的 `delivery-gate-repair` 子任务并创建问题。不会把已完成任务重置为 in_progress。修复与问题验收完成后 `readiness.ready` 重新为真，同步生成新 attempt 与新快照。
- 审计与 `delivery_gate.changed` 事件覆盖自动安装、工作区解析、请求、开始、评估、失效、修复、取消、重试与恢复；`check_changed` 携带根任务作用域，恢复中断额外发 `delivery_gate.interrupted`。Core watcher 协调顶层根任务，覆盖 MCP、UI、REST、内部写入与启动恢复，不依赖 MCP 的 FCVM 自动触发开关或手动调用 manage_delivery_gate；协调期间到达的事件以可重入队列合并，不能丢失。
- `recover`：pending → requested；仍为 requested 的自动运行在启动恢复后补自动 start；validating 时仍在运行的 execution 标为 `interrupted`、必检项/运行进入 blocked；validating 但没有运行中 execution 且仍有待启动 Runner 检查时同样置 blocked（`runner_interrupted`），不自动重跑被中断命令；其他状态残留的 running execution 也清理为 interrupted。所有已终态的 validating 在启动时重评；passed 会重新捕获当前快照/策略并失效过期结果，但终态锁使升级/重启后不会补开一次新验证；已有修复继续保留。旧记录从不删除。
- `cancel` 会取消在跑/排队进程，记录 timed_out/cancelled/interrupted 等真实状态，run 为 blocked 并写入 `cancelled_at`；被取消的 Runner 检查保持 blocked，之后人工批准也不会把它直接变回 pending 或跳过，迟到命令结果或评估不能覆盖取消，仍须由用户显式 `retry` 创建新 attempt。取消不是跳过，不是通过。`retry` 只对满足前提的 blocked/repair_required/stale 生成新 attempt，并解除当前完成周期的终态锁。取消终态即使包含必检 `manual_review`，桌面端也只提供重新验证，不显示人工审核入口；非取消的待人工审核 blocked 运行仍保持人工审核入口并隐藏重新验证。
- 门禁没有“强制通过”“把某项标为 skipped”“忽略失败”按钮或 API。

### FCVM COMPLETE 硬保护

- Core 认知服务在 `PERCEIVE` 后同步根任务门禁并读取只读 summary；`cognitiveGuidance`/感知/指纹包含门禁摘要，不新增可被外部 AI 滥用的完成端点。
- 决策遇到强制门禁未通过时返回 `wait`（等待原因 `delivery_gate_*`，唤醒事件含 `delivery_gate.changed`）；只有强制门禁的当前有效 PASS 才允许 `complete`。
- 所有认知会话的 `completed` 写入只经 `completeSession`：在同一事务内先幂等补装（如缺失）默认策略、实时重验当前快照、策略版本、最新 run 与人工项，失败抛出 `DELIVERY_GATE_REQUIRED/STALE`，整个事务回滚。若 guard 在事务内发现过期并触发失效，会登记 `afterRollback` 补偿，在回滚后以独立事务重新同步并持久化 stale/新 attempt。认知摘要缺策略也按强制且未通过返回，verify 只接受当前有效 PASS。
- 认知会话的目标边界可以是子任务，但门禁解析到实际顶层根任务的自动/用户策略：子任务会话不能绕过根门禁，必须等待并复用该根当前有效 PASS。用户明确保存的策略仍阻止根任务经 move 逃逸；自动策略在层级调整后失效并由新的顶层根接管。
- SQLite `0005_delivery_gate_auto_enforcement` 迁移重建 `cognitive_sessions` BEFORE UPDATE 触发器：先解析实际顶层根；只有桌面用户显式保存的非强制自定义策略（`enforced=0`）可放行，缺配置或强制策略没有最新有效 PASS 时，直接 SQL 写 completed 也会被 `DELIVERY_GATE_REQUIRED` 阻断。
- 人工审核、任务验收和问题的人工约束不因门禁放松；UI-only 的策略/人工边界由 Core 再校验，不能只靠界面禁用。
- 启动时 Core 先完成门禁恢复再进入认知运行时恢复，旧 execution 先标记中断，避免旧 PASS 复活。

## 6. 桌面 UI

侧栏“工作 → 交付门禁”（路由 `/delivery-gate`）按根任务查看：

- 自动/用户策略来源、profile、强制/提示模式、版本、工作区快照一致性与当前 run 状态；默认显示“自动强制”，不再出现“未配置/启用交付策略”；
- 概览每秒轮询并监听 `delivery_gate.changed`（按当前根任务过滤），外部验证、Runner 或人工审核推进状态后自动更新概览与历史；工作区快照不可用时显示“不可用”与 `workspaceError` 详情，不提供人工通过/拒绝或重新验证入口；终态锁存在且 `revalidationRequired=true` 时显示“需要重新验证/自动验证被抑制及原因”，由桌面用户点击“重新验证”解除；取消终态不因必检人工审核检查被置为 blocked 而重新出现人工通过/拒绝入口，非取消的待人工审核运行保持原有边界；
- 必检/选检标识、check 状态、证据类型、退出码、失败/阻断原因、是否仍为当前快照；
- 可展开的证据内容（JSON 转义显示，不执行其中内容）、修复关联与“在任务详情查看”跳转；
- 受控 execution 状态、真实退出码、截断提示与 stdout/stderr 日志对话框（仅按 executionId 从数据目录固定路径读取，不接受任意文件路径）；
- “查看验证请求”对话框展示当前 run 冻结的 requirementChecklist、必检/选检项、evidenceTypes、配置命令、instructions 与完整请求；
- 历史 attempt 列表、失效原因与只读历史检查详情；
- 正常流程由系统自动创建并开始验证，页面不再提供“开始验证”前置按钮；保留取消验证、阻断/需要重验时的安全“重新验证”、人工通过/拒绝（必须填写说明并绑定当前 run/snapshot）。人工操作没有跳过、强制 PASS 或 AI 代理入口。自动策略无唯一 Git 工作区时显示 `workspace_unbound` 与绑定指引；策略弹窗说明用户明确提供绝对路径时也可由外部 AI 调用绑定动作，路径不得猜测。历史已完成且从未门禁的记录明确标记“历史未门禁”，不能显示成已通过。

“门禁设置”对话框可编辑 profile、强制开关（custom 的显式例外）、工作区（目录选择器）、必检项、仅记录的选检项、命令（可执行文件选择器、逐行 args、cwd、超时、输出上限）、快照 include/exclude。development/bugfix 强制与基础项锁定；未配置命令的必检项明确警告运行时会阻断。“恢复自动默认”需二次确认：它替换用户设置但仍保持强制、失效旧 PASS 并保留历史，不再删除策略回到“未配置”。

界面图标全部为 lucide 内联 SVG，不使用 emoji；色值使用现有浅/深色 CSS 变量。

## 7. IPC 与外部协议

### 桌面 IPC（仅本机界面）

白名单域 `deliveryGate`：`overview / history / run / request / savePolicy / removePolicy / start / cancel / retry / manualReview / executionLog / pickWorkspace / pickExecutable`。

所有请求使用严格 Zod schema；来源由 main 的窗口上下文写入 `{source:'ui', actor}`，不接受客户端提供。路径选择器只返回用户选择的路径，保存/执行仍由 Core 复核边界。`executionLog` 只接受 UUID executionId，不接受文件路径，不把任意读取暴露给 renderer。

### MCP：第 8 个粗粒度工具 `manage_delivery_gate`

仍为 8 个粗粒度工具，不新增第九个。`manage_delivery_gate` 的 action：

| action | 用途 |
| --- | --- |
| `bind_workspace` | 仅已认证 MCP 来源可用：按 `rootTaskId + workspaceRoot` 绑定用户明确提供的绝对目录，只修改工作区路径/来源与策略版本，保留 profile、强制/提示模式、必检/选检项、命令与 include/exclude；有效工作区改变时失效旧快照并解除当前终态锁，交由后台协调一次完整验证；无配置时先安装自动默认强制策略。 |
| `get_request` | 按 rootTaskId（或 runId，严格二选一）读取最新验证请求、必检/选检项、允许证据类型、配置命令、requirementChecklist 与 instructions；没有则返回 null/不可用。 |
| `start_validation` | 恢复/重试路径下对合法 requested run 幂等开始；正常首次验证由系统自动调用，不再依赖 AI 或用户触发。不会把请求当成通过。 |
| `submit_check_result` | 提交 `ai_review` 或 `regression` 结构化候选证据，触发 evaluator；不会直接设置最终状态。 |
| `submit_review` | 提交代码审查或需求覆盖报告，可映射到对应 ai_review 必检项。 |
| `get_status` | 按 runId 或 rootTaskId（严格二选一）只读 overview 与当前判定；按 runId 只接受该根最新 run，旧 run 返回 `DELIVERY_GATE_STALE`，不混拼新旧或跨根状态。 |

权限边界：`deterministic`、`manual`、`environment` 以及直接 status/最终 pass 的提交对 MCP/REST 均不存在或返回 `DELIVERY_GATE_FORBIDDEN`。没有策略整体修改、人工审核、强制通过或豁免入口；`bind_workspace` 只接受已认证 MCP 来源，不能改检查、命令、模式、人工审核，也不在 MCP 请求线程扫描工作区。旧 run/快照返回 `DELIVERY_GATE_STALE`；跨根任务/未知 run 被拒绝；重复 idempotencyKey 同内容返回原结果、不同内容冲突。`get_status` 的 `passed` 只是服务端派生结果，AI 必须用它核实而不是自宣。

门禁已自动出现时，业务写操作（尤其最后一次 `submit_acceptance`）的 MCP 结果会追加兼容字段 `deliveryGate`：`runId / status / attempt / snapshotHash / policyOrigin / workspaceBound / completionAllowed / revalidationRequired / autoRevalidationSuppressedReason / blockingCodes / nextAction`。`get_next_task` 非空结果也附带同样只读指引。它只描述当前自动门禁状态，不修改策略，也不允许跳过；AI 据此调用 `get_request` 提交余下证据。正常流程不再要求 AI 首次调用 `start_validation`，仅在恢复/重试输入仍为 requested 时可用；`revalidationRequired=true` 时 AI 必须等待桌面重新验证，不得自行或等待后台重开。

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

POST body 的 `runId` 来自路径；`source` 由传输层写入，不接受客户端伪造。没有人工审核、策略、工作区绑定、强制完成或任意日志端点。外部 AI 的约定流程：读取业务回执 `deliveryGate → get_request → 提交 AI/回归证据 → get_status`；正常首次验证已由系统自动开始，`start_validation` 仅作恢复入口。只有当前 `status=passed` 且 `completionAllowed=true` 才可向用户报告最终交付完成；无工作区时等待用户在桌面端绑定，或由用户在对话中明确给出绝对路径后经已认证 MCP 调用 `bind_workspace`（REST 不提供该入口）；不能自行猜测路径或修改策略。终态锁使通过/取消后的当前周期不会后台自动重开。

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

迁移 `0004_delivery_gate` 创建六张表，`0005_delivery_gate_auto_enforcement` 增加 `policy_origin` / `workspace_source` 并重建完成保护 trigger（均内嵌于 `packages/core/src/db/migrations.ts`）：

`delivery_gate_configs / delivery_gate_runs / delivery_gate_checks / delivery_gate_evidence / delivery_gate_runner_executions / delivery_gate_repairs`。

关键约束：每根一份策略；每根一个开放 run 的部分唯一索引；`(root, attempt)` 与 `(run, checkKey)` 唯一；运行证据 `(run, idempotencyKey)` 唯一；运行/检查/执行/修复随 run 级联清理，但 run 自身不随任务删除级联消失，保留审计历史；完成保护触发器见上。旧库在应用迁移前自动 `VACUUM INTO` 备份，`PRAGMA integrity_check=ok`，原任务数据不变。升级后只为仍在办/有活跃门禁的根安装自动策略；已完成且从未门禁的历史根保留为“历史未门禁”，不会补造 PASS，重新打开后自动安装。迁移 `0013_delivery_gate_terminal_latch` 为门禁配置增加完成周期/终态锁列、为运行增加 `cancelled_at`，回填升级前最新 run 为 passed 或用户取消的终态锁（升级后首次启动不补开验证），并一次性把非终态且策略完全等于旧默认值的 FCVM 会话预算升为 5（不改状态、已用次数或重试时间；自定义策略与终态历史不变）。

## 10. 验证

门禁相关自动化覆盖位于：

- `packages/core/src/__tests__/delivery-gate-*.test.ts`：策略归一化/迁移/权限、快照与内容哈希、evaluator 纯函数矩阵、Runner 真实子进程、生命周期/幂等/修复/恢复、FCVM 决策与 COMPLETE 硬保护；
- `delivery-gate-terminal-repeat.test.ts`：通过后改文件/任务事件不再自动重开、取消后文件变化仍保持取消终态、真实退出并重新完成形成新周期只自动验证一次、终态锁跨重启保留且桌面可主动重验；`delivery-gate-terminal-migration.test.ts`：0013 从 v2.6.3 旧库升级回填通过/取消锁与 FCVM 预算升级边界（只读来源、不改状态/已用次数、终态历史不变）；
- `packages/api/src/__tests__/workspace-bindings.test.ts`：MCP `bind_workspace` / `bind_git_repo` 的绝对路径、真实目录、拒绝夹带策略字段与非 MCP 来源、策略不变性、审计、幂等、重复绑定、显式换工作区/仓库后重开与多仓库阻断，以及工具数仍为 8；
- `delivery-gate-auto-enforcement.test.ts`：事故复现（创建即自动策略、无工作区阻断、唯一 Git 绑定后自动开始、AI 证据齐全后自动完成）、自动执行只一次、缺配置 DB 触发器拒绝、历史未门禁标记；`delivery-gate-auto-guidance.test.ts` 验证 MCP 回执不依赖 FCVM 自动开关；
- `delivery-gate-links.test.ts`：6 项符号链接回归（工作区内文件/目录链接与 Windows Junction 目标内容入快照、目标变化改哈希、工作区外/目标被排除/断链/循环阻断、多级链接与嵌套相对链接解析）。
- `packages/api/src/__tests__/delivery-gate-api.test.ts`：第 8 MCP 工具与 REST 权限、来源绑定、无人工/策略路由；
- `apps/desktop/src/main/__tests__/delivery-gate-ipc.test.ts`、`agent-skills.test.ts`：IPC 白名单、严格输入、Skill 工作流；
- `e2e/delivery-gate.spec.ts`：真实 Electron + 临时 Git/非 Git workspace + 真实 Runner；不点击启用/开始，自动强制策略后自动验证 → UI PASS、UI 人工审核、缺命令 blocked、失败修复/历史/任务跳转、查看验证请求、取消后人工复核保持 blocked 并重试，以及设置对话框显式配置选检项；恢复/中断/并发/外部依赖与根身份加固由 Core 交付门禁加固测试覆盖。

界面、启动页与迁移的独立 Electron 验收脚本位于 `scripts/acceptance-v264/`：`ui-audit.mjs` 覆盖 24 个主题/配色/玻璃组合的侧栏折叠、持久化、键盘焦点、窄屏、选中行对比度与悬停操作；`startup-audit.mjs` 覆盖 24 个组合的倾角上限、反向光层、卡片悬浮、离开/失焦回正、减少动态效果、失败态与空闲无持续 rAF，并记录像素对比度。详细结果见 `docs/v2.6.4-acceptance.md`。

完整验收结果、命令、基线与发布记录见 `release/release-2.4.4.md`。门禁不替代 CI、代码审查、测试设计或发布资产校验；它是本地 FCVM 完成决策的必要条件，不是所有验证的替代品。
