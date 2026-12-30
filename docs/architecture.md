# 架构说明

## 1. 进程与调用链

```text
React Renderer ──typed IPC──▶ Electron main ──RPC──▶ Utility Process（唯一 FlowTaskCore + SQLite + Fastify）
外部 IDE ──MCP(HTTP)/REST──▶ Fastify(127.0.0.1) ───────┘
外部 IDE ──stdio──▶ mcp-stdio 桥 ──REST──────────▶ Fastify ─┘
Electron main：窗口 / 托盘 / 通知 / 外观文件服务；领域事件 ──▶ webContents 推送 ──▶ 渲染层定向失效 Query
```

- v2.5.6 起：唯一的 `FlowTaskCore`、SQLite 连接、本地 Fastify（REST + MCP）、画布桥和 `CognitiveRuntime` 位于受管的 Electron utilityProcess（`backend-entry.ts`），避免双写者；主进程经 `BackendHost` 的私有 RPC 访问（请求 id、超时、错误码、protocolVersion 校验、cancel、pending 上限 512）。
- v2.5.8 起：`BackendHost` 维护 `starting-core → starting-api → starting-bridge → ready / recovering / failed` 状态和手动 `backend.retry`，渲染层 `BackendGate` 显示阶段、错误与重试；`BackendScheduler` 让主进程交互优先于 API/MCP，一次只执行一个原子 Core 操作并在边界让出事件循环，限制队列 256、记录 ≥200ms 慢调用；领域事件 20ms 同键去重后转交渲染层。单实例心跳（`instance-heartbeat.json`）仅用于区分“唤醒已有窗口”与“已有实例无响应”的安全提示。
- v2.5.9 起：`BackendHost` 用单调“代”拥有唯一活动子进程，消息、退出与计时器都校验所属代；`start` / `retry` / `stop` 串行执行，`retry` 必须确认旧进程真实退出后才启动新进程。后台在 `createCore` 打开 SQLite 之前取得按规范化数据目录派生的操作系统独占端点（Windows 命名管道，其他平台本地套接字），数据库关闭后才释放；拿不到端点就拒绝打开数据库。调用级就绪等待超时只失败该调用，不修改全局状态；主进程当前代的启动监督上限为数据目录/数据库 45s、API 15s、画布桥 13s、合计 80s，API/画布桥内部 10s/8s 超时会真正取消并等待监听收束。`BackendStatus` 增加单调 `revision`、`generation`、`pid` 与 `restarting` / `blocked` 阶段，界面按 revision 忽略晚到旧快照。`<数据目录>/logs/backend-runtime.log` 是有界生命周期诊断日志，不包含 RPC 参数或令牌。
- 内存协调器 `MemoryManager` 在主进程采样应用进程内存，采用高/低水位迟滞、60s 冷却、窗口可见性/后台压力/忙碌保护；优化只清未观察查询、Chromium code cache、后台 SQLite 页缓存，不杀渲染器；低内存档把 query gcTime 缩至 2 分钟并限制动图解码尺寸。

- 渲染层不直接访问 HTTP。业务数据经由 preload 暴露的 `window.flowtask`，以类型化 IPC 调用主进程。
- IPC、REST、MCP 只做参数校验、调用服务与映射错误；规则全部在 `packages/core`。
- `packages/core` 不引用 Electron，可在普通 Node 或测试中运行。
- 核心服务发出领域事件；Electron main 将事件广播到窗口。外部 AI 通过 REST/MCP 的写入同样触发事件，界面实时刷新。
- 任务执行期间，外部 AI 通过 `manage_tasks(action=report_progress)` 持续上报进度；每次上报写入审计、触发 `tasks.changed`，界面立即刷新任务详情与任务树，不另设进度推送通道。
- 侧栏活动计数是由现有领域数据派生的纯前端视图：任务只计 `pending/in_progress`，头脑风暴只计 `active`，认知只计未结束会话（`created/running/waiting/paused/escalated`）；计数为 0 不渲染徽标。列表按游标分页计数，随领域事件失效并实时刷新，不新增后端计数接口或数据模型。

## 2. 工作区

