# v2.6.4 非功能与升级验收脚本

这些脚本使用真实 Electron 与隔离数据目录，不注册为 Playwright E2E，不占用 E2E 数量（仍为 5 个文件 / 5 项）。产物写入 `.dsh/evidence/v2.6.4/`（本地产物，不随提交）。任一断言失败返回非零退出码。

## 前置

```powershell
npm run build:packages
npm run build -w apps/desktop
```

## 1. 侧栏折叠、选中行对比度与可达性（24 状态）

```powershell
node scripts/acceptance-v264/ui-audit.mjs
```

- 2 主题 × 6 配色 × 玻璃开关 24 个真实渲染状态；每状态在 1366×705 打开选中任务页。
- 检查选中行唯一 `aria-current=page`、实色高对比选中底与文字、左侧强调、700 字重、状态点描边、徽标反转；悬停后底色/文字不变，新建子任务按钮出现且可 Tab 聚焦（2px 白色/深色焦点环）；未选中行保持原样式。
- 检查侧栏默认展开（248px）、折叠后 72px 且主内容区同步获得 176px、路由与页面实例不变（不重载）、品牌/新建任务/9 个导航图标/当前页标识/展开按钮都可达；导航折叠后补全 `aria-label` 与 `title`；折叠按钮可 Tab 聚焦并用 Enter/Space 切换；损坏的 localStorage 回退为展开。
- 首/末状态额外在真实窗口上放宽最小尺寸，验证 1000px 自动紧凑 72px 与手动折叠不叠加、700px 既有隐藏规则；刷新后保持折叠状态。
- 报告：`.dsh/evidence/v2.6.4/ui/report.json`；截图 `selected-*.png`、`selected-action-focus-*.png`、`sidebar-collapsed-*.png`、`sidebar-narrow-*.png`。

## 2. 启动页景深、卡片悬浮与失败态（24 状态）

```powershell
node scripts/acceptance-v264/startup-audit.mjs
```

- 使用隔离数据与 `FLOWTASK_BACKEND_TEST_FAULT` 延迟等待，在 1366×705 视口定格真实启动工作台（适配本机 1366×768 屏幕，避免超出桌面的窗口被系统钳制）；24 个主题/配色/玻璃组合逐个检查。
- 光标在主框右上移动时玻璃主框倾角随方向变化、合成倾角 ≤1.5°、背景光层反向位移并带边缘补偿缩放、主框布局尺寸不变、无横向溢出；`prefers-reduced-motion` 与粗指针不启用；空闲 650ms 内 `requestAnimationFrame` 调用数为 0。
- 步骤卡片悬浮上移 2px、只影响当前卡片、不缩放文字、加强描边/底色/阴影；代表状态额外检查品牌区与底部标签。离开主框、失焦后主框/光层/卡片全部回正，无残留变量。
- 对正常画面做真实截图像素中位色采样，核对 11 类启动文字的对比度 ≥4.5；毛玻璃开关对应 1/0 个 `backdrop-filter` 背板。
- 损坏数据库进入 `failed` 失败态：不启用倾斜、不响应悬浮、重试按钮可见。
- 报告：`.dsh/evidence/v2.6.4/startup/report.json`；截图 `startup-*.png`、代表状态 `startup-tilt-*.png` / `startup-step-hover-*.png` / `startup-brand-hover-*.png` / `startup-facts-hover-*.png`、`startup-failed.png`。
- 调试子集：`$env:FLOWTASK_AUDIT_STATES='dark-jade-noglass'; node scripts/acceptance-v264/startup-audit.mjs`。

## 3. v2.6.3 → v2.6.4 备份与迁移演练

先用历史迁移 0000–0012 构建 v2.6.3 结构的旧库夹具（与 Core 迁移单测同源的 0012 结构，不改动当前 `win-unpacked`）：

```powershell
node scripts/acceptance-v264/migration-fixture.mjs
```

- 只执行 0013 之前的历史迁移语句并写入 `__flowtask_migrations`；注入旧已通过/已取消门禁（含取消检查记录）与旧默认/自定义/终态认知会话。
- 产物留在 `.dsh/evidence/v2.6.4/migration/fixture-v263-data` 与 `fixture-report.json`，供打包后的 v2.6.4 程序升级使用。

打包后运行：

```powershell
npm run package:win
node scripts/acceptance-v264/packaged-smoke.mjs
```

- 复制旧库夹具到新的隔离数据目录，启动 `win-unpacked` 的 v2.6.4 程序；核对 `/health=2.6.4`、升级前自动备份仍为 0012 旧库、迁移包含 0013、旧通过/取消门禁回填终态锁且 `cancelled_at` 补齐、升级后不为终态根任务补开新 run。
- 核对 FCVM 会话：暂停/升级处理的旧默认会话预算升为 5 且状态不变；终态历史与自定义策略保持不变。
- 通过打包态 `/api/mcp/tools` 核对仍为 8 个工具且 `manage_tasks` 含 `bind_git_repo`、`manage_delivery_gate` 含 `bind_workspace`；记录随包 DSH 插件版本/文件数、`app.asar`、安装包大小与 SHA-256、程序 FileVersion/ProductVersion。
- 报告：`.dsh/evidence/v2.6.4/packaged-smoke/report.json`。

## v2.6.4 最终实跑结果

- `ui-audit`：24 状态，`failures=0`；选中标题/正文/徽标/进度/悬停按钮最小对比 **6.5066:1**；展开 248px、折叠 72px、主区 +176px；1000px 自动紧凑与手动折叠可切换，700px 按既有规则隐藏，刷新后折叠保持。
- `startup-audit`：24 状态 + 失败态，`failures=0`；最小文字像素对比 **4.5041:1**；倾角随方向且 ≤1.5°，离开/失焦回正，减少动态效果不倾斜/不上浮，空闲 650ms rAF=0。
- `migration-fixture` + `packaged-smoke`：`failures=[]`；/health=2.6.4，备份保留 0012 旧库并应用 0013，旧通过/取消终态锁保留且不补开新 run，暂停/升级旧默认会话预算 5 次且状态不变，终态历史与自定义不变，打包态 8 个工具含 `bind_workspace` / `bind_git_repo`。

详细记录见 `docs/v2.6.4-acceptance.md` 与各报告 `report.json`。
