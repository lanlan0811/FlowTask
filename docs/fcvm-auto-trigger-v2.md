# FCVM 自动触发 V2：显式控制、事实触发与可恢复异步编排

本文是 `docs/fcvm-architecture.md` 第 12 节的设计依据。V2 取代 v1 中“由最近会话状态决定是否永久跳过”的隐式规则，仍遵守不新增 MCP 工具/REST 认知控制入口、不改变任务状态机、不绕过任务验收/Delivery Gate/人工复核的边界。

## 1. 四个独立概念

| 概念 | 存储 | 说明 |
|---|---|---|
| 全局自动触发开关 `fcvmAutoTriggerOnMcp` | preferences | 总闸；只管自动触发/接入，不暂停既有手动 FCVM |
| 根级自动化模式 `mode` | `cognitive_root_controls` | `auto` 允许自动编排；`manual` 关闭自动创建/补启动/复用，并暂停该树的自动事件/定时推进，人工界面仍可操作 |
| 会话控制权 `controller` | `cognitive_sessions.controller` | `auto` 由自动编排管理；`user` 由人工控制。`origin` 只保留创建来源，不再承担授权语义 |
| 目标周期 `goalEpoch/goalPhase` | 根控制 + 会话 | 目标从 achieved/inactive 重新变为 active 时 `goalEpoch++`，重置自动尝试/退避，并归档旧周期未结束会话；旧历史只读保留 |

手动新建会话为 `origin=manual, controller=user`：自动触发不会抢占、补启动或复用；但用户已手动创建并 `start` 后会继续按既有 FCVM 事件/定时机制运行，直到用户暂停/终止或把根切到 `manual`。将自动会话**人工接管**为 `controller=user` 后，自动触发跳过它，且它不再被事件/定时/恢复自动推进；**交还自动**置回 `auto`（要求根模式为 `auto`）。**人工模式**会冻结整棵树的自动推进，恢复自动模式后 `controller=auto` 的会话继续按事件/定时唤醒。

## 2. 自动注册决策

只有任务写事务提交后、来源为 `mcp` 的任务事实写入 `cognitive_trigger_outbox`；同一事务的多个事件共用一个 `batchId`，注册为一个作业。参数/业务失败、回滚、只读、头脑风暴、Delivery Gate 更新与普通 UI/REST 写入不产生 outbox。触发原因在 Core 写入事实处规范化为 `task_created`、`task_updated`、`progress_reported`、`task_scope_changed`、`dependency_changed`、`acceptance_changed`、`issue_changed`、`evidence_changed` 等，不再由 API 按工具名反查 taskId。

注册在提交后同步执行，只完成授权、目标观察、查重和会话 `created`/复用/跳过；**不执行认知周期**。工作器异步执行 `start` 与重试。决策顺序：全局开启 → 根存在且 `mode=auto` → 有未结束会话时按控制权/状态处理 → 无未结束会话时检查目标阶段、尝试预算、退避与最近自动会话终态。

| 情形（同一目标周期、同一作用域） | 动作/原因码 |
|---|---|
| 无未结束会话且预算未耗尽 | 创建 `mcp-auto` / `controller=auto` 会话，`start_pending` |
| 自动控制 `created` | 复用并排队 `start` |
| 自动控制 `running/waiting` | 复用，不额外插入周期 |
| `paused` | `user_paused`；用户恢复后可再次复用 |
| `escalated` | `awaiting_human`；人工恢复后重新进入规则 |
| `halted` | `user_halted_rearm_required`；需显式 rearm 或新周期 |
| `failed` | 首次观察写入失败计数与 `backoffUntil`，退避后下一次合格写入创建替代会话（每周期最多 3 个自动会话）；耗尽为 `retry_budget_exhausted` |
| `completed` | `session_completed_epoch`；目标重开产生新 epoch 后允许新建 |
| 有人工控制/手动未结束会话重叠 | `user_controlled` / `manual_session` / `scope_occupied`，不抢占 |
| 根目标已达成/不可用 | `root_goal_completed` / `goal_inactive`；有活跃会话时优先复用让会话自行 observe 并完成 |
| 全局关闭/根 manual | `switch_disabled` / `tree_manual`；取消未执行的自动作业 |

