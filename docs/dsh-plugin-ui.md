# DSH 插件界面：FlowTask Glass Studio

本文记录 `flowtask-brainstorm-dsh` 的 DSH 专属界面层。它只改变 DSH 中的展示样式，不改变 Host 路由、凭据、画布桥协议、共享工作台组件或桌面端界面。

## 设计语言

DSH 插件采用 **FlowTask Glass Studio**：

- 用分层渐变、1px 内高光、柔和投影和主题色面表达玻璃质感，不对节点、卡片或侧栏逐卡使用 `backdrop-filter`。
- 所有新增样式都限定在 `.flowtask-dsh-scope` 内；工作台外观覆盖通过同一作用域命中，因此共享工作台在桌面端保持原样。
- 局部令牌统一使用 `--ftdsh-*` 前缀，由 DSH 的 `--dsw-alias-*` 语义令牌经 `color-mix()` 派生；画布继续使用既有 `--ft-branch-*` 分支色。
- 浅色与深色随 DSH 的 `data-ds-dark-theme` 切换；主题前景映射在两种主题下都达到 AA 对比度。
- 图标使用现有 `lucide-react` SVG 与 FlowTask 品牌 SVG，不引入位图、外部字体或 emoji。

## 界面组成

### 入口与状态页

`packages/dsh-brainstorm-plugin/src/ui.tsx` 提供纯展示组件，`client.tsx` 负责数据与回调：

- **配对页**：品牌区、两步配对说明、配对码输入、主操作、成功/失败信息条与安全说明。配对失败时保留输入并恢复按钮。
- **断线/不兼容页**：离线提供“重新检查”和“解除本机配对”，不兼容展示协议说明；连接恢复前不提交写入。
- **加载态**：带品牌标记和忙碌语义的完整状态页。

### 风暴大厅

- 顶部展示已连接状态，以及从现有 `brainstorm.list` 响应计算的进行中风暴数和待审提议总数。
- 左列列出风暴卡片：状态、阶段、节点数、待审提议、最近更新时间；整卡是单个按钮。
- 右列为新建表单：标题、种子想法、字符计数、主按钮和错误提示；宽面板下保持可见，窄面板下自然堆叠。
- 加载骨架、空状态、错误重试均使用真实数据状态，不伪造风暴。

### 工作台

不修改 `packages/brainstorm-workbench/src/BrainstormWorkbench.tsx`。DSH 样式层只覆盖：

- 画布表面、节点底色/边框/阴影、分支色柔光与类型标签；
- 标题栏、工具栏、搜索框、按钮、徽标和侧栏进度卡；
- 分段标签页、提议/版本/追溯卡片、空状态与对话框表面；
- 272×156 节点几何、自动布局、拖拽、连线、选中状态和所有操作顺序均保持不变。

## 响应式与可访问性

- `.ftwb-dsh-shell` 是命名容器 `ftdsh`，入口页、大厅和工作台按 DSH 面板实际宽度切换布局，不依赖整个浏览器视口。
- 窄视口下共享规则隐藏侧栏时，DSH 作用域会把用户展开的侧栏呈现为画布抽屉，避免“展开侧栏”无效。
- 保留 `:focus-visible` 焦点环、表单标签、`role="alert"` / `role="status"`、加载 `aria-busy` 和装饰 SVG 的 `aria-hidden`。
- `prefers-reduced-motion: reduce` 下关闭动画与位移动效；`forced-colors: active` 下保留可见边框和焦点。
- 长标题、长节点正文和窄面板通过换行、截断和容器查询避免横向溢出。

## 验证

组件测试位于 `packages/dsh-brainstorm-plugin/src/ui.test.tsx`，样式契约位于 `styles.test.ts`。契约测试检查作用域隔离、关键帧前缀、无外部资源、无逐卡背景模糊、容器查询和可访问性回退。

真实页面验收脚本：

```powershell
npm run build
node scripts/acceptance-dsh-ui/visual-audit.mjs
```

脚本以隔离的 `FLOWTASK_DATA_DIR` 启动 FlowTask 开发构建，创建进行中和已归档风暴并生成配对码；再以隔离的 `DSH_HOME` 安装本地插件并启动真实 DSH，完成官方配对流程。它截取配对、风暴大厅、工作台、窄面板抽屉和离线状态，检查横向溢出、关键令牌对比度与插件相关控制台错误，产物写入 `.dsh/evidence/dsh-ui/`。脚本只清理自己启动的进程和临时目录，不触碰真实 DSH/FlowTask profile 或数据。环境路径可用 `DSH_EXECUTABLE`、`DSH_CLI_PATH`、`DSH_TEMPLATE_HOME`、`DSH_PRIOR_USER_DATA` 覆盖。

## 本轮验收结果

- `npm run lint`、`npm run typecheck`、`npm run build` 通过。
- 全量单测 187 个文件通过、1067 项测试通过、3 项跳过；最终对比度与表单微调后，插件 UI/样式测试 19 项通过。
- 既有 Electron E2E 5 项全部通过（3.4 分钟），E2E 预算仍为 5。
- 隔离 DSH 视觉验收 `passed=true`：11 张截图全部成功，无横向溢出、无插件相关控制台错误，视口宽度检查通过；浅色状态文字最低对比度 5.47:1，深色最低 7.64:1。
- 独立 UI/UX 审查确认两项 Major（浅色状态文字对比度、中宽浅色证据有效性）均已关闭，建议进入交付。剩余非阻塞打磨项：解除本机配对的二次确认、窄屏抽屉的 Escape/外部点击与焦点转移、区分字段级与服务级创建错误的 `aria-invalid` 范围，以及加载页/协议不兼容页的单独截图。
