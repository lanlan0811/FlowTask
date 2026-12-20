# 简程 FlowTask v2.2.3

本次更新正式加入应用内自动更新：同时接入 GitHub（境外源）与 GitCode（国内源）两个 Release 源，自动检测本机网络环境并选择可达且更快的下载源，更新弹窗展示目标版本 Release 的完整更新日志，安装包强制通过 SHA-256 校验后才允许启动安装向导。与此同时，发布流程会为 GitHub Release 生成 SHA-256 校验文件，并自动把安装包、校验文件与完整发布说明同步到 GitCode Release。

## 本次更新

### 双源自动更新

- 更新源固定为 GitHub 与 GitCode：安装包与更新日志都来自对应版本的 Release，更新日志就是该版本 Release 的完整说明内容（Markdown 安全渲染，过滤危险 HTML）。
- 启动后 8 秒自动检查一次，之后每 24 小时检查一次；设置页「关于」卡片提供手动「检查更新」，并展示当前版本、检查状态、最近检查时间与两源网络探测结果（可用性与响应延迟）。
- 并发探测 GitHub 与 GitCode 的 Release 列表并记录响应延迟；`auto` 模式在可达源中取最高稳定 semver 版本（仅高于当前版本时提示），按延迟排序下载候选；某个源下载或校验失败时自动回退到另一源。设置页可固定更新源为「自动 / GitHub（境外源）/ GitCode（国内源）」，固定后只访问该源。
- 客户端未认证请求 GitHub API 时可能遇到共享 IP 限流（HTTP 403），或 GitCode 返回 429；任一源不可用时自动使用另一个可用源，两源都不可达时给出明确错误且不会崩溃。
- 发现新版本时弹出更新窗口，展示该版本完整 Release 更新日志、目标版本、更新源、发布时间与安装包大小；仅在用户点击「下载并更新」后才开始下载，下载过程显示实时进度，可先「稍后提醒」并在设置页「查看更新」重新打开。
- 设置页新增「自动检查更新」开关与更新源选择，写入 `config.json` 的 `preferences.autoCheckUpdates` 与 `preferences.updateSource`；读取旧版 `config.json` 时按默认值（`autoCheckUpdates = true`、`updateSource = auto`）补齐，不破坏启动。

### 下载安全与安装流程

- 只接受白名单 HTTPS 域名、预期仓库下载路径与预期资产名（`FlowTask-<版本>-x64.exe` 与 `FlowTask-<版本>-x64.exe.sha256`），并校验校验文件与安装包的最终跳转地址；拒绝非白名单域名、错误路径、携带凭据的地址与 `http` 降级。
- 强制校验 SHA-256：Release 附件 digest 必须与 `.sha256` 校验文件一致；两个源都提供同一版本时必须哈希一致，否则整体拒绝更新；校验文件格式非法、下载内容不完整、超时、中断、超限或哈希不匹配时删除临时文件并回退到下一候选源。
- 安装包流式下载到用户数据目录 `updates/`，边下载边计算 SHA-256；下载完成并校验通过后状态为「已下载并校验」。
- 用户点击「退出并安装」后，主进程再次校验文件名、常规文件属性与 SHA-256，通过后才以独立子进程、无 shell 方式启动 NSIS 安装向导并退出应用；任何校验失败都会拒绝执行并清理文件。
- 自动更新只通过桌面主进程访问更新源，不新增 MCP 工具、REST 更新端点或远程控制接口；MCP 工具仍固定为 7 个。

### 发布流程与校验文件

- `release.yml` 在构建 Windows 安装包后生成 `FlowTask-<版本>-x64.exe.sha256`（格式为 `<sha256>  FlowTask-<版本>-x64.exe`），并与安装包一起上传到 GitHub Release。
- 同一 workflow 的 `gitcode` job 在 `release` 成功后运行：从 GitHub Release 下载安装包与 `.sha256` 并确认两者一致，再通过 GitCode API v5（`Authorization: Bearer`，使用仓库 Secret `GITCODE_TOKEN`，不写入 URL）创建或更新 GitCode Release，写入完整发布说明，上传缺失的安装包与 SHA-256 附件，并在上传后核对附件名称与摘要；已存在且摘要一致的附件跳过，可重复执行。
- 历史版本（v2.2.2 及更早）的 GitHub Release 没有 `.sha256` 资产时，同步脚本仅在明确收到 HTTP 404 时从下载到的安装包计算 SHA-256 并补传到 GitCode；校验文件格式非法或哈希不一致会直接中止。v2.2.2 的 GitCode Release 已按此方式补齐 SHA-256。
- 自 v2.2.3 起，GitHub Release 与 GitCode Release 均提供安装包与独立的 `.sha256` 校验文件，并保持发布说明一致。GitCode 同步失败时 GitHub Release 已创建，补配 Secret 或修复问题后可重新运行 `gitcode` job 补齐，不会重复上传同摘要附件。

