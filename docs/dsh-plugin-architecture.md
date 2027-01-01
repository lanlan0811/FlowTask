# DSH 头脑风暴插件与画布桥设计

本文记录 FlowTask 2.5.4 的 DSH 插件、共享画布和桌面桥接设计。DSH 插件是独立的本地 bundle，随 FlowTask Windows 安装包分发；一键安装调用 DSH Desktop 自带的官方插件管理 CLI，由 DSH 自己校验兼容性、写入并启用。FlowTask 不修改 DSH 安装目录，也不直接改写用户 profile。

## 已实测的 DSH 扩展点

2.5.4 的双线验证环境为 DSH `0.2.2-rc.5` 与 `0.3.0-rc.1`，并检查 `0.3.0-rc.5` 能接受和加载插件。验证使用独立的 `DSH_HOME` 与 web profile，通过官方 `dsh plugin --profile web add <本地目录>` 安装本地 bundle；没有写入正在使用的 desktop profile。2.6.2 的 0.4 线验证环境为 DSH `0.4.0-alpha.2`，同样使用隔离 `DSH_HOME` 与官方 DSH Desktop CLI 安装本地 bundle，不写真实 profile；详见 `docs/v2.6.2-acceptance.md`。2.6.3 起插件不再声明任何 DSH 版本范围，按 DSH 规则可由任意版本加载，已用隔离 DSH `0.4.0-alpha.2` 重新安装回读。

- **全局面板**：DSH 提供正式的全局面板机制。Client 插件在根作用域的 `sidebar.panellist` 注册 `id`、`order`、`label` 和图标组件，并在根作用域的 `main` keyed slot 以相同 `id` 注册内容组件。侧栏行由 DSH 管理，选中后 `main` 用该 id 渲染插件内容。这比自设全屏浮层更符合 DSH 的导航、焦点、主题和响应式行为，因此 FlowTask 使用此机制打开头脑风暴工作台，不再使用 `shell.overlay`。
- **客户端模块**：`client.js` 使用 DSH 的模块加载器注册与包名一致的 lazy factory；`require('react')` 由 DSH 提供，不在插件里重复打包 React。Factory 返回 `inject: ['slots']` 和 `apply(ctx)`，通过 `ctx.slots.inject(...)` 注册面板及入口。
- **Host 同源接口**：Host 半边的 `apply(ctx)` 可以注入 `webServer`，用 `ctx.webServer.register(...)` 注册插件路由。默认鉴权策略为 required；实测未带 DSH 凭据的请求返回 401，而同一 DSH 页面内的 `fetch` 返回 200。插件不增加 anonymous 路由，也不让客户端 JavaScript 直连 FlowTask 桥。
- **凭据存储**：Host 注入 `credentials`，以 `<scope>/<id>`（`flowtask-brainstorm-dsh/bridge`）使用 `modifyRecord` 保存 grant 记录，并用 `deleteRecord` 清理。实测写入后记录可读、删除后不存在；凭据键必须是两段式，否则 DSH 重启时凭据服务会拒绝加载。长期 FlowTask 桥凭据只保存在这里，不进入 Client 资源、配置文件或日志。
- **卸载清理**：从隔离 profile 移除探针包后，其 Host 路由返回 404，侧栏入口也从 DSH 页面消失。正式插件同样把路由、连接和定时器注册在受控 effect 内。
- **版本声明**：2.6.3 起插件不再声明 `engines.dsh`，也没有任何 `@deepseek-ai/dsh*` peerDependencies 版本范围。按 DSH 文档，没有任何这类声明时插件可在任意版本加载；因此不再由插件清单设置版本上下界，也不使用版本豁免。安装与 profile 写入仍由 DSH 负责，实际加载能力取决于 DSH 是否仍提供插件使用的扩展点。

## 边界

DSH Client 只渲染共享的原生 React 工作台，不嵌入 iframe，不复制 DSH 页面或替换应用根节点。共享工作台通过适配器获得查询和操作；桌面适配器走 Electron IPC，DSH 适配器走同源 Host 路由。真正的业务校验、写事务、审计和并发修订都在 FlowTask Core。

FlowTask 桌面另行启动画布桥回环服务。桥与现有 REST/MCP 服务分开监听和鉴权，DSH Host 使用短时配对码换取的专用凭据连接它。桥把用户操作作为 `source=ui` 交给 Core，操作者由服务端根据已配对客户端确定。普通 FlowTask API 访问令牌不能调用桥，桥凭据也不能访问通用 API；不注册任何 DSH Agent Tool。

