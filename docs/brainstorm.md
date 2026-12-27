# 头脑风暴设计（v2.5.4）

头脑风暴是“模糊想法 → 澄清/结构化 → 人工定稿 → 可追溯任务”的决策工作台。仅当用户已明确说出种子想法时，外部 AI 才可通过 MCP `create` 新建风暴与已接受的用户种子根节点；之后它只能提议，正式内容、定稿、生成和撤销均由桌面界面中的用户完成。

## 画布工作台布局（v2.5.1）

- 画布优先：页头只保留返回入口、标题、进行中/已归档徽标和操作按钮，不再重复显示种子想法摘要；种子想法仍是创建风暴时生成的根节点，“外部 AI 可在用户明确给出种子时新建、之后只能提议”的说明在提议箱和“画布说明”中保留。
- 阶段与进度固定在右侧栏标签页上方：四阶段切换、阶段说明、与最新版本的漂移、归档只读提示和可用时的单步撤销都在此区域，不随提议箱/大纲/版本/轮次/追溯标签滚动。
- 工具栏收敛为单行：搜索框、筛选按钮、显示数量、清除筛选和辅助入口。类型/状态/来源/轮次四类筛选在 Popover 中，以活动项计数提示；筛选仍同步作用于画布、大纲与提议箱。节点操作和外部提议的完整说明移入“画布说明”Popover，不再常驻占用画布高度。
- 右侧栏可收起/展开，选择会写入 `localStorage`（`flowtask.brainstormAsideCollapsed`）；无保存偏好时 1280px 及以上默认展开，低于 1280px 默认收起。侧栏收起时，工具栏的“阶段与进展”Popover 提供同一份阶段/漂移/只读/撤销内容，并以 Esc/关闭按钮归还焦点。
- 该布局调整不改变节点、版本、任务链接、审计或 IPC 数据；不新增数据库迁移、契约字段、MCP 动作或 REST 写接口。

## 思维导图画布与共享主题（v2.5.4）

- 未手工定位的节点由共享的纯布局函数排版：单根居中，一级分支按子树高度并保持原顺序在左右两侧连续分组，后续层向外展开；多根按外接矩形装箱。悬空父引用按根处理，自引用和环先取稳定生成树，排版不丢失节点。
- 卡片规格为 272×156，正文最多三行，全文仍可在编辑对话框查看。根节点使用中性强调，一级分支的低饱和强调色沿侧条、类型标签和连线继承；类型有图标与文字，状态用徽标、实/虚边框、删除线或降饱和共同表达，不只靠颜色。
- 检索和筛选只隐藏卡片，坐标始终基于完整节点集；不会把筛选结果重新当作森林。`positionX/Y` 都存在时继续使用保存的手工位置，自动布局不写数据库；拖动保存、刷新恢复和修订语义不变。
- 画布拥有独立的 `ft-canvas-*` 语义变量，浅色统一为 `#f6f6f3`、深色为 `#18191c`，不再复用或透出宿主偏蓝的页面底色。桌面端、DSH 的 `data-ds-dark-theme`、点阵与控制件同步；窄画布容器隐藏会遮住节点的缩略图。
- 大图首屏以根节点和一级分支为中心，缩放保持在可读范围；宽图不会先缩小到不可辨认，已有“适应画布”控制仍可查看全图。初始化、同步和数据更新不会反复重置用户当前视口。
- 搜索框使用专用结构和内边距，DSH 通用输入框样式只作用于配对与新建表单。桌面端与 DSH 的图标右缘到文字起点均有 8px 间隔，不依赖会被宿主覆盖的 Tailwind 工具类。

## 阶段、草稿与版本

