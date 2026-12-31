# FlowTask WPF 安装外壳

该目录只用于生成 Windows 安装程序，不属于产品运行组件。最终仍只交付一个
`FlowTask-<版本>-x64.exe`：electron-builder 生成的内层 NSIS 安装器作为内嵌资源，
WPF 外壳负责界面和状态，NSIS 继续承担安装、升级、卸载、快捷方式、进程关闭与
MCP 桥更新保护。

2.7.3 起同一构建还会生成随应用打包的 WPF 卸载前端
`resources/FlowTaskUninstall.exe`。2.7.4 起卸载恢复入口随应用安装到
`resources/FlowTaskUninstallEngine.exe`，不再写安装根目录 `Uninstall <产品名>.exe`；
该入口是内嵌 NSIS 引擎与 SHA-256 的自迁移启动器，WPF 卸载前端也内嵌同一 NSIS 引擎。
Windows 卸载入口与静默卸载入口注册到 WPF 前端，前端优先解压内嵌引擎，安装目录入口
只作为兼容回退。

## 结构与流程

- `Program.cs`：静默模式直接调用内层安装器且不创建 WPF 窗口；交互模式启动外壳窗口。
- `MainWindow.cs`：准备、安装中、完成、失败四态界面；初次安装准备页选择当前用户/所有用户，
  并在“默认安装 / 自定义安装”之间选择安装目录（默认目录随安装类型切换，支持输入与
  文件夹浏览、内联校验、非法路径禁用安装）；检测到原目录原类型的已有安装时切换为更新/修复
  界面，不提供目录或类型选择。安装中
  禁止关闭；完成后可选启动；失败页显示真实退出码、日志位置与重试。进入停止占用或
  文件变更阶段后禁用取消与关闭；只有引擎实际到达的阶段才点亮，未到达的阶段标记为
  “未执行”。
- `InstallerArguments.cs`：读取并原样转发调用参数；在 `/D=` 前插入安装类型，
  保证 `/D=` 仍是最后一个不带引号的参数。显式 `/currentuser`、`/allusers` 不被覆盖。
  识别已有安装（同目录、同类型）并生成 `/update`、`/expectedversion=<版本>`；
  校验 `/flowtaskready=`（32 位十六进制）与 `/flowtaskpid=`（正整数），更新交接参数
  只允许用于原目录原安装类型的覆盖更新。2.7.4 起检测主程序、卸载前端、引擎、版本和
  卸载登记健康度；缺失任一文件/版本/卸载入口时仍按原目录原类型进入修复/重新安装，
  并对登记路径做绝对路径、父目录遍历、系统保护目录与 FlowTask 归属校验。2.7.5 起
  初次交互安装提供默认/自定义目录校验，`TryNormalizeInstallLocation` 展开环境变量并
  拒绝非空无关目录；规范化后的自定义目录作为最后无引号 `/D=` 传给内嵌 NSIS，静默与
  更新/修复保持原参数转发。
- `InstallerEngine.cs`：解出内嵌 NSIS 到随机临时目录、校验 SHA-256、以静默模式
  启动、等待真实退出码、清理临时文件。异常退出码会原样成为外壳退出码。2.7.3 起
  创建按会话隔离的本地进度通道并把会话 ID 传给内层；通道不可用时退化为进程存活
  与已耗时显示。
- `ProgressChannel.cs` / `ProgressText.cs`：读取 `FT1|会话|阶段|动作|完成量|总量|时间`
  事件，校验会话与字段、忽略畸形/他会话事件并报告退化；定义安装、更新、卸载各自
  的阶段与动作文案、取消边界。
- `UninstallProgram.cs` / `UninstallWindow.cs` / `UninstallEngine.cs` /
  `UninstallArguments.cs`：卸载前端。启动后先复制到 `%TEMP%\FlowTaskUninstall-<随机>`
  再从临时目录运行，使安装目录中的原文件可以删除；退出后自行清理临时副本。静默模式
  会先把正在运行的前端镜像迁移到同卷 TEMP，否则迁移到安装目录父级私有目录，两处
  都不可写时在修改前返回 14；失败时恢复镜像，退出后自行清理临时/迁移副本。卸载
  参数允许缺失主程序、卸载前端、引擎或安装目录，以清理半卸载安装；同时拒绝不安全
  或无法确认归属的目录。确认页展示版本、安装位置与安装类型并明确本机数据保留；
  卸载中采用固定顶部状态、可滚动两列阶段、固定底部等待操作区；失败页日志路径只读
  可选中并自动换行。静默模式不创建窗口并原样返回 NSIS 卸载引擎的退出码，成功后
  核对程序文件、安装目录、快捷方式与卸载登记均已清理，失败可重试。
