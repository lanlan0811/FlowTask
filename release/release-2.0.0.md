# 简程 FlowTask v2.0.0

这是 FlowTask 的一次全面重写：以 Electron + TypeScript + SQLite 重建任务调度中心，范围与实现全部重新划定。旧版数据库与配置不会被读取、写入或迁移；如需使用旧版数据，请直接运行旧版程序。

## 主要能力

- 任务树 + 单轨 `position` 调度、依赖约束、`blockDeep`；
- 双层验收闭环：任务级验收、失败自动生成问题、问题级验收，问题全部解决后仍需重新提交任务验收；
- 人工验收硬约束：需人工复核的标准、`fatal/serious` 机制与来源限制；
- 头脑风暴画布：种子想法、问题/回答、需求/验收、提议箱、定稿版本、Fork、从版本生成任务；
- 任务模板、Markdown/缩进大纲批量拆解；
- 任务证据（笔记/链接/附件）与只读 Git 关联；
- 所有写操作审计、任务聚合快照差异预览与回滚；
- 三类日志页面：操作日志、外部调用日志、通知日志；
- 托盘、到期提醒、令牌轮换、服务端口、MCP 配置生成、数据备份；
- 官方 MCP SDK：stdio 与 Streamable HTTP，固定 7 个粗粒度工具；
- 本地 REST 接口（127.0.0.1 + 令牌），与 MCP 共用同一服务层。

## 界面与安全

- 中文界面，跟随系统明暗主题，shadcn 风格组件与 SVG（lucide）图标；
- Electron `contextIsolation`、`sandbox`、严格 CSP、导航/外链/webview 限制；
- Zod 校验所有 IPC / REST / MCP 输入，请求体、返回值与工具结果限制大小；
- 本地 API 只监听 `127.0.0.1`，令牌保存在本机配置文件。

## 重要变化（相对旧版）

- 移除 NestJS、TypeORM、Vue 3、Pinia、Element Plus、mind-elixir、vue-flow；
- 移除自动更新器、内置 AI、多项目/Project、多 MCP 服务管理；
- 任务只保留一个 `position`，移除 `executionOrder`；
- 验收只保留 `ai_self / user_spot / user_manual`；问题状态改为 `open / in_progress / resolved`；
- 旧 `flowtask.db`、旧配置不迁移，新数据目录使用 `flowtask-v2.db`、`config.json`、`server.json` 等独立文件。

## 安装

运行 `FlowTask-2.0.0-x64.exe`，按 NSIS 安装向导安装即可。安装包由 CI 通过后由 release workflow 构建并附加到本 Release。

开发或自行打包：

```bash
npm install
npm run build
npm run package:win
```

## 已知说明

- 应用图标沿用项目现有图标资源，界面图标全部使用 SVG；
- 原生 SQLite 使用 `better-sqlite3` 13.2.0 的 N-API 预构建二进制，当前锁定 Electron 45.8.2；
- MCP stdio 需要主程序正在运行，桥进程通过 `FLOWTASK_DATA_DIR/config.json` 与 `server.json` 连接本地服务，配置不含令牌；
- 外部 AI 只能提议头脑风暴节点，不能采纳、拒绝、定稿或生成任务。
