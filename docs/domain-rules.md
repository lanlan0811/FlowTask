# 领域规则

## 1. 任务树与调度

- 同级顺序只由 `position` 决定；创建、移动、删除后同级 position 重排为稠密整数。
- `priority` 不参与 `next`，只用于展示和筛选。
- 依赖只检查直接前置任务是否为 `completed`。`cancelled` 视为未满足，会持续阻塞任务及子树。
- 依赖未满足的任务及其子树被跳过。
- `blockDeep`：任务自身未完成时先返回自身，不深入子树；完成后仍可调度其未完成的子树。
- 已完成节点自身不会被再次返回，但其未完成子树仍可被调度；已取消节点及其子树整体跳过。
- 多个根任务按 position 求值，返回第一个非空结果；`rootTaskId` 可限定子树，返回任务与路径。

调度是纯函数 `findNextTask`，输入为所有任务与依赖的批量数据，便于测试，也避免 N+1。

### 依赖写入校验

- 不得自依赖；
- 不得依赖不存在的任务；
- 不得成环；
- `setDependencies` 以完整替换语义写入，重复目标去重。

### 移动与删除

- 移动不得把任务放进自身或自身子树；
- 移动重排新旧两组兄弟；
- 删除有子任务的任务默认拒绝；
- 显式 `cascade=true` 时删除整棵子树；
- 删除任务清理相关依赖、验收、问题、证据、Git 关联和附件引用；无引用附件文件被清理；
- 被删除任务的外部依赖方会失去该依赖，并进入同一条审计快照。

## 2. 任务状态机

允许：

- `pending → in_progress`
- `pending → completed`（没有验收标准或全部通过，且没有 open/in_progress 问题）
- `in_progress → completed`（同上条件）
- `pending | in_progress → cancelled`
- `completed | cancelled → pending`（重开）

其余迁移报 `STATE_CONFLICT`。相同状态更新按无状态变化处理。

时间字段：进入 `in_progress`/`completed` 时设置 `started_at`；`completed_at` 只在 `completed` 时设置；重开清空两者；取消清空 `completed_at`。

### 执行进度

- 任务可选记录 `progress_percent`（0–99）、`progress_note` 与 `progress_updated_at`，仅用于展示执行过程中的最新进度，不参与调度、状态迁移或验收门禁。
- 只有 `in_progress` 任务可以上报进度；`pending`、`completed`、`cancelled` 上报返回 `STATE_CONFLICT`。每次上报写审计并触发 `tasks.changed`。
- 进度百分比的 100 只由系统在任务完成时写入（直接完成或验收通过）；从已完成/已取消重开时清空进度字段，取消时保留最后记录。
- 进度可在审计快照中回滚，旧任务与旧审计快照缺少进度字段时按空值处理。

## 3. 验收标准与任务级验收

- 任务可以有 0–100 条验收标准；标准状态为 `pending / passed / rejected`。
- 修改已通过标准的内容或 `requireManualReview` 标记时，标准重置为 `pending`，已完成任务重开为 `in_progress`。
- 给已完成任务新增标准会重开任务。
- `submitAcceptance` 要求结果覆盖每一条标准且不重复、不含未知标准。无标准时结果必须为空。
- 通过条件：`passed=true` 且所有标准为 passed，且没有 open/in_progress 问题；否则拒绝（不写提交）。
- 失败提交会把任务置为 `in_progress`（已完成任务被重开），写入不可变验收提交，并生成问题：
  - 请求中可以提供 `issues` 草稿；草稿的 `criterionId` 只能指向本次结果为 rejected 的标准；
  - 已有草稿覆盖的失败标准不重复自动建问题；
  - 每个未覆盖的 rejected 标准自动生成问题：标题=标准内容、描述=备注/证据、严重程度 normal、验收方式 ai_self、验收标准一条“原验收标准已满足：…”。
  - 没有失败标准也没有草稿时，按备注创建一个问题；备注为空时使用“验收未通过”兜底。
- 任务验收失败/问题创建在同一事务内完成，返回新问题。

### 人工验收边界

- `requireManualReview=true` 的标准，只有来源为 `ui` 且模式不是 `ai_self` 时才能标记为通过；
- 外部 REST / MCP 只能提交 `ai_self` 或把人工复核标准标记为 pending/rejected；
- 模式 `user_manual` / `user_spot` 只能由界面提交；
- `user_manual` 要求所有标准都有非 pending 判定；`user_spot` 至少一条人工确认；
- 界面来源的 `ai_self` 也不能代替人工通过需人工复核标准。

## 4. 问题级验收

- 问题严重程度：`fatal / serious / normal / suggestion`；状态：`open / in_progress / resolved`。
- `fatal` / `serious` 默认 `user_manual`，禁止 `ai_self`；创建或更新时拒绝非法验收方式。
- 模式要求：
  - `user_manual`：只能由 UI 提交；所有问题标准不能为 pending；
  - `user_spot`：只能由 UI 提交；至少一条标准人工确认；
  - `ai_self`：无额外人工要求；`fatal/serious` 禁止。
- 通过时所有问题标准必须 passed；失败时至少一条非 passed（有标准时）。
- 通过：问题 `resolved`，写 `resolved_at`，追加不可变验证记录；
- 失败：问题 `in_progress`，清空 `resolved_at`，追加验证记录；
- 问题全部解决后任务不会自动完成，仍需重新提交任务级验收。
- 问题不提供删除/编辑标准能力；外部 MCP 只提供 list/get/create/verify。

