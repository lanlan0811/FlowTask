# FlowTask WPF 安装外壳

该目录只用于生成 Windows 安装程序，不属于产品运行组件。最终仍只交付一个
`FlowTask-<版本>-x64.exe`：electron-builder 生成的 NSIS 安装器作为内嵌资源，
WPF 外壳负责界面和状态，NSIS 继续承担安装、升级、卸载、快捷方式、进程关闭与
MCP 桥更新保护。

## 结构与流程

- `Program.cs`：静默模式直接调用内层安装器且不创建 WPF 窗口；交互模式启动外壳窗口。
- `MainWindow.cs`：准备、安装中、完成、失败四态界面；准备页选择当前用户/所有用户，
  安装中禁止关闭，完成后可选启动，失败页显示真实退出码、日志位置与重试。
- `InstallerArguments.cs`：读取并原样转发调用参数；在 `/D=` 前插入安装类型，
  保证 `/D=` 仍是最后一个不带引号的参数。显式 `/currentuser`、`/allusers` 不被覆盖。
- `InstallerEngine.cs`：解出内嵌 NSIS 到随机临时目录、校验 SHA-256、以静默模式
  启动、等待真实退出码、清理临时文件。异常退出码会原样成为外壳退出码。
- `InstallerTilt.cs`：主内容框景深倾斜计算，总旋转量不超过 5°。
- `Ui.cs`：纯代码 WPF 样式、资源和矢量图标；不依赖 XAML 构建任务或第三方包。
- `build-installer.ps1`：调用 electron-builder 将内层安装器输出到隔离目录，
  用系统自带 .NET Framework 4.8 `csc.exe` 编译 x64 外壳，校验 PE 版本与内嵌
  资源摘要，写入最终安装包并清理内层产物。

内嵌资源名固定为 `FlowTask.InnerInstaller.exe` 与
`FlowTask.InnerInstaller.sha256`。外壳只启动校验通过的嵌入副本；渲染层不参与
保存路径、安装目录或参数选择。

## 构建

```powershell
# 完整构建（先编译桌面应用，再生成最终安装包）
npm run package:win

# 只生成安装器；未冻结版本时可写入隔离目录，避免覆盖已发布版本的本地副本
powershell -NoProfile -ExecutionPolicy Bypass -File `
  apps/desktop/installer-shell/build-installer.ps1 `
  -OutputDirectory .dsh/evidence/installer-preview
```

默认输出到 `apps/desktop/release/`，同时把本次内层输出中的 `win-unpacked`
更新为该目录的 `win-unpacked`。`-OutputDirectory` 仅用于预览/验收，不改变发布
工作流使用的默认路径。`-KeepIntermediates` 可在排障时保留临时编译目录。

退出码约定：

- `0`：内层 NSIS 成功。
- 内层 NSIS 的真实非零退出码：原样返回。
- `1`：外壳未预期错误。
- `2`：内嵌安装器缺失/摘要格式错误/SHA-256 不匹配，未执行内层安装器。
- `3`：内层安装器无法启动。

## 验证

```powershell
# 参数转发、内嵌哈希、失败清理、退出码、倾斜边界与完整 C# 5 编译回归
powershell -NoProfile -ExecutionPolicy Bypass -File `
  apps/desktop/installer-shell/tests/run-tests.ps1

# 离屏渲染四态界面截图
powershell -NoProfile -ExecutionPolicy Bypass -File `
  apps/desktop/installer-shell/tests/render-screens.ps1

# 真实 Windows 静默安装/升级/卸载与数据保留冒烟
# 运行前会备份当前 FlowTask 的 HKCU 登记、快捷方式和自启动值，结束后自动恢复
node scripts/acceptance-v266/installer-smoke.mjs <安装包绝对路径>
```

测试脚本在 Windows 下由 `npm test` 中的 `scripts/__tests__/installer-shell.test.ts`
自动执行。真实安装冒烟在隔离临时目录安装，不覆盖 `D:\flowtask\flowtask-desktop`
等真实安装目录；仍会短暂接管当前用户的安装登记，因此不要与正在进行的真实安装并发运行。
