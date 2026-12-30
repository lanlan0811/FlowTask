# 桌面外观：浅色壁纸、毛玻璃与配色

本文记录 FlowTask 桌面端外观系统的需求口径、实现边界、图片格式矩阵与验收方法。它只描述已经验证的事实；尚未完成的事项在实现任务中补齐。

## 1. 需求与范围

用户确认的口径：

- **壁纸来源**：仓库根目录 `wallpaper/` 为内置素材库，随安装包提供；设置页可导入本机图片并持久化。不扫描任意运行时目录；原图片不被修改。
- **生效范围**：壁纸只在浅色主题生效，包括“跟随系统”解析为浅色时。深色/系统深色不显示壁纸，但保留已选壁纸，切回浅色自动恢复。
- **毛玻璃**：浅色与深色主题都生效。可开关；模糊度 0–32px，默认 16px。
- **配色**：内置 6 套预设，默认海蓝；浅色/深色各一套，随主题切换。成功/警告/危险语义色不参与换肤。不做任意自定义主色。
- **默认外观**：第一次启动和旧配置升级后默认第一张内置壁纸、毛玻璃开启、16px、海蓝配色。
- **格式**：PNG、JPEG、WebP、AVIF、GIF、BMP、ICO、TIFF、HEIC、SVG。统一校验并转为安全静态 WebP；v2.5.6 起，新导入的多帧 GIF 经完整校验（帧数/时长/解码像素/损坏）后保留原 GIF 作为受控动画资产，并用 WebCodecs `ImageDecoder` 有界逐帧播放；APNG/动态 WebP/动态 AVIF 仍只显示静态首帧。2.5.5 及更早版本导入的 GIF 当时只保存了静态 WebP，需要重新导入原 GIF 才能恢复动画。图片导入路径继续拒绝视频字节；v2.7.6 另提供独立的 MP4 视频导入与校验路径，见第 13 节。损坏、超限、危险 SVG 拒绝。
- **非目标**：任意自定义主色、DSH 插件换肤、新增 REST/MCP 能力、数据库迁移。本功能随 v2.5.5 发布；GIF 动画、完整显示与轮换的后续变化见第 8 节，MP4 视频壁纸见第 13 节。

## 2. 改前基线（2026-12-24）

基线截图位于 `.dsh/evidence/appearance-baseline/`（本地验收产物，被 `.gitignore` 忽略）：1440×920 下 11 个关键页面 × 浅/深主题，1180×720 下任务概览、头脑风暴画布、日志、设置 × 浅/深主题，共 30 张。采样页面包括任务概览/详情、头脑风暴列表/画布、认知、交付门禁、模板、日志、MCP 配置、DSH 插件与设置。

### 2.1 表面与令牌盘点

- 现有颜色有两套并存的语义令牌：`global.css` 的 shadcn/Tailwind 令牌（`--background`、`--card`、`--popover`、`--primary`、`--accent`、`--sidebar` 等）和 `canvas.css` 的 `--ts-color-*` 令牌。两套都需映射，不能只换其中一套。
- `canvas.css` 顶部包含“由 tokens.json 生成”的 `--ts-*` 令牌和大量重复页面规则；不手改生成段。外观覆盖统一放入最后引入的 `appearance.css`，通过语义 token 与限定作用域的覆盖生效。
- 桌面壳表面：`.ft-app`、`.ft-sidebar`、`.ft-topbar`、`.ft-main`、`.ft-mobilebar`、`.ft-mobilenav`。
- 内容表面：`.ft-content`、`.ft-card`、`.ft-tree`、`.ft-stormpage`、`.ft-stormaside`、`.ft-version`、`.ft-proposal`、`.ft-gate`、`.ft-dep-node` 等，以及 shadcn 组件的 `bg-card` / `bg-popover` / `bg-muted`。
- 弹层：`.ft-scrim`、`.ft-modal`、Radix Dialog/Popover/Select/Dropdown/ContextMenu 及 toast。它们需要比普通卡片更高的不透明度。
- **保持实色的可读性孤岛**：代码块 `pre`/`.ft-code`、日志与 JSON 预览、共享头脑风暴画布（`.ft-stormpage` 内的 `.ft-graphscroll` / 节点 / 侧邻面板）不改成半透明，也不改动其几何。`@flowtask/brainstorm-workbench` 与 DSH 插件不在此次桌面换肤的作用域内。
- 现有令牌定义与深色覆盖约 20 个背景/边框/文本变量和 9 个品牌动作变量；页面 DOM 中还有少量硬编码的语义色（成功/警告类 Tailwind 类），不纳入换肤。

