<p align="center">
  <img src="apps/desktop/resources/icon.png" alt="简程 FlowTask 图标" width="112">
</p>

<h1 align="center">简程 FlowTask</h1>

<p align="center"><strong>本地优先的 Vibe Coding 任务调度中心</strong></p>

<p align="center">
  <strong>简体中文</strong> | <a href="README.en.md">English</a>
</p>

<p align="center">
  <a href="https://github.com/lanlan0811/FlowTask/actions/workflows/ci.yml"><img src="https://github.com/lanlan0811/FlowTask/actions/workflows/ci.yml/badge.svg" alt="CI 状态"></a>
  <a href="https://github.com/lanlan0811/FlowTask/releases/latest"><img src="https://img.shields.io/github/v/release/lanlan0811/FlowTask?label=release" alt="最新版本"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0078D6" alt="平台：Windows 10/11 x64">
  <br>
  <img src="https://img.shields.io/badge/Electron-45.8.2-47848F?logo=electron&logoColor=white" alt="Electron 45.8.2">
  <img src="https://img.shields.io/badge/TypeScript-5.9.3-3178C6?logo=typescript&logoColor=white" alt="TypeScript 5.9.3">
  <img src="https://img.shields.io/badge/React-19.3.1-61DAFB?logo=react&logoColor=20232A" alt="React 19.3.1">
  <img src="https://img.shields.io/badge/Vite-8.4.4-646CFF?logo=vite&logoColor=white" alt="Vite 8.4.4">
  <br>
  <img src="https://img.shields.io/badge/Tailwind%20CSS-4.3.5-06B6D4?logo=tailwindcss&logoColor=white" alt="Tailwind CSS 4.3.5">
  <img src="https://img.shields.io/badge/React%20Flow-13.1.0-FF0072" alt="React Flow 13.1.0">
  <img src="https://img.shields.io/badge/better--sqlite3-13.2.0-003B57?logo=sqlite&logoColor=white" alt="better-sqlite3 13.2.0">
  <img src="https://img.shields.io/badge/Drizzle%20ORM-0.45.4-C5F74F?logo=drizzle&logoColor=black" alt="Drizzle ORM 0.45.4">
  <img src="https://img.shields.io/badge/Fastify-5.12.10-000000?logo=fastify&logoColor=white" alt="Fastify 5.12.10">
</p>

简程 FlowTask 是一款本地优先的 Windows 桌面任务调度中心。它把「想法 → 需求 → 任务树 → 外部 AI 执行 → 双层验收 → 问题闭环 → 交付门禁」串成一条可审计、可回滚、可追溯的链路：你负责目标、决策与验收，Trae CN、DSH、Codex 等外部 AI 通过 MCP 获取任务、上报进度并提交结果。

FlowTask 不内置模型、不依赖云端：业务数据保存在本机 SQLite，外部 AI 的每次写入都经过同一套领域规则、审计与调用日志；定稿、人工复核与交付策略等关键决定只留给桌面界面中的你。

> **v2.7.5 初次安装自定义目录**：Windows 初次安装新增“默认安装 / 自定义安装”，可选择并浏览安装目录；默认目录随当前用户/所有用户切换，非法路径会禁用安装并给出原因。更新、修复与静默安装继续保留原目录与既有 `/D=` 语义。任务、设置、插件与本机数据保留，REST/MCP/数据库/更新 IPC 契约不变，Android 移动端 1.0.0 继续兼容。详见 [发布说明](release/release-2.7.5.md)。

## 工作闭环

```text
想法
  → 头脑风暴：提议 → 审阅 → 定稿 → 生成任务
    → 任务树：需求 / 验收标准 / 依赖 / 顺序 / 进度 / 证据
      → 外部 AI（Trae CN / DSH / Codex）：经 MCP 获取任务并上报
        → 双层验收：任务级 + 问题级；失败自动生成问题并闭环
          → FCVM 交付门禁：当前快照 + 真实命令 + 审查 + 人工审核
```

## 核心能力

### 任务树与调度

- 任务树是唯一工作结构，同级顺序只由 `position` 决定；依赖未满足的任务及其子树会被跳过，`blockDeep` 先执行任务自身，再进入子任务。
- 有验收标准的任务，需要标准全部通过且没有未关闭问题才能完成；只有进行中的任务可以上报 0–99 的实时进度，进度不参与调度与验收。
- 支持从任务子树另存模板并应用，也支持 Markdown 列表 / 缩进大纲预览后批量拆解；解析失败不会写入任何任务。
- 模板页内置 5 个只读虚拟模板（调研与方案评审、功能开发闭环、缺陷修复闭环、审查与安全加固、版本发布检查），支持搜索、来源筛选、阶段预览和应用时预选；内置模板不写数据库、不可改名或删除，我的模板仍可单独管理。