- `stage`（idea / clarify / structure / finalized）由人推进，定稿动作把阶段设为 finalized。任何后续编辑不会偷偷修改阶段。
- 是否可信由独立的 **drift** 表示：`never_finalized`、`clean` 或 `dirty`（新增/移除/修改计数），基于当前存活节点与最新定稿版本的正式字段比较。忽略坐标、时间戳、轮次、提议批次、票数、拒绝理由等辅助字段。
- 定稿把完整节点图保存到 `brainstorm_versions.snapshot`，不可修改；新版本只追加。旧快照没有 `sortOrder` 时按原数组顺序兼容读取。
- 生成任务与 Fork 完全使用所选版本快照中的标题、种子、节点内容、状态、关系及顺序；重命名或修改草稿不影响旧版本可复现性。

## 读写与权限

- MCP `manage_brainstorms` 支持 `list / get / create / propose_nodes`：`create` 仅当用户已明确给出种子想法时可用，创建 `active / idea` 风暴与已接受用户种子根节点，种子内容必须来自用户，标题可概括，超时重试前先 `list` 查询；外部 AI 仍不能凭猜测调用或改状态，其他节点仍只能以 `proposed` 提议。REST 仍只有查询与 `POST /api/brainstorms/:id/nodes` 提议，不提供新建风暴。
- 所有界面写操作只通过 Electron IPC 白名单或经单独配对授权的 DSH 画布桥，由 Core 校验 `source=ui`；桥使用独立凭据并由服务端确定 `dsh:<客户端>` 审计操作者，普通 REST/MCP 令牌不能调用它。外部来源（除用户明示种子的 `create` 外）仍无法采纳、拒绝、编辑、定稿、投票、合并、移动、删除、撤销或生成任务。
- `status=archived` 为只读：禁止任何修改风暴、节点、轮次、投票、定稿与生成任务，也拒绝外部提议。可以读取、预览、差异与 Fork；Fork 生成新的 active 风暴。先取消归档才能继续写。**v2.6.0 唯一例外**是桌面 UI 可删除整条风暴（不删节点或改内容），见下文“整条软删除”。
- `get` 保持供 MCP 读取完整版本；桌面使用轻量 `overview`（版本摘要、drift、readiness、rounds、generations、links、nodes、undo）并按需调用版本/差异接口。

## DSH 同步与修订（v2.5.2）

- `Brainstorm.revision` 是单调修订；所有 `source=ui` 的修改命令携带 `expectedRevision`，Core 在写事务内校验，缺失或过期返回 `STATE_CONFLICT`（details.code=`BRAINSTORM_REVISION_CONFLICT`）且零写入。成功修改在同一事务内递增；失败请求与返回 `reused=true` 的生成批次不递增。
- 外部提议（MCP/REST）与归档等状态变化也递增修订。修订不参与版本快照、drift 比较和任务生成语义。
- 桌面页和 DSH 工作台共用 `@flowtask/brainstorm-workbench`。DSH Host 持有与桌面画布桥配对的独立凭据；客户端只调用经 DSH 鉴权的同源路由，浏览器代码不接触桥凭据。
- 提交后 DomainEvent 经桥的 SSE 失效通知、DSH Host 的长轮询传到另一端并重取快照；通知不要求必达，重连后以快照为准。写请求不自动重试；表单打开期间锁定修订基线，冲突时不覆盖新数据。
- DSH Host 只提供画布需要的查询（含最小任务选项）和现有界面操作，不提供通用任务 API，不新增 Agent Tool。MCP 仍固定 8 个工具，`manage_brainstorms` 仍为 `list / get / create / propose_nodes`，其中 `create` 只允许用户已明确给出种子想法的外部调用。

## 稳定顺序

- 每个节点有同级 `sortOrder`，创建追加、旧库迁移按原 `created_at,id` 回填；Fork 保留。节点坐标 `positionX/Y` 只用于画布，不影响顺序。
- 读取/快照/预览/生成按根与同级 `sortOrder` 的先序；同值以 id 兜底。拖拽只改坐标，不改变 `sortOrder`。

## 定稿准备度

- 阻断项：没有已采纳需求、验收要点 >4000 字、单需求验收 >100 条、生成的描述 >20000 字、结构性错误。
- 警告项：已采纳需求没有验收要点、孤立验收要点、未归属到需求的已采纳约束/风险、存在待处理提议。
- `finalize` 返回 `acknowledgeWarnings` 语义：有警告但未确认会被拒绝；阻断项永远不能确认绕过。创建/编辑/采纳时就阻止超长验收内容，不延迟到预览。

