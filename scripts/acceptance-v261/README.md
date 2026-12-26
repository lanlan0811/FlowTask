# v2.6.1 非功能验收审计

这些脚本都是真实 Electron、隔离数据目录的发布验收证据，不注册为 Playwright 测试，不占 E2E 数量。脚本失败时以非零退出码结束。

```powershell
# 1. 布局：1180×720 / 1366×705 / 1440×920，11 个页面 + 新建根任务弹层
node scripts/acceptance-v261/layout-audit.mjs

# 2. 对比度：浅/深 × 6 配色 × 真实高清/纯黑/纯白壁纸 × blur 0/16/32 + 毛玻璃关
node scripts/acceptance-v261/contrast-audit.mjs

# 3. 稳定 20 秒采样 Performance/TaskDuration、ScriptDuration 与 JSHeapUsedSize
node scripts/acceptance-v261/performance-audit.mjs

# 4. 共享头脑风暴孤岛的液态隔离计算样式 / 浅深截图
node scripts/acceptance-v261/island-audit.mjs

# 5. 先 npm run package:win；再对打包态做真实 Windows 登录项 / 隐藏启动 / 第二实例验收
node scripts/acceptance-v261/packaged-autostart-smoke.mjs
```

- 输出目录：`.dsh/evidence/v2.6.1/{layout,contrast,performance,island,packaged-autostart.json}`（本地验收产物，不随提交）。
- `layout-audit.mjs` 检查三个视口的文档/正文横向溢出、可见控件越界，以及新建根任务 dialog 是否完整在视口内；任一失败即非零退出。
- `contrast-audit.mjs` 同时断言正文 ≥4.5:1、按钮文字 ≥3:1、焦点环令牌对真实采样背景 ≥3:1。`@napi-rs/image` 的 PNG `rawPixels()` 是 3 字节 RGB；v2.6.0 审计误按 4 字节索引，v2.6.1 已修正为 RGB stride 并重新测得 720 个样本。
- `performance-audit.mjs` 要求稳定后主线程任务占比 <5%、脚本占比 <3%、JS heap 增长 <8 MiB 且斜率 <2 MiB/min，并且运行中的液态动画只使用 transform/opacity（无主线程逐帧 JS）。
- v2.6.1 首次 layout 审计在 1180×720 的 logs 页面发现“查看”操作越出视口；已用 ≤1250px 的日志表响应式规则修复后复跑 36 个页面/弹层全通过。
- `island-audit.mjs` 校验 `.ft-appearance-island` 内的按钮/错误态卡片/输入探针不再命中 v2.6.0 液态渐变、阴影与 transform 过渡，同时主界面卡片仍有液态渐变。