## 5. 头脑风暴

- 节点类型：idea / question / answer / requirement / acceptance / constraint / risk。
- 阶段：idea → clarify → structure → finalized。阶段由人推进，不强制门禁；定稿动作可把阶段设为 finalized；后续编辑不回退阶段，是否偏离最新版本由单独计算的 drift 表示（never_finalized / clean / dirty + 增删改计数）。
- 种子想法成为根节点（用户创建、accepted）。
- 用户新建节点默认 accepted、source=user，只能挂在根节点或已采纳节点下。
- 归档为只读：禁止修改、增删节点、轮次、投票、定稿、生成任务和外部提议；可读、预览、差异和 Fork（Fork 生成新的 active 风暴）。v2.6.0 唯一例外：桌面 UI 可删除整条风暴（active 与 archived 均可），不等于删节点或改内容。
- 整条软删除写入 `brainstorms.deleted_at` 并推进 revision；普通列表/计数/读取/写入把已删除风暴视为不存在，迟到外部写入不能复活。节点、版本、轮次、生成批次、links 与审计保留；任务详情来源带 `brainstormDeletedAt`，显示“已删除”且不提供死链接。仅桌面 UI 的 `brainstorm.delete` IPC 提供，不新增 REST/MCP/DSH 能力，UI 不提供恢复。
- 外部只能以 proposed + source=external 提议；批量提议可引用同批 tempId 作为父节点；不能引用不存在、被拒绝或已合并的父节点。每个风暴最多一个未关闭轮次；未传 roundId 时归入开放轮次，否则未分轮；关闭轮次拒绝新提议。
- 采纳要求父节点为根或已采纳；编辑后采纳保留原提议审计；可原子一键采纳整个 proposed 子树；子提议先于父提议采纳会被拒绝；拒绝理由可选并随节点保留，拒绝级联拒绝其提议后代。
- 外部不能采纳、拒绝、编辑、定稿、投票、合并、移动、删除、撤销、Fork 或生成任务；全部新写操作仅 UI IPC `source=ui`。
- 节点有同级 `sortOrder`，读取/快照/Fork/预览/生成统一先序；坐标由 UI 拖拽持久化但不参与排序，没有坐标的节点由前端 dagre 自动布局。旧快照缺 sortOrder 时按数组顺序兼容。
- 定稿准备度：阻断=无已采纳需求、验收 >4000 字、单需求验收 >100、生成描述 >20000；警告=需求缺验收、孤立验收、未归属已采纳约束/风险、待处理提议。有警告需 `acknowledgeWarnings`，阻断不可确认绕过。
- 定稿生成不可变版本快照；生成与 Fork 的标题、种子、节点、状态、顺序全部取快照。旧版本不受当前草稿改名/修改影响。
- Fork：复制节点并重映射 ID、mergedIntoId，保留 sortOrder；重置轮次/批次/票数/软删字段，记录 `forked_from_version_id`，新风暴阶段 structure。
- 从版本生成任务：只有 accepted requirement 映射为任务并按已采纳需求父子关系嵌套；accepted acceptance 归最近 accepted requirement 祖先成为标准；已采纳且归属该需求的 constraint/risk 按稳定顺序追加任务描述；其他类型/未采纳忽略。可按需求跳过子树、覆盖标题、设置优先级、是否人工复核，可关闭约束/风险上下文。写入 generation / generation_tasks / links 和一次可回滚任务审计；生成失败整事务回滚。
- 生成幂等：同 requestKey 重试返回同批次；参数不一致/任务已回滚则拒绝；同版本+父任务默认 STATE_CONFLICT（可显式 allowDuplicate 再生成）；升级前无 generationId 的 links 是历史生成。
- 单步撤销：仅最近 UI 节点操作，全节点 before/after 必须匹配，无重做；定稿/生成/归档变化清槽。软删除保留行与 links，不提供回收站。
- 投票为 UI-only 本地单用户票数 0–99；相似合并仅提示（同类型 proposed，规范化后相同或字符 bigram Dice ≥0.72），须人确认，来源标记 merged 并转挂 proposed 子节点，正文 ≤20000。

## 6. 模板与批量拆解

### 模板

- 从任务子树另存：保存标题、描述、优先级、blockDeep、验收标准（内容与人工标记），不保存状态/ID/截止时间。
- 改名、删除仅界面可做；应用模板仅界面可做。
- 应用到父任务（或根）时生成整棵子树，全部 `pending`，验收标准 `pending`。
- 应用模板写任务聚合审计，可回滚。

### 批量拆解

- 支持 Markdown 列表（`-`、`*`、`+`、数字列表）与缩进大纲，忽略空行；
- 复选标记 `[ ]` / `[x]` 会被剥除；
- 首行有效内容作为缩进基准；缩进小于基准报错；
- 列表项缺少内容、内容超过 500 字、节点超过 500、层级超过 16 都逐行报错；
- 任何错误使预览 `ok=false`；写入时解析失败会抛 `VALIDATION_FAILED`，不写入任何任务；
- 预览成功后可一次性写入，写一条任务审计。

## 7. 证据与附件

