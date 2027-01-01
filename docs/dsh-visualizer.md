# DSH Visualizer 设计与验收

DSH Visualizer 是 FlowTask 随包分发的第二个 DSH 插件（包名 `flowtask-visualizer-dsh`），在 DSH 内以 Session 为单位展示实时与历史 AI 执行过程。它只读，不写入 Session、不执行工具、不调用模型。

插件不声明 `engines.dsh`，也没有 DSH peerDependencies 版本范围；兼容性与加载由 DSH 在安装时自行判定。

## 单一执行模型

插件把两条输入归并成一份规范化模型，而不是两条执行记录：

- 通道 A：`session/event`、Agent 状态/生命周期、模型流、子 Agent 生命周期。
- 通道 B：`sessionQuery.listSessions()`、`readSession()`、标题快照与原生 Session 回放。

规范化结果是 Session、Turn、Step、用户消息、Assistant 消息、模型尝试、工具、模型请求、子 Agent、错误与其他事件的节点，以及层级/因果/委托边。每个节点保留 `anchorSeq`、来源类型、原始证据和是否可回放。

### 明确关联键

| 实时信号 | 归并键 | 规则 |
|---|---|---|
| Agent 模型流 | 结束帧 `outcome.committed.seq` | 流式内容只形成临时节点；提交后绑定到对应持久事件，删除临时节点 |
| 工具实时状态 | `(sessionId, callId)` | 与持久 `tool/call`、`tool/result` 合并为一个工具节点 |
| 子 Agent | `runId` + 父子 Session | 子 Session 是唯一执行实体，只建立委托关系 |
| Turn/Step | `(sessionId, turn, step)` | 只更新容器，持久边界为准 |
| Agent 错误 | 明确匹配的持久错误事件 | 无法匹配时只进入实时诊断区 |

禁止按文本、时间接近或相似度模糊去重。没有明确关联键的实时观察不进入历史回放。持久事件覆盖实时状态；重复 Session 事件、重复实时信号和重复增量都幂等。Fork 的继承前缀折叠为单独节点，不计入子 Session 自己的步骤。压缩替换保留原事件并标记 `replaced`。标题、模型选择、权限/沙箱策略等元数据不生成执行步骤节点。

## 数据流与存储

1. Host 先注册事件监听，再列 Session。
2. 打开 Session 时先订阅并缓冲实时事件，再读取原生快照，按 `seq` 合并后回放缓冲。
3. 模型计算增量，通过同源只读路由和可续传流发送到 Client。
4. 原生 Session 是事实源；插件 SQLite 只保存派生缓存和未落盘观察。

数据库默认位于 `$DSH_HOME/state/flowtask-visualizer/visualizer.sqlite`，可用插件配置 `dbPath` 覆盖。使用 Node 内置 `node:sqlite`、WAL 和事务。表包括 `sessions`、`session_checkpoints`、`execution_nodes`、`execution_edges`、`runtime_observations`、`subagent_runs`、`schema_migrations`。

兜底边界：

- 原生读取成功时覆盖缓存。
- 原生读取暂时失败时显示最后一次已验证缓存，并标注截止 `seq` 和“可能不是最新”。
- 原生列表明确表示 Session 已删除时清除缓存，不显示幽灵记录。
- 未落盘观察有 TTL，不进入历史回放。
- 运行时不提供 `node:sqlite` 时退化为仅原生 Session，并明确提示缓存不可用。

## Host 接口

路由前缀 `/flowtask-visualizer/api`，由 DSH `webServer` 以 `auth: 'required'` 注册，只支持 GET：

- `/health`
- `/catalog`
- `/sessions/:id`
- `/sessions/:id/stream?afterRevision=N`（NDJSON，可续传；缓冲缺口返回 `resync`）

Host 不开放未认证路由，不新增监听端口，不提供写 Session、执行工具或回放执行的接口。

## 页面

Client 通过 `sidebar.panellist` 与 `main` 注册“DSH Visualizer”全局面板。页面由 Session 导航、执行树、时间轴、动态流程图、节点检查器和回放控制组成。三视图共享选中节点、筛选、Turn 和回放游标。

流程图复用仓库已有 `@xyflow/react` 与 `dagre`，其样式在构建时限定到 `.ftv-root`。历史回放只推进 `seq` 游标，不重新执行任何操作；实时未落盘节点只在跟随实时时显示。

## 验收

- `packages/dsh-visualizer-plugin/src/*.test.ts` 覆盖归并幂等、模型流提交、工具合并、Fork、压缩、SQLite 缓存、HTTP 路由、增量续传与兼容契约。
- `scripts/acceptance-dsh-visualizer/smoke.mjs` 在隔离 `DSH_HOME` 安装两个 FlowTask 插件和测试夹具，真实加载 DSH 页面；验证标题、Session 列表、流程图、节点检查器、时间轴、执行树，以及实时流提交后节点数不增加。
- 测试夹具通过 DSH 公共持久化 API 生成 Session，并恢复真实 Agent 发出模型流事件；不调用真实模型，也不接触用户真实会话。
