#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const failures = []

function fail(message) {
  failures.push(message)
}

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8').replace(/\r\n/g, '\n')
}

function readJson(relativePath) {
  try {
    return JSON.parse(read(relativePath))
  } catch (error) {
    fail(`${relativePath} 不是有效 JSON：${error instanceof Error ? error.message : String(error)}`)
    return {}
  }
}

const release = readJson('scripts/mobile-release-config.json')
const manifest = readJson('apps/mobile/manifest.json')
const mobileConfig = read('apps/mobile/config/mobile.ts')
const androidManifest = read('apps/mobile/AndroidManifest.xml')
const backupRules = read('apps/mobile/nativeResources/android/res/xml/backup_rules.xml')
const extractionRules = read('apps/mobile/nativeResources/android/res/xml/data_extraction_rules.xml')
const networkConfig = read('apps/mobile/nativeResources/android/res/xml/network_security_config.xml')
const nativeConfig = readJson('apps/mobile/uni_modules/flowtask-native/utssdk/app-android/config.json')
const releaseWorkflow = read('.github/workflows/release-app.yml')

if (!/^\d+\.\d+\.\d+$/.test(release.versionName ?? '')) fail('正式版本号格式无效')
if (release.tag !== `mobile-v${release.versionName}`) fail('正式 Release 标签必须为 mobile-v<版本>')
if (release.assetName !== `FlowTask-Mobile-${release.versionName}.apk`) fail('APK 资产名不符合约定')
if (release.checksumName !== `${release.assetName}.sha256`) fail('校验文件资产名不符合约定')
if (!Number.isSafeInteger(release.versionCode) || release.versionCode < 1000099) {
  fail('正式 versionCode 必须为不低于 1000099 的单调整数')
}
if (release.minSdkVersion !== 31) fail('正式 minSdkVersion 必须为 31（Android 12）')
if (!/^[0-9a-f]{64}$/.test(release.signingCertificateSha256 ?? '')) {
  fail('公开的签名证书 SHA-256 指纹格式无效')
}
if (release.minifyEnabled !== false || release.mappings !== false) {
  fail('按用户 2026-12-30 要求，正式云打包不启用付费 R8/mapping（minifyEnabled=false、mappings=false）')
}
if (release.hbuilderVersion !== '5.41.2026122701-alpha') fail('HBuilder 固定版本与 M0 验证版本不一致')
if (!fs.existsSync(path.join(root, release.releaseNotes))) fail(`缺少发布说明 ${release.releaseNotes}`)
else {
  const releaseNotes = read(release.releaseNotes)
  if (!releaseNotes.includes(`v${release.versionName}`)) {
    fail(`发布说明 ${release.releaseNotes} 未包含版本 v${release.versionName}`)
  }
}
if (!releaseWorkflow.includes(`default: ${release.tag}`)) {
  fail(`release-app.yml 的 tag 默认值必须为 ${release.tag}`)
}
if (!releaseWorkflow.includes(`VERSION: '${release.versionName}'`)) {
  fail(`release-app.yml 的 GitCode VERSION 必须为 '${release.versionName}'`)
}
if (!releaseWorkflow.includes(`Publish GitHub ${release.tag} Release`)) {
  fail(`release-app.yml 的 GitHub 发布 job 名称必须包含 ${release.tag}`)
}
if (!releaseWorkflow.includes(`Publish GitCode ${release.tag} Release`)) {
  fail(`release-app.yml 的 GitCode 发布 job 名称必须包含 ${release.tag}`)
}