- 证据类型：note / link / file；可挂在任务上，并可选关联同任务的问题或验收标准。
- REST / MCP 只能写 note/link；文件只能由界面通过文件对话框选择。
- 链接只允许 http/https。
- 附件限制 25MB；写入 `artifacts/<artifact-id>/<安全文件名>`，记录 original_name、MIME、大小、SHA-256 和相对路径。
- 删除证据时，如果附件不再被其他证据引用，删除附件行并清理文件。
- 删除任务时清理其证据引用的无引用附件。
- 证据写入不参与回滚快照。

## 8. Git

- 任务可绑定本地 Git 仓库（任务树子树继承最近祖先绑定）。
- 只执行只读命令：`rev-parse`、`log`、`show`；不执行任何写仓库命令，不经过 shell，带超时和输出上限。
- 记录提交时校验 commit 存在，解析完整 SHA、分支、主题、作者、提交时间与 numstat 统计；同一任务同一 SHA 幂等。
- Git 绑定、提交记录与调用日志不参与任务回滚快照。

## 9. 审计与回滚

每个写操作写一条审计，含来源、操作者、实体、动作、摘要与快照。

### 快照范围

受影响任务的所有聚合字段：

- 任务行；
- 验收标准；
- 问题及问题标准；
- 任务的直接依赖列表。

### 回滚语义

回滚某条快照日志时：

1. 该操作新建且当前仍存在的任务被删除（子树内的新建任务一起删除）；
2. 操作前存在的任务被恢复（被删除的会被重建）；
3. 验收标准、问题及问题标准、依赖恢复到 before 快照；
4. 回滚本身写一条新的任务审计，因此可以继续回滚这次回滚。

### 冲突拒绝

- 新建任务后来出现子任务、外部新依赖、证据、Git 仓库/提交、验收提交、问题验证记录时，拒绝删除该新建任务；
- 要恢复的任务其父任务或依赖在回滚后不存在时拒绝；
- 回滚会覆盖操作后后续修改时，预览给出警告（“回滚会覆盖此后修改”）；
- 无任务快照的日志（证据、模板、头脑风暴、设置等）不能回滚。

证据、Git、日志、验收提交、问题验证等不参与快照恢复；相关缺失关联会被数据库外键策略清空或保留。

### 修订号与乐观并发（M2-02）

- `tasks.revision` 与 `issues.revision` 是真实持久化的正整数，迁移 `0015_task_issue_revisions` 为旧库补列并统一从 1 起算，数据库 `CHECK (revision >= 1)` 兜底；在线 Task/Issue DTO 始终返回修订号，旧审计快照缺少 `revision` 时仅在读取历史快照时按 1 解释。
- 实体自身字段的成功写入在同一事务内递增修订号：任务创建为 1，编辑、进度、状态/验收提交、移动与同级 `position` 重排、依赖更新时间等任务行写入均递增；问题创建为 1，编辑、验证等问题行写入均递增。回滚也是新写入，现有实体从当前修订号递增，恢复已删除实体从快照基线递增，绝不把修订号恢复成历史旧值；回滚差异/警告比较忽略修订号。
- Core `mobile` 门面的任务/问题/进度/问题/证据写入只接受可信设备操作者并自行构造 `source=mobile`、`actor`、`deviceId`；请求经过共享移动契约严格 Schema，客户端夹带 `source`/`actor`/`deviceId` 或未知字段返回 `VALIDATION_FAILED`。网关支持的写入把期望修订号传入 Core 服务，在 `runWrite` 事务内、任何业务写入之前比较交换；不匹配返回 `REVISION_CONFLICT`（本地 REST/错误映射为 HTTP 409）并带 `details.currentRevision`，零业务写入，客户端须刷新后由用户决定重试。最新修订号下的非法状态迁移仍返回 `STATE_CONFLICT`，不与修订冲突混用。
- 桌面 UI/REST/MCP/FCVM 写入无需提供期望修订号仍保持原调用兼容，但同样推进修订号；`ui` 专属人工验收、`fatal/serious` 问题人工复核与交付门禁边界不变。

### 移动幂等与受限查询（M2-03）