### 外观与壁纸

- 设置 → 外观可切换浅色/深色/跟随系统与 6 套内置配色；液态玻璃在浅深主题都生效，提供的边缘高光、内影、彩色光层和缓慢流光在关闭毛玻璃（背景模糊）后仍保留；毛玻璃开关控制唯一共享背板的模糊，模糊度 0–32px、默认 16px。
- 设置 → 通知与托盘可打开“开机自启动”（默认关闭）。安装版 Windows 下登录后静默启动到托盘，不弹出主窗口；不写管理员启动项或额外系统计划任务。
- 浅色主题可选择内置壁纸（仓库 `wallpaper/`）或从本机导入；导入不修改原文件。支持 PNG、JPEG、WebP、AVIF、GIF、BMP、ICO、TIFF、HEIC、SVG 与 50 MiB 以内的 MP4 视频。图片与 GIF 保存规范化副本；MP4 不转码，经容器预检与真实解码后原样保存，最长 120 秒、最长边 3840 像素、最高 60 fps。视频无声循环，窗口隐藏、低内存或系统减少动态效果时只显示封面；损坏、超限、加密、外部引用或不支持的编码会被拒绝。
- 壁纸只在浅色主题显示，切到深色不丢失选择；共享头脑风暴画布保持纸白/炭黑实色与既有几何。所有设置只保存在本机 `config.json`；详见 [桌面外观说明](docs/appearance.md)。
- 设置 → 移动端访问可撤销设备访问，并可永久删除已撤销或已过期的本机设备记录；活动设备必须先撤销。删除记录不会远程擦除手机数据，也不会删除已有审计或日志。

### 双层验收与人工边界

- 任务级验收 + 问题级验收。提交失败会按失败标准自动生成问题；问题修复并验证后，仍需重新提交任务级验收。
- 需要人工复核的标准只能由界面标记通过；`fatal` / `serious` 问题禁止 AI 自验；外部 REST / MCP 不能伪造人工验收。
- 每次验收提交与问题验证都是不可变记录，并写入审计，失败与修复过程同样可追溯。

### 头脑风暴工作台

- 在 React Flow 画布与大纲中，把想法整理成需求、验收要点、约束和风险。四阶段（想法 → 澄清 → 结构化 → 已定稿）由人推进，与最新版本的「漂移」单独计算。
- 支持轮次与可复制的阶段化提示词、提议审阅 / 编辑后采纳 / 拒绝理由、原子采纳子树、投票、相似合并、软删除与单步撤销、版本对比、Fork 和双向追溯。
- 桌面端可在“全部 / 进行中 / 已归档”列表或画布删除整条头脑风暴（含种子与草稿），确认后整条从正常入口消失且不可在 UI 恢复；已生成任务、历史版本与任务来源标记保留。该能力仅桌面 UI 提供，不增加 REST/MCP 或 DSH 桥能力。
- 定稿前检查准备度，定稿快照不可变；生成任务按快照可复现，持久化批次与 `requestKey` 幂等，可从任务回跳来源风暴、从需求回看每个批次的任务状态。
- 外部 AI 可在用户已明确说出种子想法时通过 `manage_brainstorms(action=create)` 新建一条风暴与“已接受的用户种子”根节点；之后只能查询和提议，不能采纳、拒绝、编辑、定稿、投票、合并、移动、删除、撤销或生成任务。提示词由本地生成，不调用模型。
- 2.5.3 起可在「接入与配置 → DSH 插件」一键安装或更新随安装包附带的 DSH 插件，无需手工复制目录；安装由 DSH Desktop 官方插件 CLI 完成并回读核实。FlowTask 会先把插件复制到 `%LOCALAPPDATA%\FlowTask\dsh-plugin` 的独立内容寻址副本，DSH profile 的本地 `link:` 不再指向 FlowTask 安装目录；旧链接会在重新安装时迁移。更新 FlowTask 时安装器会临时占住旧可执行文件名，避免 DSH 的 MCP stdio 自动重连反复拉起旧进程锁住安装目录，回滚与中断恢复会还原。一次性配对码与设置页配置的复制按钮直接写入系统剪贴板，再用配对码连接。DSH 的「FlowTask 头脑风暴」面板复用完整画布工作台；桌面端与 DSH 端通过修订乐观并发和同源桥实时同步，断线或冲突都不静默覆盖。
- 2.5.4 起头脑风暴画布按父子关系左右展开为可读的思维导图：根节点居中，分支按完整子树高度分配，左右专用连接点使用平滑曲线，筛选不重排，手工拖动坐标继续保留。画布使用中性纸白/炭黑、分支强调色与独立可读的首屏视角，并修复搜索图标压字；桌面端与 DSH 插件共用同一套实现。2.6.3 起 DSH 插件不再声明 `engines.dsh` 或 DSH peer 版本范围，按 DSH 规则可在任意版本加载（本版实测 `0.4.0-alpha.2`）。
- 2.7.14 起新增第二个 DSH 插件 **DSH Visualizer**：以 Session 为单位查看实时与历史 AI 执行过程，提供执行树、时间轴、动态流程图和节点检查器。实时观察与已提交 Session 事件通过明确关联键归并为同一模型，不拼接成重复记录；历史回放只读记录，不重新执行模型或工具。FlowTask 的“DSH 插件”页同时升级为插件选择页与详情页，可分别安装、更新、修复两个插件。
- 2.7.15 起两个 DSH 插件都不再声明 `engines.dsh` 或 DSH peerDependencies 版本范围；插件选择页移除“DSH 兼容性”版本范围字段，兼容性与加载由 DSH 安装时自行判定。

