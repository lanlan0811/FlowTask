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
- `/artifacts?sessionId=...&atSeq=...&type=...&status=...&confidence=...&agentId=...&keyword=...&from=...&to=...&limit=...&cursor=...`
- `/artifacts/capabilities`
- `/artifacts/:id`、`/artifacts/:id/versions`、`/artifacts/:id/diff?from=&to=`、`/artifacts/:id/provenance`
- `/artifacts/:id/preview?versionId=|atSeq=`、`/artifacts/:id/preview/content?versionId=|atSeq=`
- `/artifacts/:id/revalidate`、`/artifacts/git/refresh?sessionId=...`

Host 不开放未认证路由，不新增监听端口，不提供写 Session、执行工具或回放执行的接口。

## Artifact Center

Artifact Center 与 Execution Observatory 共用同一个插件、Session 上下文和 SQLite，不新增第二个插件或数据库。它把已提交工具事件、明确文件引用和显式 Git 只读观察转换成可浏览、可预览、可比较、可追溯的产物：

- 数据表：`artifacts`、`artifact_versions`、`artifact_provenance`、`artifact_relations`、`artifact_snapshots`、`artifact_session_state`；迁移版本 2 只增表，失败回滚且不影响原有 Session 视图。
- 发现：只识别已提交的 `write`、`edit`、`apply_patch`（新增/修改/删除/移动）和显式 Git 变更；`read`/`read_image` 与未知工具不猜测产物。不同 Session 修改同一路径保留独立产物。
- 版本：以真实内容 SHA-256 变化生成版本，mtime 不触发版本；无法取得内容的历史事件只记录元数据。历史回填不会把当前文件内容冒充过去版本，当前观察使用无事件序号的版本，不进入回放。
- 来源：记录 Session、Agent/父 Agent（可确定时）、Turn、事件序号、Tool Call、来源类型、证据摘要和 `verified/correlated/unverified`。Git 变更不自动归因 Agent。
- 回放：`atSeq` 只显示该时刻已出现的产物与版本；历史预览只读快照，无快照时明确返回不可恢复，绝不读取当前文件冒充历史。
- 安全读取：授权根仅取当前原生 Session 的 `cwd`；缓存模式不读取当前文件。拒绝上级穿越、目录外绝对路径、UNC/设备路径、Windows 备用数据流和 Junction 逃逸；打开后再次校验真实路径与文件身份。
- 预览：代码/文本/Markdown/JSON/CSV 脱敏文本；HTML 移除脚本、表单、外链与活动内容并在无 `allow-scripts`/`allow-same-origin` 的沙箱 iframe 中显示；SVG 净化后以图片上下文显示；图片、PDF、音视频按类型与大小限制预览；压缩包、二进制和未知类型只显示元数据。
- 默认限额：文本预览 256 KiB、HTML 1 MiB、图片/PDF 10 MiB、音视频 200 MiB、单页最多 100 项；超限明确截断或仅元数据。
- 快照默认关闭。通过 DSH 插件配置 `artifactSnapshots: true` 显式启用；`artifactSnapshotMaxFileBytes`（硬上限 1 MiB）与 `artifactSnapshotMaxSessionBytes`（硬上限 20 MiB）可调低。快照在落库前脱敏，内容 Hash 仍基于原始字节；历史版本差异只在两个版本都有快照时可用。
- Git 只读观察只由用户显式点击触发，使用固定参数、无 shell、禁可选锁/外部配置的只读 `status`，5 秒超时、2 MiB 输出上限，仓库根必须等于授权目录；不暂存、不提交、不自动归因。
- 原有执行时间线、产物时间线、Artifacts 标签和统一检查器共享 Session、事件定位与回放游标；执行节点可查看关联产物，产物来源可跳回执行节点。

## 页面：FlowTask Glass Studio · Execution Atlas

Client 通过 `sidebar.panellist` 与 `main` 注册“DSH Visualizer”全局面板。页面沿用 FlowTask DSH 插件的 **Glass Studio** 设计语言，并以 **Execution Atlas** 组织执行信息：