- `mobile_idempotency` 是独立于业务表和任务回滚快照的移动成功结果表（迁移 `0016_mobile_idempotency`），主键/作用域为 `(device_id, method, path, idempotency_key)`，保存请求内容 SHA-256、原 HTTP 状态码、响应 JSON、创建时间与过期时间；不保存 Token 或秘密。成功结果至少保留 24 小时。
- 任务创建、任务进度、问题创建、文本/链接证据创建在 Core `mobile` 门面统一走幂等包装：`runWrite` 同一 SQLite 事务先清理过期记录、按作用域查找已成功结果，再执行业务写入并持久化结果；业务失败/事务回滚不留下幂等成功记录。相同键+相同请求哈希返回原结果并标记 `replayed`（保留原 `statusCode`），不重复业务写入/审计/事件，且先于修订号检查；相同键+不同请求哈希返回 `IDEMPOTENCY_CONFLICT` 且零写入；过期后同键重新执行并替换。`POST /tasks` 的 `parentId:null` 与省略在哈希与执行中按等价处理。
- Core 写入是同步事务；若 Gateway/RPC 调用超时导致结果不确定，由传输/网关层在 M2-04 返回 `RESULT_UNCERTAIN` 并要求刷新核实，不自动盲目重试。因为结果与业务写入原子提交，调用方用相同幂等键/内容重试时：已提交返回原结果，未提交则安全地首次执行。
- Core `MobileQueryService`（通过 `core.mobile` 门面暴露）提供 Dashboard、关注项、动态、任务列表/树/详情、问题列表/详情、证据分页、Git 证据、认知会话/详情/周期、Gate 概览/历史/详情、审计列表/详情查询，直接输出 `@flowtask/mobile-contracts` 白名单 DTO；每个入口按所需能力默认拒绝，Gateway 仍须在传输层完成设备认证与能力检查。Gateway 不查询数据库、不聚合任务行；手机统计不虚构项目数/Agent 在线/进程存活。
- 查询口径：Dashboard 任务计数按真实状态，`blockedByDependencies` 仅统计待办/进行中且存在非 completed（含 cancelled）直接依赖的任务；`severeOpen` 仅 open/in_progress 且 fatal/serious；关注项为 issue_open、issue_in_progress、unmet_dependency、manual_review_pending；动态/首页最近动态同口径且只来自允许类别的真实审计摘要。分页以不透明游标稳定排序，所有列表/数组在 Core 按契约上限截断/限制（任务树 500 节点、详情摘要 100/50/50、问题详情 100/100/200、证据/列表默认 20 最大 50、Git 默认 50 最大 100、Gate 数组 1000）。`maxDepth`/limit/游标非法返回 `VALIDATION_FAILED`，当前实现同步查询，RPC 超时由 Gateway 统一处理。
- 输出脱敏：审计列表/详情仅投影摘要字段，不读取或返回 before/after/设备内部 ID；活动不包含 device/brainstorm 等不支持类别；Gate 概览/历史/详情不返回 policy/policySnapshot/workspaceRoot/命令/环境/输出位置/原始 stdout/stderr/原始证据 content/检查 details；文件证据不返回 content/relativePath；认知详情不返回 policy/triggerKey 等内部状态；系统生成的摘要、错误摘要、Gate 证据结论/摘要统一做路径隐藏与长度上限；无法从权威服务得到的记录不展示。`state.execution.lastReportedAt` 取最近内环上报时间，`dataUpdatedAt` 取状态快照时间，不表示进程在线/存活。

### 移动 Gateway REST 传输边界（M2-04）

- Gateway 仅在唯一 Fastify HTTPS 实例注册 `/mobile/v1` 冻结的 28 条 REST 路由：2 条配对路由无设备 Bearer，其余 26 条先由 `MobileDeviceAccessService.authorizeRequest` 做 Bearer 认证、到期/撤销状态与路由能力检查，再校验空查询/白名单查询/路径 UUID/严格请求体；缺失或无效设备凭证返回 401，能力不足 403，已被撤销设备返回 `DEVICE_REVOKED`。`/projects`、`/agents`、问题验证/编辑、文件证据、Gate/FCVM/Runner 控制端点不注册并返回统一 404；WSS `/mobile/v1/events` 留待 M2-05，届时沿用同一鉴权服务、权限复核、到期/撤销状态与连接登记/关闭机制。
- Gateway 业务读写只经主进程 `createMobileCoreClient(core)` 白名单适配 Core `mobile` 门面的 23 个方法（5 写、18 读），不直接打开 SQLite、不导入 Drizzle/Repository/CoreContext 或通用 RPC。移动写入的可信操作者只取自已认证设备上下文（`deviceId`、`deviceName`），客户端请求体的 `source`/`actor`/`deviceId` 等未知字段由共享严格校验器拒绝；Core 生成的移动审计保持 `source=mobile` 与设备归属。
- REST 成功响应先经共享 `@flowtask/mobile-contracts` 严格校验器验证 DTO、再检查 UTF-8 JSON 不超过 1 MiB（超限返回 413 `RESPONSE_TOO_LARGE`，不截断）；Core 返回的任务/问题/证据写入结果为手机白名单 DTO，不返回 Core 原始行。`GET /connection` 只列出已实现且当前设备已授予的能力；配对领取成功只返回冻结 DTO 的设备公开字段。
- 所有响应带服务端生成 `X-Request-Id`（`req_` 前缀），错误体为 `{error:{code,message,requestId,details?}}`；Gateway/Core 失败文案与状态码来自移动错误白名单，未知异常只返回 500 `CORE_OPERATION_FAILED`，不返回原始 message/details/堆栈、SQL、路径或 Token。冲突仅可透传正整数 `details.currentRevision`；429 带 `Retry-After` 秒数。
- 请求体由传输层限制为 256 KiB（超限 413 `REQUEST_TOO_LARGE`），分页/树深度/游标/字段长度上限来自共享契约；`POST /tasks`、`POST /tasks/{id}/progress`、`POST /issues`、`POST /tasks/{id}/evidence` 强制有效 `Idempotency-Key` 并经 Core 幂等事务，重放保留原状态码并增加 `Idempotency-Replayed: true`；`PATCH /tasks/{id}` 走 `expectedRevision` CAS，不伪装幂等。
- 移动 Gateway 对每次 Core 调用默认设置 15 秒超时：读调用超时或 Core/后台不可用返回 503 `HOST_UNAVAILABLE`；写调用超时返回 504 `RESULT_UNCERTAIN`，不自动重试，手机刷新核实后可由用户以相同幂等键重试。认证业务请求按设备和来源 IP 各自滑动窗口限流（默认各 120 次/60 秒），超限返回 429 与 `Retry-After` 并写脱敏 `gateway.rate_limited` 安全日志；配对挑战与领取仍使用 M1 更严格限速。

