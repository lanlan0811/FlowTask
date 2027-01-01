# 简程 FlowTask v2.7.16

本版本修复 DSH Desktop 本体更新时，保持 FlowTask 打开会被占用、必须关闭 FlowTask 才能继续的问题，并撤销上一版错误的插件安装限制。

## 修复内容

- **不再要求退出 DSH 才能安装/更新 FlowTask 插件**：移除 `DSH_RUNNING` 拒绝和“请先完全退出 DSH”的安装门槛。DSH 运行时仍可一键安装、更新和修复 FlowTask 的 DSH 插件。
- **移除 DSH 插件对 FlowTask 的永久 SSE**：DSH Host 不再用一次不结束的 `/v1/events` 请求连接 FlowTask 画布桥，改为每 1.5 秒一次、带超时且不保留连接的短查询。FlowTask 画布桥新增立即返回的 `/v1/changes` 修订查询，旧 `/v1/events` 仅为旧插件兼容保留。
- **缩短插件通知长轮询**：DSH 页面不再让 Host 挂起 15 秒等待通知，最长等待收敛为 1 秒；新客户端在请求之间主动间隔，不会形成常驻请求。
- **清理不依赖连接保活**：插件 dispose 时清除定时器、取消在途请求并等待轮询退出，不再以 `void manager.dispose()` 留下后台连接。
- **stdio MCP 桥随父进程关闭退出**：DSH 关闭 stdin 时 FlowTask MCP 桥明确退出，不反过来拖住 DSH Host。

## 升级说明

旧版 FlowTask DSH 插件已经在 DSH 中运行，单改桌面端无法替换它。安装 2.7.16 后，请在 DSH 保持运行时更新一次 FlowTask 的 DSH 插件；新插件生效后，后续 DSH 本体更新不需要关闭 FlowTask。此次插件更新是修复连接占用所必需的一次迁移，不是要求退出 DSH 才能更新插件。

## 兼容与发布

- 根包、桌面应用、内部 `@flowtask/*`、两个 DSH 插件与锁文件升至 2.7.16；Android 与 `@flowtask/mobile-contracts` 保持原有版本。
- 保留 2.7.12 的 MCP 长期流移除、本地 API 有界关闭和精确端口切换。
- 正式安装包由通过 CI 的发布提交构建；真机 DSH 本体更新验收使用同一安装包完成。