### FCVM 认知与交付门禁

- FCVM（FlowTask Cognitive Virtual Machine，简程循环认知虚拟机）：内环是任务事实的只读投影；外环按 `PERCEIVE → EVALUATE → DECIDE → CONTROL → VERIFY` 持续感知、评估并写入认知建议。状态、周期、决策、信号与检查点可持久化、恢复与追溯，不改变任务状态机与人工验收边界。
- 设置中开启「AI 通过 MCP 操作任务时自动触发 FCVM」（默认开启）且根任务为自动模式时，成功的任务相关 MCP 写入会自动注册作业、创建或复用会话并异步启动首轮。暂停、终止、人工接管或人工模式不会被自动抢占或恢复。
- 交付门禁默认自动强制：顶层根任务自动安装开发默认策略，任务达到完成条件后对当前代码 / 任务快照创建验证。任务树完整、验收与证据覆盖、问题闭环、AI 需求覆盖审查、AI 代码审查等必检项必须全部有效通过，bugfix 另需回归命令与回归报告。
- 只有当前快照上的全部必检项通过，FCVM 才允许完成；代码、任务或策略变化会立即使旧 PASS 失效。缺少唯一工作区、未配置 Runner 命令、快照变化或旧 PASS 都会明确阻断，数据库触发器提供 fail-closed 兜底。
- Runner 只执行桌面用户在策略中显式配置的受信命令：参数不经过 shell，工作目录必须位于绑定的工作区内，以当前操作系统用户权限运行。它是受控执行与验证，不是恶意代码沙箱，也不替代人工审核。

详细规则见 [交付门禁](docs/delivery-gate.md)、[FCVM 架构](docs/fcvm-architecture.md) 与 [FCVM 自动触发 V2](docs/fcvm-auto-trigger-v2.md)。

### 证据、Git 与审计回滚

- 证据时间线支持笔记、链接与文件附件；附件只能通过桌面界面添加，单文件上限 25MB，复制到数据目录并记录 SHA-256、大小与 MIME。
- 任务树继承 Git 仓库绑定，只通过 `execFile('git', ...)` 执行只读命令并记录提交元数据，不经过 shell。
- 所有写操作都会审计来源（ui / rest / mcp）、操作者、动作、摘要与可选快照。任务相关操作保存聚合快照，可在日志页预览差异并回滚；与当前状态冲突的回滚会被拒绝。证据、Git、日志、验收提交与问题验证记录属于事实，不参与回滚。

### 桌面体验与自动更新