### 移动 Gateway WSS 事件通道（M2-05）

- `/mobile/v1/events` 只通过同一 Fastify HTTPS 实例的 Node `upgrade` 事件升级为 WSS，与 REST 共用 TLS/CA/证书链/有效期/IP SAN 策略、设备安全存储和 `MobileDeviceAccessService` 鉴权。Upgrade 仅接受 GET、空查询串与 `Authorization: Bearer <device-token>`（不接受 URL 查询 Token/Cookie/桌面 Token）；先认证（设备固有 `device:read`）再升级，缺失/无效/过期/已撤销设备在升级前以统一脱敏 JSON 错误拒绝；未知路径拒绝。不存在可读写业务数据或控制类的 WSS/额外 REST 路由。
- 已认证连接逐条经 `access.registerConnection` 登记、逐事件发送前 `access.revalidateContext` 复核当前权限；撤销/到期以 `4401` 关闭该设备全部连接，权限集合变化以 `4403` 关闭并要求重连刷新，关闭移动访问/网关停止以 `1012` 关闭，协议违例/入站数据/空闲超时以 `1008` 关闭。超限连接在升级前返回 429 `RATE_LIMITED` 与 `Retry-After: 5`。
- 主进程安全限额（仅内部/测试可覆盖，手机不可配置）：每设备最多 3 条 WSS、全局最多 64 条；单条入站/出站 JSON 消息 4 KiB（协议库硬帧上限 64 KiB 用于阻止无界帧，超过应用层入站上限由 Gateway 以 `1008 message_too_large` 拒绝）；心跳周期 30 秒、90 秒无 pong/活动以 `1008 idle_timeout` 关闭；慢客户端待发送缓冲超过 64 KiB 时断开。入站数据帧不存在业务订阅/控制语义：客户端发送任意文本/二进制帧立即以 `1008` 关闭，不能通过主题/事件名扩权、订阅或要求重放。
- Core 领域事件由桌面主进程 `core.onDomainEvent` 转发给移动事件中枢，仅投影 6 类资源事件（`tasks.changed`→`task.changed`、`issues.changed`→`issue.changed`、`evidence.changed`→`evidence.changed`、`git.changed`→`git.changed`、`cognitive.changed`→`cognitive.changed`、`delivery_gate.changed`→`delivery_gate.changed`）；brainstorms/templates/logs/settings 等不外发。资源事件固定 `resourceType` 并携带 Core 事件实体 UUID；`tasks.changed` 展开 `scopeTaskIds` 中受影响的唯一任务 ID（空作用域不伪造任务 ID）。每个映射事件同时产生 `dashboard.changed`/`activity.changed`（`resourceType/resourceId` 均为 null）；每个通知生成独立 UUID `eventId`，`occurredAt` 取 Core 事件时间，只含这五个白名单字段，不携带标题/描述/action/actor/Token 等载荷。领域事件最多产生 50 条任务资源通知；1.0.0 不保存事件、不提供 cursor/持久回放，断线期间事件不补发；重复/乱序/漏收均由客户端按失效语义统一刷新 REST 事实。Core 验收失败自动创建的问题按每个问题 ID 发出 `issues.changed`，使手机能正确失效对应问题资源。

## 10. 到期提醒

- 主进程每 30 秒检查 `due_at <= now` 且状态为 pending/in_progress 的任务；
- 每个 `(task_id, due_at)` 只通知一次，`notification_logs` 唯一索引兜底；
- 设置中关闭系统通知后不再触发系统通知，但托盘待到期数量仍会更新；
- 点击通知聚焦窗口并打开对应任务。

## 11. 模板/事务与事件

写事务提交后发出领域事件（tasks / issues / evidence / git / brainstorms / templates / logs / settings）。Electron main 转发给所有窗口，渲染层失效对应查询，所以外部 REST/MCP 写入会在 UI 实时出现。

## 12. FCVM 认知规则