### 2.2 壁纸素材

- `wallpaper/1.png`：1672×941，2,335,902 字节；`wallpaper/2.png`：1672×941，2,739,388 字节；内容为动漫插画。两张图片在实现时纳入版本管理，并通过 `extraResources` 带入 Windows 安装包。
- 开发态内置目录为仓库根 `wallpaper/`，打包态为 `process.resourcesPath/wallpaper`。不能只兼容开发目录。

## 3. 图片格式与解码矩阵（Windows x64 实测）

测试环境：Node 24.24.0 与 Electron 45.8.2（`ELECTRON_RUN_AS_NODE=1`）。最小图像样本位于 `apps/desktop/src/main/__tests__/fixtures/appearance/`（随测试维护）。结果如下：

| 输入 | 输入格式/尺寸 | 解码路径 | 结果 |
| --- | --- | --- | --- |
| PNG | png 4×2 / 8×6 透明 | `@napi-rs/image` | 解码并输出 WebP；透明通道保留 |
| JPEG | jpeg 4×2 | `@napi-rs/image` | 解码并输出 WebP |
| JPEG + EXIF 方向 6 | jpeg 4×2（显示应为 2×4） | `@napi-rs/image.rotate()` | 旋转后输出 2×4 |
| WebP | webp 4×2 | `@napi-rs/image` | 解码并输出 WebP |
| AVIF | avif 4×2 | `@napi-rs/image` | 解码并输出 WebP |
| BMP | bmp 4×2 | `@napi-rs/image` | 解码并输出 WebP |
| ICO | ico 4×2 | `@napi-rs/image` | 解码并输出 WebP |
| TIFF | tiff 4×2 | `@napi-rs/image` | 解码并输出 WebP |
| GIF（两帧） | gif 8×6，首帧红色、次帧绿色 | `gifuct-js` → RGBA8 → `@napi-rs/image` 编码 | 取首帧（首像素 220,40,40,255）并输出 WebP |
| APNG（两帧） | apng 8×6 | `@napi-rs/image` | 取首帧并输出 WebP |
| SVG | 32×20 静态内嵌内容 | `@napi-rs/image.fromSvg()` | 栅格化后输出 WebP |
| HEIC | heic 1280×854 | `heic-decode` / libheif-js WASM → RGBA8 → `@napi-rs/image` 编码 | 成功输出 1280×854 WebP |

### 3.1 依赖结论

- `@napi-rs/image@1.16.1`（MIT，含原生包 `@napi-rs/image-win32-x64-msvc@1.16.1`）：PNG、JPEG、WebP、AVIF、BMP、ICO、TIFF、静态 SVG、APNG 首帧；本机使用 `metadata()` 与 `rotate()` 验证 EXIF 方向。
- `gifuct-js@2.1.2`（MIT，含 `js-binary-schema-parser@2.0.3`）：GIF 解码为首帧 RGBA 像素，再交给 `@napi-rs/image` 编码。
- `heic-decode@2.1.0`（ISC；依赖 `libheif-js@1.23.7`，LGPL-3.0）：HEIC/HEIF 经 libheif WASM 解码。本机 `@napi-rs/image` 直接解 HEIC 报 Windows 编解码器缺失（`0xC00D5212`），因此**不依赖系统 HEVC/HEIF 扩展**，固定走 WASM 路径。分发安装包时必须保留 libheif-js 的许可证与来源声明。
- `npm audit --omit=dev --audit-level=high` 在安装上述生产依赖后为 0 vulnerabilities。新增原生依赖必须在 electron-builder 中解包并被打包态冒烟验证。

### 3.2 统一解码与输入限制

