# 开发与测试

## 环境

- Node.js >= 22.12（CI 使用 Node 24）
- npm >= 10
- Windows 10/11 为桌面主要平台
- Git（证据/Git 关联功能需要；缺少 Git 时单测会自动跳过 Git 集成用例，应用仍可启动）

## 安装

```bash
npm install
```

根 `postinstall` 运行 `scripts/setup-native.cjs`：

1. 检查/下载 Electron 二进制；
2. 检查 `better-sqlite3` 的 N-API 预构建二进制是否覆盖当前平台（当前锁定 Electron 45.8.2 + better-sqlite3 13.2.0，跨 ABI）。

测试与开发统一使用 Electron 内置 Node 运行，与桌面运行时保持一致；N-API 二进制不依赖 Node/Electron ABI。`npm test` 会自动设置 `ELECTRON_RUN_AS_NODE=1`。

`better-sqlite3` 的安装脚本在根 `package.json` 的 `allowScripts` 中显式禁止，避免 npm 自动触发 `node-gyp`。应用直接使用包内 `prebuilds/<platform>-<arch>.node`；如果该平台没有预构建文件，`setup-native.cjs` 会给出警告。

## 常用脚本

```bash
npm run dev          # 构建工作区包并启动 Electron + Vite 开发
npm run build        # 构建所有包与桌面应用
npm run typecheck    # 构建工作区包类型后逐包严格类型检查
npm run lint         # ESLint 全部源码
npm test             # 构建工作区包并运行 Vitest（Electron 内置 Node）
npm run test:e2e     # 构建并运行 Playwright Electron E2E
npm run package:win  # 构建 Windows NSIS 安装包
npm run db:generate  # drizzle-kit 根据 core schema 生成迁移 SQL
```

数据库迁移由 drizzle-kit 生成后同步到 `packages/core/src/db/migrations.ts` 的 TS 常量；启动时先备份再强制事务迁移。修改 schema 后必须同步该文件。

## 测试分层

### 领域与服务测试

位于 `packages/core/src/__tests__` 与 `packages/core/src/services/scheduler.test.ts`，覆盖：

- 调度：深度优先、blockDeep、依赖跳过、回溯、多根、cancelled；
- 任务状态机、移动/级联/成环；
- 任务验收、人工验收边界、失败自动建问题、问题级验收；
- 验收标准重置与任务重开；
- 模板、大纲解析、解析失败不写入；
- 头脑风暴提议、采纳/拒绝、定稿、生成任务、Fork；
- 审计快照、回滚、级联删除恢复、冲突拒绝；
- 证据与附件、Git 绑定与提交元数据；
- 到期通知去重、迁移幂等、备份保留。
- FCVM：六张认知表迁移、从 `0000_init`/`0001_cognitive` 旧库升级到最新迁移（自动备份与旧数据保留）、任务删除/回滚后的认知历史保留、外环五阶段周期、内环状态推导、确定性评估/决策、有限重试与退避升级、停滞/阻塞定时复核、人工复核边界、事件幂等、状态 revision 乐观锁、状态缺失时从最新检查点恢复、周期预算、重启恢复与游标分页。
- 任务进度：仅进行中任务可上报、完成自动置 100、重开清空、审计回滚、旧快照缺少进度字段兼容。

使用真实临时 SQLite；Git 用例创建真实临时仓库。

### API / 契约测试

位于 `packages/api/src/__tests__`：

- Fastify inject：鉴权、错误码、错误包、分页、请求体过大；
- 完整 REST 验收闭环与调用日志；
- 官方 MCP SDK 客户端验证恰好 7 个工具、schema、actions 与关键错误；
- Streamable HTTP 真连接；
- stdio 桥以真实子进程（Electron 可执行文件 + `ELECTRON_RUN_AS_NODE=1`）启动并对真实 HTTP 做冒烟。

### E2E

位于 `e2e/flowtask.spec.ts`。Playwright 启动 Electron，使用临时 `FLOWTASK_DATA_DIR`，走通：

```text
建树 → 批量拆解 → 模板另存/应用 → 外部 REST 写入与实时刷新
→ 验收失败生成问题 → 问题修复/验收 → 任务验收通过
→ 日志回滚 → 头脑风暴（含 MCP 外部提议采纳）→ 定稿 → 生成任务
→ MCP 创建任务进入任务树
```

单次 E2E 只启动一个 Electron 实例，避免单实例锁冲突。

`e2e/task-progress.spec.ts` 通过 MCP 在任务未完成时连续上报进度，断言任务详情与任务树实时刷新且页面未重载；`e2e/cognitive.spec.ts` 覆盖认知页面的会话创建、事件驱动周期、暂停/恢复、手动推进与终止；`apps/desktop/src/main/__tests__/cognitive-runtime.test.ts` 使用假时钟验证 main 运行时的启动恢复、事件去抖与定时唤醒。

## 约定

- 项目只在 `main` 分支开发、提交与推送，不创建其他分支。
- commit 使用中文；完成一个功能后提交并推送。
- 图标使用 SVG（lucide）；不使用 emoji 作为图标。
- 所有写操作必须经 `packages/core` 与 `runWrite`，并写审计。
- MCP 工具固定 7 个；新增能力优先放入现有工具的 action，或只通过 UI/REST 暴露细粒度端点。
- FCVM 认知能力只通过桌面 IPC 暴露；不新增 MCP 工具与 REST 控制端点，外部执行者复用现有验收通道。
- 跨边界输入必须补 Zod schema；新 IPC 方法必须加入 `packages/contracts/src/ipc.ts` 的输入 schema 白名单，并在 main 的处理器表中实现。
- 不引入内置模型、自动更新器、Project 实体、SSE 传输、0.0.0.0 监听或旧数据迁移。

## 依赖安全

- CI 会对生产依赖执行 `npm audit --omit=dev --audit-level=high`；当前生产依赖审计为 0。
- `electron-builder`、`drizzle-kit` 等构建/开发工具的传递依赖不随安装包分发，其上游审计项由工具链更新处理，不通过降级构建工具规避。
- `better-sqlite3` 13.2.0 使用随包分发的 N-API 预构建二进制，不依赖本机编译链或 Electron ABI 重建。

## 发布流程

- 版本号在根 `package.json` 与各工作区 `package.json` 中保持一致（当前 2.2.2）。
- 发布前在 `release/release-<版本>.md` 写发布说明。
- CI workflow 在 push 到 main 时运行 lint、typecheck、单元/契约测试、构建与 Electron E2E。
- `.github/workflows/release.yml` 由 CI 成功事件触发：校验版本与发布说明、执行 `npm run package:win`、创建 `v<版本>` GitHub Release 并上传 Windows 安装包；同版本 tag 已存在时跳过 GitHub 构建与发布。
- 同一 workflow 的 `gitcode` job 在 `release` 成功后运行，使用仓库 Secret `GITCODE_TOKEN` 将发布说明与 `FlowTask-<版本>-x64.exe` 同步到 GitCode Release；GitCode 已有同名安装包时跳过，GitHub Release 已存在而 GitCode 缺失时会补齐。
- 未通过 CI 的提交不会进入发布流程。