- 任务树仍是唯一工作结构与调度真相；认知会话只保存根任务、目标快照、策略与认知解释，不维护第二套任务状态。
- 认知会话状态：`created → running → waiting / escalated / halted / completed / failed`，`paused` 可恢复。`waiting` 在唤醒条件满足（领域事件或定时器）后恢复；`paused` 只能通过明确恢复操作继续；`completed` 必须通过根目标成功条件检查（根任务子树全部 `completed` 且无 `open/in_progress` 问题），且根任务存在强制交付策略时还必须通过当前快照的 Delivery Gate（见第 14 节）。
- 认知决策：`continue / wait / retry / reassess / escalate / halt / complete`。`halt`/`completed`/`failed` 为终态；`halted` 只停止认知会话，不取消任务、不回滚数据。
- 内环是任务事实的只读认知投影，只产出 `idle/ready/executing/feedback/blocked/completed/failed` 7 个状态，不是任务状态；不得写入任务 `status`。执行者继续通过现有 `submitAcceptance`、`submit` 等既有通道推进任务事实。CONTROL 只写认知状态与建议，VERIFY 是写后一致性校验 + complete 成功条件/交付门禁复核，不宣称验证外部业务效果。
- 事件：`DomainEvent` 带稳定 `id` 与可选 `scopeTaskIds`；四类 FCVM 相关事件由发送点带作用域（move 含旧/新父，delete 含旧祖先与依赖者，rollback 等传 `[]` 全局）；桌面运行时 40ms 去抖后一次调用 `handleDomainEvents`，Core 按子树/根 id/外部依赖反向/旧上下文筛选相关会话，每个会话每批最多一轮 `event` 周期；批次幂等键为事件 id 排序哈希。`state.perception.factsHash`（排除 observedAt）与上一轮相同则 `event`/`recovery` 直接跳过，不写记录、不增 cyclesRun/revision；旧状态缺指纹首次照常跑一轮补齐。
- 重试：`CognitiveExecution.retryByTask?` 按 taskId 持久化 `{retriesUsed,nextRetryAt,basisFingerprint}`；`attempt`=该任务 retriesUsed+1；活动任务切换不丢其他任务账本；旧状态按旧 execution 当前任务初始化；`resume` 从 escalated 只重置当前任务。只有事实相对上次重试 basis 变化才消耗一次预算；退避到期无新事实时：上一轮为 retry → `wait retry_awaiting_activity`（wakeKind event、四类事件、wakeAt=now+stallThreshold、resetStallBaseline），观察窗口仍无活动且已停滞 → `escalate retry_not_attempted`，否则等待到停滞复核点；预算耗尽仍升级 `retry_budget_exhausted` / `stalled_retry_budget_exhausted`。默认策略 `maxRetriesPerTask=5 / retryBaseDelayMs=60000 / stallThresholdMs=900000(15min) / maxCyclesPerSession=1000`；`0013_delivery_gate_terminal_latch` 在 v2.6.4 升级时一次性把仍非终态且策略完全等于旧默认值（3/60000/900000/1000）的会话预算改为 5，不修改状态、已用次数、nextRetryAt 或暂停/升级标记，不补发错过的重试也不自动恢复；已有自定义策略与终态历史会话保留旧 policy。周期总数受 `maxCyclesPerSession` 限制；因 `cycle_budget_exhausted` 升级的会话不可恢复，需要新建认知会话。
- 停滞：基准取任务子树内任务、验收提交、问题、证据、Git 提交的最新活动时间与会话开始/人工恢复时刻（`stallResetAt`）的较晚者；超过 `stallThresholdMs` 无活动视为停滞，按门控预算重试或升级。旧任务首次启动会话或人工恢复后从新的基准重新计时；退避后 `resetStallBaseline` 给新的完整观察窗口。
- 任务树结构、依赖或验收标准定义变化、人工请求重新评估时，决策为 `reassess`，同一轮后自动进行一次跟进评估并保留两条周期记录。
- 等待条件：`blocked_by_dependencies`、`unresolved_issues_waiting`、`manual_review_pending` 等以领域事件唤醒，并保存停滞复核时间；`retry_backoff` 以定时器唤醒至 nextRetryAt；`retry_awaiting_activity` 以事件唤醒（上一轮 retry 后的完整观察窗到点也会定时复核并可能 `retry_not_attempted`）。
- 认知写入来源为 `fcvm`；人工验收边界不变：`requireManualReview` 标准只能由 `ui` 来源以非 `ai_self` 模式标为通过，`fatal/serious` 问题禁止 `ai_self` 验收。
- 认知表不建立对任务的级联外键，任务删除/回滚不会删除认知会话与历史；认知历史不参与任务回滚快照。
- 重启恢复：Core 先恢复交付门禁（未完成 execution 标 interrupted，过期 PASS 失效并保持需要重新验证，不自动重开完成周期），再 `recover` 认知运行时对所有 `running/waiting` 会话重新感知（不要求 wakeAt 到期，waiting 的 recovery 始终允许）；事实指纹相同则跳过不写周期；状态行缺失时先从最新检查点恢复认知状态，再重新感知事实；自动 `created` 会话仍补启动；`Verify` 与 `completed` 检查始终以任务事实与当前有效门禁为准。
- 指标与保留：`evidenceCoverage.criteriaWithEvidence/criteriaCoverageRatio` 按 `evidence.criterionId` 去重（标准数分母 0 时为 0），任务级 `coverageRatio` 分母 0 时也取 0；风险/稳定性是规则启发式信号。每会话保留最新 500 个 `cognitive_cycles`，更早周期及其 cycle 关联 decisions/signals/checkpoints 由外键级联清理（audit/tasks/session/state 保留，seq 不回退）；升级本身不立即删历史，新周期写入时才修剪。
- 会话互斥：未结束状态 `created/running/waiting/paused/escalated` 的会话根与候选根存在祖先/后代重叠时，`createSession` 抛 `STATE_CONFLICT`（提示先继续/终止/恢复）；自动触发在准备新建前遇重叠 skip `overlapping_session` 并审计；兄弟子树允许、halted/completed/failed 不阻塞、历史重叠仍可读。
- 只读消费通道：`get_next_task` 非空结果按需附加可选 `cognitiveGuidance`（祖先根活跃会话最后决策/理由/等待原因/wakeAt/requiresHuman），只读不写库不推进周期、不新增认知工具；桌面升级 `cognitive.cycle.escalate` 在通知开关开启且平台支持时发通知（根目标标题+waitReasonText 截断 220），点击经 `IPC_OPEN_COGNITIVE_CHANNEL` 打开 `/cognitive?session=<id>`；侧栏显示 escalated 的“待人工 N”。
- 所有认知周期、决策、信号、检查点通过 `packages/core` 认知服务写入并写审计；MCP 固定 8 个工具，其中 `manage_delivery_gate` 只用于交付门禁证据提交/状态查询，不是 FCVM 认知控制面。
- MCP 自动触发 V2（详见 [FCVM 自动触发 V2](fcvm-auto-trigger-v2.md)）：任务相关的 MCP 成功写事务在 Core 内产生 `cognitive_trigger_outbox`（规范化 cause + batchId），同一事务多事件合并；只读、`manage_brainstorms`、失败/回滚、Delivery Gate 更新与 普通 UI/REST 写入不产生 outbox。提交后同步只做授权/查重/目标观察/创建 `created`、复用或跳过；后台工作器异步 `start` 与重试，写请求不跑认知周期。
- 根控制 `cognitive_root_controls.mode(auto|manual)` + 会话 `controller(auto|user)` + 目标周期 `goalEpoch/goalPhase` 分离：`manual` 关闭该树自动创建/补启动/复用并暂停自动事件/定时推进；人工接管自动会话置 `controller=user` 冻结自动推进，交还自动置回 `auto` 且要求根为 `auto`；rearm 重置本周期自动尝试/退避/失败计数并取消旧待处理作业；`paused` 等恢复、`escalated` 等人工、`halted` 需 rearm、`failed` 在预算/退避内替代、`completed` 本周期不新建、`root_goal_completed/goal_inactive` 跳过。目标从 achieved/inactive 重新 active 时 `goalEpoch++`、归档旧周期未结束会话并重置预算。
- `origin` 只保留创建来源（manual/mcp-auto），自动新建会话为 `controller=auto`；手动新建为 `controller=user`，自动不抢占/不补启动，但用户手动 start 后仍按既有事件/定时语义运行；根 manual 可冻结整树。新会话（手动/自动）只能以当前顶层根为锚点；跨树 move/改父级使未结束会话锚点不再是顶层时转为 `superseded(goal_scope_changed)`，不改 `rootTaskId`；删除根/子树 `goal_removed` 并取消排队作业；同根重排不影响。
- 单主约束：任意祖先/后代重叠的未结束会话（created/running/waiting/paused/escalated，含手动）至多一个；自动冲突跳过并写诊断 `scope_occupied/user_controlled/manual_session`，手动新建冲突 STATE_CONFLICT；历史重叠只读不自动推进；`superseded` 为终态，不算用户终止。
- 失败/幂等/审计：`cognitive_trigger_outbox` 随业务事务提交/回滚；`cognitive_automation_jobs` 持久化作业状态、尝试次数、nextAttemptAt/leaseUntil、结果与跳过原因；`start` 幂等，失败保留 `created`；自动重试最多 5 次（2s 起指数退避上限 60s）；每周期最多 3 个自动会话，全局待处理作业上限 1000（超限 queue_limit 跳过）。每次自动动作写 `cognitive.auto_trigger.*` 审计（来源 fcvm）；`cognitiveGuidance` 读通道不写库、不推进周期。旧库 0005→0006 备份后迁移，旧会话按 origin 回填 controller/goalEpoch1，v1 隐式永久跳过根显式写为 manual 以便可见恢复。