- 所有路径仅接受字节内容，不依赖扩展名；识别视频签名（MP4 `ftyp`、WebM/Matroska EBML、AVI/Riff 等）后按“不支持视频”拒绝；无法识别的字节返回格式错误。
- 输入上限：**64 MiB 字节、80 MP 像素、输出最长边 5120px**。小图不放大（SVG 为矢量，可栅格化到不超过 5120px 的合适尺寸）；EXIF 旋转后的尺寸也计入输出约束。
- 输出统一为 sRGB WebP（质量 80–82，最长边 5120；另生成约 480px 宽的缩略图）；保留 alpha，去除 EXIF/GPS 等元数据。`rotate()` 必须应用在缩放到目标尺寸之前。
- SVG 只接受静态、自包含文档：拒绝 `<script>`、事件属性、`<foreignObject>` 与任何外部 `href`/`url(...)` 资源引用；无法通过白名单校验的 SVG 在栅格化前拒绝，绝不让渲染层直接加载 SVG。
- 解码在独立 Worker 中执行并设置超时（单文件 20s），并发上限为 1；超时/取消/崩溃只影响该次导入，主进程保持响应。主进程只接收已校验的 WebP 字节后原子写盘。
- 解码失败不得留下部分缓存、清单条目或临时文件。

## 4. 配色预设规格

主色令牌采用更深的 700 阶作为浅色主操作/链接色，500 阶用于深色主操作色；浅色主按钮文字为白色，深色主按钮文字使用深墨色。以下色值由对比度测试约束，允许在实测后仅做更严格微调。

| ID | 名称 | 浅色 brand 500 | 浅色主操作/链接 (700) | 深色主操作 (500) | 深色浅底 (100) |
| --- | --- | --- | --- | --- | --- |
| `ocean` | 海蓝（默认） | `#1a73e8` | `#185abc` | `#8ab4f8` | `#1f2c44` |
| `jade` | 青岚 | `#0b7a6f` | `#07544c` | `#70d6c7` | `#173b36` |
| `violet` | 暮紫 | `#6d4ac4` | `#4a2f90` | `#c4b0ff` | `#30254e` |
| `amber` | 琥珀 | `#a34f00` | `#703500` | `#f2be7b` | `#3b2b17` |
| `rose` | 绯樱 | `#bd2f55` | `#8a1d3a` | `#f2a2bb` | `#44202e` |
| `graphite` | 墨灰 | `#475a6b` | `#2e3c49` | `#b6c6d6` | `#25333f` |

每套配色同时提供 100/300/500/600/700 品牌阶与 on-primary 文字色；映射到现有两套令牌族。浅色主操作色使用 700 阶，以便在 `#e4e5e5` 最坏玻璃卡底与 `#909192` 页面玻璃底上仍有足够对比度；悬停色为主色的深色混合。焦点环为浅色主色与黑色的 60/40 混合（`--ring`/`--ts-color-border-focus`）。`success`、`warning`、`danger` 及其浅底不随预设变化；信息色与品牌色一致地切换。正文对比度目标 ≥ 4.5:1，控件/焦点边界 ≥ 3:1。最终由计算脚本在浅/深主题与最坏壁纸玻璃底上验证。

## 5. 毛玻璃与表面规则

- 模糊由唯一 CSS 变量 `--ft-glass-blur` 驱动，范围 0–32px，默认 16px。v2.6.0 起关闭毛玻璃只移除背景模糊（不渲染背板且弹层无 backdrop-filter），液态材质继续保留，见第 9 节；旧的“关闭即不透明”口径已被用户追加要求取代。
- 采用一个共享的 `backdrop-filter` 背板承接模糊，卡片只做半透明填充、细边与高光，不逐卡片叠加模糊。弹层/菜单可使用少量独立模糊或更高不透明度。
- 玻璃参数：浅色 plate `rgba(248,250,252,.58)`、卡片 `rgba(255,255,255,.76)`、侧栏 `.66`、顶栏 `.70`、高不透明弹层 `rgba(255,255,255,.955)`；深色使用对应暗色值。浅色玻璃下将次要/弱化文字加深至 `#24292f`，避免纯黑壁纸透出时页面级说明文字失效。v2.6.0 关闭毛玻璃时仍保留同一套液态材质底，不恢复旧的不透明表面。
- 无壁纸或深色主题时，使用由配色派生的 CSS 环境底（渐变/柔和光斑，不是图片文件）。壁纸只在浅色且被选中的壁纸可用时显示，深色状态不得请求壁纸 URL。
- 浅色玻璃底必须保证最坏（纯黑/高细节）壁纸下普通文字仍可读：正文/次要文字以深色中性色为主，品牌颜色文字使用 700 阶并放在足够不透明的卡片表面；状态/错误色保持原有语义色。实际数值在实现中用 computed style 与截图复验。
- 实色孤岛：代码/日志/JSON 预览、共享头脑风暴画布/节点/侧邻面板保持既有不透明背景与几何。弹层为高不透明度玻璃，不对遮罩下的正文做透明穿透。
- 支持 `prefers-reduced-motion`；没有 `backdrop-filter` 支持时退化为不透明表面。