- **顶部品牌控制条**：FlowTask 品牌标记、`FLOWTASK · DSH` eyebrow、`Execution Atlas` 标签、只读观察/模式/连接状态与节点详情开关。
- **Session Explorer**：会话总数与实时/历史数量、搜索、带计数的分段筛选，以及显示状态、时间、Turn/Step 摘要的会话卡片。
- **Session 概览卡**：标题、Session ID、模式与 `rev`，以及 Turn、Step、可见节点和事件游标四项指标。
- **三视图工作区**：视图标题栏提供当前视图说明、节点计数、选中节点与连线图例；流程图、时间轴和执行树共享选中节点、筛选、Turn 与回放游标。
- **节点检查器**：宽面板为独立第三栏，中/窄面板为右侧抽屉；显示状态、来源、执行事实、错误、内容、推理与原始证据，支持按钮与 Escape 关闭。
- **记录回放坞**：上一步、播放/暂停、下一步、回到最新、滑杆和速度选择；只推进记录游标，不重新执行任何操作。

### 视觉与响应式

- 所有颜色、阴影和状态底色由 DSH `--dsw-alias-*` 语义令牌经 `color-mix()` 派生，浅色与深色主题自动切换。
- 节点与卡片使用分层渐变、内高光和柔和投影表达 Glass 材质；不对节点、卡片或侧栏使用 `backdrop-filter`，不引入位图、外部字体或外部资源。
- 以 `.ftv-root` 为命名容器 `ftv`：宽面板三栏、中面板检查器抽屉、窄面板会话导航置顶并横向滚动；节点卡片在窄容器下切换为紧凑布局。
- 流程图复用仓库已有 `@xyflow/react` 与 `dagre`，其样式在构建时限定到 `.ftv-root`。紧凑宽度下自动改用纵向布局，保持节点可读。
- 保留 `:focus-visible` 焦点环、`aria-expanded`、`role="status"` / `role="alert"`、减少动态效果和强制颜色回退。
- 实时未落盘节点只在跟随实时时显示；历史回放不包含未确认观察。

### 状态表达

- 空态、加载态、读取失败、缓存快照和连接异常统一使用图标底座、eyebrow、标题与说明。
- 加载骨架只表达真实加载状态；会话目录摘要尚未加载时显示“摘要待加载”，不伪造 Turn/Step 数字。
- 状态同时由文字、图标和颜色表达，不依赖单一颜色。

## 验收

- `packages/dsh-visualizer-plugin/src/*.test.ts` 与 `src/artifact/*.test.ts(x)` 共 17 个测试文件、78 项测试，覆盖归并幂等、模型流提交、工具合并、Fork、压缩、SQLite 缓存、HTTP 路由、增量续传、Artifact 迁移/回滚、版本与来源、回放、路径安全、预览净化、大小限制、脱敏性能、Git 只读适配与 UI 组件。
- `packages/dsh-visualizer-plugin/src/client-model.test.ts` 覆盖目录计数等纯函数；`styles.test.ts` 覆盖 `ftv-*` 命名空间、无外部资源/逐卡模糊、容器查询、状态文字令牌与可访问性回退。
- `scripts/acceptance-dsh-visualizer/smoke.mjs` 在隔离 `DSH_HOME` 安装两个 FlowTask 插件和测试夹具，真实加载 DSH 页面；验证标题、Session 列表、流程图、节点检查器、时间轴、执行树、实时流提交后节点数不增加、真实 Artifact API 索引 4 个文件、脱敏/沙箱预览，并在重启 DSH 后验证 Artifact 索引与预览可恢复。
- `scripts/acceptance-dsh-visualizer/visual-audit.mjs` 使用隔离 `DSH_HOME`、本地插件和可选的丰富夹具会话，截取宽/中/窄面板、浅/深色、三视图与检查器以及 Artifacts 标签、详情、Markdown/HTML 预览共 16 张真实页面截图，并检查横向溢出、关键对比度、视口宽度、截图结果、插件控制台错误和 HTML 沙箱脚本未执行；结果写入 `.dsh/evidence/v<版本>/visualizer-ui/report.json`。
- 测试夹具通过 DSH 公共持久化 API 生成 Session，并恢复真实 Agent 发出模型流事件；不调用真实模型，也不接触用户真实会话。

视觉验收命令：

```powershell
npm run build -w flowtask-visualizer-dsh
node scripts/acceptance-dsh-visualizer/visual-audit.mjs
```
