# FlowTask Mobile（Android）

基于 **uni-app x（蒸汽/Vapor 模式）** 的 FlowTask Android 客户端工程，当前提供原生安全边界诊断页；局域网配对、任务管理与运行监控等正式业务页面在后续阶段实现。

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
├── nativeResources/         # Android 资源（网络安全配置、备份/迁移排除规则）
├── pages/index/             # M1 原生安全边界诊断页与默认关闭的测试夹具配置
├── utils/local-qr-scanner.ts # 业务页唯一的本地二维码扫码适配层
├── static/logo.svg          # FlowTask 品牌矢量图标
├── uni_modules/flowtask-native/ # 固定 CA TLS、Keystore 保险库、扫码/Glass 边界 UTS 插件
└── uni.scss
```

## 运行与打包

1. 在 HBuilderX 5.34 或更高版本中导入 `apps/mobile`。
2. 连接 Android 12（API 31）或更高版本的 Android 真机，运行到 Android App 基座进行页面调试。标准基座用于日常开发调试，不等同于正式包。
3. `manifest.json` 已绑定 DCloud AppID `__UNI__7600027`，包名为 `cn.flowtask.mobile`。提交云打包前需在 HBuilderX 本机安全输入窗口提供自有签名证书口令；签名证书、证书密码和私钥不得提交到仓库。
4. `minSdkVersion`、原生权限、UTS 原生插件等 Android 配置需通过**自定义基座或正式云打包**验证；不要使用标准基座证明最低系统版本或原生权限配置。
5. 构建输出 `unpackage/` 已被仓库忽略；提交前确认只包含源代码、配置和必要资源。

## 设计与安全文档

- [移动端架构](../../docs/mobile/architecture.md)
- [UI/UX 设计规范](../../docs/mobile/FlowTask_Mobile_UI_UX_Design_Liquid_Glass.md)
- [安全设计](../../docs/mobile/security.md)
- [API 契约](../../docs/mobile/api.md)
- [M1-06 原生安全边界实现记录](../../docs/mobile/m1-native-boundary.md)

## 开发约束

- 仅开发 Android，不新增其他平台页面、条件编译目标或发布配置。
- 图标使用项目内 SVG 资产，不使用 emoji 作为图标；需要原生 PNG 资源时，从同一 SVG 源导出。
- 所有业务读写通过 Mobile Gateway 和桌面端 Core 服务完成；移动端不得直接访问 SQLite、Electron IPC 或 MCP。
- 移动端凭证不得出现在 `uni.setStorage`、普通文件、日志、崩溃报告或系统备份中。
- `uni_modules/flowtask-native` 已提供固定 CA 的 HTTPS/WSS 边界、Keystore 保险库与 Glass 策略接口（见上述实现记录，并已在 API34 实体机和 API32 模拟器完成自检）；正式业务页面、扫码适配层与配对全链路真机验收在 M1-07 完成。