### 工程与验收

- 版本号从 `2.2.2` 升级到 `2.2.3`，根 `package.json`、各工作区 `package.json`、`package-lock.json` 与运行时版本回退值已同步。
- `npm run lint`、`npm run typecheck`、`npm run build` 通过。
- 单元与契约测试：19 个测试文件、164 项测试通过（其中 1 个真实网络 live 测试文件在默认运行时跳过，设置 `FLOWTASK_UPDATER_LIVE=1` 后已单独运行通过）。
- 新增更新器测试：核心 24 项（版本比较、GitHub/GitCode Release 解析、并发探测与延迟排序、下载回退、URL 白名单、哈希交叉校验、超时/中断/超限清理、安装包篡改检测）、管理器 8 项（启动延迟检查、24 小时周期、自动检查开关、失败重试、安装前二次校验）、发布脚本 20 项（SHA-256 生成、Release 创建/更新、上传与幂等、缺令牌、摘要冲突、接口失败与令牌泄漏防护）。
- Electron E2E：6 项通过，其中自动更新用例通过本地模拟更新源验证：GitHub 不可达、GitCode 提供高版本时的网络探测与回退、完整 Release 更新日志弹窗与 HTML 清理、偏好持久化、下载 SHA-256 校验与安装入口。
- 真实网络探测：GitHub 与 GitCode Release 均完成实网解析（GitHub v2.2.2 / 5 个 Release；GitCode v2.2.2），并验证了单源 403/429 不可用时自动回退到另一源、按可达最高版本判定已是最新。
- 生产依赖审计无漏洞；新增桌面 IPC 全部纳入 Zod schema 白名单与来源窗口校验。

## 升级兼容

- 从 v2.2.1 / v2.2.2 升级到 v2.2.3 需要手动下载并安装一次 `FlowTask-2.2.3-x64.exe`：旧版本安装包内不包含更新器，因此无法自动升级到 v2.2.3。
- 从 v2.2.3 开始，后续新版本可以在应用内自动检查、下载并通过安装向导弹窗安装；前提是目标版本同时提供安装包和 `.sha256` 校验文件（本仓库自 v2.2.3 起的发布流程会同时提供）。
- 无需数据库迁移，旧版数据、任务、验收记录、问题、证据、Git 关联、头脑风暴、模板、认知会话与设置均保留；旧 `config.json` 会自动补齐更新偏好默认值。
- 自动更新检查会在打包后的应用中访问 GitHub/GitCode；如本机网络限制了某个源，会在设置页显示为「不可用」并回退到另一个可用源，也可手动固定更新源。
- 已安装的旧 FlowTask Skill 不会自动更新；如升级后需要新规则，请到「MCP 配置」页重新安装 FlowTask Skill。

## 安装

运行 `FlowTask-2.2.3-x64.exe`，按 NSIS 安装向导安装即可。安装包由 CI 通过后由 release workflow 构建并附加到本 Release；GitHub 与 GitCode 两个 Release 均提供安装包与 `.sha256` 校验文件。

开发或自行打包：

```bash
npm install
npm run build
npm run package:win
```

## 说明

- 本版本包含提交 `ecac9af`（发布流程自动同步 GitCode Release）、`fd84d70`（GitHub 与 GitCode 双源自动更新）、`622b884`（补充设置与自动更新领域规则）以及本次版本号与发布说明同步提交。
- 数据模型、MCP 工具数量、公开 REST 路径与人工验收边界保持不变；仅新增桌面更新 IPC、偏好字段与发布脚本，不改变任务领域规则。
- 已知待人工核实项：自动化测试通过环境变量拦截并记录了「退出并安装」的安装包路径与二次校验，但不会真正运行 NSIS 安装向导；建议在首次通过应用内更新安装后续版本时，实机确认安装向导启动、应用退出与安装完成后的启动行为。