## 13. 设置与自动更新

- `config.json` 的 `preferences` 保存 `theme`、`notificationsEnabled`、`closeToTray`、`autoCheckUpdates`、`updateSource`、`fcvmAutoTriggerOnMcp`；旧配置缺少后三项时按 `autoCheckUpdates = true`、`updateSource = auto`、`fcvmAutoTriggerOnMcp = true` 补齐，不得因缺少字段阻止应用启动。
- 自动更新属于桌面运维能力，不写入 SQLite，不参与任务调度、验收、审计快照与回滚；更新状态只保存在主进程内存中，不新增 MCP 工具或 REST 控制端点。
- 更新源只有 GitHub（境外源）与 GitCode（国内源），安装包与更新日志来自对应版本的 Release，更新日志即该版本 Release 完整 `body`。`auto` 模式并发探测可达源并取最高稳定 semver 版本（必须高于当前版本）；按探测延迟排序下载候选，下载或校验失败自动回退；手动指定源时只访问该源。
- 只有通过 Release SHA-256 校验（附件 digest 与侧车一致、两个源同时提供时哈希一致、下载内容与侧车一致、启动安装向导前再次校验）的安装包才可执行；下载域名、协议、端口、路径与文件名均须符合白名单，校验失败或双源哈希不一致时拒绝更新并清理残留文件。
- 发现新版本后必须先由用户确认才下载；下载完成后经用户确认退出应用并打开 NSIS 安装向导。更新进程不静默执行下载内容，也不绕过用户确认。

## 14. FCVM 交付门禁规则

详细设计、检查目录、协议与信任边界见 [交付门禁](delivery-gate.md)。

