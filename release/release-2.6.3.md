# 简程 FlowTask v2.6.3

本次是界面与通知可观测性升级版本：重排设置页、日志页与启动界面，启动界面从首帧同步已保存外观与液态玻璃；补齐通知日志；DSH 插件取消版本兼容声明。不新增 REST 路由或 MCP 工具，E2E 仍为 5 条用户旅程。

## 设置页与日志页布局

- **设置页**：9 个分区归入「界面与性能 / 连接与自动化 / 数据与系统」三组，宽屏使用约 236px 粘性导航与限宽内容栏，小屏可换行；每个分区使用统一图标、标题、说明与状态徽标面板头，设置行和操作区对齐，长路径/备份名安全换行；补全 tab/tabpanel 关联和方向键、Home、End 键盘切换，保留 `?section=` 深链。
- **日志页**：页头合并标题、日志说明、标签计数胶囊与刷新按钮；筛选区改为可换行栅格并显示当前筛选摘要，保留全部 URL 筛选状态；审计与外部调用表格自适应列宽、摘要换行，1180×720 起无文档横向溢出，操作列稳定可达。
- **通知日志**：改为统一时间线，显示到期提醒 / FCVM 升级提醒徽标、标题、正文、关联任务、触发时间以及查看任务/查看会话入口；支持按通知类型和关联任务筛选（`noteKind` / `noteTask`），刷新仍保留。

## 启动界面与液态玻璃

- 新增只读 `appearance.bootstrap` IPC：首次渲染前从主进程已加载的 `config.json` 读取外观偏好摘要，主题、配色、毛玻璃开关/模糊度、壁纸选择和适配方式在启动等待页首帧生效；后台就绪后由既有 `AppearanceProvider` 无缝接管，不暴露令牌或路径。
- 启动等待页重做为全窗液态光层与双栏玻璃工作台：BrandMark 品牌区、主标语、本机/SQLite/127.0.0.1 标签；右侧显示真实启动阶段、三阶段轨道（数据与数据库 → 本地 API / MCP → 画布桥与认知运行时）以及恢复/重启/失败/blocked 对应操作。
- 毛玻璃开关仍只控制唯一共享背景模糊：开时 1 个 `backdrop-filter` 背板，关时 0 个但液态层材质保留；遵循 `prefers-reduced-motion`，无逐帧 JS。保留 `backend-gate` 等既有 `data-testid`、ARIA 与错误恢复入口。

## 通知日志修复

- 补齐 FCVM 升级系统通知的持久化记录；与到期提醒共同写入通用 `notification_logs`（`kind` 为 `due` / `cognitive_escalation`，含 `title`、`body`、`taskId`、`sessionId`、`dueAt`、`firedAt`、`sourceEventId`）。同一到期任务/截止时间只记一次，同一 FCVM 事件 ID 幂等；通知关闭或平台不支持时不发送也不记录。
- 新增 **0012_notification_history** 数据库迁移：无损保留旧 `notification_logs` 到期记录并回填标题/正文；首次升级仍按既有流程自动备份。不新增 MCP 工具（仍 8 个）或 REST 路由。

## DSH 插件取消版本兼容

- `flowtask-brainstorm-dsh` 删除 `engines.dsh`，且没有 `@deepseek-ai/dsh*` peerDependencies 版本范围。按 DSH 规则，无任何此类版本声明时插件可在任意版本加载；FlowTask 侧的 `enginesDsh` 改为可空并移除旧硬编码范围，插件页显示“不声明 DSH 版本范围”，仅在第三方清单确有范围时保留通用提示。
- 在隔离 `DSH_HOME` + 隔离 user-data 下用 DSH Desktop 官方 CLI 对 DSH `0.4.0-alpha.2` 实测：带旧两线上界的对照包被拒绝（`incompatible-version`），去声明的 2.6.3 候选安装成功、bundle enabled、安装后无 `engines`，真实页面出现“FlowTask 头脑风暴”侧栏入口且无“不兼容”。未写真实 DSH profile。不对未实测的 DSH 版本作功能承诺。

## 升级说明

- 从 FlowTask 2.6.2 升级：安装 2.6.3 后首次启动会先自动备份数据库并应用 0012 通知历史迁移；设置、外观、任务、日志与 DSH 配对凭据保留。升级后可在「接入与配置 → DSH 插件」重新安装/更新随包插件。
- Windows 10/11 x64；安装包与 `.sha256` 同时发布于 GitHub Release 与 GitCode Release。

## 验收

- 本地全量：lint、typecheck、build、`npm audit --omit=dev --audit-level=high`（0 vulnerabilities）、全量 Vitest **100 passed | 3 skipped（103 文件）；554 passed | 3 skipped（557 项）**、E2E 预算 **5 文件/5 用例**、完整 Electron E2E **5 passed**。
- v2.6.3 非功能审计：ui-layout 53 张截图 / 47 页面样本 / 6 启动样本，溢出与控件越界 0；设置对比度 72 状态 864 样本、日志对比度 72 状态 1656 样本、启动 24 状态 25 张截图，`failures=0`（最小文字对比分别为 4.6406 / 4.6406 / 4.5664）；既有 performance-audit 41 样本 `violations=0`。
- Windows 打包：`FlowTask-2.6.3-x64.exe`，FileVersion 2.6.3 / ProductVersion 2.6.3；win-unpacked `resources/resources/dsh-plugin` 为 2.6.3 且无 `engines`；隔离打包态 `/health` 返回 `version=2.6.3`。详细证据见 [v2.6.3 验收记录](docs/v2.6.3-acceptance.md)。
