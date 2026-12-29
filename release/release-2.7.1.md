# 简程 FlowTask v2.7.1

本版本修复桌面端 2.7.0 安装后启动时出现 `ERR_MODULE_NOT_FOUND: Cannot find package '@peculiar/asn1-schema'` 的问题。该问题会阻断桌面端主进程启动，属于必须升级的稳定性修复。

## 修复内容

- 根因是 `@peculiar/x509` 将 `@peculiar/asn1-schema` 声明为 peer 依赖，而 `@peculiar/asn1-schema` 又将 `asn1js` 声明为 peer 依赖；npm 会自动安装这些 peer，但 electron-builder 的 npm 生产依赖收集只沿普通 `dependencies` 打包，导致 2.7.0 的 `app.asar` 缺少运行时必需的 `@peculiar/asn1-schema` 与 `asn1js`。
- 桌面端生产依赖显式固定 `@peculiar/asn1-schema@3.3.0` 与 `asn1js@4.1.0`，与既有 `@peculiar/x509@3.1.0` 一起完整进入安装包；同步更新 `package-lock.json`。
- 新增桌面端生产依赖闭包检查：遍历普通依赖与全部必需 peer，若 peer 虽已安装但不在 electron-builder 打包闭包中则立即失败；该检查接入 CI 与 `npm run package:win`，防止同类漏打包再次进入发布产物。
- `npm run package:win` 在生成安装包后自动执行打包态隔离启动冒烟：以独立数据目录与用户数据目录启动 `win-unpacked`，核对 `/health` 版本及 8 个 MCP 工具；失败时阻止后续校验文件生成和 Release 发布。
- 未修改业务逻辑、数据库 schema、迁移、REST/MCP 契约或移动端协议。

## 升级说明

- 根 `package.json`、桌面应用、内部 `@flowtask/*` 包、DSH 头脑风暴插件版本与 `package-lock.json` 同步升至 `2.7.1`。
- 可从 v2.7.0 直接覆盖升级，保留现有任务、验收、证据、审计、认知会话、移动访问配置与门禁历史；无需额外迁移。
- FlowTask Android 移动端 1.0.0 仍要求桌面端不低于 `2.7.0`，可直接连接 2.7.1；本版本不改变移动访问能力与协议。
- 仍保持 8 个 MCP 工具与 5 条 Electron E2E 用户旅程，不新增 Electron E2E 用例。
- 正式安装包、`.sha256` 与完整发布说明由通过桌面 CI 的发布提交触发 Release workflow 构建并发布，GitHub 与 GitCode 同步提供 `v2.7.1` Release；请以两处 Release 附件与校验文件为准。