## 实现

- **启动与发现**：FlowTask 桌面启动独立的 `CanvasBridgeServer`，只绑定 `127.0.0.1` 的随机端口，并在数据目录写入 `canvas-bridge.json`（只含服务名、协议版本、端口、实例、应用版本和启动时间）。DSH Host 读取发现文件或 `FLOWTASK_CANVAS_BRIDGE_DISCOVERY`，用协议版本 1 校验兼容性；关闭时只删除自己写入的发现文件。
- **配对与授权**：FlowTask 的 DSH 插件页面通过 IPC 生成 10 分钟有效、最多 5 次尝试、带失败窗口限流的一次性配对码。DSH Host 用配对码换 256 位凭据；FlowTask 数据库只存 SHA-256，DSH Host 把凭据以 grant 存入 DSH 凭据服务。撤销会立即关闭该客户端事件流并拒绝旧凭据。桥拒绝带 Origin 的浏览器跨站访问和错误 Host，不返回 CORS 头；普通 API/MCP 令牌与桥凭据互不通用。
- **查询与命令**：`packages/contracts/src/dsh-bridge.ts` 是协议单一来源。桥的 `/v1/query` 覆盖工作台的列表、概览、准备度、追溯、相似组、版本/差异、生成预览和任务选项；`/v1/command` 覆盖 17 类现有界面操作。DSH Host 只把受 DSH 鉴权的同源客户端请求代理到桥，浏览器的客户端代码从不接触桥凭据。任务选项只返回生成任务所需的 id、父级和标题，不开放通用任务 API。
- **修订与同步**：`brainstorms.revision` 随每个界面成功写入在同一事务内递增。查询返回当前修订，界面写入携带 `expectedRevision`；缺失或过期时 Core 拒绝且不写入。表单打开时锁定打开时的修订，后续刷新背景数据不会升级旧表单的写入基线。提交后通过领域事件发送 `invalidate`；客户端收到通知后重取当前风暴。重连以快照为准，写请求不自动重试。
- **DSH 界面**：Client 只使用 DSH 官方 slots（`sidebar.panellist` 与 `main`），共享的 `@flowtask/brainstorm-workbench` 由适配器接入同源 Host 路由。配对、选择/新建风暴、未运行、不兼容、断线和撤销都有独立状态；断线时卸载工作台而不允许写入。CSS 经 PostCSS 限定在 `.flowtask-dsh-scope`，深色主题通过 DSH 的 `data-ds-dark-theme` 切换 FlowTask dark token。DSH 专属的 FlowTask Glass Studio 视觉层（入口/状态页、风暴大厅与工作台作用域覆盖）见 `docs/dsh-plugin-ui.md`；共享工作台组件本身不包含 DSH 专属分支。
- **构建与分发**：`scripts/build-dsh-plugin.mjs` 用 esbuild 生成自包含 Host 与 DSH Client 工厂（React/React DOM 由 DSH 模块表提供），把构建后的桌面与 sonner 样式作用域化后内联。产物包含 locale、SVG 图标和详情，不包含 `engines.dsh` 或 DSH peer 版本范围；由 FlowTask 安装包 `extraResources` 放到 `resources/dsh-plugin`，通过 DSH 的本地插件安装流程安装。
- **一键安装与更新**：FlowTask 先把随包插件复制到 `%LOCALAPPDATA%\FlowTask\dsh-plugin\<版本>-<内容哈希>` 的独立内容寻址目录，再只把这个目录交给 DSH Desktop 安装自带的 `dsh-desktop-host/lib/cli.js`，以 `plugin --profile desktop add <插件目录>` 运行。DSH 记录的本地 `link:` 依赖因此指向独立副本，不再指向 FlowTask 安装目录；同一构建可复用，源文件变化会生成新副本。该 CLI 只有 Desktop 安装载体能管理保留的 desktop profile；普通 PATH 上的 `dsh` 不具备该权限，也不会被选用。FlowTask 不构造命令行字符串、不经过 shell，参数来自已核对的安装与主进程插件目录，并使用显式目标 `DSH_HOME` 和最小环境白名单（不含 FlowTask API 令牌或桥凭据）。兼容性检查、profile 文件锁、失败回滚和 bundle 启用都仍由 DSH 完成；FlowTask 不授予版本豁免。
- **旧链接迁移与安装目录释放**：DSH 插件状态会识别仍指向 FlowTask 安装目录的本地链接；即使版本相同也标记为可重新安装，迁移后依赖指向独立副本。更新 FlowTask 时，安装器在停止应用与 MCP 桥后把 `简程 FlowTask.exe` 临时改名为 `.flowtask-installer-hold`，使 DSH 等客户端的 stdio 自动重连因找不到可执行文件而失败，避免反复拉起旧进程锁住安装目录；取消、失败、回滚、中断恢复与下一次安装都会还原旧文件名。
- **目标与状态**：页面只读识别运行中的 DSH Desktop Host（安装可执行文件、当前 profile 与 DSH 版本须属于同一安装），无运行实例时仅接受卸载登记中唯一且在默认 `DSH_HOME` 中已初始化的目标。有多个运行实例时，仅当 FlowTask 进程的 `DSH_HOME` 精确匹配其中一个时选择它，否则返回目标不唯一。状态区分未安装、当前、待更新、已禁用、损坏、不兼容、随包源缺失及目标阻断；同一时间只允许一个安装操作。退出码为零后还要重新读取依赖、启用 bundle 和解析版本，只有回读为 `current` 才报告“已安装并启用”。热加载由 DSH 自己决定；FlowTask 不自动重启 DSH，也不自动生成或完成配对。
- **桌面剪贴板**：配对码与配置复制走主进程 Electron `clipboard.writeText` 的只写 IPC，输入限定为非空、最长 256 KiB 并经严格 schema 校验；不提供读取面，不记录复制内容，也不放宽 Chromium 权限处理。DSH 页复用桌面共享复制函数，非 Electron 环境保留浏览器复制降级。该修复覆盖配对码、设置令牌、MCP 配置等复制入口。