## 生成批次与幂等

- `brainstorm_generations` 记录版本、父任务、requestKey、options、创建的任务和操作来源；`brainstorm_generation_tasks` 与 `brainstorm_task_links.generation_id` 关联实际任务。
- 同 `requestKey` 重试返回同一批次（`reused=true`）；参数不一致或该批任务已被回滚删除时拒绝。同版本 + 同父任务默认 `STATE_CONFLICT`（details.code=`BRAINSTORM_GENERATION_EXISTS`），可确认 `allowDuplicate` 再生成新批次；升级前没有 generationId 的旧 links 视为历史生成记录。
- 失败在事务中回滚，不留半批任务；生成的每个需求任务链接原始版本与节点。
- 预览选项可按需求跳过（连同其需求子树）、覆盖标题、设置 low/medium/high/urgent 优先级和人工复核；失败输出不可用选项。
- 已采纳且“最近已采纳需求祖先”为当前需求的 `constraint` / `risk` 会按稳定顺序追加到任务描述（“约束：”“风险：”）并可关闭；未归属的进入准备度警告。原需求多行内容保持描述。

## 轮次与 AI 引导

- 每个风暴最多一个未关闭轮次；轮次有唯一 `roundNo`、lens、标题、存库的 prompt、创建/关闭时间。
- 首批主持视角：diverge、clarify、risk、structure、custom、five_whys、first_principles、user_journey、devil_advocate。界面按阶段推荐并可复制提示词。
- 提示词由 Core 本地生成，不调用模型。外部 AI 先 `get` 阅读完整图，再用 `propose_nodes` 提议，建议传 `roundId`。未传时若存在开放轮次则归入，否则“未分轮”；显式关闭/其他风暴轮次被拒绝。每次提议生成唯一 `proposalBatchId`。若用户明确说出种子想法，可先经 `manage_brainstorms(action=create, title, seedIdea)` 创建风暴，再 `get` 与提议；种子必须来自用户，创建后仍只能提议。
- 轮次开始/关闭只能 UI；关闭后不再接受新提议，历史轮次保留复盘统计。

## 提议审阅、编辑与合并

- 采纳可同时提交编辑后的 `type/content`；审计 before 保留原提议，`source=external` 不变。
- `acceptSubtree` 在一个事务中按深度接受根及全部 proposed 后代；父未采纳不能先接受子。拒绝理由可选，拒绝级联拒绝 proposed 后代；已合并/已删除节点不能采纳或继续挂子。
- 投票为单用户本地票数 0–99，只允许 UI 对存活 proposed/accepted 节点 +1/-1。
- 相似提议仅提示：存活 proposed 节点中同类型、NFKC 小写并去空白标点后完全相同，或字符 bigram Dice ≥ 0.72；不自动合并。
- 合并要求目标与来源均 proposed、同类型，目标不能在来源后代中；来源标记 `merged` + `mergedIntoId`，其 proposed 子节点转挂目标，主提议正文可编辑且 ≤20000 字；历史快照保留原状态。

## 节点编辑、软删除与撤销

- `moveNode` 只能移动存活 accepted 节点，目标为 accepted 节点或根，不能移到自身/后代；事务内规范化新旧同级 `sortOrder`。
- `deleteNode` 对节点及存活后代写 `deletedAt`；从实时读取、提议、定稿、生成、投票与搜索中排除，但行与任务 links 保留用于追溯/旧快照。不提供独立回收站。
- 单步撤销 `brainstorm_undo` 每个风暴一行，保存整组节点行的 before/after。新增/编辑/采纳/拒绝/采纳子树/合并/移动/删除等 UI 结构操作覆盖槽位；定稿、生成任务、归档变化清空。撤销前当前全部节点行必须与 after 完全一致（包括票数/坐标/外部新增导致的差异），否则 `STATE_CONFLICT`。撤销恢复 before 行并消耗槽位，无重做。

