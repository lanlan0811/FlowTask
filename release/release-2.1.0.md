# 简程 FlowTask v2.1.0

本次更新聚焦外部 AI 接入体验：MCP 配置从设置页独立出来，并新增面向 Trae CN 与 DSH 的一键接入；同时补上 FlowTask 的 `flowtask` Skill，让 AI 知道何时以及如何调用 FlowTask MCP。

## 本次更新

### 独立的 MCP 配置页

- MCP 配置从设置页拆分为独立页面，入口位于侧栏“设置”上方；
- 保留 stdio 与 Streamable HTTP 两种配置的生成与复制；
- 增加 Agent 一键配置和 Skill 一键安装入口。

### MCP 一键配置

- 支持将当前选中的 stdio 或 Streamable HTTP 配置写入 Trae CN 与 DSH 的全局配置；
- Trae CN 写入 `%APPDATA%\Trae CN\User\mcp.json`，保留 JSONC 注释、尾随逗号、未知字段和其他 MCP Server，HTTP 条目不写入多余的 `type` 字段；
- DSH 写入桌面 profile 的 `cordis.patch.yml`，使用 DSH 原生 Connectors 的服务器行 `mcp-server-flowtask`，保留注释、`!!js` 表达式和块标量，可在 DSH Connectors 中查看和管理；
- 卡片显示已写入、需要更新、已停用、存在冲突、配置无效等状态；重复配置幂等，配置已是最新时不会改写文件；
- 只更新 FlowTask 自己的条目，不覆盖用户已有配置；遇到同名冲突、符号链接、非法配置或并发修改时拒绝写入并保留原文件；
- 写入采用原子替换并校验并发修改；HTTP 配置包含令牌时会给出提示，推荐不需要令牌的 stdio；
- Trae CN 的 stdio 命令路径包含空格时拒绝写入并提示改用 HTTP；
- Trae CN 写入后需完全退出并重启，DSH 会监听 profile 配置。

### AI 使用 Skill 一键安装

- 新增 `flowtask` Skill，frontmatter 包含触发场景说明，正文覆盖七个 FlowTask MCP 工具及标准工作流：领取/查询任务、更新状态、记录证据、提交验收、处理问题、头脑风暴；
- Skill 明确人工边界：人工复核标准、`fatal/serious` 问题、删除、回滚、模板、头脑风暴裁决等操作不能由 AI 通过 MCP 代做；未通过验收不能宣称完成；
- 支持一键安装到 Trae CN 与 DSH 的全局 Skill 目录：
  - Trae CN：`%USERPROFILE%\.trae-cn\skills\flowtask\SKILL.md`
  - DSH：`%USERPROFILE%\.dsh\skills\flowtask\SKILL.md`
- 重复安装幂等；FlowTask 管理的旧版本会显示“需要更新”；用户自建的同名 Skill 或带其他文件的目录会显示冲突，不覆盖也不删除；
- DSH 的 Skill 路径固定使用用户目录下的 `.dsh/skills`，不受 `DSH_HOME` 影响；
- MCP 配置和 Skill 安装是两个独立步骤；MCP 配置成功后会提示还需安装 Skill，AI 才会主动使用该 MCP。

## 验证与兼容

- `npm test`：78 个单元与契约测试通过，覆盖 MCP 与 Skill 的配置路径、状态识别、幂等、冲突、符号链接和并发写入保护；
- Electron E2E：3 个场景通过，包含在隔离临时目录中完成 MCP 与 Skill 一键安装；
- `npm run lint`、`npm run typecheck`、`npm run build` 与生产依赖审计全部通过；
- 从 v2.0.0 升级不需要数据库迁移，已有任务数据、备份与 MCP 配置不受影响；新功能均为显式点击触发，不会自动修改 Agent 配置。

## 安装

运行 `FlowTask-2.1.0-x64.exe`，按 NSIS 安装向导安装即可。安装包由 CI 通过后由 release workflow 构建并附加到本 Release。

开发或自行打包：

```bash
npm install
npm run build
npm run package:win
```

## 说明

- MCP 服务仍固定提供 7 个工具，没有新增或删除工具；
- Skill 是否被自动加载和调用取决于各 Agent 自身的 Skill 发现与选择机制；本版本保证文件写入其官方全局 Skill 目录、格式正确且内容可读；
- 一键配置/安装只覆盖 Trae CN 与 DSH，其他 Agent 暂未提供一键接入；
- 本版本包含 v2.0.0 之后的三个功能提交：`c83dfad`、`5e90a70`、`7091f86`。
