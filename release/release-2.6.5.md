# 简程 FlowTask v2.6.5

本次是交付门禁终态锁的桌面端修复版本：已经取消的门禁运行如果包含必检人工审核，桌面端不再隐藏“重新验证”，也不会再显示后端必然拒绝的人工审核入口。

## 修复内容

- 取消终态识别：当前运行是 `blocked`，且概览的 `autoRevalidationSuppressedReason` 为 `cancelled` 时，不再把被置为 `blocked` 的必检 `manual_review` 当作可操作人工审核，不显示“人工通过/拒绝”。
- 桌面“重新验证”按钮在取消终态下不再被 `manualPending` 阻断；只要工作已就绪、当前运行是当前尝试且快照可采集，即使用户取消后工作区文件再次变化，也可重新验证。点击后走既有 `retryRun`：旧运行失效、解除当前完成周期的终态锁并生成新的 attempt。
- 非取消、因等待必检人工审核而 `blocked` 的运行保持原行为：显示人工通过/拒绝并隐藏“重新验证”；工作未就绪或快照不可用时仍不显示重新验证。
- 修复仅涉及桌面端按钮可见性判定，不修改 0013 迁移、数据库 schema、公开 DTO、MCP 工具或动作、后端重试权限与人工裁决边界；仍为 8 个 MCP 工具、5 条 Electron E2E 旅程。

## 验收

- 改前红测：新增组件边界用例 3 项失败、3 项通过（缺少“重新验证”或取消后仍显示人工审核入口）；修复后定向组件与 Core 硬保护共 2 个文件、13 项通过。
- `npm run lint`（0 warning）、`npm run typecheck`、`npm run build` 通过；`npm audit --omit=dev --audit-level=high` 为 0 vulnerabilities。
- `npm test`：**106 passed | 3 skipped（109 文件）；576 passed | 3 skipped（579 项），394.12s**；3 个 skipped 为既有显式 live 测试。
- `npm run test:e2e:budget`：5 个真实 Electron E2E 文件/5 个用例；`npm run test:e2e`：**5 passed（4.3m）**。journey 4 真实覆盖“取消含必检人工审核的门禁 → 只显示重新验证 → 重验 → 人工通过 → 允许 FCVM 完成”。
- 本地 Windows 打包：`FlowTask-2.6.5-x64.exe` 150,752,223 字节，SHA-256 `a8bab5e99850461fbcfad07d9154f1cf8e3a381b7d844b6411bf8f17ae417796`；win-unpacked FileVersion `2.6.5` / ProductVersion `2.6.5.0`。隔离打包冒烟 `failures=[]`：`/health=2.6.5`、8 个 MCP 工具、随包 DSH 插件 2.6.5。
- 正式安装包与 `.sha256` 由发布提交触发 CI 与 Release workflow 构建并发布；请以 GitHub/GitCode Release 附件及校验文件为准，本地打包文件仅用于版本与升级冒烟。

## 升级说明

- 没有新增数据库迁移或 schema 变更，保留全部 0013 终态锁、任务、验收、证据、审计与门禁历史；可从 2.6.4 直接升级，也可在需要时回退到 2.6.4。
- 仍固定 8 个 MCP 工具与 5 条 Electron E2E 用户旅程，不新增 REST 路由，不削弱门禁人工审核与强制约束。
