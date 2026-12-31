import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')
const pluginDir = path.join(mobileDir, 'uni_modules', 'flowtask-native')
const androidSource = fs.readFileSync(
  path.join(pluginDir, 'utssdk', 'app-android', 'index.uts'),
  'utf8'
)
const pluginInterface = fs.readFileSync(path.join(pluginDir, 'utssdk', 'interface.uts'), 'utf8')
const androidConfig = JSON.parse(
  fs.readFileSync(path.join(pluginDir, 'utssdk', 'app-android', 'config.json'), 'utf8')
) as { minSdkVersion?: string; dependencies?: unknown }
const manifest = fs.readFileSync(path.join(mobileDir, 'AndroidManifest.xml'), 'utf8')
const networkConfig = fs.readFileSync(
  path.join(mobileDir, 'nativeResources', 'android', 'res', 'xml', 'network_security_config.xml'),
  'utf8'
)
const backupRules = fs.readFileSync(
  path.join(mobileDir, 'nativeResources', 'android', 'res', 'xml', 'backup_rules.xml'),
  'utf8'
)
const extractionRules = fs.readFileSync(
  path.join(mobileDir, 'nativeResources', 'android', 'res', 'xml', 'data_extraction_rules.xml'),
  'utf8'
)
const diagnosticPage = fs.readFileSync(
  path.join(mobileDir, 'pages', 'index', 'index.uvue'),
  'utf8'
)
const diagnosticConfig = fs.readFileSync(
  path.join(mobileDir, 'pages', 'index', 'boundary-selftest-config.ts'),
  'utf8'
)
const qrScanner = fs.readFileSync(
  path.join(mobileDir, 'utils', 'local-qr-scanner.ts'),
  'utf8'
)

