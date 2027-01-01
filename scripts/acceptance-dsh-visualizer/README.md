# DSH Visualizer 真实页面验收

该目录包含两类隔离验收脚本，均使用临时 `DSH_HOME` 和独立 DSH userData，不接触真实用户 Session 或 profile。

## 前置

- 已构建两个 DSH 插件：`npm run build:dsh`。
- 本机可启动 DSH Desktop，默认路径为 `D:\dsh\DeepSeek Harness.exe`。
- 存在可复制的隔离 profile 模板，默认取 `.dsh/evidence/v2.6.2/dsh-040/dsh-home`。

路径可通过环境变量覆盖：`DSH_EXECUTABLE`、`DSH_CLI_PATH`、`DSH_TEMPLATE_HOME`。

## 冒烟测试

```powershell
node scripts/acceptance-dsh-visualizer/smoke.mjs
```

安装两个 FlowTask 插件与夹具插件，验证 Visualizer 加载、Session 选择、实时待确认节点提交后不重复、检查器、时间轴和执行树，并保存真实页面截图。

## 视觉审计

```powershell
node scripts/acceptance-dsh-visualizer/visual-audit.mjs
```

脚本额外通过 `VISUALIZER_UI_AUDIT=1` 让夹具生成两条历史会话，截取宽/中/窄面板、浅/深色、流程图/时间轴/执行树与检查器共 10 张截图。它同时检查：

- 关键容器与页面无横向溢出；
- 关键文本令牌与状态胶囊对比度达到 WCAG AA；
- 截图视口宽度与预期一致；
- 截图全部成功且无插件相关控制台错误。

结果写入 `.dsh/evidence/v<版本>/visualizer-ui/report.json`，截图位于同目录。
