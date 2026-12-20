# 简程 FlowTask v2.4.0

本版本为 FCVM 增加 **Delivery Gate（简程交付门禁）**：任务树和任务验收完成之后，只有当前交付快照上的强制验证全部有效通过，FCVM 才能把根会话标记为完成。同时新增受控 DeliveryRunner、结构化 AI 审查/回归报告、桌面人工审核、第 8 个 MCP 工具和“交付门禁”页面。

这是可选启用的治理能力：**旧根任务不会自动启用交付门禁**，没有策略的根任务保持原有 FCVM 行为。

## 核心能力

### 1. 策略与显式启用

- 桌面新增 `/delivery-gate`（“交付门禁”）页面；策略按根任务绑定，只有桌面用户能保存、修改或移除，外部 AI 无法启停、改策略或豁免检查。
- `development` 与 `bugfix` 保存即强制启用并锁定基础必检项；`bugfix` 额外必须有回归验证。`custom` 可显式选择强制或仅提示。
- 必检项覆盖 Core 任务事实（任务树、验收、问题、证据覆盖）、AI 审查（交付审查、需求覆盖）、受控工程命令（lint、typecheck、单元/集成/E2E 测试、构建、打包、依赖检查、回归）和仅 UI 人工审核。
- 未配置命令的必检工程项运行时明确 `blocked / configuration_missing`，不能跳过。`allowUnverifiedChecks` 恒为 false；不存在“强制通过”“跳过失败项”或 AI 人工裁决入口。

### 2. 快照、证据与状态语义

- 每次验证绑定当前代码/任务事实快照的 SHA-256、策略版本和 attempt，保存为 DeliveryRun。Git 仓库的 HEAD、已跟踪和未跟踪文件，非 Git 工作区的实际文件内容，以及任务结构、依赖、验收、问题与证据变化都会让旧结果失效。
- 快照忽略 mtime/capturedAt 和受控运行日志，支持工作区相对 include/exclude；运行日志保存在数据目录，不写回代码工作区。
- AI 提交的是**结构化候选证据**（审查报告或 bugfix 回归报告）；声明 pass 不是最终 PASS。确定性检查必须来自 DeliveryRunner 的真实退出结果；`manual_review` 只能由当前桌面用户填写说明后通过或拒绝，AI/MCP/REST 都不能代审。
- 旧 PASS 及其证据在代码、任务或策略变化后标记失效但保留历史；当前根任务自动产生新 attempt。失败项关联原任务或创建修复任务/问题，不重置已完成任务树；修复完成后再以新快照新 attempt 验证。
- 重复证据按幂等 key 处理：同内容不重复写入，同 key 不同内容冲突；旧 run、旧快照、旧执行结果和重复开始不会污染当前验证。

### 3. DeliveryRunner 受控执行与 FCVM 硬保护

- DeliveryRunner 只执行桌面用户保存策略时明确配置的命令：绝对可执行文件、`shell:false`、逐行原样参数（不解释 shell 元字符）、工作区 realpath 边界、最小环境变量、超时、输出字节上限与完整输出散列；stdout/stderr 日志放在数据目录 `delivery-gate-logs/`，界面经 executionId 查看。
- Windows 只接受 `.exe/.com`，不会通过 cmd/bat/ps1 间接执行。超时、取消、输出超限、spawn 失败、应用重启中断都按非通过状态记录，绝不当作 PASS。取消按钮只终止验证，不会跳过或完成验证。
- **安全边界：Runner 以当前操作系统用户的权限执行受信任的项目代码，不是 OS 沙箱或容器。** 它约束的是哪些命令和证据可被门禁接受；运行不可信代码仍需外部沙箱 / 最小权限账户。
- FCVM 感知、决策和事实指纹包含门禁摘要；强制门禁未通过时返回等待（由 `delivery_gate.changed` 等事件唤醒），不进行 COMPLETE。唯一的 `completeSession` 路径在同一事务内实时重验当前快照、策略、最新 run 与人工项，失败整体回滚；`0004_delivery_gate` 的 SQLite 触发器再对直接 SQL 写 completed 兜底。
- 启动恢复先中断运行中的未完成 execution，并重验旧 PASS；重启不会让旧状态复活为通过。

### 4. 外部协议与桌面操作

