# 简程 FlowTask v2.2.2

本次更新聚焦 Agent 执行过程的可见性：新增任务进度实时上报，任务详情与任务树可以在执行过程中持续显示最新进度，不再只在任务完成后才更新。同时统一了 2.2.2 的版本信息与 HTTP / stdio 两套 MCP 指示。

## 本次更新

### Agent 执行进度实时上报

- `manage_tasks` 新增 `report_progress` action：传入 `taskId`、`percent`（0–99 的整数）和 `note`（1–500 字）即可立即上报进度；MCP 工具总数仍为 7 个，不新增或删除工具。
- 仅 `in_progress` 任务可以上报进度；待办、已完成、已取消任务调用返回 `STATE_CONFLICT`。每次上报写入审计并触发 `tasks.changed`，不改变任务状态、不参与调度，也不能代替验收。
- 任务详情新增执行进度条、百分比、最新说明与更新时间；任务树进行中节点显示百分比；尚未上报时显示“暂无进度上报”。
- 任务完成时进度自动置为 100（直接完成与验收通过两条路径均生效）；从已完成/已取消重开时清空进度；取消时保留最后记录；进度变更支持审计回滚。
- 新增数据库迁移 `0002_task_progress`，为任务增加 `progress_percent`、`progress_note`、`progress_updated_at` 三个可空字段；升级旧库前自动备份，旧任务进度为空，旧审计快照仍可预览与回滚。
- 内置 FlowTask Skill 增加强制的执行中汇报流程：任务开始后立即上报起步进度，每完成一个可验证步骤立即再次上报，长耗时命令前后与遇到阻塞时也要上报，禁止在提交验收前集中补报。
- HTTP MCP 与 stdio 桥的 MCP instructions 同步更新；stdio 桥工具列表继续从本地服务动态读取，已包含 `report_progress`。

### 版本信息

- 版本号从 `2.2.1` 升级到 `2.2.2`，根 `package.json`、各工作区 `package.json` 与 `package-lock.json` 已同步。
- `/health` 与 MCP Server 初始化信息改为使用运行时传入的应用版本，不再遗留写死的旧版本号，并补充版本传递测试；核心与 stdio 桥的版本回退值同步为 `2.2.2`。
- 本地执行 `npm run package:win` 成功生成 `FlowTask-2.2.2-x64.exe`，安装器与解包后可执行文件的版本均为 `2.2.2`，打包后的 stdio 桥包含进度上报指示。

### 工程与验收

- `npm run lint`、`npm run typecheck` 通过。
- 单元与契约测试通过：14 个测试文件、111 个测试。
- Electron E2E 通过：5 个测试，新增用例验证任务进行中时 MCP 上报 25%→60% 会实时刷新任务详情与任务树，且页面未重载；验收通过后自动变为 100%。
- `npm run build` 与本地 `npm run package:win` 通过；GitHub CI 通过后由 release workflow 重新构建安装包并附加到本 Release。
- 生产依赖审计无新增漏洞；MCP 仍固定提供 7 个粗粒度工具。

## 升级兼容

- 从 v2.2.1 升级无需手动操作数据库：首次启动时自动备份并应用 `0002_task_progress` 迁移，已有任务、验收记录、问题、证据、Git 关联、头脑风暴、模板、认知会话与设置均保留。
- 旧任务与历史验收记录的进度字段为空；已完成任务在界面中按完成状态显示 100%。
- **重要**：已安装的旧 FlowTask Skill 不会自动更新。升级后请到「MCP 配置」页为 DSH / Trae CN 重新安装 FlowTask Skill，并新开一个 Agent 对话；旧对话仍会沿用旧规则，只在开始和结束时调用 MCP。
- 进度上报依赖 Agent 主动调用 MCP。Agent 未调用时无法自动感知其内部步骤，界面会显示“暂无进度上报”或旧的更新时间。

## 安装

运行 `FlowTask-2.2.2-x64.exe`，按 NSIS 安装向导安装即可。安装包由 CI 通过后由 release workflow 构建并附加到本 Release。

开发或自行打包：

```bash
npm install
npm run build
npm run package:win
```

## 说明

- 本版本包含 v2.2.1 之后的功能提交 `94c211a`（任务进度实时上报）以及版本与 MCP 指示同步提交。
- 数据模型、MCP 工具数量、公开 REST 路径与人工验收边界保持兼容；仅新增任务进度字段与 `manage_tasks` 的 `report_progress` action。
- 本版本不包含 GitHub Release 之外的部署或自动更新改动。
