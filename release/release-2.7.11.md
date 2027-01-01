# 简程 FlowTask v2.7.11

本版本修复“DSH 运行期间重新安装/更新 FlowTask，安装器一直停在停止占用，关闭 DSH 后才立即成功”的问题。根因是 DSH 的 MCP stdio 客户端会在 FlowTask 桥退出后自动重连并重新拉起安装目录中的 `FlowTask.exe`；即使安装器已写入停止标记，重连产生的新进程仍会反复锁定安装目录，导致进程检查或目录切换持续冲突。

## 修复内容

- **更新时占住可执行文件，阻断 MCP 自动重连**：安装器在停止应用与 MCP 桥后，把旧 `简程 FlowTask.exe` 临时改名为 `.flowtask-installer-hold`。DSH 等客户端随后按重连策略启动时因找不到可执行文件而失败，不再产生新的文件占用；新版本仍以正常文件名落位。
- **失败与中断可恢复**：取消、安装失败、目录切换失败回滚、更新中断后的恢复，以及下一次安装都会把旧可执行文件还原为正常名称。诊断记录新增 `held-app-executable` / `restored-held-app-executable` 与失败原因，不改变原有目录事务、注册表快照、备份与回滚边界。
- **DSH 插件脱离 FlowTask 安装目录**：一键安装/更新前先把随包插件复制到 `%LOCALAPPDATA%\FlowTask\dsh-plugin\<版本>-<内容哈希>` 的独立内容寻址目录，再交给 DSH Desktop 官方插件 CLI。DSH profile 的本地 `link:` 指向独立副本，不再指向 FlowTask 安装目录；相同构建可复用，源文件变化会生成新副本。
- **旧链接迁移**：DSH 插件状态会识别仍链接到 FlowTask 安装目录的本地依赖；即使版本相同也显示为可重新安装，重新安装后迁移到独立副本，之后升级或卸载 FlowTask 不再破坏 DSH 插件。
- **保留既有修复**：v2.7.10 的资源管理器窗口释放、v2.7.9 的工作目录释放、v2.7.8 的唯一备份路径、v2.7.3 起的覆盖式更新事务、staging 校验、注册表快照、回滚与中断恢复全部保留。

## 兼容与升级

- 根 `package.json`、桌面应用、全部内部 `@flowtask/*` 包、DSH 头脑风暴插件与 `package-lock.json` 同步升至 `2.7.11`；Android 移动端与 `@flowtask/mobile-contracts` 保持 `1.0.0`。
- 可直接从 v2.7.5 至 v2.7.10 覆盖升级；任务、验收、证据、设置、壁纸、用户插件、DSH profile、日志与工作区保持不变，无需数据库迁移。
- 不新增或修改 REST、MCP、数据库迁移、移动端 API 与发布资产类型；仍保持 8 个 MCP 工具与 5 条 Electron E2E 用户旅程。
- DSH 的 MCP stdio 自动重连无法在 DSH 进程内关闭，本版本由 FlowTask 安装器从文件系统侧阻断重连占用；若此前更新失败并已回滚，使用 v2.7.11 安装包重试即可。正式安装包、`.sha256` 与发布正文由通过桌面 CI 的发布提交触发 Release workflow 构建并发布，GitHub 与 GitCode 同步提供 `v2.7.11` Release。