if (manifest.versionName !== release.versionName) fail('manifest.json versionName 与发布配置不一致')
if (manifest.versionCode !== release.versionCode) fail('manifest.json versionCode 与发布配置不一致')
if (manifest.appid !== release.appId) fail('manifest.json AppID 与发布配置不一致')
if (manifest['app-android']?.distribute?.packagename !== release.packageName) {
  fail('manifest.json 包名与发布配置不一致')
}
if (manifest['app-android']?.distribute?.minSdkVersion !== release.minSdkVersion) {
  fail('manifest.json minSdkVersion 与发布配置不一致')
}
const iconConfig = manifest['app-android']?.distribute?.icons
const expectedIcons = [
  ['hdpi', 72, 'static/app-icons/android/icon-72.png'],
  ['xhdpi', 96, 'static/app-icons/android/icon-96.png'],
  ['xxhdpi', 144, 'static/app-icons/android/icon-144.png'],
  ['xxxhdpi', 192, 'static/app-icons/android/icon-192.png']
]
if (!iconConfig || typeof iconConfig !== 'object') {
  fail('manifest.json 缺少 Android 传统应用图标配置 app-android.distribute.icons')
} else {
  for (const [density, size, expectedPath] of expectedIcons) {
    const configured = iconConfig[density]
    if (configured !== expectedPath) {
      fail(`manifest.json ${density} 图标必须指向 ${expectedPath}`)
      continue
    }
    const iconPath = path.join(root, 'apps', 'mobile', configured)
    if (!fs.existsSync(iconPath)) {
      fail(`缺少 Android 应用图标 ${configured}`)
      continue
    }
    const bytes = fs.readFileSync(iconPath)
    if (bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
      fail(`${configured} 不是有效 PNG`)
    } else if (bytes.readUInt32BE(16) !== size || bytes.readUInt32BE(20) !== size) {
      fail(`${configured} 尺寸必须为 ${size}x${size}`)
    }
  }
}
const adaptiveIcon = 'apps/mobile/nativeResources/android/res/mipmap-anydpi-v26/icon.xml'
const adaptiveBackground = 'apps/mobile/nativeResources/android/res/drawable/icon_background.xml'
if (!fs.existsSync(path.join(root, adaptiveIcon))) fail(`缺少自适应图标 ${adaptiveIcon}`)
else {
  const adaptive = read(adaptiveIcon)
  if (!adaptive.includes('@drawable/icon_background') || !adaptive.includes('@drawable/icon_foreground')) {
    fail('自适应图标 XML 必须引用 icon_background 与 icon_foreground')
  }
}
if (!fs.existsSync(path.join(root, adaptiveBackground))) fail(`缺少自适应图标背景 ${adaptiveBackground}`)
for (const [density, size] of [['hdpi', 162], ['xhdpi', 216], ['xxhdpi', 324], ['xxxhdpi', 432]]) {
  const foreground = `apps/mobile/nativeResources/android/res/drawable-${density}/icon_foreground.png`
  if (!fs.existsSync(path.join(root, foreground))) {
    fail(`缺少自适应前景 ${foreground}`)
    continue
  }
  const bytes = fs.readFileSync(path.join(root, foreground))
  if (bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
    fail(`${foreground} 不是有效 PNG`)
  } else if (bytes.readUInt32BE(16) !== size || bytes.readUInt32BE(20) !== size) {
    fail(`${foreground} 尺寸必须为 ${size}x${size}`)
  }
}
const excludedPermissions = manifest['app-android']?.distribute?.excludePermissions
if (!Array.isArray(excludedPermissions)) {
  fail('manifest.json 缺少 excludePermissions 最小权限收敛配置')
} else {
  for (const permission of [
    'WRITE_EXTERNAL_STORAGE',
    'READ_EXTERNAL_STORAGE',
    'READ_MEDIA_IMAGES',
    'READ_MEDIA_VIDEO',
    'READ_MEDIA_VISUAL_USER_SELECTED',
    'RECORD_AUDIO',
    'READ_PHONE_STATE'
  ]) {
    if (!excludedPermissions.some((entry) => String(entry).includes(`android.permission.${permission}`))) {
      fail(`manifest.json excludePermissions 缺少 ${permission}`)
    }
  }
}
if (!mobileConfig.includes(`MOBILE_APP_VERSION = '${release.versionName}'`)) {
  fail('移动端 MOBILE_APP_VERSION 与发布配置不一致')
}
if (!mobileConfig.includes(`MINIMUM_DESKTOP_VERSION = '${release.minimumDesktopVersion}'`)) {
  fail('移动端 MINIMUM_DESKTOP_VERSION 与发布配置不一致')
}
if (Number(nativeConfig.minSdkVersion) !== release.minSdkVersion) {
  fail('flowtask-native 的 minSdkVersion 与发布配置不一致')
}

for (const required of [
  'android:allowBackup="false"',
  'android:fullBackupContent="@xml/backup_rules"',
  'android:dataExtractionRules="@xml/data_extraction_rules"',
  'android:usesCleartextTraffic="false"',
  'android:networkSecurityConfig="@xml/network_security_config"'
]) {
  if (!androidManifest.includes(required)) fail(`AndroidManifest.xml 缺少安全配置：${required}`)
}
if (/usesCleartextTraffic="true"/.test(androidManifest)) fail('AndroidManifest.xml 不得允许明文流量')
for (const domain of ['root', 'file', 'database', 'sharedpref', 'external']) {
  if (!backupRules.includes(`<exclude domain="${domain}" path="." />`)) {
    fail(`backup_rules.xml 缺少 ${domain} 备份排除`)
  }
  if (!extractionRules.includes(`<exclude domain="${domain}" path="." />`)) {
    fail(`data_extraction_rules.xml 缺少 ${domain} 备份/迁移排除`)
  }
}
if (!networkConfig.includes('cleartextTrafficPermitted="false"')) {
  fail('network_security_config.xml 必须禁止明文流量')
}

if (failures.length > 0) {
  console.error(`移动端发布配置检查失败（${failures.length} 项）：`)
  for (const failure of failures) console.error(`- ${failure}`)
  process.exit(1)
}

console.log(
  `移动端发布配置 OK：${release.packageName} ${release.versionName} (${release.versionCode})，minSdk=${release.minSdkVersion}，桌面端最低 ${release.minimumDesktopVersion}，R8=false（用户要求不启用混淆），标签 ${release.tag}`
)
