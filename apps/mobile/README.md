# FlowTask Mobile（Android）

基于 **uni-app x（蒸汽/Vapor 模式）** 的 FlowTask Android 客户端工程。1.2.2 是 1.2.0/1.2.1 的真机问题修复版：1.2.0 在 1.1.0 基线上新增应用锁、离线只读缓存 v2、系统本地通知与自动更新，并修复保险库容量/原子写入/记录级清理和连接写入门禁；1.2.1 修复应用锁原生遮罩浮点转换与通知小图标；1.2.2 修复自动更新已校验下载在回前台后丢失与 PackageInstaller 结果 PendingIntent 不可变导致确认页无法打开的问题，不修改 `/mobile/v1`、WSS、Core、Gateway 或桌面端。正式包 `versionName=1.2.2`、`versionCode=1020299`、最低 Android 12（API 31），要求桌面端不低于 `2.7.0`。

## 平台基线

| 项目 | 约定 |
|---|---|
| 目标平台 | 仅 Android，不维护 iOS、HarmonyOS、Web 或小程序发布目标 |
| 最低系统 | Android 12（API 31），配置于 `manifest.json` 的 `app-android.distribute.minSdkVersion` |
| 应用框架 | uni-app x 蒸汽模式，`vapor: true`，默认脚本语言 `ts` |
| 语言服务目标 | `platformConfig.json` 仅包含 `APP-ANDROID` |
| 构建环境 | HBuilderX 5.41.2026122701-alpha 已实测；工程内 `uni_modules` 的最低版本要求以其 `package.json` 为准 |
| 设备凭证 | 通过 `flowtask-native` 的 Android Keystore 不可导出密钥 AES-GCM 保险库存取，禁止写入明文 `uni.setStorage` |

## 工程结构

```text
apps/mobile/
├── App.uvue                 # 应用入口与 Android 返回键行为
├── main.ts                  # 创建 Vue 应用实例
├── manifest.json            # Android 发布配置与最低 API 31
├── pages.json               # 页面路由与全局样式
├── platformConfig.json      # 语言服务仅启用 APP-ANDROID
├── AndroidManifest.xml      # 自定义 Android 清单（权限、禁明文与备份规则）
├── contracts/               # M2-01 共享契约逐字节镜像（仅由同步脚本生成）
├── nativeResources/         # Android 资源（安全 XML、自适应图标前景/背景/XML）
├── config/mobile.ts         # 应用版本与移动 API 版本常量
├── theme/                   # Operational Glass 2.0 令牌、Tab 定义、共享类型与 Glass 门控
├── state/                   # 减少动效/性能档位、轻量跨 Tab 导航与弹层返回键栈
├── composables/             # M3-01 Glass 运行时策略 composable
├── components/glass/        # M3-01 11 个受控 Glass/Solid 组件
├── components/ui/           # AppPageHeader/FormField/SegmentedControl/TaskPickerSheet 等共享 UI
├── pages/connect/           # 首次连接、扫码、身份验证、等待批准、配对成功与错误反馈
├── pages/settings/          # 当前主机/设备/权限、最后同步、重连、重新配对、清除与撤销
├── pages/tabs/              # M3-01 五 Tab 悬浮导航外壳（首页/任务/运行/动态/设置）
├── pages/glass-playground/  # M3-01 Glass Playground（仅开发验收，不进正式导航）
├── pages/index/             # M1 原生安全边界诊断页（不进入正式导航）与测试夹具配置
├── services/                # 固定 CA 网络出口、配对状态机、Keystore 会话校验与原生适配层
│                            # M3-02：类型化 mobile-data-client、查询缓存、加密只读缓存与写入闸门
├── utils/local-qr-scanner.ts # 业务页唯一的本地二维码扫码适配层
├── static/logo.svg          # FlowTask 品牌矢量图标
├── static/app-icons/android/ # 四档 Android 传统应用图标（72/96/144/192）
├── static/icons/            # 本地 SVG 界面图标（无 emoji）
├── uni_modules/flowtask-native/ # 固定 CA TLS、Keystore 保险库、扫码/Glass 边界 UTS 插件
└── uni.scss
```