- 策略按顶层根任务自动安装默认强制；缺策略在摘要、完成保护和数据库触发器均 fail-closed，不再解释成旧行为或允许完成。`development/bugfix` 强制且基础必检不可关闭；`custom` 只有桌面用户显式保存 enforced=false 才仅提示，缺配置不是这一例外。工作区默认从根/子树唯一 Git 绑定自动解析，不能确定时阻断 `workspace_unbound`；用户保存策略后成为 user 来源，自动流程不覆盖，恢复自动默认仍强制。外部 AI 仅可在用户明确提供绝对路径时经 MCP `bind_workspace` 绑定门禁工作区或 `bind_git_repo` 登记已有 Git 仓库；两者都只改绑定字段，不改检查、命令或模式，显式门禁工作区不被 Git 自动发现覆盖。不能允许未验证检查通过（`allowUnverifiedChecks=false`）；重复/交叉必检选检被拒。用户策略根任务不能被 move，自动策略根变成子任务时旧运行失效并由新顶层根接管；子任务会话的完成 guard 向上解析实际根任务策略。
- 策略覆盖必检/选检、工作区、快照 include/exclude、冻结 Runner 命令、超时与输出上限；每次保存版本递增并规范化派生 flags/指纹。仅 UI 人工审核通过/拒绝，其他来源不能提交；门禁没有跳过、强制 PASS 或 AI 人工裁决入口。
- 一次 DeliveryRun 绑定不可变快照哈希与策略版本。Git HEAD、已跟踪/未跟踪内容、Git 子模块 HEAD/工作树、非 Git 工作区、任务结构/依赖、子树外被依赖任务状态、验收、问题、证据、策略任一变化都会改变快照/事实散列；旧 PASS/证据保留但失效。v2.6.4 起按根任务持久化完成周期与终态锁（`0013_delivery_gate_terminal_latch`）：通过或用户取消后当前周期锁定，文件变化、普通字段/证据变化、重复事件、刷新与重启都不会自动创建下一轮，旧 PASS 失效只令 `completionAllowed=false` 并给出 `revalidationRequired` 与 `autoRevalidationSuppressedReason`；只有桌面主动 `retry`、用户/AI 明确改变有效工作区或保存策略，或工作真实退出完成态后再形成新的完成周期，才可再次自动验证。取消终态保留 `cancelled_at`，迟到评估与证据提交不能覆盖；事件准入在同一事务内完成，最多产生一个运行。运行日志不进入工作区快照。
- 必检 Runner/回归项没有可执行命令时进入 `blocked/configuration_missing`，不 skipped。核心事实检查（任务树/验收/证据/问题）绑定当前验收与证据；AI 报告只是候选证据，结论 fail、blocker/major finding、missing requirement、不完整结构或未覆盖 request.requirementChecklist（实际根任务验收标准）都不能通过。Core/AI/manual/runner 来源及 Runner execution/策略命令指纹受 evaluator 核验。
- 必检 Runner/AI 项仍 pending/running 时 run 保持 validating；必检人工未审为 blocked，全部终态后按 missing → failed → blocked → passed 判定。blocked、stale、cancelled、interrupted、failed、repair_required 都不等于 PASS，必检 skipped/invalid evidence 也不能通过；取消后的 Runner 检查保持 blocked，必须 UI retry 新 attempt。
- 失败项幂等关联原任务或创建 pending 修复任务+问题；不把已完成任务重置为 in_progress。修复使工作再次 ready 后新快照/新 attempt 验证；历史失败与修复记录保留。每个根任务最多一个开放 run，attempt 唯一，同快照/策略不重复尝试。
- 幂等：同 `(run, idempotencyKey)` 同内容返回原证据、不同内容冲突；旧 run/旧快照/旧 revision/迟到 execution 不能污染当前 run。取消/超时/中断/启动失败/spawn 失败/输出超限均为非通过可解释状态。
- DeliveryRunner 只执行用户冻结命令，`shell:false`、绝对可执行文件（Windows `.exe/.com`）、工作区边界 cwd、最小环境、超时、输出上限、完整输出散列与受限数据目录日志；全局并发 1、同 run 串行，超时/取消尽力终止整棵进程树（含脱离进程组后代）并限时落非通过终态；命令期间快照变化使结果失效。Runner 是当前用户权限下的信任内约束，不是 OS 沙箱，不宣称恶意代码隔离。
- FCVM 的 complete 在唯一 `completeSession` 的事务内先幂等补装默认策略，再实时重验最新 run/当前快照/策略版本/人工项；失败整体回滚、会话保持未完成，事务内触发的 stale 由回滚补偿独立持久化并创建新 attempt。数据库 `0005_delivery_gate_auto_enforcement` trigger 按实际顶层根解析策略并兜底直接 SQL：仅显式非强制用户策略可放行，缺配置或强制策略无当前 PASS 均拒写 completed。启动恢复自动补 start requested，先中断未完成 execution（包括 validating 无 execution 的未启动命令窗口），不自动重跑被中断命令，旧 PASS 不复活。
- 外部 AI 只能经 `manage_delivery_gate`（8 个 MCP 工具之一）提交 `ai_review`/`regression` 结构化报告、读取状态，或用 `bind_workspace` 绑定用户明确提供的绝对工作区；任务仓库可经 `manage_tasks(action=bind_git_repo)` 登记。正常首次验证由 Core 自动开始，`start_validation` 仅作恢复入口。deterministic/manual/environment 与最终状态不能由外部提交。REST 仅提供认证的查询/请求/开始/报告/取消路由，source 由传输层写入；策略、人工裁决与强制通过仅桌面 IPC。业务写操作的 MCP 返回可带只读 `deliveryGate` 下一步指引，MCP FCVM 自动开关关闭也不影响门禁自动强制；终态锁存在时外部 AI 不得自行或等待后台重开，只提示桌面重新验证或真实新完成周期。