## 6. 流程与验收边界

- 偏好仅保存在本机 `config.json`，不新增数据库表/迁移；旧配置由 Zod 默认值补齐。
- 主进程负责选择文件（原生对话框）、解码、规范化、缓存、清单和受控协议 `flowtask-wallpaper://`；渲染层只接收不透明 ID/元数据和受控 URL，不接收绝对路径，也不直接访问文件系统。
- 导入成功后由设置页自动选中并应用；失败/取消不改变当前壁纸。删除导入项需确认：删除当前项回退第一张内置，无内置则 `none`。缓存/清单损坏可恢复，缺失/损坏选择安全回退。
- 本功能随 v2.5.5 发布：版本号由 2.5.4 升至 2.5.5，新增 `release/release-2.5.5.md`；由 `main` 上 CI 成功触发的 Release workflow 构建安装包、生成 SHA-256 并创建 GitHub/GitCode Release。
- 验收包括 lint、typecheck、全量单测、build、Electron E2E、Windows 打包态隔离冒烟。E2E 必须验证实际图片加载/计算样式/像素，而非只断言 class；视觉结果需用户人工确认。

## 7. 自动验证记录（2026-12-24）

- `npm run lint`（`--max-warnings=0`）、`npm run typecheck`、`npm audit --omit=dev --audit-level=high` 通过（审计 0 漏洞）；全仓库外观相关单测覆盖 6 套配色 × 浅深、配置边界/旧配置、默认与回退、10 种图片、视频改名、危险 SVG、缓存恢复、Worker 超时与协议白名单。
- 真实 Electron 外观 E2E 10 项通过（5.0 分钟，单 worker）：`appearance-runtime`、`appearance-settings`、`appearance-slider`、`appearance-rollback`、`appearance-service`、`appearance-persistence`（3 项）、`appearance-contrast`、`appearance-pages`。覆盖真实图片 `naturalWidth`、计算样式/令牌、审计只增一次、重启、空库、缺失回退、系统主题实时变化、1180×720 与 1440×920。
- 最坏壁纸截图对比度（按实际截图像素中位数估背景）：浅色玻璃 + 纯黑壁纸下页面标题 5.15:1、说明 4.69:1、卡片标题 13.53:1、卡片提示 12.32:1；深色环境对应 14.79/6.75/11.89/5.43:1。6 套配色焦点环对最坏页面玻璃底 ≥3:1（单元测试约束）。截图在 `.dsh/evidence/appearance-final/`（不随源码提交，供人工复核）。
- `npm run package:win` exit 0，生成 `FlowTask-2.5.4-x64.exe`（2.5.4）。隔离 `FLOWTASK_DATA_DIR`/user data 启动 `win-unpacked`：内置 2 张 1672×941 可加载，HEIC 导入并预览 1280×854，删除选中项回退成功，无 console error；`resources/wallpaper` 与 `app.asar.unpacked` 中 worker、解码依赖俱全。
- 2.5.5 正式安装包、文件大小与 SHA-256 由 Release workflow 生成；开发期本地 `npm run package:win` 的 2.5.4 样本只用于 win-unpacked 隔离验证，其哈希不对应 2.5.5 发行物。

## 8. v2.5.6–v2.5.8 增补

