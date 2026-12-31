# 简程 FlowTask v2.7.10

本版本修复“资源管理器正停留在安装目录（或其子目录）时，覆盖更新在目录切换阶段失败并退出 6”的问题。Windows 会拒绝重命名被资源管理器打开句柄的目录，真实的 Win32 错误是 `ERROR_ACCESS_DENIED (5)`；NSIS `Rename` 之后读到的 `GetLastError()` 却是过期的 80，因此此前日志一直误报 `error=80`。v2.7.10 在切换目录前自动关闭位于安装目录内的资源管理器窗口，并改用文件系统状态给出真实失败原因。

## 修复内容

- **自动释放安装目录占用**：更新切换（旧目录→备份、staging→原目录）、切换失败回滚与中断恢复在重命名前调用 `FlowTaskCloseInstallDirExplorerWindows`，通过 Windows PowerShell 的 `Shell.Application` 仅关闭位置等于安装目录或位于其子目录下的资源管理器窗口，不触碰其他窗口；记录关闭数量并等待句柄释放。
- **失败诊断不再误导**：移除 NSIS `Rename` 之后不可靠的 `GetLastError()` 记录，新增 `FlowTaskClassifyRenameFailure` 按文件系统状态分类 `target-file-exists`、`target-directory-exists`、`source-missing`、`in-use-or-access-denied`，诊断继续保留源路径、目标路径、尝试次数与本次关闭的窗口数量。
- **更明确的失败提示**：应用与 WPF 安装外壳对退出码 6 的文案补充“若重试仍失败，请关闭正在浏览安装目录的资源管理器窗口”。
- **保留既有修复**：v2.7.9 的更新器/安装器工作目录释放、v2.7.8 的唯一备份路径与三次换名重试、staging 校验、注册表快照、回滚与中断恢复全部保留。

## 兼容与升级

- 根 `package.json`、桌面应用、全部内部 `@flowtask/*` 包、DSH 头脑风暴插件与 `package-lock.json` 同步升至 `2.7.10`；Android 移动端与 `@flowtask/mobile-contracts` 保持 `1.0.0`。
- 可直接从 v2.7.5 至 v2.7.9 覆盖升级；任务、验收、证据、设置、壁纸、用户插件、DSH profile、日志与工作区保持不变，无需数据库迁移。
- 不新增或修改 REST、MCP、数据库迁移、移动端 API 与发布资产类型；仍保持 8 个 MCP 工具与 5 条 Electron E2E 用户旅程。
- 如果此前更新失败并已回滚，旧版本与数据仍在；关闭失败提示后使用 v2.7.10 安装包重试即可。正式安装包、`.sha256` 与发布正文由通过桌面 CI 的发布提交触发 Release workflow 构建并发布，GitHub 与 GitCode 同步提供 `v2.7.10` Release。
