# DSH 插件 UI 视觉验收

`visual-audit.mjs` 用隔离的 FlowTask 开发构建与隔离的 DSH Desktop 验证 `flowtask-brainstorm-dsh` 的真实页面。它不是 Playwright E2E 文件，不计入 E2E 预算。

## 前置

- 已执行 `npm run build`，存在桌面渲染层与 DSH 插件构建产物。
- 本机可启动 FlowTask 开发构建与 DSH Desktop；默认路径为 `D:\dsh\DeepSeek Harness.exe`。
- 存在可复制的隔离 DSH profile 模板，默认取 `.dsh/evidence/v2.6.2/dsh-040/dsh-home`。

路径可通过环境变量覆盖：`DSH_EXECUTABLE`、`DSH_CLI_PATH`、`DSH_TEMPLATE_HOME`、`DSH_PRIOR_USER_DATA`。

## 运行

```powershell
$env:KEEP_DSH_HOME = '1' # 可选：保留隔离 profile 便于排查
node scripts/acceptance-dsh-ui/visual-audit.mjs
```

脚本会：

1. 以临时 `FLOWTASK_DATA_DIR` 和 userData 启动 FlowTask，创建一条归档风暴和一条进行中风暴，并为进行中风暴添加待审提议。
2. 在 FlowTask 的 DSH 插件页生成一次性配对码。
3. 以隔离 `DSH_HOME` 安装本地插件，启动真实 DSH 并连接 CDP。
4. 打开 FlowTask 面板，完成官方配对流程，依次截取配对、风暴大厅、工作台、窄面板抽屉、深色主题和离线状态。
5. 检查面板/主要容器的横向溢出、关键令牌对比度与插件相关控制台错误，写出 `.dsh/evidence/dsh-ui/report.json`。

测试期间会短暂显示一个隔离的 DSH 窗口；脚本结束后关闭自己启动的进程，并清理隔离临时目录。它不会改写真实 DSH profile、真实 FlowTask 数据或真实凭据。