`rearmAutomation` 显式重置本周期自动尝试/失败/退避并取消旧排队任务，下一次合格 MCP 事实才重新创建。`takeOver/handBack/setRootMode/rearm` 只经桌面 IPC（`fcvm` 内部写上下文）并写审计。

## 3. 持久化与幂等

- `cognitive_trigger_outbox` 在业务写事务内落盘：提交则意图存在，回滚则不存在。
- `cognitive_automation_jobs` 同时是可恢复队列与诊断历史：`queued → start_pending → running → succeeded`；失败进入 `retrying`（`attempts`、`nextAttemptAt`）或 `dead`；授权/状态变化时 `skipped/cancelled`。`intentKey` 唯一，租约 `leaseUntil` 防重复领取。
- `start` 幂等键为 `auto:<sessionId>:<jobId>:<attempt>`；失败保留 `created`。最多重试 5 次，2s 起指数退避、上限 60s。`recover` 与工作器会为缺少活动作业的自动 `created` 会话补启动；不自动启动手动 `created` 会话。
- 初始限制集中在 `COGNITIVE_AUTOMATION_LIMITS`：每周期 3 个自动会话、5 次启动重试、全局最多 1000 条待处理作业（超出写 `queue_limit` 诊断，不再创建会话）。

## 4. 动态树与单主约束

- 所有新建会话（手动/自动）只能以当前顶层根任务为锚点；历史非顶层会话只读保留不重新解释根。
- 任意祖先/后代关系的未结束会话（`created/running/waiting/paused/escalated`）至多一个，含手动会话。自动冲突跳过，手动新建冲突抛 `STATE_CONFLICT`；历史重叠可读但不自动推进。
- 跨树 `move` 或改父级使会话锚点不再是顶层时，在提交后协调器中把被移动子树内未结束会话原子标记为 `superseded`（`goal_scope_changed`），不改 `rootTaskId`；新顶层根已有会话保留，否则下一次合格 MCP 事实按规则重新评估。删除根/子树前归档未结束会话（`goal_removed`）并取消排队作业；同根普通重排不影响。
- `superseded` 为终态，不算用户主动终止；不参与自动推进/恢复/统计“待人工”。目标从 achieved/inactive 重新变 active 时旧 epoch 未结束会话归档（`goal_reopened`）。

## 5. AI 消费闭环与可观测性

`get_next_task` 仍可选返回只读 `cognitiveGuidance`，不新增工具；新增可选 `controller`、`automationMode`、`goalEpoch`。`requiresHuman=true`、`controller=user` 或根 manual 时，AI 必须把控制交还用户，不能尝试恢复/接管/绕过；`created` 尚未首轮时无 guidance。读取 guidance 不写库、不推进周期。Desktop 认知页新增根自动化控制条、会话控制权标识/接管/交还、显式重新启用自动与自动触发诊断（原因、结果、原因码、重试时间、声明的 MCP 客户端、过滤），图标使用 SVG。

## 6. 迁移与验收

迁移 `0006_cognitive_automation_v2` 新增 `cognitive_root_controls`、`cognitive_trigger_outbox`、`cognitive_automation_jobs`，会话增加 `controller`、`goal_epoch`；旧会话按 origin 回填（manual→user、mcp-auto→auto），`goal_epoch=1`。对 v1 下实际会被永久跳过的根（最近会话为 manual 或 paused/halted/failed/escalated/completed），写入 `mode=manual` 并在 UI 可见，升级后不静默恢复自动化；用户显式恢复。迁移沿用自动备份、事务与幂等约定，旧周期/检查点/审计不删除。

验收矩阵：控制权（全局/根/接管/交还/暂停恢复/升级恢复/终止 rearm/目标重开/failed 替代与预算）；触发（MCP 各类事实、排除项、回滚、多事件同批合并）；异步故障（注册抛错保留 outbox、启动失败重试耗尽、租约/恢复、不重复创建/周期、MCP 成功结果和任务写入保留）；动态树（跨树移动、同根重排、删除、supersede、单主互斥、历史重叠）；迁移（0005→0006 含手动/自动/终态旧会话）；UI/E2E 与既有 MCP 8 工具/Delivery Gate 回归。真实测试覆盖见 `docs/development.md` 与 `release/`。