| 包 | 职责 |
| --- | --- |
| `packages/contracts` | 所有跨边界 Zod schema、DTO、IPC 方法白名单、领域事件、统一错误码 |
| `packages/core` | SQLite/Drizzle schema 与迁移、配置与数据目录、调度纯函数、任务/验收/问题/头脑风暴/模板/证据/Git/日志/通知、交付门禁/快照/Runner 服务 |
| `packages/api` | Fastify 鉴权与 REST、8 个 MCP 工具注册、Streamable HTTP 会话、stdio 桥使用的工具中转端点 |
| `packages/mcp-stdio` | 单文件 CJS 桥：MCP stdio 协议 ↔ 本地 REST |
| `apps/desktop` | Electron main/preload 与 React renderer |

## 3. 数据目录与生命周期

启动顺序：

1. 解析数据目录（`FLOWTASK_DATA_DIR` 优先，否则 Electron `userData`）。
2. 后台先取得该数据目录的操作系统独占端点，防止第二个进程成为数据库写入者。
3. 加载或创建 `config.json`（API 令牌、端口、界面偏好、自动更新偏好）。
4. 打开 `flowtask-v2.db`，设置 WAL、外键、busy_timeout。
5. 如果有未应用的迁移，先 `VACUUM INTO` 备份到 `backups/`，再事务内应用内嵌 SQL 迁移；最多保留 10 份备份。
6. 启动 Fastify，绑定 `127.0.0.1`；端口被占用时在配置端口附近自动寻找可用端口，写入 `server.json`。
7. 创建窗口、托盘、IPC、提醒定时器与自动更新管理器（打包态且启用自动检查时，启动 8 秒后检查一次、此后每 24 小时检查一次）；退出时关闭 API、数据库、更新器与定时器，清理 `server.json`，最后释放单写者端点。

重要文件：

- `flowtask-v2.db`：SQLite 主库，WAL 模式；
- `config.json`：令牌、端口、主题/配色/毛玻璃/壁纸选择、通知/托盘偏好、自动更新偏好（`autoCheckUpdates`、`updateSource`）与 FCVM 自动触发开关（`fcvmAutoTriggerOnMcp`，默认开启），权限尽可能收紧；
- `userData/autostart.json`：仅桌面主进程使用的开机自启动偏好（默认缺失即关闭）；安装版 Windows 通过 Electron 登录项 API 以当前 `process.execPath` 和固定 `--flowtask-autostart` 参数登记当前用户启动项，启动时校正，关闭时注销，不经过 Core 数据库或外部 API。开发/E2E 环境不修改真实系统启动项，只允许显式临时文件测试适配器；托盘、后台服务与提醒在隐藏启动时照常运行，第二次启动或托盘点击会显示原窗口。v2.6.1 起系统登录项读取异常由 `autostart.get` 返回明确 `INTERNAL_ERROR`，不再伪装成 `enabled:false`；启动时的 `initialize()` 仍容错不阻断启动，设置页显示读取失败并提供重试。
- `server.json`：运行时实际端口，stdio 桥读取它；
- `logs/backend-runtime.log`：后台生命周期诊断日志（阶段、代编号、PID、退出码、超时与强制结束，超出上限轮转，仅保留最近 3 份）；
- `artifacts/`：附件副本；
- `appearance/`：规范化后的 WebP 壁纸、缩略图以及导入项的元数据（不保存原图路径）；图片不保留原文件，MP4 在通过容器与真实解码校验后保留原始字节、独立封面和缩略图。可重新生成的缓存、导入项与一次性导入临时区分离存放；
- `backups/`：数据库备份。
- `updates/`：自动更新下载的安装包与 `.part` 残留；启动与安装前会清理旧版本或未完成的文件。

旧版文件不读取、不写入、不迁移。

## 4. 核心服务与事务

`CoreContext.runWrite` 是唯一写入口：

- 使用 better-sqlite3 同步事务；
- 事务提交后统一发出领域事件；
- 服务层保持同步，不跨 `await` 持有事务（Git 操作的子进程读取在事务外完成，再在短事务内写审计与关联元数据）。

所有写操作写 `audit_logs`，包含来源（ui/rest/mcp）、操作者、动作、摘要与可选快照。

模板服务在数据库外维护 5 个固定 UUID 的内置只读虚拟模板，定义由共享 Schema 校验；首次列表请求前置返回且不参与游标分页，更新/删除内置模板被 `FORBIDDEN` 拒绝，应用时与用户模板走同一条任务树插入与审计路径。