- 托盘、到期提醒、API 令牌查看 / 轮换、本地端口、数据目录与即时备份、侧栏活动计数；侧栏只统计待办 / 进行中任务、未归档风暴和未结束认知会话，数量为 0 时隐藏。
- 自动更新：启动后及每 24 小时并发探测 GitHub 与 GitCode 的 Release，取可达源中的最高稳定版本，按响应延迟选择下载源并在失败时回退；下载与启动安装前均校验 SHA-256，并对双源哈希交叉核对。可在设置中切换更新源或关闭自动检查。
- 资源 → 技能展示内置 `flowtask` Skill，提供可聚焦目录、完整原文复制与确定性 `flowtask-skill.zip` 下载，并与 MCP 页一键安装共用源文件；技能页只读，不接收任意文件或保存路径。
- 启动页在主框内提供不超过 5° 的景深倾斜与背景视差；鼠标离开、取消、失焦、隐藏、减少动态、启动失败或恢复时会复位，5° 不应用到失败提示或普通工作页。
- Windows 安装程序使用 WPF 液态玻璃外壳内嵌 NSIS 引擎：提供准备、安装中、完成、失败四态，安装中禁止关闭，展示真实阶段与退出码、公开日志、重试和可选启动；安装、升级、卸载、快捷方式、进程关闭、MCP 桥保护与数据保留仍由 NSIS 执行。

## 思维导图

### FCVM 认知虚拟机

<p align="center">
  <a href="docs/diagrams/fcvm-mindmap.svg"><img src="docs/diagrams/fcvm-mindmap.svg" alt="FCVM 认知虚拟机思维导图：定位、内环只读投影、外环五阶段循环、自动触发 V2、状态与持久化、硬边界" width="100%"></a>
</p>

### FCVM Delivery Gate 交付门禁

<p align="center">
  <a href="docs/diagrams/fcvm-delivery-gate-mindmap.svg"><img src="docs/diagrams/fcvm-delivery-gate-mindmap.svg" alt="FCVM Delivery Gate 思维导图：定位、策略、检查项、快照与失效、生命周期、证据与修复闭环" width="100%"></a>
</p>

点击图片可查看原始 SVG。完整规则见 [FCVM 架构](docs/fcvm-architecture.md)、[FCVM 自动触发 V2](docs/fcvm-auto-trigger-v2.md) 与 [交付门禁](docs/delivery-gate.md)。

## 快速开始

### 安装 Windows 版

