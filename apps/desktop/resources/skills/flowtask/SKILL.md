---
name: flowtask
description: 当需要与 FlowTask 交互时使用：查看或领取任务、开始或更新任务、执行中实时汇报进度、记录证据、提交验收、处理问题、执行 FCVM 交付门禁验证，或按用户明确说出的种子想法新建头脑风暴并提交提议。通过 FlowTask MCP 工具完成，不要只在对话里更新进度。
---

<!-- managed-by: flowtask-skill -->

# FlowTask MCP 使用指南

FlowTask 是本机优先的任务调度中心。它通过 MCP 服务 `flowtask` 提供 8 个工具。客户端可能把工具显示为 `mcp__flowtask__get_next_task` 等带前缀名称；按工具的基本名识别。

## 何时使用

当用户要求查看、领取、创建、更新或验收 FlowTask 任务，记录执行证据、处理问题、同步工作进度，或为头脑风暴提交想法时，使用本 Skill，并按下面的顺序调用 FlowTask MCP 工具。任务与 FlowTask 无关时不要调用。

## 先确认工具可用

- 如果当前工具列表没有 FlowTask MCP 工具，明确告诉用户：FlowTask 的 MCP 尚未连接，请到 FlowTask 的“MCP 配置”页配置；不要假装调用成功，也不要凭猜测更新任务。
- 工具结果才是事实来源。不要臆造 taskId、criterionId、issueId 或验收结果。

## 调用节奏（必须）

- FlowTask MCP 工具调用必须严格串行：一轮只发起一个调用，收到结果后再发起下一个；禁止并行工具调用、批量调用或循环轰炸，禁止把多个 FlowTask 工具塞进同一个并行工具批次。
- 同一轮不要混发查询、写入、验收或证据；多个操作按依赖逐次执行。大结果先缩小范围或分页，避免并发拉取大任务树。
- 遇到 `CONCURRENT_CALL_REJECTED`、超时或连接暂时失败时不要立即重试；先等待前一个调用真正结束，必要时只读查询确认状态。禁止重复创建任务、风暴或验收记录。
- 正常调用 8 个 FlowTask MCP 工具即可，不要为了更快而同时开启多个 FlowTask MCP 会话或连接。

## 标准流程

1. 定位任务
   - 用户给了任务 ID：调用 `query_tasks(mode=detail, taskId=...)`。
   - 用户没有指定任务：调用 `get_next_task`。该工具只读，不改变任务状态；返回 `null` 表示没有可执行任务。
   - 不要只凭标题猜任务 ID。
2. 开始前先读详情
   - 从 detail 结果读取验收标准、依赖、未关闭问题、已有证据与 Git 关联。
   - 需要找其他任务时，再用 `query_tasks(mode=list)` 或 `query_tasks(mode=tree)` 缩小范围。
   - 只有确认任务可执行时，才用 `manage_tasks(action=update, taskId=..., status=in_progress)` 开始；被依赖阻塞的任务不要强行推进。
3. 执行中持续上报进度（必须）
   - 任务置为 `in_progress` 后，立即调用 `manage_tasks(action=report_progress, taskId=..., percent=..., note=...)` 上报起步进度和第一步动作。例如：`percent=10, note="已读完需求与验收标准，开始梳理实现方案"`。
   - 之后每完成一个可验证步骤就立即再报一次，不要攒到最后：现状梳理完、方案确定、改完一组文件、跑完测试或构建、修复一个问题，都要立刻上报。若你有自己的 todo 或计划列表，每完成一项就同步一次。
   - 发起安装、构建、全量测试、迁移等长耗时命令前，先上报“即将执行……”；命令结束后立刻上报结果。遇到阻塞、测试失败或方案调整时，马上报真实状态和下一步。
   - `percent` 是 0–99 的整数，按当前实际完成度粗略估计；100 只在任务完成时由 FlowTask 自动写入，执行中报 100 会被拒绝。`note` 用一两句话写清“当前阶段 + 已得到的结果 + 下一步”，不要写隐藏推理、密钥或无关内容。
   - 禁止在提交验收前集中补写多条历史进度。没有及时上报，FlowTask 界面只能停留在旧进度或“暂无进度上报”。
   - 上报进度不会改变任务状态，也不能代替验收；工作结束后仍要按下面的流程提交验收。