- MCP 工具由 7 个增加到 **8 个**；新增 `manage_delivery_gate` 的 `get_request / start_validation / submit_check_result / submit_review / get_status`。原 7 个工具的名称、schema 和现有调用行为不变；工具总数变更的断言已更新。
- 新增认证 REST 查询/请求/开始/报告/取消路由以及桌面 `deliveryGate.*` IPC 白名单。外部 AI/客户端不能保存策略、提交人工裁决或强制设置 PASS；证据提交必须绑定当前 run/snapshot，来源由传输层写入。
- 内置 FlowTask Skill 与 MCP 使用说明更新为“任务完成不等于交付完成，只有 `status=passed` 且 `completionAllowed=true` 才能报告最终交付完成”。已安装过旧 Skill 的客户端请在 FlowTask 的 MCP 配置页重新执行一键安装，并重连 MCP 客户端以刷新工具列表。
- 页面展示根任务 selector、策略/版本/状态、快照一致性、检查计数、必检/选检、证据展开、执行日志、修复任务详情跳转和历史 attempt；人工通过/拒绝需要说明并记录审核人、快照和审计。新增图标全部为 lucide 内联 SVG，不使用 emoji；浅/深色沿用现有 CSS 变量。

## 升级与兼容

- 新增迁移 `0004_delivery_gate`（六张交付门禁表、唯一索引/部分唯一索引和完成保护 trigger）。既有数据库升级前仍会自动备份到 `backups/`，旧任务、验收、问题、认知数据与历史记录保留；重复打开不重跑迁移。旧库升级有自动化测试（含 `PRAGMA integrity_check` 与旧数据行数/内容断言）。
- 旧根任务没有配置就不会产生门禁，也不会被重新设定完成状态；要使用本能力请由桌面用户在“交付门禁”页明确配置策略。development/bugfix 保存后即强制，custom 可选择仅提示。
- 旧 7 工具的调用方式保持兼容。新工具需要客户端重新连接后才会出现；升级前已安装的内置 Skill 是副本，不会自动被覆盖，请重新一键安装。
- 本次还统一了根目录、四个 `packages/*`、桌面应用、锁文件及运行时回退版本到 `2.4.0`。

## 验证

以下为 v2.4.0 最终本地验收运行的真实结果（新增门禁测试无一跳过）：

- `npm run lint`：通过，0 warning；`npm run typecheck`：contracts/core/api/mcp-stdio/desktop 全部通过。
- `npm test`：37 个测试文件通过、1 个跳过；**264 项测试通过、1 项跳过**（265 项）。跳过项是需显式环境的既有 `updater-live.test.ts`，不属于交付门禁。
- 门禁新增测试：policy 5、evaluator 8、snapshot 4、runner 4、service 16、completion 2；API 协议 2、桌面 IPC 2；覆盖迁移、策略版本/移除/删除失效、真实子进程退出码/超时/取消/输出上限/路径越界、环境白名单、快照漂移、重复/冲突幂等、旧执行中断、失败修复、人工通过/拒绝、完成 guard 回滚与 DB trigger。另含 Windows 8.3 短路径经 `realpathSync.native` 展开的 Git 快照回归（解决 Windows CI runner 临时目录短路径导致漏算跟踪文件的失败），runner/policy/snapshot 全部改用 native realpath 规范工作区与可执行路径。
- `npm run test:e2e`：**13 passed（约 3.1 分钟）**，其中新增 `e2e/delivery-gate.spec.ts` 4 项真实 Electron 场景：实际初始化并提交临时 Git 工作区、配置存在检查项命令的真实 node Runner → PASS → 日志；仅 UI 人工审核通过；必检缺命令 blocked；失败审查修复关联/任务链接/历史。其余门禁 E2E 使用非 Git 临时工作区。
- `npm audit --omit=dev --audit-level=high`：`found 0 vulnerabilities`。
- `npm run package:win`：成功生成 `FlowTask-2.4.0-x64.exe`（132,363,910 字节），解包可执行文件 `FileVersion 2.4.0`、`ProductVersion 2.4.0.0`。本次本地打包文件 SHA-256 为 `E9E92D21282D3BF0537D167A30570484C63D83B0BD46E375ACA1D3D8460B6C1D`；NSIS 构建不是逐字节可复现，正式下载请以 Release 附件同名 `.sha256` 为准。
- 发布由 `.github/workflows/release.yml` 在 GitHub Actions CI 对最终 main 提交全绿后执行，不手工打 tag，不在 CI 未绿时发布。GitHub Release 的 `v2.4.0` 附安装包与 `.sha256`，随后同步到 GitCode 同名 Release；tag 指向通过 CI 的最终 main 提交。

## 安装与升级注意事项

- 运行 `FlowTask-2.4.0-x64.exe` 按 NSIS 向导安装；已有数据目录和用户任务不会被替换。更新前建议关闭旧版应用并让 MCP 客户端重连；升级后确认可执行文件版本资源为 2.4.0。
- 首次打开会出现数据库自动备份及 `0004_delivery_gate` 迁移；这是增量新表迁移，不修改既有任务/验收/认知表数据。若使用策略，请先在测试项目或临时 workspace 熟悉配置与命令设置。
- 交付门禁是 FCVM 完成前的本地工程门禁，不替代 CI、代码评审、人工验收或发布资产校验；不要把 AI 的 `pass` 报告当作身份认证、完整测试或无漏洞保证。需要隔离不可信项目代码时，请使用外部沙箱。
