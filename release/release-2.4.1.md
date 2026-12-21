# 简程 FlowTask v2.4.1

v2.4.1 是 v2.4.0 交付门禁的独立复验加固补丁。它修复了 v2.4.0 中被复现的默认必检绕过、旧 PASS 失效遗漏、根身份绕过、取消/人工/恢复状态机卡死和 Runner 清理问题，并补齐对应回归测试与界面入口。建议所有 v2.4.0 用户升级。

v2.4.0 已发布的 tag、GitHub/GitCode Release 与安装包保持原样作为历史版本；v2.4.1 是包含阻断修复的新补丁版本。

## 修复内容

### 1. 快照与根身份

- `task_tree` 依赖的子树外任务状态/任务事实现在进入交付快照；重开外部依赖任务会立即让旧 PASS 与证据失效，不能继续完成 FCVM。
- Git 子模块的索引 gitlink、实际 HEAD、工作树已跟踪/未跟踪内容进入交付快照；子模块内修改不再被忽略。
- 已配置交付策略的根任务不能通过 `manage_tasks(move)` 变成其他根的子树；子任务作为认知会话目标边界时，门禁摘要、完成硬保护和 verify 会向上解析实际顶层根任务的强制策略，不能借子任务身份绕过根门禁。
- 完成 guard 在 `runWrite` 内发现过期并触发的 stale 失效，会通过 `afterRollback` 补偿在独立事务中落盘，并生成新的 requested attempt；不再随完成拒绝一起被回滚丢失。

### 2. 状态机、恢复与 DeliveryRunner

- 必检 `manual_review` 待审改为 `blocked` 语义（等待人工），不再停在 `validating/pending`；桌面 UI 仍只能由人工填写说明后通过或拒绝。
- 取消后的 Runner 检查保持 `blocked`，人工批准不会把它重新推回无执行的 `validating`；UI 可显式“重新验证”生成新 attempt。
- `recover()` 处理 `validating` 但没有 running execution 的崩溃窗口：存在未启动 Runner 检查时转为 blocked/`runner_interrupted`，不自动重跑命令；其他状态残留的 running execution 也会清理；所有检查已终态的 validating 在启动时重新评估。
- DeliveryRunner 实例内使用全局队列，项目命令实际并发为 1（同 run 串行、跨 run 也不并发执行）；超时/取消/输出上限会清理脱离进程组且继承 stdio 的 Windows 后代（`taskkill /T /F` + Win32_Process 父子链补杀），并设置 750ms 终态落库兜底，不能因后代持有管道而永久 `running`。
- 修复 `delivery_gate.check_changed` 事件把 runId 误当任务作用域的问题，并发出 `delivery_gate.interrupted`；等待 FCVM 会话可收到正确根作用域事件。

### 3. 证据、协议、契约与桌面 UI

- 需求覆盖与实际验收要求确定性绑定：验证请求新增 `requirementChecklist`（根任务验收要求，无标准时为根标题）；报告的每条覆盖项必须 `status=covered` 并引用原文，missing/无关项/`not_applicable` 不再能通过 `requirement_coverage`。
- evaluator 现在核验证据来源（core / ui / delivery_runner）、同一 run/check 的 Runner execution 记录、快照、真实 exited/exitCode=0/未超时未取消、标准输出与错误散列，以及按冻结策略命令重算的命令指纹；三处命令指纹算法统一为一套规范化稳定序列化。
- 策略保存拒绝重复必检、重复选检和同时必检/选检的交叉项；`get_request`/`get_status` 严格要求 `runId` 与 `rootTaskId` 二选一，`get_status(runId)` 只接受最新 run，旧 run 返回 `DELIVERY_GATE_STALE`，不再混拼跨根/新旧状态。
- 交付门禁页新增“查看验证请求”对话框（requirementChecklist、必检/选检项、证据类型、冻结命令与 instructions）；策略对话框可选择并配置仅记录的选检项（不阻断）；认知等待原因与门禁决策码显示可读中文标签；根任务选择改为分页加载全部根任务。
- README 明确 Runner 以当前操作系统用户权限执行受信任配置命令，不是 OS 沙箱；交付门禁、FCVM 架构、领域规则、MCP 工具与开发测试文档同步更新。

## 兼容与升级

- 数据库迁移仍为 `0004_delivery_gate`，本补丁不新增迁移，不清空既有 run/证据/历史。历史 v2.4.0 验收记录保留但不再作为当前 PASS。
- 新验证请求多出 `requirementChecklist` 字段；`requirement_coverage` 对报告要求更严格，按旧方式只交无关 `not_applicable` 条目的 AI 报告会判失败。
- 根任务如果已保存交付策略，不能再被移动为子任务；如需调整层级，先由桌面用户移除策略后移动。
- 策略继续由桌面 UI 显式保存，旧根任务不自动启用；Runner 不是 OS 沙箱，运行不可信代码仍需外部隔离。

## 验证

以下为最终源码树（版本 2.4.1）实际运行的本地结果：

- `npm run lint`：通过，0 warning。
- `npm run typecheck`：contracts / core / api / mcp-stdio / desktop 全部通过。
- `npm test`：38 个测试文件通过、1 个跳过（既有 updater-live）；**279 项通过、1 项跳过**（280 项）。交付门禁定向测试 58 项全部通过，包括 policy 5、evaluator 10、snapshot 6、runner 6、service 16、completion 4、hardening 7、API 2、IPC 2。
- `npm run build`：通过。
- `npm run test:e2e`：**15 passed**（约 2.6 分钟），新增覆盖查看验证请求、取消后人工审核保持阻断并经 UI 重试 attempt 2、策略对话框显式配置选检项；真实 Electron、Git/非 Git workspace、真实 node Runner 均保持。
- `npm audit --omit=dev --audit-level=high`：`found 0 vulnerabilities`。
- 验证期间曾出现 1 次本地 HTTP 测试 `fetch failed`；单独复跑该文件 18/18 通过，随后完整全量 `npm test` 通过。

发布由 `.github/workflows/release.yml` 在 CI 对最终 main 提交全绿后执行：构建 `FlowTask-2.4.1-x64.exe` 与 `.sha256`，发布 GitHub Release 并同步 GitCode；tag 指向通过 CI 的最终 main 提交。