## 双向追溯

- `brainstorm.traceability` 按 nodeId 聚合所有 links（含历史版本、旧 links 与多个生成批次）的任务、状态、验收标准通过数、最新验收结果/时间；已删除/合并但仍被链接的节点标注当前状态，不返回已不存在的任务。
- `tasks.detail` 的 `brainstormSources` 给出风暴/版本/节点/批次与 `brainstormDeletedAt`；来源未删除时桌面任务详情可回跳风暴并聚焦节点，来源已删除时保留标题、版本与节点摘要并标记“已删除”，不提供死链接。

## 迁移与兼容

- `0007_brainstorm_foundations`：sortOrder、generations/generation_tasks、links.generationId、updatedAt 索引；旧 links 的 generationId 为 null。
- `0008_brainstorm_collaboration`：rounds、roundId、proposalBatchId、rejectionReason。
- `0009_brainstorm_traceability`：voteCount、mergedIntoId、deletedAt、brainstorm_undo。
- `0010_dsh_brainstorm_bridge`：`brainstorms.revision`、`dsh_bridge_clients`（凭据哈希、创建/最后活动/撤销时间）。
- `0011_brainstorm_soft_delete`：`brainstorms.deleted_at`。旧数据为 NULL；升级不删除节点、版本、轮次、生成批次、任务链接或审计。
- 启动沿用自动备份、事务和迁移清单幂等；旧版本/旧 links/审计保留。升级后旧快照按数组顺序补 sortOrder，不造成假 drift。

## 规模与列表

- `brainstorm.list` 按 `updatedAt,id` 倒序并使用同字段游标；`brainstorm.counts` 返回 all/active/archived 总数；桌面“加载更多”按游标翻页。
- 列表节点/版本统计一次聚合查询完成，不再逐行 4 次 SQL；`overview` 不返回完整快照，查看版本/差异时按需读取。

## 整条软删除（v2.6.0）

- 用户确认的口径：删除“已归档/未归档（进行中）的种子想法”即**删除整条头脑风暴**，不是只删根节点或清空文本。桌面 UI 在“全部 / 进行中 / 已归档”列表卡片与画布页头提供入口，经确认后调用仅 UI 的 IPC `brainstorm.delete({ brainstormId, expectedRevision })`，返回 `{ id, deletedAt }`。
- 删除允许 active 与 archived；归档状态仍只读，仅这一项整条删除是例外。需带必填 `expectedRevision`，过期/重复请求返回冲突或 NOT_FOUND；不新增 REST 路由、MCP 工具、MCP 动作或 DSH 画布桥 capability，共享工作台仅在桌面宿主传入回调时显示删除。
- 同一事务中给 `brainstorms.deleted_at` 写 ISO 时间、`revision+1`、清 `brainstorm_undo`、写 `brainstorm.delete` 审计并发出 `brainstorms.changed` 领域事件（action=`brainstorm.delete`，同时失效任务/任务详情缓存以更新来源标记）。节点、版本、轮次、生成批次与任务链接行全部保留。
- 普通 list/counts/get/overview/traceability/版本读取与所有写入一律把 `deleted_at IS NOT NULL` 的风暴视为不存在；外部迟到提议、节点建改、归档更新、Fork、定稿与生成均被拒，不能复活。已生成任务保留，任务详情经直接来源查询显示 `brainstormDeletedAt` 且来源文案加“已删除”。
- v2.6.1 起 `brainstorm.similarGroups` 的 `similarProposals()` 读取入口同样调用 `requireStorm()`：已删除风暴经 IPC 与 DSH 画布桥查询均返回 `NOT_FOUND`；正常风暴的相似提议分组不变。
- 列表与计数按未删除行计算；删除画布后立即回列表。删除后的深链接显示“头脑风暴不存在或已删除”及“返回头脑风暴列表”，不重试死画布；UI 不提供恢复入口。历史版本、任务来源与审计保留用于追溯，但不再出现在正常风暴入口。
