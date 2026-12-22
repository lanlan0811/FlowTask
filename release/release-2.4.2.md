# 简程 FlowTask v2.4.2

v2.4.2 是 v2.4.1 的交付门禁修复补丁，包含 2.4.1 之后的两个修复提交：交付门禁页面在外部验证状态变化后无法自动刷新，以及工作区符号链接/Junction 目标内容未纳入快照、快照失效后未及时阻断的问题。建议所有 v2.4.1 用户升级。

v2.4.1 已发布的 tag、GitHub/GitCode Release 与安装包保持原样作为历史版本；v2.4.2 是包含这两个修复的新补丁版本。

## 修复内容

### 1. 交付门禁外部验证状态自动刷新

- 交付门禁页监听 `delivery_gate.changed` 事件，按当前 `rootTaskId` 过滤后重新获取概览并使历史记录查询失效；概览查询同时每秒轮询。外部 AI 提交证据、Runner 执行或人工审核推进状态后，页面无需手动刷新即可更新。
- 相关 Electron E2E 的完成状态等待上限由 15 秒调整为 60 秒，匹配真实 Runner 场景的实际耗时。

### 2. 符号链接与 Junction 目标内容纳入快照

- 新增独立 `SnapshotReader`：工作区内的文件符号链接、目录符号链接和 Windows Junction 都会解析到真实目标，目标内容与可执行位等信息计入快照；同一次采集内复用相同目标的内容指纹，但每条链接仍保留独立的关系指纹。
- 链接目标必须位于绑定工作区内；指向工作区外、目标被显式排除、断链、循环、不可读、链接链超过 32 层等情况会使工作区快照不可用（`workspaceAvailable=false`）。错误提示只点名链接自身，不泄露工作区外目标路径。
- Windows 未跟踪文件改为文件系统逐层枚举加 `git check-ignore --stdin -z`，避免 Git 展开 Junction 时漏掉空链接或断链；子模块继承快照排除项，工作区文件总数上限在同一次采集的各级子模块间共享。

### 3. 快照不可用或失效时的门禁保护

- 桌面 `deliveryGate.overview` IPC 经 `refreshOverview` 主动协调已变化的根任务：工作区内容变化会让旧 PASS/旧 run 失效并按新快照重新验证；外部 REST GET 与 MCP 查询保持只读。
- 工作区快照不可用时，新验证直接进入 `blocked`；活动 run 会被取消并置为 `blocked` 或按快照变化失效。概览新增可选 `workspaceError` 字段，界面显示“不可用”徽标和错误详情，并不再提供人工通过/拒绝或重新验证入口。
- DeliveryRunner 在排队命令真正启动前通过 `beforeStart` 再次同步当前根任务，校验 run 仍在 validating、仍为当前 run 且工作区快照可用；否则取消该次 execution 且不启动命令，防止排队期间快照过期后仍执行旧命令。
- 新增 6 项符号链接回归测试；交付门禁、开发测试与 FCVM 架构文档同步更新。

## 兼容与升级

- 版本号从 `2.4.1` 升级到 `2.4.2`，根 `package.json`、各工作区 `package.json`、`package-lock.json` 与运行时版本回退值保持一致。
- 不新增数据库迁移，迁移仍为 `0004_delivery_gate`，既有数据、验证历史与设置保留；MCP 工具仍为 8 个，策略、人工审核与协议边界不变。
- `DeliveryGateOverview` 仅新增可选 `workspaceError` 字段，其他接口调用保持兼容。
- 使用符号链接/Junction 的工作区现在会把链接目标内容纳入当前快照；若存在指向工作区外、目标被排除、断链、循环、不可读或链接链超过 32 层的链接，门禁会明确阻断，须修复链接或调整快照排除策略后才能继续验证。

## 验证

以下为最终源码树（版本 2.4.2）实际运行的本地结果：

- `npm run lint`：通过，0 warning。
- `npm run typecheck`：contracts / core / api / mcp-stdio / desktop 全部通过。
- `npm test`：39 个测试文件通过、1 个跳过（既有 `updater-live`）；**285 项通过、1 项跳过**（286 项）。新增 `delivery-gate-links.test.ts` 的 6 项全部通过，交付门禁定向测试共 64 项全部通过。
- 额外定向验收：以临时用例确认 `refreshOverview` 会在文件变化后使旧 PASS 失效并生成新 attempt，在外部 Junction 使快照不可用时生成 `blocked` run 并返回 `workspaceError`；`beforeStart` 返回 false 时排队命令返回 `cancelled` 且未执行命令。2 项均通过。
- `npm run build`：通过。
- `npm run test:e2e`：**15 passed**（约 2.8 分钟）。真实 Electron 交付门禁场景保持通过，包括策略配置 → 真实 Runner → REST 提交结构化审查 → 页面自动刷新为允许 FCVM 完成、人工审核、缺命令阻断、失败修复、取消后重试和选检项配置。
- `npm audit --omit=dev --audit-level=high`：`found 0 vulnerabilities`。
- `npm run package:win`：成功生成 `FlowTask-2.4.2-x64.exe`（132,371,486 字节），FileVersion 与 ProductVersion 均为 `2.4.2`。本次本地安装包 SHA-256 为 `0F0D58F136084DD764918F1BFB70EC27DAB5F9F480593C5C4B2CC8698935E3BE`；NSIS 构建不是逐字节可复现，正式下载请以 Release 附件同名 `.sha256` 为准。

发布由 `.github/workflows/release.yml` 在 CI 对最终 main 提交全绿后执行：构建 `FlowTask-2.4.2-x64.exe` 与 `.sha256`，发布 GitHub Release 并同步 GitCode；tag 指向通过 CI 的最终 main 提交。
