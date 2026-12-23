# 简程 FlowTask v2.5.3

v2.5.3 把「DSH 插件」页从复制目录安装改为真正的一键安装/更新，并修复桌面端配对码无法复制的问题。

## DSH 插件一键安装

- **在 FlowTask 完成安装**：识别到唯一可用的 DSH Desktop 目标后，点击“一键安装到 DSH”即可。FlowTask 调用 DSH Desktop 安装自带的官方插件 CLI，把随包插件目录交给 DSH；不再需要打开 DSH 插件页、复制或粘贴目录。旧版显示“一键更新到 X”，损坏的当前安装显示“修复安装”。
- **DSH 仍是安装权威**：目标 executable、Desktop CLI 与版本清单必须属于同一安装；页面只读检查依赖、bundle 启用状态和实际解析版本，退出码为零后仍须回读为 `current` 才显示成功。兼容性检查、profile 写入锁、失败回滚和 bundle 启用由 DSH 完成；FlowTask 不直接改写 DSH profile，不授予版本豁免，不自动重启 DSH 或替用户配对。
- **明确的目标与状态**：优先识别当前运行的 DSH Desktop；没有运行实例时只在系统登记唯一且已初始化 desktop profile 时使用。多目标或无法确认时不猜测；FlowTask 的 `DSH_HOME` 精确匹配多个运行实例之一时使用该实例。未安装、当前、待更新、已禁用、损坏、不兼容、随包插件缺失及各类阻断状态均有独立提示；安装失败给出原因并可直接重试。
- **安全的调用边界**：使用固定参数数组且不经过 shell；子进程只接收系统/代理环境白名单与目标 `DSH_HOME`，不含 FlowTask API 令牌或桥凭据。单飞执行避免重复点击，超时只清理本次安装的进程树，输出捕获有上限且不向用户展示原始终端输出。
- **热加载边界**：DSH 自己决定何时热加载；实测运行中的 DSH 0.3.0-rc.4 在安装后出现「FlowTask 头脑风暴」侧栏入口。若当前 DSH 未热加载，下次启动 DSH 生效；FlowTask 不自动重启用户正在使用的 DSH。

## 配对码复制修复

- 根因是桌面端拒绝 Chromium 权限时，DSH 页仍直接调用 `navigator.clipboard.writeText`。本版新增主进程 Electron `clipboard.writeText` 的只写 IPC：输入为非空、最长 256 KiB 的文本并做严格校验；不提供读取接口、不记录内容，也不放宽浏览器权限。
- 桌面共享复制入口统一使用该接口，覆盖配对码、插件信息、设置令牌和 MCP 配置等复制操作。真实 Electron 中已回读核对剪贴板内容与完整配对码一致，并实际粘贴到 DSH 完成配对。

## 兼容与升级

- 需要 FlowTask 2.5.3 与 DSH Desktop `0.3.0-rc.4`（声明范围 `^0.3.0-rc.4`）同机运行；一键安装/更新仅支持 Windows。
- 本版无数据库迁移，不改变画布桥协议、MCP 8 个固定工具、外部 AI 只能提议的边界，也不改变一次性配对码的有效期、限流和撤销语义。
- 配对仍是独立的安全授权：安装成功不等于配对成功。已在 DSH 中禁用的插件不会被 FlowTask 强制重新启用。

## 验证

以下为最终源码树（版本 2.5.3）的实际结果：

- `npm run lint`：通过，0 warning。
- `npm run typecheck`：contracts / core / api / mcp-stdio / desktop / flowtask-brainstorm-dsh 全部通过。
- `npm audit --omit=dev --audit-level=high`：found 0 vulnerabilities。
- `npm test`：**53 个测试文件通过、3 个显式 live 测试 skipped（共 56 个）；365 项通过、3 项 skipped（共 368 项，约 4.6 分钟）**。live 测试默认跳过，不影响普通 CI。
- `npm run test:e2e`：**28 passed（约 5.2 分钟）**，包含 5 条 `dsh-one-click.spec.ts`、真实 Electron 剪贴板 `clipboard.spec.ts`、`dsh-plugin-page.spec.ts` 回归，以及既有头脑风暴、FCVM、交付门禁、自动更新、MCP 配置等回归。
- `npm run build`：通过，生成自包含 DSH Host/Client 产物。
- `npm run package:win`：通过，生成 `FlowTask-2.5.3-x64.exe`（**132,717,542 字节**），FileVersion=`2.5.3`、安装包 ProductVersion=`2.5.3`、win-unpacked ProductVersion=`2.5.3.0`；本地安装包 SHA-256 为 `151CD146002369320329F54D816F092F4CA2657FC8C7C6274F9DBA7300AC607E`（正式下载以 GitHub Release 附件 `.sha256` 为准）。NSIS 安装包与 win-unpacked 均包含 9 个 DSH 插件文件（1,824,633 字节），插件版本为 2.5.3。
- 打包版隔离冒烟：以独立 `--user-data-dir` 与 `FLOWTASK_DATA_DIR` 启动 win-unpacked，`/health` 返回 HTTP 200、`status=ok`、`version=2.5.3`；DSH 页读到打包插件版本 2.5.3，针对隔离 DSH profile 从 0.0.1 一键更新到 current 2.5.3，并通过复制按钮回读完整配对码。
- 隔离真实 DSH 0.3.0-rc.4 验收：DSH 自己记录并启用 `flowtask-brainstorm-dsh@2.5.3`，运行中的侧栏无需刷新即热加载；通过复制的配对码粘贴完成配对，DSH 创建的头脑风暴与桌面创建的节点双向同步，撤销后重新配对恢复画布。旧版 0.0.1 的真实更新路径通过；不兼容、超时、并发、锁冲突和回读失败均有测试。

发布由 `.github/workflows/release.yml` 在最终 main 提交 CI 全绿后执行：构建安装包与 `.sha256`，发布 GitHub Release 并同步 GitCode；tag 指向通过 CI 的最终 main 提交。