### 审计快照

任务相关写操作把受影响任务的聚合快照放入审计 `before/after`：

```text
{ version: 1, tasks: [ { task, criteria, issues, dependsOnTaskIds } ] }
```

任务行、验收标准、问题及问题标准、依赖可回滚。证据、Git 提交/绑定、日志、验收提交、问题验证记录不参与快照恢复。

## 5. 外部接口

### 鉴权

- `GET /health` 免鉴权；
- 所有 `/api/*` 与 `/mcp` 请求都需要 `Authorization: Bearer <token>`，也接受 `x-flowtask-token`；
- 令牌来自 `config.json`，轮换后旧令牌立即失效；
- 令牌比较使用常量时间摘要比较，不在日志中记录请求头令牌。

### REST

路径按文档分域：任务、验收、问题、证据/Git、头脑风暴（仅查询与提议）、日志。详细端点见 `packages/api/src/server.ts`。

头脑风暴桌面端通过 `brainstorm.overview` 读取轻量视图（drift/readiness/rounds/generations/versionSummaries），完整版本与 diff 按需读取；写接口全部在 IPC 白名单内并强制 `source=ui`。底层数据模型、幂等生成、轮次/审阅、追溯与撤销边界见 [头脑风暴设计](brainstorm.md)。

所有错误统一为：

```json
{ "error": { "code": "VALIDATION_FAILED", "message": "…", "details": {} } }
```

状态码映射：校验 400，未认证 401，禁止/人工验收限制 403，不存在 404，状态冲突/成环/回滚冲突 409，请求体或结果过大 413，内部错误 500。

### MCP

- 使用官方 `@modelcontextprotocol/sdk` 的底层 `Server` 与 `StreamableHTTPServerTransport`。
- 每个会话一个 MCP Server；`POST /mcp` 初始化/调用，`GET /mcp` 与 `DELETE /mcp` 支持会话流与关闭。
- 工具定义共享注册表：`packages/api/src/tool-registry.ts`，恰好 8 个工具（第 8 个 `manage_delivery_gate` 只提交验证证据/读取状态，不提供策略、人工裁决或强制完成入口）。
- `manage_brainstorms(action=create)` 仅在用户已明确给出种子想法时可用：经独立外部创建入口写入 `active / idea` 风暴与已接受用户种子根节点，审计记录真实外部来源与客户端身份并发出领域事件；外部 AI 后续仍只能 `propose_nodes`，不能裁决或生成任务。
- `packages/mcp-stdio` 以 stdio 暴露同样工具，内部通过 `GET /api/mcp/tools` 和 `POST /api/mcp/call` 走本地 REST。
- 工具入口按连接做单飞保护：HTTP 以 MCP 会话、stdio 桥以实例标识隔离，在途调用期间的新调用在进入处理函数前立即返回 `CONCURRENT_CALL_REJECTED` 与中文建议，不排队；成功、异常、超时均在 `finally` 释放并记录集成日志。Skill、协议文档和 MCP 页面统一要求严格串行、禁止批量/并行、拒绝后先等待确认。
- 每次工具调用记录 `integration_logs`：来源 MCP、工具名、客户端、耗时、成功与否、错误码、参数摘要；结果超过 512KB 报 `RESULT_TOO_LARGE`。
- 任务相关的成功 MCP 写操作会在返回结果前触发 Core 内部 FCVM 自动编排，不新增工具、不改变入参或返回结构；只读、头脑风暴、失败/校验失败调用与普通 UI/REST 写入不触发。自动编排失败只写审计与集成日志，不影响已成功的 MCP 返回（详见 `docs/fcvm-architecture.md` 第 12 节）。

### 调用日志

- REST 路由级调用：`kind=rest`，记录“方法 + 路由模式”；
- MCP 工具调用（HTTP 与桥接）：`kind=mcp`，记录工具名；
- `/api/mcp/*` 的桥接内部请求不重复记 REST 日志；
- 日志页面可按类型、结果、工具/路由、客户端、时间过滤并游标分页。

## 6. 桌面安全基线

