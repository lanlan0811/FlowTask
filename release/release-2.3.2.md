# 简程 FlowTask v2.3.2

本版本修复 Windows 安装、更新和卸载时被 MCP stdio 桥阻塞的问题，并修复开发/E2E 运行抢占安装版 Windows AUMID 的问题。不新增 MCP 工具，不改变任务状态机、验收门禁、人工复核边界或数据库结构。

## 安装、更新与卸载修复

### 根因

stdio MCP 配置使用安装目录内的 `简程 FlowTask.exe` 加 `ELECTRON_RUN_AS_NODE=1` 运行 `resources/mcp-stdio/index.cjs`。这个桥进程由 DSH 等 MCP 客户端持有，会独立于主窗口长期运行：即使退出 FlowTask，只要客户端仍保持 MCP 连接，桥就会继续占用可执行文件。electron-builder 的 NSIS `CHECK_APP_RUNNING` 把路径以安装目录开头的所有进程都当成应用，重试强杀后仍会弹出“无法关闭”；安装、覆盖更新、卸载器和自动更新都受影响。

### 修复内容

- `mcp-stdio` 桥新增安装退出握手：Windows 下检查 `%LOCALAPPDATA%\flowtask-installer-stop.pid`，标记内容是安装器/卸载器的 PID。桥启动时检查一次，运行期间每 250ms 检查一次；发现存活的安装器 PID 即安静退出，释放 `简程 FlowTask.exe` 文件锁。
- 标记缺失、内容非法、PID 已退出时不会影响正常启动；失效标记会被尽力清理，桥保持原有 MCP stdio 协议与转发行为。
- 新增 NSIS 自定义安装脚本，在安装/卸载的原有应用运行检查之前写入当前安装器 PID，等待桥退出后再执行原有的提示、终止与重试流程。安装或卸载成功后清理标记；取消或异常退出留下的标记因 PID 已不存在而被忽略。
- 安装器相关目标仍只检查安装目录下的 FlowTask 可执行文件，不按进程名误杀其他程序。
- **首次从 2.3.1 升级到 2.3.2**：2.3.1 的桥尚不认识停止标记。若升级时仍有旧的 stdio 桥在运行，请先完全退出 FlowTask，并结束命令行含 `mcp-stdio\index.cjs` 的 `简程 FlowTask.exe` 进程（或退出持有该 MCP 连接的客户端），再运行 2.3.2 安装器。装好 2.3.2 并重新连接后，后续更新/卸载会自动让桥退出。
- 更新或卸载期间 stdio MCP 连接会中断；完成安装并启动 FlowTask 后，由 DeepSeek Harness 等 MCP 客户端重新连接即可。

## Windows AUMID 隔离

- 2.3.1 的桌面主进程在未打包的 dev/E2E 中也设置了正式安装版的 `com.flowtask.desktop`。未打包 Electron 在通知注册时可能生成指向 `node_modules\electron\dist\electron.exe` 的 `Electron.lnk`，与安装版的开始菜单快捷方式共用同一 AppUserModelID，导致正式安装版在任务栏显示 Electron 图标，通知也可能归到 Electron 名下。
- 2.3.2 起安装版继续使用 `com.flowtask.desktop`（与 electron-builder `appId` 一致），dev/E2E 使用独立的 `com.flowtask.desktop.dev`。
- 已经被旧版生成过 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Electron.lnk` 的机器，需要手动删除这条残留的开发快捷方式（不要删除 `简程 FlowTask.lnk`）；然后从开始菜单或桌面快捷方式重新启动 FlowTask。任务栏图标缓存未刷新时可取消固定后重新固定，或重启一次 Explorer。
- 本版本不会在运行时自动删除用户开始菜单快捷方式。

## 兼容与升级

- 无数据库表结构迁移，无 FCVM 契约变更；MCP 仍为固定 7 个工具，不提供 REST 认知控制端点。
- stdio MCP 的输入/输出协议不变；仅在 Windows 安装器存活的短暂窗口内，桥会按上述标记退出。
- 安装器停止标记是 `%LOCALAPPDATA%` 下的临时进程信号，不属于任务数据；不新增网络端点，也不改变本地 REST 鉴权。
- 新安装或成功覆盖安装后，确认 `简程 FlowTask.exe` 的文件版本资源为 2.3.2；若仍显示旧版本，说明安装器未完成可执行文件替换，需要先按“首次升级”步骤结束旧桥再重试。

## 验证

- 静态检查与构建：`npm run lint`、`npm run typecheck`、`npm run build` 通过；`npm run test:e2e` 为 9 passed（1.5m）；`npm run package:win` 成功，自定义 NSIS include 已编译进安装器。
- 单元/契约测试：`npm test` 为 29 个测试文件通过、1 个跳过；221 项测试通过、1 项跳过（其中新增 5 项 installer-guard 测试与 2 项 AUMID 隔离测试）。
- 真实 Windows 安装验收：从官方 v2.3.1 安装包升级到 v2.3.2 时，让 stdio 桥在每次被终止后自动重启，安装器仍成功退出（exit 0），不出现“无法关闭”；覆盖安装 v2.3.2 自身时桥在安装器启动约 1.3 秒内正常退出，安装成功；运行中的应用与 stdio 桥存在时卸载成功，安装目录和卸载注册项移除、数据目录保留；卸载后重新安装到原目录成功，版本资源与注册表均为 2.3.2。
- 安装后启动验证：标题为“简程 FlowTask”，SQLite `integrity_check` 为 ok，原有 28 个任务与 28 条验收记录保留；任务栏快捷方式使用 `com.flowtask.desktop`，dev/E2E 的 `Electron.lnk` 不再占用正式 AUMID。

## 安装

运行 `FlowTask-2.3.2-x64.exe`，按 NSIS 安装向导安装即可。

开发或自行打包：

```bash
npm install
npm run build
npm run package:win
```