## 兼容与限制

- FlowTask 2.6.3 起插件不向 DSH 声明版本范围，安装和加载不再被 `engines.dsh` 限制；本版只在 DSH `0.4.0-alpha.2` 上实测。FlowTask 关闭时 DSH 保留凭据并等待重连。一键安装/更新仅在 Windows 上提供。
- 同步的是头脑风暴的持久数据；搜索、筛选、标签页、画布视口、选中项和未提交的表单不跨端共享。
- 任务详情页不进入 DSH；画布中的任务链接显示为不可跳转。生成任务、定稿、Fork、审阅等画布操作仍通过共享工作台完成。
- MCP 仍只有 8 个工具，外部 AI 仍只能提议；DSH 插件不注册 Agent Tool。

## 2.7.14：双插件目录与 DSH Visualizer

FlowTask 2.7.14 把桌面端“DSH 插件”页拆成插件选择页与插件详情页，保留原有头脑风暴插件，同时新增第二个随包插件 `flowtask-visualizer-dsh`。

- 选择页展示两个插件的版本、DSH 兼容性、安装状态和操作入口；详情页独立安装/更新/修复，头脑风暴的配对区只保留在头脑风暴详情页。
- 安装器从插件注册表解析包名和目录，staging 目录按包名隔离；一次只运行一个安装操作。旧 `dsh.desktopStatus()`、`dsh.installPlugin()` 继续作为头脑风暴兼容入口，新界面使用 `dsh.desktopPlugins()` 与 `dsh.installDesktopPlugin({ pluginId })`。
- 打包资源保留 `resources/dsh-plugin` 给头脑风暴插件，新增 `resources/dsh-visualizer-plugin`。两个插件可同时存在于同一 DSH profile，安装一个不会卸载另一个。
- Visualizer 的 Host 只读路由、Session 归并、SQLite 兜底与三视图实现见 `docs/dsh-visualizer.md`。
- 现有头脑风暴插件的版本门槛、画布桥、配对协议、凭据存储和安装由 DSH 官方 CLI 执行的机制不变。

## 2.7.15：移除 DSH 插件版本声明

2.7.14 发布后发现 DSH Visualizer 的清单仍带有 `engines.dsh`，插件选择页也继续展示 DSH 版本范围。2.7.15 做以下修正：

- 删除 `flowtask-visualizer-dsh` 的 `engines.dsh`；两个 FlowTask DSH 插件都不再声明 `engines.dsh` 或 `@deepseek-ai/dsh*` peerDependencies 版本范围。
- 插件选择页移除“DSH 兼容性”版本范围字段，改为说明兼容性与加载由 DSH 安装时自行判定。
- 插件详情页不再显示版本门槛；安装、更新、修复、配对与只读执行可视化流程不变。
- 安装器对清单中可能存在的版本范围仍保持通用兼容，但 FlowTask 随包插件不再产生这类声明。