## 运行与打包

1. 在 HBuilderX 5.34 或更高版本中导入 `apps/mobile`。
2. 连接 Android 12（API 31）或更高版本的 Android 真机，运行到 Android App 基座进行页面调试。标准基座用于日常开发调试，不等同于正式包。
3. `manifest.json` 已绑定 DCloud AppID `__UNI__7600027`，包名为 `cn.flowtask.mobile`。提交云打包前需在 HBuilderX 本机安全输入窗口提供自有签名证书口令；签名证书、证书密码和私钥不得提交到仓库。
4. `minSdkVersion`、原生权限、UTS 原生插件等 Android 配置需通过**自定义基座或正式云打包**验证；不要使用标准基座证明最低系统版本或原生权限配置。
5. 构建输出 `unpackage/` 已被仓库忽略；提交前确认只包含源代码、配置和必要资源。HBuilder 编译生成的 `unpackage/cache` 不参与 ESLint。

## 设计与安全文档

- [移动端架构](../../docs/mobile/architecture.md)
- [UI/UX 设计规范](../../docs/mobile/FlowTask_Mobile_UI_UX_Design_Liquid_Glass.md)
- [安全设计](../../docs/mobile/security.md)
- [API 契约](../../docs/mobile/api.md)
- [1.2.2 发布说明](../../release/release-app-1.2.2.md)
- [1.2.1 发布说明](../../release/release-app-1.2.1.md)
- [1.2.0 发布说明](../../release/release-app-1.2.0.md)
- [1.2.0 开发与自动化验收记录](../../docs/mobile/m12-06-development-acceptance.md)
- [1.2.2 真机验收与发布记录](../../docs/mobile/m12-07-real-device-acceptance.md)
- [1.1.0 发布说明](../../release/release-app-1.1.0.md)
- [1.1.0 发布记录与真机未验证边界](../../docs/mobile/m11-1.1.0-release.md)
- [1.0.0 发布记录与真机未验证边界](../../docs/mobile/m6-1.0.0-release.md)
- [M5-01 安全与完整回归记录](../../docs/mobile/m5-01-regression.md)
- [M1-06 原生安全边界实现记录](../../docs/mobile/m1-native-boundary.md)

## 开发约束

- 仅开发 Android，不新增其他平台页面、条件编译目标或发布配置。
- 图标使用项目内 SVG 资产，不使用 emoji 作为图标；需要原生 PNG 资源时，从同一 SVG 源导出。
- 所有业务读写通过 Mobile Gateway 和桌面端 Core 服务完成；移动端不得直接访问 SQLite、Electron IPC 或 MCP。
- 移动端凭证不得出现在 `uni.setStorage`、普通文件、日志、崩溃报告或系统备份中。
- `uni_modules/flowtask-native` 已提供固定 CA 的 HTTPS/WSS 边界、Keystore 保险库与 Glass 策略接口（见上述实现记录，并已在 API34 实体机和 API32 模拟器完成自检）。
- 正式页面只调用 `services/native-runtime.ts`；页面状态不包含 Token，凭证只经 Keystore 保险库读写，固定 CA 网络出口只允许私有 IPv4、HTTPS 与白名单路径。M1-07 的真机配对全链路验收记录在 M1 收口文档中维护。
- M1-07 的实现、自动化、签名测试包与实体机验收见 [M1-07 验收记录](../../docs/mobile/m1-pairing-and-acceptance.md)。
- `/mobile/v1` 的 API 版本/路径、能力目录、错误码、DTO 类型、分页/幂等/修订语义与运行时校验器的唯一来源是 [packages/mobile-contracts](../../packages/mobile-contracts/README.md)。`contracts/mobile-contracts.ts` 只是其逐字节镜像，禁止手工修改；修改契约后在仓库根目录运行 `npm run sync:mobile-contracts`，并用 `npm run typecheck:mobile-contracts` 与 `npm run check:mobile-contracts` 验证手机端消费者类型、镜像一致性和文档漂移。