- **壁纸显示**：默认完整显示（`contain`），可切填充裁切（`cover`）；多余区域使用低内存的模糊缩略图环境底，窗口变化无需重算图片。壁纸名称不再显示在卡片中，读屏使用“第 N 张壁纸”序号。
- **GIF 动画**：导入 Worker 校验帧数 ≤300、总时长 ≤120s、总解码像素 ≤5 亿、尺寸与 64MiB 文件上限；保留经校验的原始 GIF 作为受控 `animation` 资产，另生成静态 WebP 海报与缩略图。`ImageDecoder` 每次只解码/保留当前帧，暂停或隐藏即释放；深色、减少动态效果、内存优化或解码不支持时回退静态海报。旧 2.5.5 导入的静态 GIF 无法恢复动画，界面提示重新导入原 GIF。
- **轮换**：自动轮换默认关闭；支持固定间隔（5–10080 分钟）与每日本地定时（1–12 个 HH:mm）、顺序/随机、单定时器；下一切换时间持久化，错过多轮只补一次。定时写入通过配置 `revision` 做 CAS，手动选择期间不会被旧计划覆盖；手动选择重排下一时间，系统时钟变化/休眠通过 60 秒重读与 `powerMonitor` resume 处理。自动轮换不逐次写审计。
- **主题与外观**：“跟随系统 / 浅色 / 黑色”是三个原生 `input[type=radio]`；外观页显示 GIF 播放状态、旧 GIF 重导提示与内存优化入口；轮换间隔/时间草稿切换分区后保留。
- **内存自动优化**：默认开启、可关闭；高/低水位迟滞 + 60 秒冷却，接入窗口可见性、后台压力与忙碌保护。优化可清未观察查询缓存（≤200 条）、Chromium code cache 与后台 SQLite 页缓存；窗口隐藏/最小化时卸载整层壁纸（静态与动图）。低内存档位缩短查询缓存寿命（30min→2min）并把动图画布解码尺寸限制为 1024；设置页展示回落阈值与具体触发原因。
- **下拉框与日志**：共享 Select 内容层统一（含弹窗、玻璃、窗口边缘与键盘），验收结果选择器改走共享组件；日志筛选写入地址参数，审计列表 `summaryOnly` 不携带 before/after，详情按需读 `auditDetail`。

## 9. v2.6.0：液态玻璃材质与背景模糊解耦

- **背景模糊与液态材质不是同一个效果**：`glassEnabled`（“毛玻璃效果”）只控制背景模糊，`glassBlurPx` 仍为 0–32px、默认 16px。关闭毛玻璃后不再生成 `.ft-glass-plate`，所有 `backdrop-filter` 计算值为 `none`；但 `data-liquid="on"` 的液态材质、彩色光层、边缘高光与内影仍继续显示，壁纸只是从模糊变成清晰。没有新增独立开关。
- **强度升级**：在共享背板与内容之间保留 `.ft-liquid-layer`，由三枚缓慢漂移的径向光斑（18s/24s/28s）和一条 30s 的斜向扫光带组成；浅色/深色各有一套 `--ft-liquid-*` 令牌。卡片、侧栏、顶栏、弹层叠加更强的白色高光边、彩色反射、内影与细描边；背景模糊仍只有 `.ft-glass-plate` 一处，卡片不逐个添加 `backdrop-filter`，也不使用逐帧 JavaScript 计时器。
- 浅/深色、六套配色都可驱动不同色调的液态光层。关闭毛玻璃时 `.ft-liquid-layer` 承担同色背景底，卡片维持 0.76/0.84 的液态半透明填充，因此材质不会因关闭 blur 消失；正文和说明不参与动画，弹层仍使用更不透明的高亮材质。
- 可访问性与回退：`prefers-reduced-motion: reduce` 会停止三枚光斑与扫光带动画，并移除按钮位移动效，静态高光保留；不支持 `backdrop-filter` 时沿用上一版的不透明回退，液态层隐藏。共享头脑风暴画布、代码/日志实色块和 DSH 插件不加载或不受本样式影响。
- 机器检查：`apps/desktop/src/main/__tests__/liquid-glass-css.test.ts` 校验材质绑定 `data-liquid`、单模糊背板、关闭毛玻璃时显式禁用 blur、明暗令牌、四个装饰动画、reduced-motion 与回退；journey 3 在真实 Electron 中验证毛玻璃开/关、液态材质在关闭和重启后仍存在、实际 blur 计算值、reducedMotion 下动画为 `none`，以及开关关闭后 `.ft-app` 内没有非 `none` 的 backdrop-filter。
- 发布审计（本地证据，不占 E2E 数量）：`scripts/acceptance-v260/visual-audit.mjs` 生成 1440×920 的毛玻璃开/关浅/深截图和指标；`scripts/acceptance-v260/contrast-audit.mjs` 对浅/深、六配色、毛玻璃开/关、纯黑/纯白最坏壁纸共 108 个实际像素样本测量对比度，最小 **5.22:1**、失败 0。截图与报告在 `.dsh/evidence/v2.6.0/`，不随源码提交。

