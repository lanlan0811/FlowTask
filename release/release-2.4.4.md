# 简程 FlowTask v2.4.4

v2.4.4 修复 **FCVM Delivery Gate 没有自动强制触发** 的问题。此前实现把交付策略做成了“先由用户启用，未配置就沿用旧行为”，所以 AI 完成任务并让 FCVM 会话正常完成后，`delivery_gate_configs` 与 `delivery_gate_runs` 仍可能都是 0 行。本版将门禁恢复为默认自动强制的交付约束。

## 根因与行为变化

- Core 为每个顶层根任务自动安装 `development` 默认强制策略（`policy_origin=automatic`）：必检为任务树、验收覆盖、问题闭环、证据覆盖、需求覆盖与 AI 交付审查六项；不自动加入人工审核、回归或 Runner 命令，也不会从任务文字或进程 cwd 猜命令。
- 工作完成条件满足后，系统自动创建请求并由内部幂等路径开始验证，**不需要点击“启用交付策略”或“开始验证”**。已冻结且由桌面用户配置的 Runner 命令仍由 DeliveryRunner 执行；正常首次验证不再依赖外部 AI 调用 `start_validation`。外部 AI 仍须提交结构化审查/回归证据，Core 不伪造 PASS。
- 缺配置不再放行：认知摘要、`getOverview`、唯一 `completeSession` 保护与数据库完成触发器均 fail-closed。`0005_delivery_gate_auto_enforcement` 重建触发器并解析实际顶层根；只有桌面用户显式保存的非强制 custom 策略（`enforced=0`）可作为“仅提示”例外。
- 自动工作区只从根任务/子树内的 Git 绑定解析：唯一仓库自动绑定；0 个或多个不同仓库保持 `workspaceRoot=null` 并进入 `blocked/workspace_unbound`。绑定变化会自动更新策略版本、失效旧运行并新建 attempt。用户保存策略后成为 `policy_origin=user`，自动流程不再覆盖；恢复自动默认仍强制且保留历史。
- 领域事件 watcher 覆盖 MCP、桌面、REST、Core 内部写入与启动恢复，不依赖 `fcvmAutoTriggerOnMcp`（该开关只控制 MCP 自动创建 FCVM 会话）。协调期间的事件合并重试；重启补 start 仍为 requested 的自动运行，但被中断的 Runner 命令不会自动重跑。自动策略根任务可正常 `move`，会自动解除旧根策略并由新顶层根接管；用户保存的策略仍禁止经 move 逃逸。
- MCP 业务写操作（尤其最后一次验收）的返回追加只读 `deliveryGate` 字段，包含 runId、状态、工作区是否绑定、完成许可、阻断码与下一步指引；`get_next_task` 非空结果也提供同一指引。内置 FlowTask Skill 更新为“读取回执 → 取请求 → 提交 AI/回归证据 → get_status”，不再把手动启用/开始作为正常流程。
- 桌面门禁页默认显示“自动强制”，移除“未配置/启用交付策略”和正常流程的“开始验证”入口；门禁设置只调整要求，保存后立即自动验证，保存成功不再被缓存刷新阻塞关闭。历史已完成且从未经过门禁的记录标记为“历史未门禁”，不补造 PASS，也不改写已完成记录；重新打开后自动强制。

## 兼容与升级

- 版本号升至 `2.4.4`，根与全部 workspace 的 `package.json`、`package-lock.json` 和运行时回退版本一致。数据库新增迁移 `0005_delivery_gate_auto_enforcement`：`delivery_gate_configs` 增加 `policy_origin`、`workspace_source` 并重建完成保护触发器。既有六张表、运行/证据/修复历史与旧用户策略保留。
- 升级只为尚未完成或仍有活跃门禁/认知会话的根任务补装自动策略；已完成且从未门禁的根任务保留为 `legacy_ungated`，不能显示成通过。在本机实际库的临时副本上验证：原任务与认知数据保持完整，`PRAGMA integrity_check=ok`；当前修复任务自动安装策略，历史 Codex 任务标记历史未门禁。
- MCP 工具仍为 8 个，原有输入 schema/action 未变，`deliveryGate` 为兼容的附加字段；REST 路由未新增；策略/人工/强制 PASS 仍只属于桌面 IPC。Runner 仍只执行桌面用户显式配置的受信命令，不因自动开始而获得 AI 可编程命令能力，也不是 OS 沙箱。
- 当前正在运行的 v2.4.3 进程不会热更新代码；安装或更新到 2.4.4 后需完全退出并重新打开 FlowTask/桌面应用，新的默认强制语义才生效。

## 验证

以下为最终源码树（版本 2.4.4）实际运行的本地结果：

- `npm run lint`：通过，0 warning（纳入忽略规则的实际运行目录 `.dsh/` 为本地验收临时目录，不在发布源码中）。
- `npm run typecheck`：contracts / core / api / mcp-stdio / desktop 全部通过。
- `npm audit --omit=dev --audit-level=high`：`found 0 vulnerabilities`。
- `npm test`：**41 个测试文件通过、1 个既有 skipped（42 个）；309 项通过、1 项跳过（310 项）**。新增 `delivery-gate-auto-enforcement.test.ts` 5 项与 `delivery-gate-auto-guidance.test.ts` 1 项，覆盖事故复现、自动安装/开始、无工作区阻断、唯一/多仓库解析、Runner 只执行一次、缺配置 DB 拒绝、legacy 标记、MCP 回执与关闭 FCVM 自动开关仍强制；旧门禁测试更新为自动 attempt/版本基线并保留自动启动初始 attempt。
- `npm run test:e2e`：**最终完整重跑 15 passed（3.1 分钟）**。`e2e/delivery-gate.spec.ts` 6 项通过，保存设置后无需点击启用/开始即自动验证；覆盖真实 Runner、人工审核、缺命令阻断、失败修复/历史、取消后重试、选检项设置。普通保存点击的 Electron 导航等待采用 `noWaitAfter: true`，与既有 2.4.3 发布说明记录的 Playwright 点击现象一致，不改变应用行为。
- `npm run build`：通过（由 `test:e2e` 预构建覆盖）。
- `npm run package:win`：通过，生成 `FlowTask-2.4.4-x64.exe`（**132,400,954 字节**），FileVersion 与 ProductVersion 均为 `2.4.4`；本地安装包 SHA-256 为 `3913A7C9B47A18E48B67BB8A65F466ABA490031E8549B25EDCAD258D62A2DCE1`（正式下载以 GitHub Release 附件 `.sha256` 为准）。对打包后的 `win-unpacked` 用隔离数据目录启动冒烟：服务成功启动，`/health` 返回 HTTP 200 且 `version=2.4.4`。
- 事故证据复核（只读）：v2.4.3 实际库中 `fcvmAutoTriggerOnMcp=true`，事故根会话 `origin=mcp-auto` 正常完成，而 `delivery_gate_configs=0`、`delivery_gate_runs=0`；修复后新回归证明同等没有手动启用的流程会生成自动策略并阻断/自动验证。实际库副本升级后的完整性检查为 `ok`，没有把历史未门禁记录伪造成 PASS。

发布由 `.github/workflows/release.yml` 在 CI 对最终 main 提交全绿后执行：构建 `FlowTask-2.4.4-x64.exe` 与 `.sha256`，发布 GitHub Release 并同步 GitCode；tag 指向通过 CI 的最终 main 提交。
