# 简程 FlowTask v2.4.3

v2.4.3 为 FlowTask 增加第三个一等 Agent：**Codex（ChatGPT）**。在「MCP 配置」页可以一键把当前配置写入 Codex 用户目录的 `config.toml`，并一键安装 `flowtask` Skill，无需手动编辑 TOML；既有 Trae CN、DSH 接入保持不变。

## 新增内容

### 1. Codex（ChatGPT）MCP 一键配置

- 统一按解析后的 Codex 用户目录定位：明确设置 `CODEX_HOME` 时使用该目录，否则使用 `%USERPROFILE%\.codex`。MCP 写入 `<codexHome>/config.toml`，Skill 写入 `<codexHome>/skills/flowtask/SKILL.md`。
- 新建条目使用 Codex 原生 TOML：stdio 写 `command`、`args`、`env`，Streamable HTTP 写 `url`、`http_headers.Authorization`，不写 Trae 的 `type` 或 JSON 字段；stdio 命令路径包含空格时可正常写入。
- 新增独立的 Codex TOML 适配器，运行时依赖 `toml-eslint-parser`。整份配置不重新序列化，只对 FlowTask 自己的语法节点做范围替换；保留其他 MCP 服务器、顶层配置（模型、provider、项目等）、注释、空行、换行风格、BOM、未知内容，以及 FlowTask 条目的开关、超时、工具策略等自定义选项；`env` 与 HTTP 头中的额外键只保留，不重写。
- 支持 `[mcp_servers.flowtask]`、`[mcp_servers]` 下 `flowtask = { ... }` 内联表、`env` / `http_headers` 的内联表或子表，以及只存在子表时的隐式父表；键名按 TOML 解析后的名称匹配，更新时输出规范键名。父级内联表、散落的 dotted assignment、数组表等无法证明可安全局部修改的写法会明确显示“存在冲突”并拒绝写入。
- 状态区分：无条目 `not_configured`；必要字段全部匹配 `configured`；缺字段、值变化、旧端口/令牌或残留另一传输方式字段为 `outdated`；`enabled = false` 为 `disabled`，点击启用写回 `true`；不可解析、根或字段类型错误为 `invalid`；不安全的既有写法为 `conflict`。
- 切换 stdio 与 HTTP 时清理不适用的旧传输字段。写入后重新解析并核对必需字段、`enabled` 与除 `mcp_servers.flowtask` 外的语义与原文完全一致，验证失败绝不落盘；继续使用既有防符号链接、大小限制、原文件并发修改检查与原子替换。
- 成功写入提示需完全退出并重启 ChatGPT/Codex 后生效；重复配置不重写文件并显示“已是最新”。

### 2. Codex Skill 一键安装与界面

- Skill 安装到 `<codexHome>/skills/flowtask/SKILL.md`；`<codexHome>` 已存在而 `skills` 或 `flowtask` 目录不存在时按需创建。`skills`、`flowtask`、`SKILL.md` 任一为符号链接、Junction 或文件时拒绝写入。
- 复用现有模板校验、归属标记、冲突检测、内容比较、重复安装、旧版本更新、保留 Skill 目录其他文件与原子写入逻辑；不写 `.agents/skills`，不改动 `.codex/skills/.system`。缺少 Codex 根目录时显示“未检测到”，不会自动创建；安装成功提示准确的 Skill 路径并说明请新开一个 Codex 对话，若未出现再完全退出并重启 Codex。
- 「MCP 配置」页的概览与弹窗由后端列表驱动，自动显示第三项“Codex（ChatGPT）”，数量由 2 个变为 3 个；使用 lucide 的 `Bot` SVG 图标（无 emoji），显示准确描述与配置路径。HTTP 令牌警告、写入范围说明及“先 MCP 后 Skill”提示同样适用于 Codex。
- README 与开发文档同步三 Agent 接入说明、路径、`CODEX_HOME` 解析、TOML 编辑与安全边界。

## 兼容与升级