- `UninstallEngineLauncher.cs`：安装到 `resources\FlowTaskUninstallEngine.exe` 的
  恢复启动器。交互运行时委托 WPF 卸载前端；静默运行时先用 .NET 文件移动把自身迁到
  同卷 TEMP 或安装目录父级私有目录（两处都不可写时在修改前返回 14），再从迁移目录
  解出经 SHA-256 校验的内嵌 NSIS 引擎、等待真实退出码并传播，成功后延迟清理迁移副本。
- `InstallerTilt.cs`：主内容框景深倾斜计算，总旋转量不超过 5°。
- `Ui.cs`：纯代码 WPF 样式、资源和矢量图标；不依赖 XAML 构建任务或第三方包。
- `nsis/installer.nsi`、`nsis/installSection.nsh`、`nsis/flowtask-update.nsh`、
  `nsis/uninstaller-engine.nsi`、`nsis/flowtask-progress.nsh`、`nsis/include/`：项目自有、
  基于 electron-builder 26.18.0 模板锁定的 NSIS 脚本，不修改 `node_modules`。
  更新仅接受原目录、原安装类型的升级或同版本修复，拒绝静默降级；先校验安装登记、
  磁盘空间与目录权限，再停止应用与占用可执行文件的 MCP 桥并写入操作标记；将新版本
  一次解压到同卷暂存目录，校验文件清单、关键文件摘要与 PE 版本，然后用同卷目录
  重命名切换（旧目录保留为备份），更新卸载登记/快捷方式，再做切换后校验。切换、回滚
  与中断恢复在重命名前会关闭位置等于安装目录或位于其子目录的资源管理器窗口（只关闭
  这类窗口），避免资源管理器目录句柄导致 `MoveFileEx` 返回 `ERROR_ACCESS_DENIED`；诊断
  按文件系统状态分类失败原因，不再记录 NSIS `Rename` 之后不可靠的 `GetLastError()`。
  任一步失败都恢复旧目录与卸载登记；成功后保留备份直到新版本首次正常启动。NSIS 安装器、
  WPF 卸载引擎共用同一 Windows 互斥体与 `%LOCALAPPDATA%\FlowTaskInstaller\state`
  操作标记，避免并发安装/更新/卸载；`update.pending` 由新版本首次启动时校验私有
  备份路径后清理。
- `build-installer.ps1`：先解析 electron-builder 锁定的 NSIS 工具链并编译 NSIS 卸载
  引擎，再把引擎与 SHA-256 作为嵌入资源编译自迁移恢复入口和 WPF 卸载前端；调用
  electron-builder 将内层安装器输出到隔离目录，用系统自带 .NET Framework 4.8
  `csc.exe` 编译 x64 安装外壳，校验 PE 版本与内嵌资源摘要，写入最终安装包并清理
  内层产物。`artifactBuildStarted` 钩子 `apps/desktop/scripts/after-pack-update-manifest.cjs`
  在归档前、可执行文件写入 asar integrity/fuses/签名之后生成
  `resources/update-manifest.txt`（版本、文件数、字节数与关键文件 SHA-256）。

内嵌资源名固定为 `FlowTask.InnerInstaller.exe` 与
`FlowTask.InnerInstaller.sha256`。外壳只启动校验通过的嵌入副本；渲染层不参与
保存路径、安装目录或参数选择。

## 更新交接

桌面端 2.7.3 起点击“退出并安装”后启动安装器，传入 `/update`、预期版本、
一次性 `/flowtaskready=<令牌>` 与 `/flowtaskpid=<应用 PID>`。内层 NSIS 在完成
现有安装校验、磁盘/权限检查、卸载登记快照并写入 `update.active` 后，才把就绪
标记写入 `%LOCALAPPDATA%\FlowTaskInstaller\handoff\<令牌>.ready`，随后等待应用
进程退出（最长 60 秒，之后继续走原有进程停止保护）。应用只在看到就绪文件后
退出；UAC 取消、安装器未能启动或就绪前失败时应用保持运行并显示真实原因。