4. 正常执行工作
   - 创建任务用 `manage_tasks(action=create)`；调整层级用 `move`，依赖用 `set_dependencies`，验收标准用 `update_criteria`。
   - 用户明确给出项目仓库路径时，可用 `manage_tasks(action=bind_git_repo, taskId=..., path=...)` 绑定已有 Git 仓库：只登记绑定，不创建仓库、不提交、不修改工作树；下游任务沿用最近祖先绑定。不要猜路径或遍历磁盘，路径只能来自用户授权信息。
   - 把真实完成情况写进去，不要只回复“已完成”。
   - 只记录真实证据：`record_evidence` 支持 `note`、`link`、`git_commit`。附件上传只能由用户在界面完成，MCP 不提供。
   - Git 证据只在提交真实存在后记录；先完成提交，再传真实 SHA。
5. 提交验收
   - 完成后调用 `submit_acceptance`，覆盖该任务的全部验收标准；失败标准写 `rejected`，尚未确认的写 `pending`，并说明原因。
   - 提交失败必须按返回的问题修复后重试；只有返回通过，才能对用户声称完成。
   - 人工复核标准不能由 AI 标为通过；需要人工验收的部分要明确交给用户。
6. 处理问题
   - 验收失败自动创建的问题、已有问题都用 `manage_issues` 查看和处理。
   - `fatal`/`serious` 问题需要用户人工验收；AI 不能绕过。
7. 头脑风暴
   - 只有用户已明确说出种子想法时，才能调用 `manage_brainstorms(action=create, title=..., seedIdea=...)` 新建头脑风暴；标题可以概括，种子内容必须来自用户，不得凭空创建或替用户编造种子。
   - 创建后外部 AI 仍只能通过 `manage_brainstorms(action=propose_nodes)` 提议节点，不能采纳、拒绝、定稿、归档、修改或生成任务。
   - 需要引导时，让用户在界面的“轮次”页开始一轮并复制提示词；用 `get` 读取 `rounds`，提议时传当前 `roundId`（未传时若开放轮次存在会自动归入），每次提议会返回 `proposalBatchId`。`get` 的提升度/漂移等只读字段可帮助理解上下文。
   - 不得采纳、拒绝、定稿、投票、合并、移动、删除、撤销或生成任务；这些只能在界面完成。
   - 采纳、拒绝、定稿、生成任务等操作只能由用户在界面完成，不要尝试代做。
8. FCVM 交付门禁验证
   - 交付门禁默认自动强制。任务树达到任务级完成条件后，Core 自动安装默认策略、创建并开始验证，不需要用户先启用策略，也不需要人工点击开始或由 AI 首次调用 `start_validation`。`submit_acceptance` 等写操作返回的 `deliveryGate` 是下一步依据；也可调用 `manage_delivery_gate(action=get_request, runId 或 rootTaskId=...)` 获取当前验证请求、完整必检清单和允许的证据类型。
   - 若 `deliveryGate` 显示 `workspace_unbound`：用户已明确指定项目目录时，调用 `manage_delivery_gate(action=bind_workspace, rootTaskId=..., workspaceRoot=...)`；只接受绝对存在的目录，只改变工作区绑定，保留全部检查、命令和强制模式，后台随后协调快照与新 attempt。若用户没有给出路径，请询问，不要猜当前目录或遍历磁盘。若请求为 `null`，不要伪造任务或跳过门禁。
   - 通过或用户手动取消后，同一完成周期有终态锁，文件变化、重复事件、刷新或重启都不会后台自动重开。`revalidationRequired=true` 时请用户在桌面端确认并点击“重新验证”，不要自行重开、复用旧 PASS 或伪造证据；真实的新完成周期、显式工作区变更或桌面重验才可创建新 attempt。
   - 门禁已自动开始时，按请求用 `submit_review` 提交结构化 AI 审查、用 `submit_check_result` 提交 bugfix 报告；所有提交必须带 runId、snapshotHash 和唯一 idempotencyKey。`start_validation` 仅用于恢复/重试路径下仍为 requested 的运行，不是正常流程的前置步骤；deterministic 命令仍只由 DeliveryRunner 按用户配置执行。
   - 用 `manage_delivery_gate(action=get_status, runId 或 rootTaskId)` 读取最终判定。只有 `status=passed`、`completionAllowed=true` 且快照仍一致时，才能向用户报告最终交付完成；任务级完成、请求已生成、命令已发起都不等于交付通过。
   - 门禁 failed/repair_required 时查看关联问题或修复任务，完成修复并走现有任务/问题验收，等待新的 attempt 与快照验证；不能复用旧 PASS、不能修改快照或策略绕过。
   - deterministic 证据只能由 DeliveryRunner 的真实命令结果产生；AI 不得提交 deterministic/manual 证据、不得直接设置 PASS、不得豁免必检项或代替用户完成人工审核。`manual_review` 只能由用户在桌面端提交。