- 版本号从 `2.4.2` 升级到 `2.4.3`，根与全部 workspace 的 `package.json`、`package-lock.json` 及运行时版本回退值保持一致。
- 不新增数据库迁移（仍为 `0004_delivery_gate`）；不新增 MCP 工具（仍为 8 个），不新增 REST API；`McpAgentId` 联合类型仅增加 `codex`，IPC 与既有返回结构保持兼容。
- 既有 Trae CN 与 DSH 的设置、配置与 Skill 行为保持不变。升级本身不会改动任何 Agent 配置或自动安装 Skill，只有用户在「MCP 配置」页显式点击才会写入。
- 未检测到 Codex 用户目录时该项显示不可用；不会自动创建 `<codexHome>`。配置只更新 FlowTask 自己的条目，其他 MCP 与自定义选项保留。

## 验证

以下为最终源码树（版本 2.4.3）实际运行的本地结果：

- `npm run lint`：通过，0 warning。
- `npm run typecheck`：contracts / core / api / mcp-stdio / desktop 全部通过。
- `npm audit --omit=dev --audit-level=high`：`found 0 vulnerabilities`。
- `npm test`：39 个测试文件通过、1 个跳过（既有 `updater-live`）；**303 项通过、1 项跳过**（304 项）。新增 `mcp-agents.test.ts` 14 项 Codex 用例（共 28 项）与 `agent-skills.test.ts` 4 项 Codex 用例（共 13 项），覆盖状态矩阵、轮换、切换传输、内联表/子表/隐式父表、冲突与无效形态、链接与缺失目录、`CODEX_HOME`、幂等、令牌不泄漏及 Skill 路径/创建/更新/冲突/`.system` 与 `.agents` 边界。
- `npm run build`：通过（包含在 `npm run test:e2e` 的预构建中）。
- `npm run test:e2e`：**最终完整重跑 15 passed**（2.9 分钟）。其中 `e2e/mcp-agent-config.spec.ts` 在临时 HOME 中验证 Trae CN、DSH、Codex 三 Agent 的 MCP 与 Skill 一键接入，断言 Codex `config.toml` 原生 TOML 内容、成功提示、状态徽标、`.codex/skills/flowtask/SKILL.md`、未写 `.agents/skills` 且 `.system` 哨兵不变。补充：一次全量运行在既有 `delivery-gate.spec.ts` 首用例出现 Playwright 点击超时（与改前 v2.4.2 基线的既有现象相同），隔离该 spec 6/6 通过，完整重跑 15 passed；未修改该既有门禁用例。
- `npm run package:win`：成功生成 `FlowTask-2.4.3-x64.exe`（**132,396,450 字节**），FileVersion 与 ProductVersion 均为 `2.4.3`。本次本地安装包 SHA-256 为 `6B801BD7BCFF45D0C7CDD483A1DF9B54C67873F6BF80002B41A014FD91D33349`；NSIS 构建不是逐字节可复现，正式下载请以 Release 附件同名 `.sha256` 为准。另用临时数据目录启动 `win-unpacked` 打包产物冒烟：服务 `server.json` 正常生成，`/health` 返回 HTTP 200 且 `version=2.4.3`。
- 真实配置只读副本验收：以本机 `~/.codex/config.toml`（3461 字节）的临时副本执行适配器，原文件 SHA-256 与修改时间保持不变，真实 Skill 未被触碰；副本上 stdio 一等写入、重复配置不改字节和修改时间、切换 HTTP、语义除 `mcp_servers.flowtask` 外与原配置一致，且只在该临时副本安装 Skill。原配置的 12 个顶层键与其他 MCP 服务器 `node_repl` 均保留。
- 基线与复现：v2.4.2 基线 lint/typecheck 通过、单测 285 通过 / 1 跳过；在旧实现上新增的 Codex 用例复现失败（`viewFor` 读取缺失的 Codex 信息），旧 desktop 构建运行扩展 E2E 时概览仅显示 2 个（Trae CN、DSH），均无 Codex；实施后单测 303 通过 / 1 跳过、E2E 15 passed。未发现新增 unsafe 内容或 emoji 图标。

发布由 `.github/workflows/release.yml` 在 CI 对最终 main 提交全绿后执行：构建 `FlowTask-2.4.3-x64.exe` 与 `.sha256`，发布 GitHub Release 并同步 GitCode；tag 指向通过 CI 的最终 main 提交。
