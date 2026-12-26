# 简程 FlowTask v2.6.2

本次是 DSH 兼容性修复版本：让随 FlowTask 分发的 `flowtask-brainstorm-dsh` 适配当前运行的 DSH `0.4.0-alpha.2`，不扩大产品范围，不改数据库 schema、REST/MCP 合同或 8 个 MCP 工具，E2E 仍为 5 条。

## DSH 0.4.0-alpha.2 兼容适配

- **解除 `incompatible-version`**：`flowtask-brainstorm-dsh` 的 `engines.dsh` 由双线扩为三线：`>=0.2.2-rc.5 <0.3.0-0 || >=0.3.0-rc.1 <0.4.0-0 || ^0.4.0-alpha.2`。0.4 线以当前运行版本 `0.4.0-alpha.2` 为下限（含预发布后缀，符合 DSH 的版本声明规则），仍拒绝未验证的 `0.4.0-alpha.1` 与 `0.5` 起版本；不使用版本豁免。
- **按 0.4.0-alpha.2 升级指南核实**：逐项核对 DSH 0.3.0-rc.1 → 0.4.0-alpha.2 的升级指南与插件实际使用的扩展面（`webServer` 路由、`credentials` record、`sidebar.panellist`/`main` slots、`dsh.client` 声明、ModuleLoader 工厂），未发现代码级破坏面；本次只改版本声明与边界门禁，不改业务代码。
- **三线边界门禁**：`dsh-compat.test.ts` 在 DSH 的含预发布判定与普通 semver 两种判定下同时断言旧 0.2.x / 0.3.x 仍被接受、0.4.0-alpha.2 起的 0.4 线被接受、0.4.0-alpha.1 与 0.5 起被拒绝；`package-lock.json` 与架构文档同步。
- **真实 DSH 0.4.0-alpha.2 验收**：在隔离 `DSH_HOME` 用 DSH Desktop 官方 CLI 安装并从真实页面加载；侧栏入口、共享工作台、配对、同源接口 200 / 未认证 401、画布读写与重启后凭据回读均通过（未写用户真实 profile/data）。

## 升级说明

- 从 FlowTask 2.6.1 升级：安装 FlowTask 2.6.2 后，在「接入与配置 → DSH 插件」一键更新插件；由 DSH 自己完成兼容检查、profile 写入与启用。
- 支持范围：FlowTask 2.6.2 与 DSH `0.2.2-rc.5` 起的 0.2.x、`0.3.0-rc.1` 起的 0.3.x 或 `0.4.0-alpha.2` 起的 0.4.x 同机运行；仍不声明 0.5。一键安装/更新仅 Windows。

## 验收

- 详细证据与全量本地、打包、CI 与 Release 核验见 `docs/v2.6.2-acceptance.md`。
