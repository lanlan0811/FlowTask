# 简程 FlowTask v2.2.0

本次更新新增 FCVM（FlowTask Cognitive Virtual Machine，简程循环认知虚拟机）：在不改变任务状态机、验收门禁与人工边界的前提下，为任务运行增加一层可持久化、可解释、可恢复的认知调度与观测能力。

## 本次更新

### FCVM 认知虚拟机

- 新增六张认知表：`cognitive_sessions`、`cognitive_states`、`cognitive_cycles`、`cognitive_decisions`、`cognitive_signals`、`cognitive_checkpoints`，以及 `0001_cognitive` 迁移；升级旧库前自动备份，旧任务数据完整保留。
- 外环实现 `PERCEIVE → EVALUATE → DECIDE → CONTROL → VERIFY` 五阶段周期，支持 `continue / wait / retry / reassess / escalate / halt / complete` 决策；每个周期持久化感知、评估、决策、动作、验证结果与检查点。
- 内环状态（`idle / loading / ready / executing / submitting / accepting / completed / feedback / blocked / failed` 等）由任务事实推导，只作为认知运行状态，不写入任务 `status`，不代替 `submitAcceptance`。
- 确定性评估与决策：进度、依赖阻塞、停滞、连续失败、验收健康度、证据覆盖、人工审核与风险等级均由规则计算，不依赖内置模型。
- 有限重试与升级：每任务受 `maxRetriesPerTask` 限制，采用指数退避（上限 24 小时），保留每次重试的新 attempt；重试预算耗尽或停滞超时升级为 `escalated`。周期总数受 `maxCyclesPerSession` 限制。
- 停滞基准修复：会话首次启动或从升级恢复时以新的基准计时，避免把历史闲置误判为当前停滞；任务事实不被修改。
- 事件驱动运行时：桌面 main 订阅领域事件（`tasks.changed / issues.changed / evidence.changed / git.changed`），经 40ms 去抖驱动认知周期；`cognitive.changed / logs.changed` 仅用于重算下一次定时唤醒时间；定时器只在存在明确 `wakeAt` 时创建，不使用高频轮询。
- 恢复语义：应用启动时对运行中会话重新感知、对到期等待执行恢复周期；状态行缺失时从最新检查点恢复认知状态；到期定时唤醒失败或触发键重复时推进过期 `wakeAt`，避免 0ms 重入。
- 「认知」页面：展示会话列表、目标与策略、整体进度、内环状态、最近决策、等待原因、周期、决策、信号与检查点，并提供创建、开始、暂停、恢复、推进一轮、重新评估与终止操作。
- 边界保持：认知能力只通过桌面 IPC（`cognitive.*`）暴露；MCP 仍固定 7 个工具，不新增 REST 认知控制端点；认知写入来源为 `fcvm`，不能绕过 `requireManualReview` 与 `fatal/serious` 问题的人工约束。

### 文档与测试

- 新增 `docs/fcvm-architecture.md` 架构设计文档，并同步更新架构说明、领域规则与开发测试文档。
- 新增 FCVM 领域/契约测试、桌面 `CognitiveRuntime` 假时钟测试与 Electron 认知页面 E2E；迁移测试覆盖 `0000_init` 旧库升级到 `0001_cognitive` 的备份、数据保留与幂等。
- 为到期定时唤醒、检查点恢复、停滞基准、`schemaVersion` 与事件唤醒补充回归测试。

## 验证与兼容

- `npm test`：13 个测试文件、104 个单元与契约测试通过，覆盖任务调度、验收与问题闭环、审计回滚、Git/证据、FCVM 认知周期与恢复语义、MCP 与 REST 契约等；
- `npm run lint`、`npm run typecheck` 通过；
- Electron E2E（含 `e2e/cognitive.spec.ts`）由 CI 在发布前执行；
- 从 v2.1.0 升级无需手动操作数据库：首次启动时自动备份并应用 `0001_cognitive` 迁移，已有任务数据、验收记录与配置不受影响。

## 安装

运行 `FlowTask-2.2.0-x64.exe`，按 NSIS 安装向导安装即可。安装包由 CI 通过后由 release workflow 构建并附加到本 Release。

开发或自行打包：

```bash
npm install
npm run build
npm run package:win
```

## 说明

- MCP 服务仍固定提供 7 个工具，没有新增或删除工具；
- FCVM 的认知周期由桌面主进程驱动，只读任务事实并写入认知表，不直接修改任务状态、不代替验收、不取消任务；
- 本版本包含 v2.1.0 之后的提交：`286706c`、`01e811b`、`eefb959`、`bb86558`、`7f7414b`。