## 10. v2.6.1：补齐可复跑的非功能审计与窄窗口修复

- 新增 `scripts/acceptance-v261/layout-audit.mjs`：在 1180×720、1366×705、1440×920 三个真实内容视口下巡检任务总览、任务详情、风暴列表/画布、认知、交付门禁、模板、日志、MCP、DSH 插件、设置共 11 个页面和新建根任务弹层（36 个检查点）。断言根文档无横向溢出、可见控件不越出视口、dialog 完全在视口内，并保存截图与 `report.json`。
- 首次运行在 1180×720 的日志页面复现真实回归：`.ft-logtable` 最小宽度使“查看”操作列越出视口。已加 ≤1250px 的响应式规则（表格 min-width:0/width:100%，操作列 112px，摘要 160px），重建后 36 个检查点 0 失败。
- 新增 `scripts/acceptance-v261/contrast-audit.mjs`：用真实 1672×941 内置壁纸 + 纯黑/纯白最坏壁纸，浅/深 × 六套配色 × blur 0/16/32 × 毛玻璃开/关，共 720 个实际像素样本（432 正文、144 控件文字、144 焦点环令牌）；实测最小正文 **4.64:1**、控件文字 **6.51:1**、焦点环 **8.18:1**，失败 0。v2.6.0 的旧脚本把 `@napi-rs/image` 的 3 字节 RGB `rawPixels()` 当成 RGBA 以 stride 4 取样，样本颜色不可信；v2.6.1 已改为 RGB stride 并重新采样。
- 新增 `scripts/acceptance-v261/performance-audit.mjs`：稳定后以 CDP `Performance.getMetrics` 采样 20 秒（41 次）。实测主线程 TaskDuration 占比 0.68%、ScriptDuration 占比 0.14%、JS heap 20.4 MiB → 20.5 MiB（+89,212 B，6 次向上小幅波动，无单调持续增长）、4 个运行中液态动画均只有 transform 属性；阈值（主线程 <5%、脚本 <3%、heap 增长 <8 MiB、斜率 <2 MiB/min、非单调步数 ≤8）全部通过。
- 复跑说明和阈值见 `scripts/acceptance-v261/README.md`；证据输出在 `.dsh/evidence/v2.6.1/`，不随源码提交。
- **孤岛隔离（v2.6.1）**：v2.6.0 的 `html[data-liquid='on'] .ft-app ...` 卡片/按钮/输入/阴影规则曾命中 `.ft-appearance-island` 内共享头脑风暴工作台。现每条 v2.6.0 新增液态选择器都带 `:not(.ft-appearance-island *)`；旧的 `--ft-glass-*` 基础规则仍按孤岛变量回退为实色，主界面液态渐变不受影响。`scripts/acceptance-v261/island-audit.mjs` 在真实 Electron 中测得孤岛内 secondary/ghost/primary 按钮 `background-image:none`、`box-shadow:none`、transition 不含 transform，dark 下相同；错误页 `.ft-card` 无渐变；合成 `.ts-input` 探针无渐变；同时主界面 `.ft-card` 仍有 linear-gradient；报告 `failures=0` 并保存 `report.json` 与浅/深截图。

## 11. v2.6.3：设置/日志/启动界面布局与启动液态玻璃同步