## 硬性规则

- 不要在对话里模拟 FlowTask 状态；所有状态变更都要落到 MCP 工具结果。
- 执行任务时必须按第 3 步持续上报进度，禁止只在开始和结束时调用 MCP。
- 不要并行或批量调用 FlowTask MCP 工具；FlowTask 一次只处理一个工具调用，并发调用会被拒绝并可能影响稳定性。
- 不要调用 FlowTask 不提供的操作：MCP 不提供删除任务、回滚、模板管理，也不允许 AI 修改门禁检查/命令/强制模式、进行人工复核或头脑风暴裁决。MCP 仅支持上述窄范围的工作区与 Git 仓库绑定。
- 不要重复领取或修改无关任务；只在用户要求或任务明确属于 FlowTask 时操作。
- 调用失败或工具不可用时，如实报告，不要编造成功结果。
- AI 正常调用 8 个 MCP 工具即可，不能通过额外工具显式开启、接管、交还或关闭 FCVM。用户开启自动触发开关（默认开启）且任务树处于自动模式时，任务相关的成功写入会先轻量注册自动会话，首轮认知周期由桌面运行时异步启动；自动触发不抢占人工接管会话。
- 交付门禁是默认强制的独立闭环：即使 MCP 的 FCVM 自动触发开关关闭，或任务由 UI/REST/内部写入完成，门禁仍会自动安装策略、创建并开始验证；只有显式保存在桌面端的 custom 非强制策略可以仅提示。
- `get_next_task` 的非空结果可能附带只读 `cognitiveGuidance`（FCVM 最后决策、理由、等待原因、是否需要人工、会话控制者、根自动化模式与目标周期）；它只是建议，不是任务状态或控制命令。读取 guidance 不会修改任务或推进认知周期。`requiresHuman=true`、`controller=user` 或根为人工模式时等待用户在桌面处理，不要尝试恢复、接管或绕过。`manage_delivery_gate` 用于履行 FCVM 自动创建的交付验证请求及绑定工作区，不允许更改检查/命令/强制模式、人工审核或直接设置 PASS。

## 工具速查

- `get_next_task`：读取下一个可执行任务，不改变状态。
- `query_tasks`：`detail`、`tree`、`list` 查询。
- `manage_tasks`：`create`、`update`、`move`、`set_dependencies`、`update_criteria`、`report_progress`、`bind_git_repo`。
- `submit_acceptance`：提交验收结果；失败会自动生成问题。
- `manage_issues`：查看、创建、验收问题。
- `record_evidence`：记录笔记、链接或 Git 提交证据。
- `manage_brainstorms`：查看头脑风暴；仅在用户已明确说出种子想法时 `create` 新建，外部 AI 之后只能 `propose_nodes` 提议节点。
- `manage_delivery_gate`：`bind_workspace`、`get_request`、`start_validation`、`submit_check_result`、`submit_review`、`get_status`；只绑定工作区、提交证据并读取判定，不能设置最终 PASS 或修改策略。