- `contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`、`webviewTag: false`；
- 预加载只暴露白名单 IPC 方法，并接收领域事件与更新状态事件；
- 主进程校验 IPC 方法、参数 schema 与来源窗口；
- `skillDocs.get` / `skillDocs.downloadZip` 是只读文档域，两个入口只接受空对象；主进程从打包资源读取内置 Skill 并沿用 frontmatter/归属标记校验，按需生成只含 `flowtask/SKILL.md` 的确定性 ZIP（UTF-8 文件名、固定顺序与 DOS 时间、标准 CRC32、stored），下载只经系统保存对话框写入用户选择位置，渲染层不能传路径、文件名或内容。
- 壁纸只经 `appearance.*` 桌面 IPC 管理：原生文件选择、图片 Worker 隔离解码、MP4 有界容器预检与隐藏沙箱窗口真实解码、`dataDir/appearance` 原子落盘、`flowtask-wallpaper` 只读协议（白名单 ID/variant、仅 WebP/GIF/MP4、nosniff/CSP/不可变缓存；视频支持单段 Range 流式读取）；渲染层不接触文件系统路径，不主动接收 SVG 内容。MP4 必须自包含、未加密、符合资源护栏；导入探针只拿到一次性不透明受控地址。该协议和壁纸资产不暴露给本地 REST/MCP；
- 严格 CSP 由构建插件注入 HTML（生产环境 `script-src 'self'`；开发环境为 Vite HMR 放宽）；
- 禁止任意导航与 webview 附加，外链只打开 http/https；
- 拒绝所有 renderer 权限请求；
- 不启用 CORS 白名单能力，不暴露非 loopback 监听或内置模型；自动更新仅访问白名单 HTTPS 更新源并强制校验（见第 7 节）；
- 旧数据、旧配置不会被新程序读写。

## 7. 自动更新

- 更新源固定为 GitHub（境外源，`api.github.com` / `github.com`）与 GitCode（国内源，`api.gitcode.com` / `gitcode.com`）；安装包与更新日志均来自对应版本的 Release，更新日志就是该版本 Release 的完整 `body` 内容。
- 检查更新时并发探测可达的更新源 Release 列表并记录响应延迟。`auto` 模式在可达源中取最高稳定 semver 版本（仅高于当前版本才提示），按探测延迟排序下载候选；某个源下载或校验失败时自动回退到另一源；手动指定 `github` / `gitcode` 时只访问该源。
- 每个候选源都必须提供 `FlowTask-<版本>-x64.exe.sha256` 侧车文件：侧车哈希需与 Release 附件 `digest` 一致；两个源都提供同一版本哈希时必须一致，否则拒绝更新。只接受白名单 HTTPS 域名、预期仓库下载路径与资产文件名，校验文件与安装包的最终跳转地址也必须落在白名单内。
- 安装包流式下载到 `userData/updates/`，边下载边计算 SHA-256；HTTP 失败、超时、中断、超限、哈希不匹配或内容不完整时删除 `.part` 并回退下一候选源。下载成功的文件保留，状态变为 `downloaded`。
- 用户点击“退出并安装”后，主进程再次校验文件名、常规文件属性与 SHA-256，通过后才以 detached 子进程、无 shell 方式启动 WPF 安装向导，并传入 `/update`、`/expectedversion=<目标版本>`、一次性 `/flowtaskready=<32 位十六进制令牌>` 与 `/flowtaskpid=<应用 PID>`。安装器完成现有安装校验与权限准备并写入 `%LOCALAPPDATA%\FlowTaskInstaller\handoff\<令牌>.ready` 后，主进程才退出应用；安装器提前退出（如 UAC 取消）时主进程回到已下载可重试状态并显示真实退出码对应原因，应用保持运行。任何安装包校验失败都拒绝执行并清理文件。
- 渲染层不直接联网：通过 `updater.status` / `updater.check` / `updater.download` / `updater.install` 四个桌面 IPC 方法与 `flowtask:updater-state` 事件获取状态；下载进度经事件实时推送。不新增 MCP 工具或 REST 更新控制端点。
- 设置页可配置更新源（自动 / GitHub / GitCode）与自动检查开关，并展示当前版本、两源探测结果（可用性与延迟）与最近检查时间；旧 `config.json` 通过 Zod schema 默认值补齐新偏好。
- 打包后的应用始终使用内置更新源；仅未打包的开发态 / E2E 可通过 `FLOWTASK_UPDATER_GITHUB_API`、`FLOWTASK_UPDATER_GITCODE_API` 指向本地模拟源，此时白名单主机、端口与协议随覆盖地址收敛。

