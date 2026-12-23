# 简程 FlowTask v2.5.1

v2.5.1 是一次头脑风暴工作台的画布优先界面优化：减少重复与常驻说明，把阶段与进度移入右侧栏，让节点图成为主要工作区域。本版本不改变数据、接口或任务规则。

## 界面优化

- **页头不再重复种子想法**：页头只保留返回入口、标题、进行中/已归档徽标与操作按钮；种子想法仍保留为创建风暴时生成的画布根节点，外部 AI 只能提议的边界说明在提议箱与“画布说明”中继续可见。
- **阶段与进度固定在右侧栏**：四阶段切换、阶段说明、与最新版本的漂移、归档只读提示和可用时的单步撤销都集中在标签页上方，不随提议箱、大纲、版本、轮次、追溯内容滚动。
- **工具栏收敛，画布变大**：类型、状态、来源、轮次四类筛选进入一个带活动计数的筛选 Popover，仍同步作用于画布、大纲与提议箱；显示数量、清除筛选和搜索保持随手可用。画布底部常驻的说明收进“画布说明”Popover，完整保留外部提议、采纳/拒绝级联与拖拽保存位置的说明。
- **右侧栏可收放**：收起后画布占满整行，阶段与进展仍可从工具栏中的同一内容 Popover 使用；Esc 会关闭弹层并归还焦点。首次打开时 1280px 及以上默认展开，低于 1280px 默认收起；用户的显式选择会保存在本机。
- **真实布局结果**（1366×705）：展开侧栏时 React Flow 可视高度由 134px 提升至 470px；收起侧栏后画布宽 1038px。1180×720 最小窗口无保存偏好时默认收起，画布 852×485px。

## 兼容与升级

- 不新增或修改数据库表、迁移、数据字段、契约、IPC、REST、MCP 动作或 FCVM 行为；既有头脑风暴、版本、任务链接与审计数据保持原样。
- MCP 仍固定 8 个工具，`manage_brainstorms` 仍只有 `list / get / propose_nodes`，外部 AI 仍不能采纳、拒绝、定稿、投票、合并、移动、删除、撤销或生成任务。
- 桌面端应用不会热更新；安装或更新后请完全退出并重新打开应用以应用新版界面。

## 验证

以下为最终源码树（版本 2.5.1）的实际结果：

- `npm run lint`：通过，0 warning。
- `npm run typecheck`：contracts / core / api / mcp-stdio / desktop 全部通过。
- `npm audit --omit=dev --audit-level=high`：found 0 vulnerabilities。
- `npm test`：**46 个测试文件通过、1 个既有 live 测试 skipped（47 个）；331 项通过、1 项 skipped（332 项）**。
- `npm run test:e2e`：**21 passed（约 6.7 分钟）**，包含新增 3 条 `brainstorm-v251.spec.ts` 与既有 18 条头脑风暴、FCVM、交付门禁、自动更新、MCP 配置等回归。
- `npm run build`：通过（由 `npm run test:e2e` 与 `npm run package:win` 的前置构建覆盖）。
- `npm run package:win`：通过，生成 `FlowTask-2.5.1-x64.exe`（**130,949,192 字节**），FileVersion=`2.5.1`、安装包 ProductVersion=`2.5.1`、win-unpacked ProductVersion=`2.5.1.0`；本地安装包 SHA-256 为 `D437F34BD0BE52D9B02B7A5924CBD8C502FCD1C1E59113D747B1CB9BEB442B17`（正式下载以 GitHub Release 附件 `.sha256` 为准）。
- 打包版隔离数据目录冒烟：以独立 `--user-data-dir` 与 `FLOWTASK_DATA_DIR` 启动 win-unpacked，`/health` 返回 HTTP 200、`status=ok`、`name=FlowTask`、`version=2.5.1`，隔离数据目录生成 `config.json`、`flowtask-v2.db`、`server.json` 等文件。

发布由 `.github/workflows/release.yml` 在最终 main 提交 CI 全绿后执行：构建安装包与 `.sha256`，发布 GitHub Release 并同步 GitCode；tag 指向通过 CI 的最终 main 提交。