- **设置页**：9 个分区按「界面与性能 / 连接与自动化 / 数据与系统」三组导航，宽屏约 236px 粘性栏 + 最大 1180px 内容栏，≤1280px 换成可换行导航；面板统一图标 + 标题 + 描述 + 状态徽标与设置行栅格，长文本安全换行。`?section=` 深链、9 分区、ARIA tab/tabpanel、roving tabindex 与方向键/Home/End 保留。
- **日志页**：页头 + 页内标签计数 + 说明合并，三标签筛选区统一为可换行栅格与筛选摘要；审计/外部调用表自适应，删除 1000px 固定最小宽，1366 下集成表改 auto 布局消除状态徽标重叠。通知日志改为统一时间线：到期提醒/FCVM 升级提醒徽标、标题、正文、任务/截止/触发时间与查看任务/查看会话链接，支持 `noteKind`/`noteTask` 筛选并可刷新恢复。
- **启动界面**：`AppearanceProvider` 上移到 `BackendGate` 外层，新增主进程 `appearance.bootstrap` 只读 IPC，在首次 React render 前从已加载的 `config.json` 取得白名单 `AppPreferences` 摘要；settings 未返回时先用摘要，壁纸目录查询不再等待 Core。启动等待页为全窗液态光层 + 双栏玻璃工作台（BrandMark、标语、三阶段轨道、真实 `BackendStatus.detail`）；恢复/重启/失败/blocked 共用结构，失败可重试/重载。毛玻璃开时仍只有 1 个共享 `backdrop-filter` 背板、关时 0 个，液态层始终 1 个；reduced-motion 下 spinner 动画为 none。
- **对比度**：`scripts/acceptance-v263/contrast-settings-audit.mjs` 72 状态（浅/深 × 六配色 × 3 壁纸 × 毛玻璃开/关）864 样本，最小正文 **4.6406**，失败 0；`contrast-logs-audit.mjs` 72 状态 1656 样本最小 **4.6406**，失败 0；`startup-audit.mjs` 24 状态 25 张截图、最小文字 **4.5664**，失败 0。首轮发现的设置页眉标签 2.27、深色分组标题 3.93、日志筛选标签/表头、启动页完成态绿色字 3.60 均已修复并复测。
- **布局与性能**：`ui-layout-audit.mjs` 53 张截图、`pageResults=47`（三视口 × 设置 9 分区/日志 3 标签 + 深色关键页）与 `startupSamples=6`，文档/内容溢出与控件越界均 0。既有 performance-audit 复跑 41 样本：主线程忙占比 0.747%、script 0.0073%、heap +14,256 B、4 个液态动画仅 transform、`violations=0`。
- **交付**：随 v2.6.3 发布；验收记录见 `docs/v2.6.3-acceptance.md`，截图、报告、启动 24 状态与 DSH 隔离实测产物在 `.dsh/evidence/v2.6.3/`（不随提交）。UI 视觉截图已由用户确认通过。

## 12. v2.6.4：侧栏折叠、启动页景深与选中行高对比

