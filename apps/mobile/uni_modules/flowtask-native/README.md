# flowtask-native（Android 原生安全边界）

仅 Android 的 UTS 插件，承载 FlowTask Android 1.0.0 的原生安全边界；业务页面应通过后续的移动端适配层调用，不直接处理证书、密钥、Token 或原始密文。

## 导出边界

- `probeNativeCapabilities()` / `probeKeystoreAesGcm()`：M0 兼容的平台/Keystore 探针。
- `secureHttpsRequest(requestJson): Promise<string>`：经 IO 线程执行的 HTTPS 请求。仅允许私有 IPv4 字面量、`https://` 与固定 CA 指纹；校验完整证书链、CA SPKI SHA-256、有效期、CA/叶证书约束、EKU serverAuth、TLS ≥1.2、IP SAN/主机名；不跟随重定向，不降级明文。输入输出为 JSON 字符串，无 Token/私钥日志。
- `secureWebSocketProbe(configJson, path, headersJson): Promise<string>`：与 HTTPS 共用 `PinnedTrustManager` / `PinnedHostnameVerifier` 的 WSS 握手边界（TLS 握手 + HTTP Upgrade/`Sec-WebSocket-Accept` 校验）；用于 M1-06 安全验证，持久事件循环在 M2-05 接入。
- `secureVaultPut/Get/Has/Delete/Clear/Report`：AndroidKeyStore 不可导出 AES-256-GCM 保险库，密文（版本/IV/密文）写入 `getNoBackupFilesDir()/flowtask-vault`，AAD 绑定逻辑名称；密钥不可导出、不写 SharedPreferences/External/普通文件；Keystore 失效、密文篡改、格式异常或解密失败时清空保险库文件与密钥并返回失败/空串（fail closed，重新配对）。
- `secureVaultSelfTest()`：仅用于原生边界诊断的空库破坏性自检；保险库存在任意记录时返回 `selftestOk=false;reason=VAULT_NOT_EMPTY` 并拒绝执行。空库时只使用 `m1.selftest.*` 逻辑名，验证密文篡改与密钥丢失均会清空记录/别名，最后重建 Key 并做一次公开值的写入/读取/删除。
- `scannerBoundaryReport()`：相机/Camera2 与 DCloud 内置本地扫码能力边界探针；业务页面统一通过 `apps/mobile/utils/local-qr-scanner.ts` 调用内置 `uni.scanCode`（`onlyFromCamera: true`、仅 `qrCode`、App 端本地解码、不上传图片）。HBuilderX 5.41 内置扫码页取消时不回调，调用页必须在 `onShow` 调用 `cancelPendingLocalScan()`；实际配对页与扫码业务验收在 M1-07 完成。
- `getGlassMaterialPolicy()`：返回 `apiLevel/platformSupported/runtimeShaderPresent/verifiedForProduction/mode/reason`。只有 API33+ 且 `GLASS_AGSL_VERIFIED_FOR_PRODUCTION=true` 才返回 `agsl_liquid`；M1-06 保持 `false`，在 M3-01 真机渲染/性能验收前固定返回 `frosted_fallback`（Android 12 始终降级）。

## 验证

- `docs/mobile/m1-native-boundary.md` 记录接口、安全设计与 HBuilderX 真实 UTS 编译证据。
- `scripts/__tests__/mobile-native-boundary.test.ts` 在 CI 中静态校验安全不变量（无 `sslVerify`、无信任所有、无明文 URL、备份/明文流量配置等）。
- 需要用户本机输入签名证书口令后云打包/自定义基座，才能在实体/模拟器上执行安装与扫码/网络实测；该步骤尚未完成前不得声称设备侧安全验收通过。