## 8. 构建与打包

- 工作区使用 npm workspaces。
- `packages/contracts` 产出 CJS + ESM + 类型；`core`、`api` 产出 CJS 与类型；`mcp-stdio` 为单文件 CJS。
- Electron main 与 preload 由 electron-vite 构建；main 打包内联工作区包，只外置原生 `better-sqlite3`。
- renderer 由 Vite 构建为单页应用。
- electron-builder 生成内层 NSIS 安装器并输出到隔离目录；`better-sqlite3` 使用 N-API 预构建二进制，打包时不再现场重建，其 `.node` 由 `asarUnpack` 解包；单文件 MCP 桥作为 extraResource 放到 `resources/mcp-stdio/index.cjs`。
- 2.6.6 起 `apps/desktop/installer-shell/build-installer.ps1` 用系统 .NET Framework 4.8 `csc.exe` 编译纯代码 WPF 外壳，把内层 NSIS 与其 SHA-256 作为嵌入资源，校验 PE FileVersion/ProductVersion 与内嵌摘要后输出唯一最终 `FlowTask-<版本>-x64.exe` 并清理隔离内层目录。2.7.3 起同一脚本还编译 WPF 卸载前端（作为 `resources\FlowTaskUninstall.exe` 随应用打包）与项目自有锁定版 NSIS 安装模板/卸载引擎：安装与更新使用同卷暂存、文件清单与关键文件哈希校验、目录重命名切换和失败回滚，卸载入口注册到 WPF 前端；`node_modules` 不被修改。2.7.4 起构建顺序改为先解析 electron-builder 锁定 NSIS 工具链并编译 NSIS 卸载引擎，再编译内嵌该引擎与 SHA-256 的自迁移恢复入口与 WPF 卸载前端；应用安装的 `resources\FlowTaskUninstallEngine.exe` 是恢复入口，不再写安装根目录，`UninstallEngine` 优先解压内嵌引擎、安装目录引擎仅作兼容回退。直接运行恢复入口时交互调用委托 WPF 界面；静默调用先自迁移到同卷 TEMP 或安装目录父级私有目录再等待内嵌 NSIS 引擎，无法迁移时在修改前返回 14；WPF 静默卸载执行相同候选迁移并恢复失败镜像。外壳负责四态界面、更新/修复专用界面、当前用户/所有用户选择、初次安装默认/自定义目录选择、真实阶段与不确定进度、安装中关闭保护、失败退出码/日志/重试、完成页可选启动与无令牌的本地日志；执行时解出内层到随机临时目录、校验哈希、静默调用 NSIS、等待真实退出码并清理。`/S`、`/D=`、`/currentuser`、`/allusers`、更新交接参数按原意转发并校验，explicit 模式不覆盖，`/D=` 保持末尾无引号；静默模式不创建窗口并传播内层退出码。外壳退出码 `1` 为未预期错误、`2` 为嵌入校验失败、`3` 为无法启动内层安装器、`4` 为更新参数校验失败；内层 NSIS 的错误码原样返回（含 5/6/7/8/9/10/11/12/13），卸载迁移失败为 14。
- Windows NSIS 自定义 include `apps/desktop/resources/installer.nsh` 在 electron-builder 的运行进程检查前写入 `%LOCALAPPDATA%\flowtask-installer-stop.pid`（当前安装器/卸载器 PID）。mcp-stdio 桥以 250ms 周期检查该标记，发现存活的安装器 PID 就退出并释放被占用的 `简程 FlowTask.exe`；安装/卸载成功后清理标记，取消或异常退出留下的标记因 PID 已不存在而被忽略并清理。2.3.2 起安装版使用 `com.flowtask.desktop`（与 `build.appId` 一致），未打包的 dev/E2E 使用独立的 `com.flowtask.desktop.dev`，避免 Windows 通知快捷方式与正式安装共用 AUMID 导致任务栏图标或通知归属错误。
- 2.7.3 起安装器、更新器与卸载器共用 `%LOCALAPPDATA%\FlowTaskInstaller\state` 下的操作标记（`update.active`/`update.pending`/`uninstall.active`）与同名 Windows 互斥体，避免并发操作。桌面主进程在启动数据库与后台服务前读取标记：`update.active` 或 `uninstall.active` 存在时拒绝启动并提示重新运行安装程序/卸载程序恢复；`update.pending` 仅在当前版本、安装位置一致且备份目录为安装目录同级、带 `FlowTaskUpdateBackup-` 前缀、非符号链接/联接点时删除备份并清理标记。2.7.4 起安装外壳把缺失主程序/卸载前端/引擎/版本/卸载登记识别为损坏安装，登记位置同目录同类型时进入修复/重新安装；`FlowTaskUpdatePrepare` 只硬性要求登记位置一致，按实际存在的注册表键条件导出/恢复快照，旧目录不存在时跳过备份并在失败时删除新目录恢复条件快照，回滚失败才保留 `update.active`。卸载与更新先校验登记路径的绝对性、父目录遍历、系统保护目录与 FlowTask 归属证据；卸载参数放宽以允许半卸载清理，`resources\` 卸载命令会反推为安装根目录。安装/更新/卸载的真实进度通过 `%LOCALAPPDATA%\FlowTaskInstaller\progress\<32 位会话>.events` 本地文件传递，会话由外层随机生成并校验，事件只含阶段、动作、可选的完成量/总量与时间；通道不可用、消息残缺或旧内层引擎不发送事件时退化为进程存活、已知阶段与已耗时，不影响真实退出码。更新事务在 `artifactBuildStarted` 钩子生成 `resources/update-manifest.txt`（版本、文件数、关键文件 SHA-256），确保哈希对应已写入 asar integrity/fuses/签名的最终可执行文件；暂存解压后核对清单、关键文件版本与 PE 版本，切换前与切换后各核对一次。安装/更新成功、首次启动和卸载都会清理带私有前缀的同级暂存/备份/注册表快照目录，但不会删除非同级或非私有前缀路径。
- 应用图标与托盘图标使用项目 `resources/` 中的 PNG/ICO；界面图标全部使用 SVG（lucide）。

## 9. FCVM 认知运行时

- `docs/fcvm-architecture.md` 定义双环认知模型；实现位于 `packages/core/src/services/cognitive/` 与 `apps/desktop/src/main/cognitive-runtime.ts`。
- Core 认知服务是认知数据的唯一写入口：核心六张表 `cognitive_sessions / cognitive_states / cognitive_cycles / cognitive_decisions / cognitive_signals / cognitive_checkpoints`（V2 另加 `cognitive_root_controls / cognitive_trigger_outbox / cognitive_automation_jobs`）通过 `CoreContext.runWrite` 写入，并记录 `schemaVersion`、revision 乐观锁、幂等 `triggerKey` 与决策 `idempotencyKey`。领域事件带稳定 id 与 `scopeTaskIds`；每会话保留最新 500 个周期（级联清理旧 decisions/signals/cycle 检查点，audit/tasks/session/state 保留，seq 不回退）；每任务 retry 账本 `retryByTask`、事实指纹 `factsHash` 等新增字段是可选 JSON 扩展，无需 SQL 迁移。
- 认知表对任务的引用不建立级联外键；任务删除或回滚不会静默删除认知历史。认知历史也不参与任务的回滚快照。
- 外环每个周期执行 `PERCEIVE → EVALUATE → DECIDE → CONTROL → VERIFY`；决策为 `continue / wait / retry / reassess / escalate / halt / complete`。`HALT` 只停止认知会话，不取消任务、不回滚任务数据、不修改目标。
- 内环是任务事实的只读认知投影，只产出 `idle / ready / executing / feedback / blocked / completed / failed` 7 个状态（不存在 `loading / submitting / accepting` 死状态），不写入任务 `status`、不执行任务交接；任务级完成仍由验收/问题规则决定，FCVM 的 `complete` 还必须通过第 10 节交付门禁的实时快照/策略/人工检查。CONTROL 只写认知状态与建议，VERIFY 是写后一致性校验 + complete 成功条件复核。
- 桌面 main 的 `CognitiveRuntime` 订阅领域事件，40ms 去抖后一次调用 `handleDomainEvents`：按作用域筛选相关会话、每批每会话最多一轮（`eventTypes∩wakeEvents` 交集唤醒）；同事实的 event/recovery 由 `factsHash` 抑制；定时唤醒基于 `wakeAt` 精确设置，不使用高频轮询。应用启动时 `recover` 对自动可推进的 `running/waiting` 会话重新感知，并驱动 `processAutomationJobs` 执行 outbox 注册后的首轮启动与重试（created 自动会话不再由 recover 直接 start）；重试账本按任务保存并只在事实变化后消费预算，默认 5 次 / 60s / 15min / 1000 周期（0013 一次性把非终态旧默认会话预算升为 5）。
- 认知查询、控制与自动编排治理只通过桌面 IPC（`cognitive.*`）暴露；不新增 MCP 工具，不提供 REST 认知控制端点。`get_next_task` 非空结果可附带只读 `cognitiveGuidance`（最后决策/等待原因/requiresHuman + controller/automationMode/goalEpoch），读取不写库不推进周期；升级通知仍经 `IPC_OPEN_COGNITIVE_CHANNEL` 打开对应会话；侧栏显示 escalated 的“待人工 N”。`createSession`/自动触发阻止祖先/后代重叠的未结束会话（手动 `STATE_CONFLICT`，自动 skip 并诊断）。
- MCP 自动触发 V2 是唯一自动入口：Core 任务事务内写 `cognitive_trigger_outbox`（仅 `source=mcp` 的规范化任务事实；同一事务 batchId 合并），提交后协调器只做轻量注册并写 `cognitive_automation_jobs`，首轮由 `CognitiveRuntime`/工作器异步 `start` 与重试。根级 `cognitive_root_controls.mode(auto|manual)`、会话 `controller(auto|user)` 与 `origin` 创建来源分离；新会话只允许当前顶层根；跨树 move/删除在提交后归档为 `superseded`；`goalEpoch` 处理目标重新打开。详见 [FCVM 自动触发 V2](fcvm-auto-trigger-v2.md)。
- 迁移 `0006_cognitive_automation_v2` 新增根控制/outbox/作业表与会话 `controller/goal_epoch`；旧会话按 origin 回填（manual→user、mcp-auto→auto），v1 隐式永久跳过根映射 mode=manual 以避免升级后静默恢复自动化。认知页展示来源、控制者与自动触发诊断，支持来源筛选、根模式/接管/交还/rearm；自动结果写 `cognitive.auto_trigger.*` 审计与作业原因码。Delivery Gate 默认强制独立于该开关。
- 认知写入的审计来源为 `fcvm`。人工验收边界仍要求 `source === 'ui'`，因此 FCVM 不能提交人工验收或绕过 `requireManualReview`、`fatal/serious` 问题的人工约束。
- 「认知」页面展示会话列表、目标与策略、整体进度、内环状态、最近决策、等待原因、周期、决策、信号与检查点。

## 10. 交付门禁（Delivery Gate）

- 详细规格、状态机、命令与证据边界见 [交付门禁](delivery-gate.md)；实现在 `packages/core/src/services/delivery-gate/`、`packages/contracts/src/delivery-gate.ts`、`apps/desktop/src/renderer/src/pages/DeliveryGatePage.tsx`。
- 每根任务至多一份策略，策略修改/删除只走桌面 UI 的 `deliveryGate.savePolicy/removePolicy`；未配置的根任务由 Core 自动安装强制 `development` 策略（缺配置 fail-closed），`development/bugfix` 强制并锁定基础项，`custom` 显式 enforced，`allowUnverifiedChecks` 恒为 false。v2.6.4 起外部 AI 可在用户明确提供绝对路径时经 MCP `bind_workspace` 绑定门禁工作区、经 `manage_tasks(action=bind_git_repo)` 登记已有 Git 仓库，仅改绑定字段，不授予修改检查、命令、模式或人工审核的能力。
- `DeliveryGateService` 用 `DeliveryPolicy`、`DeliverySnapshot`、`DeliveryCheck`、`DeliveryEvidence`、`DeliveryRunnerExecution`、`DeliveryRepair` 与 6 张表记录验证；每次快照/策略/任务事实变化使旧 PASS 失效并保留历史，同根开放 run 唯一；v2.6.4 起通过或用户取消后当前完成周期带持久终态锁（0013），后续文件/普通字段/重复事件/重启不自动开新一轮，旧 PASS 失效只提示重新验证，桌面主动重验、显式工作区/策略改变或工作先退出完成态再完成才可再次自动验证。失败项幂等关联原任务或创建修复任务/问题，不重置已完成任务树；取消、超时、中断、配置缺失都为 blocked 而非 PASS。
- `DeliveryRunner` 只执行策略冻结命令（绝对 exe、`shell:false`、最小环境、cwd 边界、超时、输出上限、完整散列、数据目录受限日志）；AI 只能提交结构化 AI/回归候选证据。AI/人工自报不等于最终状态，evaluator 与当前快照一致性才决定 PASS。
- FCVM 感知摘要包含只读 `deliveryGate` 并进入 facts 指纹；交付门禁默认自动强制，缺策略 fail-closed，watcher 自动安装/同步并自动开始验证，不再依赖用户启用或 AI 首次调用 start。强制门禁未通过时 decide 返回 wait 并以 `delivery_gate.changed` 唤醒，禁止 `complete`。唯一 `completeSession` 在同一事务内先补装默认策略并实时重验最新 run/快照/策略/人工，失败整体回滚；`0005_delivery_gate_auto_enforcement` 的 SQLite trigger 按顶层根解析策略，对直接 SQL 写 completed 且缺配置/无当前 PASS 兜底。策略与人工裁决只通过桌面 IPC；外部只有 8 个 MCP 工具中的 `manage_delivery_gate` 与认证 REST `/api/delivery-gates/*` 的证据提交/状态查询，以及 MCP 的窄工作区绑定与 Git 绑定（不改策略/命令/人工边界），不提供人工裁决、策略修改或强制通过端点。
- 迁移自动备份后应用，旧库数据保留；0013 回填既有通过/取消终态锁并把非终态旧默认 FCVM 会话重试预算升至 5。Runner 是本地用户信任内的工程约束，**不是 OS 沙箱**；不可信代码需外部容器/最小权限隔离。

## 11. DSH 头脑风暴插件（v2.5.3）

- `packages/brainstorm-workbench` 承载共享头脑风暴工作台：桌面端以路由与 IPC 适配，DSH Client 以同源 Host 路由适配；业务校验和事务仍在 Core。
- `packages/api/src/canvas-bridge.ts` 是独立于 REST/MCP 的 127.0.0.1 画布桥，使用仅本数据目录可发现的随机端口与独立配对凭据；`packages/core/src/services/dsh-canvas-bridge.ts` 保存客户端哈希、最后活动时间与撤销。普通 API/MCP 令牌不能访问桥，桥凭据也不能访问普通 API。
- `packages/contracts/src/dsh-bridge.ts` 定义版本 1 的查询、命令、修订与事件协议；Core 的 `brainstorm.revision` 配合界面写入的 `expectedRevision` 做乐观并发，缺失或过期修订零写入。
- `packages/dsh-brainstorm-plugin` 是随 Windows 安装包分发的 DSH bundle：Host 半边通过发现文件连接桥、用 DSH 凭据服务保存 grant，并提供同源鉴权路由；Client 半边向 DSH 注册全局面板并渲染共享工作台。构建脚本 `scripts/build-dsh-plugin.mjs` 生成自包含 Host 与 Client 产物，桌面 CSS 只在 `.flowtask-dsh-scope` 生效。
- 安装包通过 extraResources 将自包含插件目录放到 `resources/dsh-plugin`。用户在“接入与配置 → DSH 插件”一键安装或更新插件、生成配对码并管理客户端。一键操作由主进程调用 DSH Desktop 自带的官方 CLI，DSH 负责安装校验、profile 锁、失败回滚和启用；FlowTask 不直接改写 DSH profile，不使用版本豁免，也不把复制目录作为安装步骤。2.6.3 起插件不声明 `engines.dsh` 或 DSH peer 版本范围，由 DSH 在安装与加载时自行判定。目标识别、状态回读、只写剪贴板 IPC 和配对边界见 [DSH 插件与画布桥设计](dsh-plugin-architecture.md)。
