# 简程 FlowTask v2.5.2

v2.5.2 把 FlowTask 的完整头脑风暴工作台带进 DeepSeek Harness（DSH）：随 FlowTask 安装包附带一个由 DSH 自身安装的插件，经一次性配对码连接本机 FlowTask，在同一份 Core 数据上双向同步，并新增「接入与配置 → DSH 插件」安装与配对管理页。

## DSH 头脑风暴插件

- **完整工作台，不是缩略画布**：DSH 的全局面板复用 `@flowtask/brainstorm-workbench`，保留节点图、节点增删改与采纳/拒绝、轮次、提议箱、大纲、版本/差异、定稿、Fork、生成任务、追溯和撤销等原有能力；不嵌入 iframe，不重复实现业务规则，也不显示 FlowTask 的全局导航。
- **随安装包分发的独立 bundle**：`flowtask-brainstorm-dsh` 包含 `engines.dsh: ^0.3.0-rc.4`、双语 locale、SVG 图标、说明和 `cordis.patch.yml`。Host 与 Client 产物自包含，React/React DOM 使用 DSH 提供的模块。安装动作由 DSH 的“插件 → 添加插件（本地目录）”完成，FlowTask 不修改 DSH 安装目录或用户 profile。
- **从安装到配对**：新增「接入与配置 → DSH 插件」页面，展示随包插件目录并复制、说明兼容版本、生成 10 分钟有效的一次性配对码，列出已配对客户端并支持立即撤销。DSH 面板提供配对、风暴选择/新建、完整工作台以及未配对、未运行、不兼容、断线和撤销状态。
- **主题与作用域**：DSH 的浅色/深色主题与响应式布局生效；FlowTask 样式经 PostCSS 限定在 `.flowtask-dsh-scope`，DSH 的 `data-ds-dark-theme` 切换 FlowTask 深色 token，不向 DSH 全局泄露样式。

## 同一 Core 上的双向同步

- **独立画布桥**：FlowTask 桌面启动只绑定 `127.0.0.1` 随机端口的独立回环桥，通过数据目录内的 `canvas-bridge.json` 发现；与 REST/MCP 监听和鉴权分开。桥凭据是单独配对得到的 256 位随机值，数据库只保存 SHA-256 哈希；普通 API/MCP 令牌不能访问桥，桥凭据也不能访问通用 API。
- **配对与失败关闭**：配对码 10 分钟过期、最多 5 次尝试并有失败窗口限流；拒绝带 Origin 的跨站浏览器请求和错误 Host，不返回 CORS 头；撤销立即关闭该客户端的事件流并拒绝旧凭据。DSH Host 把长期凭据存入 DSH 的 `credentials` grant，不进入 Client 资源、浏览器存储或日志。
- **实时失效，不自动重试写入**：提交后经领域事件用 SSE 失效通知、DSH Host 长轮询把更新传到另一端，界面重取快照。断线时卸载工作台并禁止写入；恢复后重新连接，以快照为准。DSH Host 只暴露画布所需的查询和现有界面操作，任务选项仅含生成任务需要的 `id/parentId/title`，不提供通用任务 API。
- **修订乐观并发**：`Brainstorm.revision` 随界面成功写入原子递增，所有界面修改携带 `expectedRevision`，缺失或过期时 Core 返回 `STATE_CONFLICT`（`BRAINSTORM_REVISION_CONFLICT`）并零写入。表单打开时锁定修订基线，后台刷新不会升级旧表单的提交基线；同一节点在桌面与 DSH 并发编辑时不会静默覆盖。
- **数据与迁移**：核心迁移 `0010_dsh_brainstorm_bridge` 新增 `brainstorms.revision` 与 `dsh_bridge_clients`。旧库升级前自动备份并保留现有数据；旧风暴默认修订 0。MCP 仍固定 8 个工具，`manage_brainstorms` 仍只有 `list / get / propose_nodes`，外部 AI 依然只能提议，不新增 Agent Tool。

## 兼容与升级

