# 简程 FlowTask v2.7.0

本次桌面端更新与 FlowTask Android 移动端 1.0.0 同步发布，确保移动端 1.0.0 可以连接并使用桌面端托管的 Mobile Gateway。

## 移动端连接兼容

- 桌面端版本升级至 `2.7.0`；移动端 1.0.0 要求桌面端不低于 `2.7.0`，低于该版本时会提示先升级桌面端并保留本机加密凭证供升级后重试。
- 保留 2.6.x 已实现的移动端访问能力：默认关闭、仅绑定用户选定的私有 IPv4 网卡、本地 CA 与 DPAPI 保护、二维码配对与桌面明确批准、设备独立 Token/权限/即时撤销、REST 与 WSS 变更通知。
- 移动端 1.0.0 的共享契约、REST 白名单、修订号比较交换、幂等写入与只读查询均由现有 Core/Gateway 提供；桌面端仍是唯一数据源和规则执行者。
- 移动端访问仍只提供授权范围内的任务、问题、证据、运行、动态、Gate 与审计能力；不开放人工验收、Gate 控制、Runner 命令或设备管理。

## 版本与升级说明

- 根 `package.json`、桌面应用、内部 `@flowtask/*` 包、DSH 头脑风暴插件版本与 `package-lock.json` 同步升至 `2.7.0`。
- 不新增数据库迁移或 schema 变更，保留现有任务、验收、证据、审计、认知会话与门禁历史，可从 v2.6.6 直接覆盖升级。
- 仍固定 8 个 MCP 工具与 5 条 Electron E2E 用户旅程，不新增 REST 管理面，不削弱人工裁决与交付门禁约束。
- 正式安装包、`.sha256` 与完整发布说明由通过桌面 CI 的发布提交触发 Release workflow 构建并发布，GitHub 与 GitCode 同步提供 `v2.7.0` Release；请以两处 Release 附件与校验文件为准。
- 建议同时安装 Android 移动端 `mobile-v1.0.0` Release 的 `FlowTask-Mobile-1.0.0.apk`；移动端发布说明见 `release/release-app-1.0.0.md`。
