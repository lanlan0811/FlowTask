# flowtask-native（M0 原生能力探针）

仅 Android 的 UTS 插件，用于 FlowTask Android 1.0.0 的 M0 工具链与原生能力可行性验证，**不是业务安全组件**。

- `probeNativeCapabilities()`：返回 SDK/版本、Camera/Camera2、AndroidKeyStore、默认 TLS/SSLEngine、AGSL（按 API33+ 门控）的逐行文本。
- `probeKeystoreAesGcm()`：使用 AndroidKeyStore AES-256-GCM 密钥完成固定公开样例的加解密往返并检查密钥不可导出，最后删除探针别名。不会读取/输出 Token 或业务数据。

约束：

- 不在本插件内写业务规则、凭证、业务缓存或日志秘密。
- 生产安全网络（HTTPS/WSS CA 固定与主机名校验）、Keystore 业务封装、扫码本地解码在 M1-06 实现并通过 M1-07/M5 验收；Glass/AGSL 在 M3-01 真机验证。
- M0 诊断页 `pages/index/index.uvue` 只是验证入口，M3 替换为正式页面，不进入正式导航。

验证记录见 `docs/mobile/m0-native-probe.md`。
