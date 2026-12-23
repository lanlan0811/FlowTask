# DSH 头脑风暴插件与画布桥设计

本文记录 FlowTask 2.5.2 的 DSH 插件、共享画布和桌面桥接设计。DSH 插件是独立的本地 bundle，随 FlowTask Windows 安装包分发，由 DSH 自己的插件管理流程安装；不修改 DSH 安装目录或用户 profile。

## 已实测的 DSH 扩展点

实测环境为 DSH `0.3.0-rc.4`。验证使用独立的 `DSH_HOME` 与 web profile，通过官方 `dsh plugin --profile web add <本地目录>` 安装探针 bundle；没有写入正在使用的 desktop profile。

- **全局面板**：DSH 提供正式的全局面板机制。Client 插件在根作用域的 `sidebar.panellist` 注册 `id`、`order`、`label` 和图标组件，并在根作用域的 `main` keyed slot 以相同 `id` 注册内容组件。侧栏行由 DSH 管理，选中后 `main` 用该 id 渲染插件内容。这比自设全屏浮层更符合 DSH 的导航、焦点、主题和响应式行为，因此 FlowTask 使用此机制打开头脑风暴工作台，不再使用 `shell.overlay`。
- **客户端模块**：`client.js` 使用 DSH 的模块加载器注册与包名一致的 lazy factory；`require('react')` 由 DSH 提供，不在插件里重复打包 React。Factory 返回 `inject: ['slots']` 和 `apply(ctx)`，通过 `ctx.slots.inject(...)` 注册面板及入口。
- **Host 同源接口**：Host 半边的 `apply(ctx)` 可以注入 `webServer`，用 `ctx.webServer.register(...)` 注册插件路由。默认鉴权策略为 required；实测未带 DSH 凭据的请求返回 401，而同一 DSH 页面内的 `fetch` 返回 200。插件不增加 anonymous 路由，也不让客户端 JavaScript 直连 FlowTask 桥。
- **凭据存储**：Host 可以注入 `credentials`，使用 `modifyRecord` 写入 API key 记录，并用 `deleteRecord` 清理。实测写入后记录可读、删除后不存在。长期 FlowTask 桥凭据将保存在这里，不进入 Client 资源、配置文件或日志。
- **卸载清理**：从隔离 profile 移除探针包后，其 Host 路由返回 404，侧栏入口也从 DSH 页面消失。正式插件同样把路由、连接和定时器注册在受控 effect 内。
- **版本声明**：实际运行版本是 `0.3.0-rc.4`。DSH 的版本约束规则要求以该版本作为 `engines.dsh` 下界，使用 `^0.3.0-rc.4`；安装前由 DSH 校验。

## 边界

DSH Client 只渲染共享的原生 React 工作台，不嵌入 iframe，不复制 DSH 页面或替换应用根节点。共享工作台通过适配器获得查询和操作；桌面适配器走 Electron IPC，DSH 适配器走同源 Host 路由。真正的业务校验、写事务、审计和并发修订都在 FlowTask Core。

FlowTask 桌面后续另行启动画布桥回环服务。桥与现有 REST/MCP 服务分开监听和鉴权，DSH Host 使用短时配对码换取的专用凭据连接它。桥把用户操作作为 `source=ui` 交给 Core，操作者由服务端根据已配对客户端确定。普通 FlowTask API 访问令牌不能调用桥，桥凭据也不能访问通用 API；不注册任何 DSH Agent Tool。
