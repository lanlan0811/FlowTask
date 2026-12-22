# 简程 FlowTask v2.4.5

v2.4.5 修复侧栏活动数字在任务完成、FCVM 会话结束、头脑风暴归档后仍然残留的问题。侧栏三个计数改为只显示真正未结束的工作：全部收尾后隐藏，有新任务、未归档头脑风暴或未结束认知会话时再实时显示。

## 修复内容

- 旧行为直接显示任务树总数、全部头脑风暴数和全部认知会话数，且数量为 0 仍显示数字。本机真实数据中 44 个任务全部已完成、2 个头脑风暴全部已归档、认知会话为 6 个完成加 1 个终止，侧栏仍显示 44 / 2 / 7；全新空库还会显示三个 0。
- 任务徽标只统计 `pending / in_progress`；`completed`（包括正常验收完成与经 FCVM 流程完成）和 `cancelled` 不再计入。全部结束后隐藏，新建或重开任务后实时显示当前未结束数量。
- 头脑风暴徽标只统计 `active`；`archived` 不计入。全部归档后隐藏，新建或恢复为进行中后实时显示当前数量；“全部 / 进行中 / 已归档”页面列表及计数逻辑保持不变。
- 认知徽标只统计未结束会话 `created / running / waiting / paused / escalated`；`completed / halted / failed` 不计入。全部结束后隐藏，新建未结束会话或新 FCVM 会话时实时显示；原有独立“待人工 N”提示保持不变。
- 计数为 0 或尚未加载时不渲染数字徽标。头脑风暴与认知计数按游标分页聚合，不受列表单页 100 条限制；任务计数从任务树派生。所有数据仍来自现有 IPC，领域事件使查询失效后自动刷新，不新增 REST、MCP、数据库迁移或数据模型。
- 没有改动任务调度、状态机、验收、FCVM、人工复核边界或页面上的其他总数展示（例如任务总览的“全部任务”仍保留）。图标仍为 lucide SVG，不使用 emoji。

## 兼容与升级

- 版本号升至 `2.4.5`；根与全部 workspace 的 `package.json`、`package-lock.json` 及运行时版本回退一致。
- 无数据库迁移、无 REST/MCP 接口变化、无新依赖。升级只更新桌面渲染层计数逻辑、测试、文档与版本号。
- 当前正在运行的 v2.4.4 进程不会热更新代码；安装或更新到 2.4.5 后需完全退出并重新打开 FlowTask/桌面应用，新的计数与隐藏行为才生效。

## 验证

以下为最终源码树（版本 2.4.5）实际运行的本地结果：

- 基线与复现：新增 `e2e/sidebar-counts.spec.ts` 两项真实 Electron 用例，在修复前构建上均失败——全新空库侧栏仍渲染 `.ft-navcount`（文本 0）；另以只读副本核对本机数据为 44 个 `completed` 任务、2 个 `archived` 风暴、6 个 `completed` + 1 个 `halted` 认知会话，对应旧逻辑显示的 44 / 2 / 7。修复后同一 E2E 通过。
- 实际数据副本核实：用打包后的 v2.4.5 与真实库的隔离副本（44 / 2 / 7 收尾状态）启动，侧栏 `.ft-navcount` 为 0 个、原有“待人工”徽标为 0 个，八个主导航项完整；不再出现旧数字。
- `npm run lint`：通过，0 warning。
- `npm run typecheck`：contracts / core / api / mcp-stdio / desktop 全部通过。
- `npm audit --omit=dev --audit-level=high`：`found 0 vulnerabilities`。
- `npm test`：**42 个测试文件通过、1 个既有 skipped（43 个）；314 项通过、1 项跳过（315 项）**。新增 `apps/desktop/src/renderer/src/lib/nav-counts.test.ts` 5 项：任务 4 状态、头脑风暴 2 状态、认知 8 状态矩阵，0/未加载/负数隐藏及本机 44 / 2 / 7 收尾数据归零；`vitest.config.mts` 纳入 renderer 纯函数单测。
- `npm run test:e2e`：**17 passed（3.5 分钟）**，包含新增 2 项与原有 15 项。新用例覆盖：全新库无数字徽标；REST 创建根任务与子任务实时显示 2、逐个完成/取消/重开实时切换并在全部结束后隐藏；UI 新建、归档、恢复头脑风暴时实时显示 1/2/隐藏；MCP 自动触发 FCVM 会话后提交任务验收，任务完成后任务徽标隐藏而认知徽标保留，UI 终止会话后隐藏；新建手动认知会话重新显示、终止后隐藏；全程页面未刷新且无 console error。
- `npm run build`：通过（由全量 E2E 与打包前置构建覆盖）。
- `npm run package:win`：通过，生成 `FlowTask-2.4.5-x64.exe`（**132,401,790 字节**），FileVersion 与 ProductVersion 均为 `2.4.5`；本地安装包 SHA-256 为 `BC43A37221655CA442B0FFFD54B98D18C5E5A1088F43F32DE47A5E59C36D6125`（正式下载以 GitHub Release 附件 `.sha256` 为准）。对打包后的 `win-unpacked` 用隔离数据目录启动冒烟：服务成功启动，`/health` 返回 HTTP 200 且 `version=2.4.5`。

发布由 `.github/workflows/release.yml` 在 CI 对最终 main 提交全绿后执行：构建 `FlowTask-2.4.5-x64.exe` 与 `.sha256`，发布 GitHub Release 并同步 GitCode；tag 指向通过 CI 的最终 main 提交。