- 需要 FlowTask 2.5.2 与 DSH `0.3.0-rc.4`（声明范围 `^0.3.0-rc.4`）同机运行。FlowTask 关闭时 DSH 仍可启动，面板显示不可用；FlowTask 重新启动后以持久化凭据与数据自动重连。
- 安装 FlowTask 2.5.2 后，在「接入与配置 → DSH 插件」复制插件目录，再到 DSH 的插件管理界面本地安装并启用“FlowTask 头脑风暴”。同一台机器只需配对一次。
- `Brainstorm` 读取结构新增 `revision`；界面 IPC/桥写契约要求 `expectedRevision`，`brainstorm.undo` 的入参改为 `{ brainstormId, expectedRevision }`。普通 REST/MCP 的外部读写接口与 8 个 MCP 工具没有扩权。
- 已知边界：同步的是头脑风暴持久数据；搜索、筛选、画布缩放位置、选中项和未提交表单不跨端共享。DSH 工作台内不提供任务详情跳转（任务链接不可点）；DSH 插件跟随 FlowTask 版本发布，不热更新。

## 验证

以下为最终源码树（版本 2.5.2）的实际结果：

- `npm run lint`：通过，0 warning。
- `npm run typecheck`：contracts / core / api / mcp-stdio / desktop / flowtask-brainstorm-dsh 全部通过。
- `npm audit --omit=dev --audit-level=high`：found 0 vulnerabilities。
- `npm test`：**49 个测试文件通过、1 个既有 live 测试 skipped（共 50 个）；340 项通过、1 项 skipped（共 341 项，约 7 分钟）**。测试脚本将 Vitest 并发限制为最多 4 个 worker，避免真实子进程计时测试在默认 50 文件并发下被系统负载误伤。
- `npm run test:e2e`：**22 passed（约 6.2 分钟）**，包含新增的 `dsh-plugin-page.spec.ts`（安装页、真实配对、客户端列表与撤销后 401）与既有头脑风暴、FCVM、交付门禁、自动更新、MCP 配置等回归。共享工作台的任务历史链接保持原生链接语义，可用于键盘打开。
- `npm run build`：通过（由 `npm run test:e2e` 与 `npm run package:win` 的前置构建覆盖），并生成自包含 DSH Host/Client 产物。
- `npm run package:win`：通过，生成 `FlowTask-2.5.2-x64.exe`（**132,719,875 字节**），FileVersion=`2.5.2`、安装包 ProductVersion=`2.5.2`、win-unpacked ProductVersion=`2.5.2.0`；本地安装包 SHA-256 为 `0E786AEBACDFB73F828C06026C445AF2629B3BAD79865A20CBFBD86ADB2BCEA1`（正式下载以 GitHub Release 附件 `.sha256` 为准）。NSIS 安装包清单内含 9 个 `resources\resources\dsh-plugin` 文件（1,824,633 字节）；打包目录中的插件已由隔离 DSH profile 的官方 `dsh plugin add` 安装并从该目录再次完成真实双端联调。
- 打包版隔离数据目录冒烟：以独立 `--user-data-dir` 与 `FLOWTASK_DATA_DIR` 启动 win-unpacked，`/health` 返回 HTTP 200、`status=ok`、`name=FlowTask`、`version=2.5.2`；“DSH 插件”页读到 `pluginVersion=2.5.2`、`enginesDsh=^0.3.0-rc.4`、桥运行且打包插件目录有效。
- 隔离真实 DSH 0.3.0-rc.4 验收（不写用户 profile）：官方本地插件安装、配对、DSH 创建风暴并同步到桌面、桌面节点与编辑同步到 DSH、旧表单提交 409 且桌面新内容保持、撤销后重新配对、桌面关闭/重启后自动重连与数据持久、浅深主题与断线状态。`canvas-bridge.test.ts` 的跨令牌、未配对、过期/尝试耗尽、撤销、跨站与 Host 校验通过。

发布由 `.github/workflows/release.yml` 在最终 main 提交 CI 全绿后执行：构建安装包与 `.sha256`，发布 GitHub Release 并同步 GitCode；tag 指向通过 CI 的最终 main 提交。