Windows 10/11 x64。前往 [GitHub Releases](https://github.com/lanlan0811/FlowTask/releases/latest) 下载最新安装包 `FlowTask-<版本>-x64.exe`；[GitCode Release](https://gitcode.com/lan0811/flowtask/releases) 同步发布安装包、`.sha256` 与完整发布说明。

运行安装向导并按需选择安装位置。可用同版本的 `.sha256` 文件核对安装包哈希。首次启动会在本机生成数据目录与 API 令牌；自动更新默认开启，可在「设置」中切换更新源或关闭。

新版安装向导会显示准备、安装中、完成或失败状态；新安装默认当前用户，可选择所有用户，并可在“默认安装 / 自定义安装”之间选择安装目录。`/S`、`/D=`、`/currentuser`、`/allusers` 与更新器参数按原意转发给内嵌 NSIS，静默模式不显示界面。

### 从源码运行

环境要求：Node.js >= 22.12、npm >= 10、Windows 10/11；Git 关联功能需要本机安装 `git`。

```bash
npm install
npm run dev
```

`npm install` 会准备 Electron，并通过 `scripts/setup-native.cjs` 检查 `better-sqlite3` 的 N-API 预构建二进制；测试与开发统一使用 Electron 内置 Node 运行。

## 接入外部 AI

FlowTask 提供本地 REST 与 MCP（`stdio` / Streamable HTTP）。MCP 固定为 8 个工具：

| 工具 | 用途 |
| --- | --- |
| `get_next_task` | 读取下一个可执行任务及路径（只读） |
| `query_tasks` | `detail` / `tree` / `list` 查询 |
| `manage_tasks` | `create` / `update` / `move` / `set_dependencies` / `update_criteria` / `report_progress` |
| `submit_acceptance` | 提交任务级验收；失败时自动生成问题 |
| `manage_issues` | `list` / `get` / `create` / `verify` |
| `record_evidence` | `note` / `link` / `git_commit` |
| `manage_brainstorms` | `list` / `get` / `create`（仅用户已给出种子时）/ `propose_nodes`（之后外部只能提议） |
| `manage_delivery_gate` | `get_request` / `start_validation` / `submit_check_result` / `submit_review` / `get_status`（只提交证据、读取状态） |

推荐调用顺序：`get_next_task` → 阅读任务详情与验收标准 → `manage_tasks(in_progress)` → 执行中持续 `report_progress` → `record_evidence` → `submit_acceptance`；失败生成的问题修复并验证后，重新提交验收。任务级完成后按回执中的 `deliveryGate` 继续交付验证，任务完成不等于交付完成。完整说明见 [MCP 工具参考](docs/mcp-tools.md)。

FlowTask MCP 工具必须严格串行：一轮只发起一个调用并等待结果；禁止并行、批量或循环轰炸。服务端也按 HTTP 会话或 stdio 桥实例做单飞保护，在途调用期间的新调用会立即返回 `CONCURRENT_CALL_REJECTED`，不排队、不执行；遇到拒绝、超时或暂时失败时先等待并只读确认，禁止立即重试或重复创建。

在桌面端「MCP 配置」页可生成 `stdio` 与 Streamable HTTP 两种配置，并一键接入 Trae CN、DSH、Codex（ChatGPT）及其 `flowtask` Skill：

MCP 配置页同时提供随当前传输方式生成的“给其他外部 AI 的配置提示词”，可复制粘贴给尚未接入的 Agent；提示词不包含令牌、配置秘密或可执行路径。需要查看或保存 Skill 文档时，可打开“资源 → 技能”页复制原文、保存 `flowtask-skill.zip` 或前往 MCP 配置页一键安装。

| Agent | MCP 配置 | Skill |
| --- | --- | --- |
| Trae CN | `%APPDATA%\Trae CN\User\mcp.json` | `%USERPROFILE%\.trae-cn\skills\flowtask\SKILL.md` |
| DSH | `%DSH_HOME%\profiles\desktop\cordis.patch.yml`（`DSH_HOME` 默认 `%USERPROFILE%\.dsh`） | `%USERPROFILE%\.dsh\skills\flowtask\SKILL.md` |
| Codex（ChatGPT） | `%CODEX_HOME%\config.toml`（默认 `%USERPROFILE%\.codex`） | `%CODEX_HOME%\skills\flowtask\SKILL.md` |

一键接入只更新 FlowTask 自己的条目，保留其他 MCP 服务器与自定义配置；无法安全局部更新时会提示冲突而不写入。写入或安装后按页面提示新开对话，必要时完全退出并重启对应客户端。

- `stdio`：Electron 可执行文件 + `ELECTRON_RUN_AS_NODE=1` 启动桥进程。配置本身不写入令牌，桥按 `FLOWTASK_DATA_DIR` 读取 `config.json`，再通过本地 REST 调用主进程。
- Streamable HTTP：`http://127.0.0.1:<实际端口>/mcp`，请求头携带 Bearer 令牌。实际端口以运行时为准，可在 `server.json` 或设置页查看。

## 数据与安全

- **数据留在本机**：数据目录默认是 Electron `userData`，可用 `FLOWTASK_DATA_DIR` 覆盖；新版只使用 `flowtask-v2.db`、`config.json`、`server.json`、`artifacts/`、`backups/`、`updates/`，旧版数据库与文件不读取、不写入、不迁移。启动时如有待应用迁移，会先做一致性备份再在事务中执行。
- **本地接口需要鉴权**：REST / MCP 只监听 `127.0.0.1`；除 `GET /health` 外，`/api/*` 与 `/mcp` 都需要 `Authorization: Bearer <token>`（也兼容 `x-flowtask-token`）。令牌首次启动生成，可在设置页查看、复制、轮换；轮换后旧令牌立即失效。
- **Electron 安全基线**：启用 `contextIsolation`、`sandbox` 与 CSP，关闭 `nodeIntegration`；只暴露白名单 IPC，校验参数 schema 与来源窗口；禁止任意导航和 webview 附加，外链只允许 http/https 并交给系统浏览器；拒绝渲染层权限请求。
- **输入与执行边界**：IPC、REST、MCP 的跨边界输入统一使用 Zod 校验并限制请求 / 响应大小；Git 只以固定只读子命令调用；更新器只访问白名单 HTTPS 域名、预期 Release 路径与附件名，并在哈希不一致时拒绝安装。
- **调用可观测**：所有写操作记审计；REST / MCP 调用记录来源、工具 / 路由、客户端、耗时与结果，日志页支持筛选与游标分页，日志中不记录请求头令牌。

## 开发与测试

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 构建工作区包并启动 Electron + Vite 开发环境 |
| `npm run lint` | ESLint 全量检查（0 warning） |
| `npm run typecheck` | 构建工作区类型后逐包严格类型检查 |
| `npm test` | Vitest 领域 / 服务 / 契约测试（真实 SQLite、Git 与子进程） |
| `npm run test:e2e` | 构建后运行 Playwright Electron E2E |
| `npm run build` | 构建全部包与桌面端 |
| `npm run package:win` | 构建并打包 Windows WPF 外壳 + 内嵌 NSIS 安装包到 `apps/desktop/release/` |

- 单测使用真实临时 SQLite、真实临时 Git 仓库与真实子进程 Runner，覆盖调度、验收、头脑风暴、审计回滚、FCVM、交付门禁与自动更新。
- 契约测试使用 Fastify inject、官方 MCP SDK 客户端、Streamable HTTP 真连接，以及以 Electron 可执行文件启动的 stdio 子进程冒烟。
- Electron E2E 走完整闭环：建树 → 批量拆解 → 模板 → 外部 REST / MCP 写入 → 验收与问题闭环 → 头脑风暴与生成 → FCVM / 交付门禁 → 自动更新 → MCP 一键配置。
- CI 在每次推送 `main` 时依次执行 lint、typecheck、`npm audit --omit=dev --audit-level=high`、单测、Electron E2E 与 build。`npm run package:win` 生成 `FlowTask-<版本>-x64.exe`。

详见 [开发与测试](docs/development.md)。

## 仓库结构

```text
package.json                 # npm workspaces 与根脚本
apps/desktop/                # Electron main / preload / React renderer
packages/contracts/          # Zod 契约、DTO、IPC 通道、错误码
packages/core/               # SQLite/Drizzle、领域服务、调度、审计回滚、门禁
packages/api/                # Fastify REST、8 个 MCP 工具、Streamable HTTP
packages/mcp-stdio/          # stdio 桥接进程（单文件 CJS）
scripts/                     # 安装与发布辅助脚本
docs/                        # 架构、领域规则与设计文档
e2e/                         # Playwright for Electron E2E
release/                     # release-<版本>.md 发布说明
.github/workflows/           # CI 与 Release workflow
```

## 文档

| 文档 | 内容 |
| --- | --- |
| [架构说明](docs/architecture.md) | 进程与调用链、数据目录、外部接口、安全基线、自动更新 |
| [领域规则](docs/domain-rules.md) | 任务树、状态机、验收、头脑风暴、证据、审计、门禁规则 |
| [头脑风暴设计](docs/brainstorm.md) | 阶段、草稿与版本、轮次、提议工作台、生成与追溯 |
| [DSH 插件与画布桥设计](docs/dsh-plugin-architecture.md) | 一键安装与配对、共享工作台、修订同步与安全边界 |
| [DSH Visualizer 设计与验收](docs/dsh-visualizer.md) | 实时/历史单一执行模型、去重关联键、SQLite 兜底与三视图 |
| [MCP 工具参考](docs/mcp-tools.md) | 8 个工具、推荐工作流、传输、鉴权与错误 |
| [FCVM 架构](docs/fcvm-architecture.md) | 双环架构、状态机、设计边界 |
| [FCVM 自动触发 V2](docs/fcvm-auto-trigger-v2.md) | 自动编排、控制权、恢复、幂等与限制 |
| [交付门禁](docs/delivery-gate.md) | 策略、检查项、快照、Runner、生命周期与验证 |
| [桌面外观说明](docs/appearance.md) | 壁纸、毛玻璃、配色预设、图片格式矩阵、存储与验收 |
| [开发与测试](docs/development.md) | 环境、脚本、测试分层、开发约定与发布流程 |

完整发布说明见 [Releases](https://github.com/lanlan0811/FlowTask/releases)，每个版本的说明同时保存在仓库的 `release/` 目录。

## 发布

版本号统一在 `package.json` 与各工作区中维护；每次版本发布先在 `release/release-<版本>.md` 写入发布说明。CI 在推送 `main` 后运行，全部通过后由 `.github/workflows/release.yml` 校验发布说明、构建 Windows NSIS 安装包与 SHA-256 校验文件并创建 GitHub Release，同时将安装包、校验文件与完整说明同步到 GitCode Release。具体流程见 [开发与测试](docs/development.md)。

## License

本项目基于 [MIT License](LICENSE) 开源。
