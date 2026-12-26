# v2.6.3 非功能与 DSH 验收脚本

这些脚本使用真实 Electron / 真实隔离 DSH，不注册为 Playwright E2E，不占 E2E 数量。失败时以非零退出码结束；产物写入 `.dsh/evidence/v2.6.3/`（本地产物，不随提交）。

```powershell
# 1. 三视口 × 设置 9 分区/日志 3 标签/启动等待/深色，共 53 张截图 + report.json
node scripts/acceptance-v263/ui-layout-audit.mjs

# 2. 设置页对比度：浅/深 × 6 配色 × 3 壁纸 × 毛玻璃开/关 = 72 状态 864 样本
node scripts/acceptance-v263/contrast-settings-audit.mjs

# 3. 日志页对比度：同一矩阵 × 审计/通知两标签 = 1656 样本
node scripts/acceptance-v263/contrast-logs-audit.mjs

# 4. 启动界面：24 状态（浅/深 × 6 配色 × 毛玻璃开/关）截图/度量/对比度 + 坏库失败态
node scripts/acceptance-v263/startup-audit.mjs

# 5. DSH 隔离 CLI 对照：旧上界拒绝、去声明 2.6.3 接受
node scripts/acceptance-v263/dsh-version-audit.mjs

# 6. 隔离 DSH_HOME 真实页面加载侧栏入口（先跑 5）
node scripts/acceptance-v263/dsh-live-load-audit.mjs

# 7. 先 npm run package:win；再对 win-unpacked 隔离数据目录做 /health 2.6.3 冒烟
node scripts/acceptance-v263/packaged-smoke.mjs
```

## v2.6.3 最终实跑结果

- `ui-layout-audit`：53 张截图，`pageResults=47`，`startupSamples=6`，文档/内容溢出与控件越界均为 0。
- `contrast-settings-audit`：72 状态、864 样本、`failures=0`，最小正文对比 **4.6406**（阈值 4.5）。
- `contrast-logs-audit`：72 状态、1656 样本、`failures=0`，最小正文对比 **4.6406**。
- `startup-audit`：24 状态、25 张截图、`failures=0`，最小文字对比 **4.5664**；毛玻璃开共享 `backdrop-filter` 1 个、关 0 个；液态层 1 个；reduced-motion spinner `animationName=none`；坏库失败态 `phase=failed` 且重试可见。
- `dsh-version-audit`：旧两线上界对照包被官方 CLI 拒绝（status 1，incompatible），去声明 2.6.3 候选退出 0、`bundleEnabled=true`、`installedVersion=2.6.3`、无 `engines`/无 DSH peer；`dsh-live-load-audit` 真实页面有 `FlowTask 头脑风暴` 入口、`hasIncompatibleText=false`、boot entries 102 项含该插件。
- `packaged-smoke`：win-unpacked 隔离数据目录 `/health` HTTP 200，`version=2.6.3`。
- 另跑既有 `scripts/acceptance-v261/performance-audit.mjs`：41 样本，主线程忙占比 0.747%，script 0.0073%，heap +14,256 B，4 个液态动画仅 transform，`violations=0`。

## 已修复的审计发现

- 设置页对比度首轮发现页眉小标签在纯黑壁纸仅 2.27、深色导航分组标题 3.93 → 改实底/次要文字色，复测 0 失败。
- 日志页首轮发现筛选标签/摘要/空态/表头低于 4.5 → 改为次要文字色并修正小字链接背景采样（取父行背景），复测 0 失败；1366 宽集成表状态徽标重叠 → 改 auto 表格布局。
- 启动页首轮 `.ft-startup__stepstate` 完成态绿色字在浅色紫主题仅 3.60 → 改次要文字色，复测 0 失败；`backdropCount` 首轮误计 `webkitBackdropFilter` undefined，修正为回退 `'none'`。