describe('M1-06 Android 原生安全边界（静态约束）', () => {
  it('UTS 插件只依赖 Android 平台能力且最低 API 31；导出固定 CA、Keystore、扫码与 Glass 边界', () => {
    expect(androidConfig.minSdkVersion).toBe('31')
    expect(androidConfig.dependencies).toBeUndefined()
    for (const exported of [
      'SecureHttpsRequest',
      'SecureWebSocketProbe',
      'SecureVaultPut',
      'SecureVaultGet',
      'SecureVaultClear',
      'SecureVaultReport',
      'SecureVaultSelfTest',
      'ScannerBoundaryProbe',
      'GlassMaterialPolicyProbe'
    ]) {
      expect(pluginInterface).toContain(`export type ${exported}`)
    }
    expect(pluginInterface).toContain('Promise<string>')
  })

  it('HTTPS/WSS 固定 CA：校验链签名、有效期、CA 约束、EKU、SPKI 指纹、协议与主机名；无信任所有/降级开关', () => {
    for (const required of [
      'class PinnedTrustManager',
      'TLS_CHAIN_TOO_SHORT',
      'checkValidity()',
      "getBasicConstraints() < 0",
      'TLS_CA_NOT_CA',
      'TLS_LEAF_IS_CA',
      'TLS_EKU_INVALID',
      '1.3.6.1.5.5.7.3.1',
      "MessageDigest.getInstance('SHA-256')",
      'TLS_PIN_MISMATCH',
      'constantTimeStringEquals',
      'class PinnedHostnameVerifier',
      "protocol != 'TLSv1.2' && protocol != 'TLSv1.3'",
      'HttpsURLConnection.getDefaultHostnameVerifier().verify(hostname, session)',
      "SSLContext.getInstance('TLS')",
      'TLS_CERT_EXPIRED',
      'TLS_CHAIN_INVALID',
      'TLS_HOSTNAME_MISMATCH',
      "https://' + host + ':' + port.toString() + path",
      "Host: ' + host + ':' + port.toString()",
      'socket.startHandshake()',
      'Upgrade: websocket'
    ]) {
      expect(androidSource, required).toContain(required)
    }
    expect(androidSource).toContain('normalizePrivateIPv4')
    expect(androidSource).toContain("a == 10 || (a == 172 && b >= 16 && b <= 31) || (a == 192 && b == 168)")
    expect(androidSource).toContain('setEnabledProtocols')
    expect(androidSource).toContain('setInstanceFollowRedirects(false)')
    expect(androidSource).toContain("throw new CertificateException('TLS_CHAIN_INVALID')")
    expect(androidSource).not.toContain('sslVerify')
    expect(androidSource).not.toContain('setDefaultHostnameVerifier')
    expect(androidSource).not.toContain("'http://'")
    expect(androidSource).not.toContain('TrustAll')
    expect(androidSource).not.toContain('trustAll')
    expect(androidSource).not.toContain('return true; // hostname')
    expect(androidSource).not.toContain('checkClientTrusted(chain: KotlinArray<X509Certificate>, authType: string): void {\n    return')
  })

  it('HTTPS/WSS 网络调用经 IO 线程 Promise 包装，错误只返回稳定代码而不回显异常原文', () => {
    expect(androidSource).toContain('function executeHttpsRequest(requestJson: string) : string')
    expect(androidSource).toContain('function executeWebSocketProbe(')
    expect(androidSource.match(/UTSAndroid\.getDispatcher\('io'\)\.async/g)?.length).toBeGreaterThanOrEqual(2)
    expect(androidSource).toContain('return failureJson(classifyNetworkError(e as Exception))')
    expect(androidSource).not.toContain('return failureJson(e.toString')
    expect(androidSource).not.toContain('return failureJson(error.message')
    expect(androidSource).not.toContain('console.log')
    expect(androidSource).not.toContain('console.error')
    expect(androidSource).toContain('function parseRetryAfterSeconds(value: string): number')
    expect(androidSource).toContain("connection.getHeaderField('Retry-After')")
    expect(androidSource).toContain("result.put('retryAfterSeconds', retryAfterSeconds)")
    expect(androidSource).toContain(
      "const hasRequestBody = method == 'POST' || method == 'PUT' || method == 'PATCH' || method == 'DELETE'"
    )
  })

  it('Keystore 保险库使用不可导出 AES-256-GCM，1 MiB、刷盘原子替换、进程内锁与带状态读取', () => {
    for (const required of [
      "'flowtask.mobile.vault.aes.v1'",
      "KeyStore.getInstance('AndroidKeyStore')",
      "KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, 'AndroidKeyStore')",
      'builder.setKeySize(256)',
      'KeyProperties.BLOCK_MODE_GCM',
      'KeyProperties.ENCRYPTION_PADDING_NONE',
      'builder.setRandomizedEncryptionRequired(true)',
      "Cipher.getInstance('AES/GCM/NoPadding')",
      'new GCMParameterSpec(128, iv)',
      'cipher.updateAAD(name.toByteArray(Charsets.UTF_8))',
      'context.getNoBackupFilesDir()',
      "Base64.encodeToString(encrypted, Base64.NO_WRAP)",
      'failClosedVault()',
      'clearVaultFiles()',
      'deleteVaultKey()',
      'iv.size != 12 || encrypted.size < 16',
      'secureVaultClear',
      'secureVaultSelfTest',
      'VAULT_NOT_EMPTY',
      'm1.selftest.corrupt',
      'm1.selftest.keyloss',
      'corruptionCleared = !target.exists() && !vaultAliasExists()',
      'keyLossCleared = !keyLossFile.exists() && !vaultAliasExists()',
      'const VAULT_MAX_PLAINTEXT_BYTES = 1048576',
      'const VAULT_LOCK = new ReentrantLock()',
      'VAULT_LOCK.lock()',
      'VAULT_LOCK.unlock()',
      'FileOutputStream(temp)',
      'output.getFD().sync()',
      'Os.rename(temp.getAbsolutePath(), target.getAbsolutePath())',
      'export const secureVaultRead : SecureVaultRead',
      'key_unavailable',
      'io_error',
      'export const secureVaultDelete : SecureVaultDelete'
    ]) {
      expect(androidSource, required).toContain(required)
    }
    expect(androidSource).not.toContain('SharedPreferences')
    expect(androidSource).not.toContain('setStorage')
    expect(androidSource).not.toContain('localStorage')
    expect(androidSource).not.toContain('getExternalFilesDir')
    expect(androidSource).not.toContain('getExternalCacheDir')
    expect(androidSource).not.toContain('getFilesDir()')
    expect(androidSource).not.toContain('key.getEncoded()!!')
    expect(androidSource).not.toContain('temp.renameTo(target)')
    expect(androidSource).not.toContain('temp.writeText(envelope)')
  })

  it('原生边界诊断页默认关闭网络自检；开启时仅通过固定 CA 导出接口验证拒绝场景', () => {
    expect(diagnosticConfig).toContain('enabled: false')
    expect(diagnosticPage).toContain('secureVaultSelfTest')
    expect(diagnosticPage).toContain('secureHttpsRequest')
    expect(diagnosticPage).toContain('secureWebSocketProbe')
    expect(diagnosticPage).toContain('if (boundarySelfTestConfig.enabled)')
    for (const scenario of [
      'TLS_PIN_MISMATCH',
      'TLS_HOSTNAME_MISMATCH',
      'TLS_CERT_EXPIRED',
      'INVALID_HOST'
    ]) {
      expect(diagnosticPage).toContain(scenario)
    }
    expect(diagnosticPage).not.toContain('sslVerify')
    expect(diagnosticPage).not.toContain('rejectUnauthorized')
    expect(diagnosticPage).not.toContain('http://')
  })

  it('扫码由统一适配层使用内置本地解码（仅相机/二维码/无上传）；Glass 仅 API33+ 且 M3-01 验证通过前保持降级', () => {
    expect(androidSource).toContain('scannerBoundaryReport')
    expect(androidSource).toContain("builtInScanCode=true")
    expect(androidSource).toContain('PackageManager.FEATURE_CAMERA_ANY')
    expect(androidSource).toContain('const GLASS_AGSL_VERIFIED_FOR_PRODUCTION = false')
    const sdkGate = androidSource.indexOf('Build.VERSION.SDK_INT >= 33')
    const shaderClass = androidSource.indexOf("Class.forName('android.graphics.RuntimeShader')")
    expect(sdkGate).toBeGreaterThan(-1)
    expect(shaderClass).toBeGreaterThan(sdkGate)
    expect(androidSource).toContain("mode: 'frosted_fallback'")
    expect(androidSource).toContain('runtimeShaderPresent = false')
    expect(androidSource).not.toContain('const GLASS_AGSL_VERIFIED_FOR_PRODUCTION = true')
    expect(diagnosticPage).toContain('secureVaultPut')
    expect(diagnosticPage).toContain('getGlassMaterialPolicy')
    expect(diagnosticPage).toContain('scannerBoundaryReport')
    expect(diagnosticPage).toContain('scanLocalQrCode')
    expect(diagnosticPage).toContain('cancelPendingLocalScan()')
    expect(qrScanner).toContain('uni.scanCode')
    expect(qrScanner).toContain('export function cancelPendingLocalScan')
    expect(qrScanner).toContain('pendingScanResolver')
    expect(qrScanner).toContain('onlyFromCamera: true')
    expect(qrScanner).toContain("scanType: ['qrCode']")
    expect(qrScanner).toContain('LOCAL_QR_MAX_PAYLOAD_LENGTH = 4096')
    expect(qrScanner).toContain('resolver({ status: \'failed\', value: \'\' })')
    expect(qrScanner).toContain('finish({ status: \'failed\', value: \'\' })')
    expect(qrScanner).not.toContain('chooseImage')
    expect(qrScanner).not.toContain('uploadFile')
    expect(qrScanner).not.toContain('uni.request')
    expect(qrScanner).not.toContain('fetch(')
    expect(qrScanner).not.toContain('console.log')
    expect(qrScanner).not.toContain('setStorage')
  })

  it('源码 Android 清单请求禁备份/明文流量，原生资源排除全部备份与迁移域并保留相机权限', () => {
    // HBuilderX 5.41 云端基础模板实测仍合并 allowBackup=true；合并清单与有效备份排除规则见
    // docs/mobile/m1-native-boundary.md §3.4/§4.5，本测试仅固定仓库源配置与资源约束。
    expect(manifest).toContain('android:allowBackup="false"')
    expect(manifest).toContain('android:usesCleartextTraffic="false"')
    expect(manifest).toContain('android:networkSecurityConfig="@xml/network_security_config"')
    expect(manifest).toContain('android:fullBackupContent="@xml/backup_rules"')
    expect(manifest).toContain('android:dataExtractionRules="@xml/data_extraction_rules"')
    expect(manifest).toContain('tools:replace="android:allowBackup,android:fullBackupContent,android:usesCleartextTraffic"')
    expect(manifest).toContain('android.permission.CAMERA')
    expect(manifest).toContain('android.permission.INTERNET')
    expect(manifest).not.toContain('usesCleartextTraffic="true"')
    expect(manifest).not.toContain('allowBackup="true"')
    expect(networkConfig).toContain('cleartextTrafficPermitted="false"')
    expect(networkConfig).not.toContain('cleartextTrafficPermitted="true"')
    expect(networkConfig).not.toContain('src="user"')
    expect(backupRules).not.toContain('include ')
    for (const domain of ['root', 'file', 'database', 'sharedpref', 'external']) {
      expect(backupRules).toContain(`domain="${domain}" path="."`)
      expect(extractionRules).toContain(`domain="${domain}" path="."`)
    }
    expect(extractionRules).toContain('<cloud-backup')
    expect(extractionRules).toContain('<device-transfer>')
    expect(extractionRules).not.toContain('<include ')
  })
})