2.7.2 客户端启动安装器后立即退出，无法由新版本回补；它不带参数启动 2.7.3 安装器
时，外壳会自行识别已有安装、展示更新界面并传递 `/update` 给内层，用户确认后
同样走覆盖式更新，不再调用旧卸载器。

## 构建

```powershell
# 完整构建（先编译桌面应用，再生成最终安装包并做隔离打包冒烟）
npm run package:win

# 只生成安装器；未冻结版本时可写入隔离目录，避免覆盖已发布版本的本地副本
powershell -NoProfile -ExecutionPolicy Bypass -File `
  apps/desktop/installer-shell/build-installer.ps1 `
  -OutputDirectory .dsh/evidence/installer-preview
```

默认输出到 `apps/desktop/release/`，同时把本次内层输出中的 `win-unpacked`
更新为该目录的 `win-unpacked`。`-OutputDirectory` 仅用于预览/验收，不改变发布
工作流使用的默认路径。`-KeepIntermediates` 可在排障时保留临时编译目录。

## 退出码约定

- `0`：操作成功（更新/安装以 NSIS 内层退出码为准，卸载还额外要求清理核验通过）。
- 内层 NSIS 的真实非零退出码原样返回：
  - `5`：现有安装目录/类型/卸载登记校验失败；或更新交接参数无效。
  - `6`：更新校验或切换失败，已自动恢复旧版本与登记（若重试仍失败，关闭正在浏览安装目录的资源管理器窗口）；卸载文件移除/核验失败。
  - `7`：更新回滚未能恢复旧版本，需重新运行安装程序恢复。
  - `8`：新版本解压失败，旧版本保持不变。
  - `9`：阻止静默降级（安装包版本低于已安装版本）。
  - `10`：磁盘空间不足，未停止应用或修改程序文件。
  - `11`：更新安装包版本与预期版本不一致。
  - `12`：安装目录权限不足或目录不可写。
- `13`：检测到另一个安装/更新/卸载正在进行中。
- `14`：卸载程序无法在修改前迁移到同卷 TEMP 或安装目录父级可写位置。
  - `1223`：取消 Windows 管理员授权。
- `1`：外壳未预期错误。
- `2`：内嵌安装器缺失/摘要格式错误/SHA-256 不匹配，未执行内层安装器。
- `3`：内层安装器无法启动。
- `4`：更新参数/版本校验失败，未启动内层安装器。

## 验证

```powershell
# 参数转发、健康度/路径安全、自定义目录校验、交接令牌校验、进度通道解析与退化、内嵌哈希、
# 失败清理、退出码、倾斜边界、完整 WPF 安装外壳与卸载前端 C# 5 WARN AS ERROR 编译回归
powershell -NoProfile -ExecutionPolicy Bypass -File `
  apps/desktop/installer-shell/tests/run-tests.ps1

# 离屏渲染界面截图与 940×650/900×620 自动边界断言（初次安装默认/自定义/非法路径、
# 更新 8 阶段、8/25 秒提示、卸载等待态、超长日志路径失败页）
powershell -NoProfile -ExecutionPolicy Bypass -File `
  apps/desktop/installer-shell/tests/render-screens.ps1

# 真实 Windows 静默安装/升级/卸载与数据保留冒烟
# 运行前会备份当前 FlowTask 的 HKCU 登记、快捷方式和自启动值，结束后自动恢复
node scripts/acceptance-v266/installer-smoke.mjs <安装包绝对路径>
```

测试脚本在 Windows 下由 `npm test` 中的 `scripts/__tests__/installer-shell.test.ts`
自动执行。真实安装冒烟应在隔离安装目录进行，不要与正在进行的真实安装并发运行；
2.7.5 的初次安装自定义目录、所有用户自定义路径、半卸载修复、跨盘静默卸载、文件占用
回滚与全用户回归验收记录见 `docs/v2.7.5-acceptance.md`。