- **侧栏折叠**：侧栏右上提供明确折叠/展开按钮，默认展开并把状态存入本机 `localStorage`（损坏值回退展开）。折叠后 248px 收为 72px，保留品牌标记、新建任务图标入口、9 个导航图标、当前页标识与展开按钮；导航链接在折叠时补充 `aria-label`/`title`，折叠按钮带 `aria-expanded`/`aria-controls` 与 2px 焦点环，可用 Enter/Space 切换。主内容区由既有网格列同步释放 176px，不重载页面、不改路由。≤1024px 仍只使用既有自动 72px 紧凑规则、≤760px 仍隐藏侧栏；底部“本地服务”与数据说明整块删除，侧栏不再调用 `useSettings`。
- **启动页景深**：仅有精细悬停且未开启减少动态效果时，指针在主框内移动会按帧合并（单个 rAF，无逐帧 React 渲染、无常驻循环）把主框倾角限制在合成 1.5° 以内，背景 `.ft-liquid-layer` 反向平移至多 5px/4px 并做 1.015 边缘补偿缩放；离开主框、失焦、页面隐藏、媒体偏好切换、失败/阻断/恢复/重试状态立即回正并移除变量。品牌区、三个启动步骤与底部标签各自上浮 2px 并加强描边/高光/阴影，不缩放文字、不拦截指针。粗指针、触摸与 reduced-motion 不倾斜、不上浮，保留静态焦点反馈。
- **选中任务行**：仅 `.ft-treerow--active` 使用主题 `--ts-color-action-primary` 实色底与 `--ts-color-action-primary-text` 文字、3px 左侧强调、700 字重；`aria-current="page"` 标在任务主按钮，键盘焦点独立表达。选中行的徽标与新建子任务悬停按钮反转为实色主色对，进度/标题/图标改为对比文字色，8px 状态点加对比描边；悬停不冲淡选中底，焦点环为正偏移 2px。未选中行不套用任何新样式。
- **审计**：`scripts/acceptance-v264/ui-audit.mjs` 24 状态（2 主题 × 6 配色 × 玻璃开/关）全部 `issues=0`，选中标题/正文/徽标/进度/悬停按钮最小对比度均 **6.51:1**；实测展开 248px、折叠 72px、主内容 +176px，刷新后折叠保持，1000px 自动紧凑可手动切换且不消失，700px 按既有规则隐藏，`docOverflow=0`。`scripts/acceptance-v264/startup-audit.mjs` 24 状态 + 失败态全部 `failures=0`，最小文字像素对比 **4.504:1**，空闲 650ms 内 rAF 调用为 0，24 状态均验证倾角上限、方向、光层反向位移、布局尺寸不变与离开/失焦回正。产物在 `.dsh/evidence/v2.6.4/`；用户已确认 v2.6.4 UI 实机截图。

## 13. v2.7.6：MP4 视频壁纸

- **范围**：在现有图片与 GIF 之外增加 MP4 视频导入，输入上限 **50 MiB（52,428,800 字节）**。不引入 FFmpeg、不转码、不修改原文件；通过校验的原始 MP4 字节存入应用数据目录，另生成 WebP 封面与缩略图，不保留原路径。
- **容器预检**：`mp4box@2.6.0`（BSD-3-Clause，纯 JavaScript）有界读取容器，要求 MP4 brand、至少一条视频轨、自包含数据引用，拒绝加密/DRM、外部引用；最长边 ≤3840、时长 ≤120 秒、帧率 ≤60 fps。真实解码由与应用同版本的隐藏沙箱 Chromium 窗口完成，只接收一次性不透明受控协议地址；解码成功才生成封面并提交，失败不留下半成品。不支持的编码明确拒绝，不静默转码。
- **存储与协议**：导入项包含 MP4、`poster.webp`、缩略图和 JSON 元数据；内容哈希继续用于去重，视频与图片共用壁纸库容量。`flowtask-wallpaper://asset/<id>?variant=video|poster|thumb` 只由主进程按目录白名单解析；MP4 使用流式 `GET`/`HEAD` 和单段 `Range`（206/416），不再整文件读入。视频、封面和缩略图任一缺失时目录不发布该项，当前选择按既有规则回退。删除先写隐藏标记并立即使目录失效，文件被 Windows 媒体句柄占用时在后续目录扫描或下次启动清理，避免假成功与复活。
- **播放**：视频始终静音、循环、无控件、不可聚焦，不提供声音开关。仅浅色、窗口可见、未要求减少动态效果且不处于低内存档位时播放；其他情况卸载媒体源并显示封面。播放失败保留封面。完整显示、填充裁切、毛玻璃、轮换、重启保持和删除回退均沿用壁纸规则，视频参与现有轮换。
- **验证**：`mp4-inspector.test.ts`、`wallpaper-video.test.ts`、`wallpaper-range.test.ts`、`VideoWallpaper.test.tsx` 覆盖容器护栏、50 MiB 边界、去重/清理/删除标记、Range 解析与播放生命周期；journey 3 在真实 Electron 中导入真实 H.264 样本，验证实际播放、206、减少动态效果回退、重启保持与播放中删除回退。v2.7.6 的最终验收记录见 `docs/v2.7.6-acceptance.md`。
