import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
	compareUpdateVersions,
	mobileAssetName,
	mobileAssetUrl,
	mobileTagForVersion,
	parseChecksumFile,
	parseReleaseDigest,
	parseReleaseList,
	parseStableMobileVersion,
	parseUpdateFetchEnvelope,
	plainReleaseNotes,
	resolveUpdatePlan,
	selectUpdateCandidates,
	shouldAutoCheckUpdates,
	updateSourceLabel,
	formatUpdateSize,
	type ReleaseCandidate,
	type ReleaseProbe
} from '../../apps/mobile/services/update-service'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')
const nativeSource = fs.readFileSync(
	path.join(mobileDir, 'uni_modules', 'flowtask-native', 'utssdk', 'app-android', 'index.uts'),
	'utf8'
)
const updateNative = nativeSource.slice(nativeSource.indexOf('// 1.2.0 自动更新'))
const nativeInterface = fs.readFileSync(
	path.join(mobileDir, 'uni_modules', 'flowtask-native', 'utssdk', 'interface.uts'),
	'utf8'
)
const pluginManifest = fs.readFileSync(
	path.join(mobileDir, 'uni_modules', 'flowtask-native', 'utssdk', 'app-android', 'AndroidManifest.xml'),
	'utf8'
)
const rootManifest = fs.readFileSync(path.join(mobileDir, 'AndroidManifest.xml'), 'utf8')
const settingsTab = fs.readFileSync(path.join(mobileDir, 'components', 'settings', 'SettingsTab.uvue'), 'utf8')

const HASH_A = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)

function asset(source: 'github' | 'gitcode', version: string, checksum: boolean, overrides: Record<string, unknown> = {}) {
	const name = mobileAssetName(version, checksum)
	return {
		name,
		type: 'attach',
		size: checksum ? 90 : 41_000_000,
		digest: 'sha256:' + (checksum ? HASH_B : HASH_A),
		browser_download_url: mobileAssetUrl(source, version, checksum),
		...overrides
	}
}

function release(source: 'github' | 'gitcode', version: string, overrides: Record<string, unknown> = {}) {
	return {
		tag_name: mobileTagForVersion(version),
		draft: false,
		prerelease: false,
		body: '## 更新\n\n- **修复** 与 `优化`\n- [说明](https://example.com)',
		assets: [asset(source, version, false), asset(source, version, true)],
		...overrides
	}
}

function probe(source: 'github' | 'gitcode', versions: string[], latencyMs = 100): ReleaseProbe {
	const candidates: ReleaseCandidate[] = versions.map((version) => ({
		source,
		version,
		tag: mobileTagForVersion(version),
		releaseNotes: '说明',
		apkUrl: mobileAssetUrl(source, version, false),
		checksumUrl: mobileAssetUrl(source, version, true),
		apkSize: 41_000_000,
		apkDigest: HASH_A,
		checksumSize: 90,
		checksumDigest: HASH_B,
		latencyMs
	}))
	return { source, ok: true, candidates, latencyMs, error: '' }
}

describe('M12-05 更新源选择与校验文件', () => {
	it('仅接受稳定 mobile-v semver，拒绝草稿/预发布/桌面版/错误标签', () => {
		expect(parseStableMobileVersion('mobile-v1.2.0')).toBe('1.2.0')
		expect(parseStableMobileVersion('mobile-v01.2.0')).toBeNull()
		expect(parseStableMobileVersion('mobile-v1.2.0-rc.1')).toBeNull()
		expect(parseStableMobileVersion('v1.2.0')).toBeNull()
		expect(compareUpdateVersions('1.2.0', '1.1.9')).toBe(1)
		expect(compareUpdateVersions('1.2.0', '1.2.0')).toBe(0)
		expect(compareUpdateVersions('1.1.0', '1.2.0')).toBe(-1)
	})

	it('每个候选必须同时有精确 APK 与 .sha256 资产、官方路径、大小与 Release 摘要', () => {
		const raw = JSON.stringify([
			release('github', '1.2.0'),
			release('github', '1.3.0', { draft: true }),
			release('github', '1.4.0', { prerelease: true }),
			release('github', '1.5.0-rc.1'),
			{ tag_name: 'v2.7.10', draft: false, prerelease: false, body: '桌面', assets: [] },
			release('github', '1.6.0', { assets: [asset('github', '1.6.0', false)] }),
			release('github', '1.7.0', {
				assets: [
					asset('github', '1.7.0', false, { name: 'Wrong.apk' }),
					asset('github', '1.7.0', true)
				]
			}),
			release('github', '1.8.0', {
				assets: [
					asset('github', '1.8.0', false, { browser_download_url: 'https://evil.example/FlowTask-Mobile-1.8.0.apk' }),
					asset('github', '1.8.0', true)
				]
			}),
			release('github', '1.9.0', {
				assets: [
					asset('github', '1.9.0', false, { digest: 'md5:bad' }),
					asset('github', '1.9.0', true)
				]
			}),
			release('github', '1.10.0', {
				assets: [
					asset('github', '1.10.0', false, { size: 150 * 1024 * 1024 + 1 }),
					asset('github', '1.10.0', true)
				]
			})
		])
		const parsed = parseReleaseList('github', raw, 123)
		expect(parsed.ok).toBe(true)
		expect(parsed.latencyMs).toBe(123)
		expect(parsed.candidates.map((candidate) => candidate.version)).toEqual(['1.2.0'])
		expect(parsed.candidates[0].apkDigest).toBe(HASH_A)
		expect(parsed.candidates[0].apkUrl).toBe('https://github.com/lanlan0811/FlowTask/releases/download/mobile-v1.2.0/FlowTask-Mobile-1.2.0.apk')
		expect(parseReleaseList('github', '{bad').ok).toBe(false)
		expect(parseReleaseDigest(null).present).toBe(false)
		expect(parseReleaseDigest('sha256:bad').valid).toBe(false)
	})

	it('校验文件必须严格为 64 位十六进制、两个空格和精确 APK 文件名', () => {
		expect(parseChecksumFile(HASH_A + '  FlowTask-Mobile-1.2.0.apk\n', 'FlowTask-Mobile-1.2.0.apk')).toBe(HASH_A)
		expect(parseChecksumFile(HASH_A + ' FlowTask-Mobile-1.2.0.apk\n', 'FlowTask-Mobile-1.2.0.apk')).toBeNull()
		expect(parseChecksumFile(HASH_A + '  Other.apk\n', 'FlowTask-Mobile-1.2.0.apk')).toBeNull()
		expect(parseChecksumFile('z'.repeat(64) + '  FlowTask-Mobile-1.2.0.apk\n', 'FlowTask-Mobile-1.2.0.apk')).toBeNull()
	})

	it('自动模式取最高稳定版，同版本按延迟排序；手动源只使用指定源', () => {
		const probes = [probe('github', ['1.2.0', '1.3.0'], 300), probe('gitcode', ['1.3.0', '1.4.0'], 100)]
		const auto = selectUpdateCandidates(probes, '1.1.0', 'auto')
		expect(auto?.version).toBe('1.4.0')
		expect(auto?.candidates.map((candidate) => candidate.source)).toEqual(['gitcode'])
		const same = selectUpdateCandidates([probe('github', ['1.3.0'], 300), probe('gitcode', ['1.3.0'], 100)], '1.1.0', 'auto')
		expect(same?.candidates.map((candidate) => candidate.source)).toEqual(['gitcode', 'github'])
		const manual = selectUpdateCandidates(probes, '1.1.0', 'github')
		expect(manual?.version).toBe('1.3.0')
		expect(manual?.candidates.every((candidate) => candidate.source === 'github')).toBe(true)
		expect(selectUpdateCandidates(probes, '1.4.0', 'auto')).toBeNull()
		expect(selectUpdateCandidates([{ ...probes[1], ok: false }], '1.1.0', 'gitcode')).toBeNull()
		expect(updateSourceLabel('auto')).toContain('GitHub')
		expect(formatUpdateSize(41_000_000)).toContain('MiB')
	})

	it('校验文件与 Release 摘要一致才可下载；两源哈希不一致全部拒绝；一源校验失败可回退', async () => {
		const selection = {
			version: '1.2.0',
			candidates: [
				{ ...probe('github', ['1.2.0'], 300).candidates[0], apkDigest: HASH_A, latencyMs: 300 },
				{ ...probe('gitcode', ['1.2.0'], 100).candidates[0], apkDigest: HASH_A, latencyMs: 100 }
			]
		}
		const both = await resolveUpdatePlan(selection, async () => HASH_A + '  FlowTask-Mobile-1.2.0.apk\n')
		expect(both.error).toBe('')
		expect(both.plan?.candidates.map((candidate) => candidate.source)).toEqual(['gitcode', 'github'])
		const mismatchSelection = {
			version: '1.2.0',
			candidates: [
				{ ...selection.candidates[0], apkDigest: HASH_A },
				{ ...selection.candidates[1], apkDigest: HASH_B }
			]
		}
		const mismatch = await resolveUpdatePlan(mismatchSelection, async (source) =>
			(source === 'github' ? HASH_A : HASH_B) + '  FlowTask-Mobile-1.2.0.apk\n'
		)
		expect(mismatch.plan).toBeNull()
		expect(mismatch.error).toBe('CROSS_SOURCE_HASH_MISMATCH')
		const fallback = await resolveUpdatePlan(selection, async (source) =>
			source === 'github' ? null : HASH_A + '  FlowTask-Mobile-1.2.0.apk\n'
		)
		expect(fallback.plan?.candidates.map((candidate) => candidate.source)).toEqual(['gitcode'])
		const badDigest = await resolveUpdatePlan(selection, async () => HASH_B + '  FlowTask-Mobile-1.2.0.apk\n')
		expect(badDigest.plan).toBeNull()
	})

	it('回前台自动检查最多每 24 小时一次；解析响应与纯文本说明安全', () => {
		const now = 1_700_000_000_000
		expect(shouldAutoCheckUpdates('', now)).toBe(true)
		expect(shouldAutoCheckUpdates(new Date(now - 23 * 60 * 60 * 1000).toISOString(), now)).toBe(false)
		expect(shouldAutoCheckUpdates(new Date(now - 24 * 60 * 60 * 1000).toISOString(), now)).toBe(true)
		expect(parseUpdateFetchEnvelope('{"ok":true,"status":200,"body":"[]"}')).toEqual({ ok: true, status: 200, body: '[]', error: '' })
		expect(parseUpdateFetchEnvelope('{"ok":false,"error":"SECURITY_BLOCKED"}').error).toBe('SECURITY_BLOCKED')
		const notes = plainReleaseNotes('## 标题\n\n- **修复** `问题`\n- [说明](https://example.com)')
		expect(notes).toContain('标题')
		expect(notes).toContain('修复 问题')
		expect(notes).toContain('说明')
		expect(notes).not.toContain('https://example.com')
		expect(notes).not.toContain('**')
	})
})

describe('M12-05 原生更新客户端与安装安全不变量', () => {
	it('公共客户端仅系统 CA、HTTPS、白名单域名/路径、最多 3 次重定向且逐跳复核，无凭证或 Cookie', () => {
		for (const required of [
			'const UPDATE_GITHUB_API_URL',
			'const UPDATE_GITCODE_API_URL',
			"host == 'api.github.com' && path == '/repos/lanlan0811/FlowTask/releases'",
			"host == 'api.gitcode.com' && path == '/api/v5/repos/lan0811/flowtask/releases'",
			"host == 'github.com' && path.startsWith('/lanlan0811/FlowTask/releases/download/'",
			"host == 'release-assets.githubusercontent.com'",
			"host == 'gitcode.com' && path.startsWith('/lan0811/flowtask/releases/download/'",
			'SSLContext.getDefault()',
			'HttpsURLConnection.getDefaultHostnameVerifier()',
			'connection.setInstanceFollowRedirects(false)',
			'for (let hop: Int = 0; hop <= 3; hop++)',
			'if (hop == 3) return updateJsonError(\'TOO_MANY_REDIRECTS\')',
			'if (url.getProtocol() != \'https\') return false',
			'if (url.getUserInfo() != null) return false'
		]) expect(updateNative, required).toContain(required)
		expect(updateNative).not.toContain('Authorization')
		expect(updateNative).not.toContain('Cookie')
		expect(updateNative).not.toContain('session.v1')
		expect(updateNative).not.toContain('token')
		expect(updateNative).not.toContain('TrustAll')
		expect(updateNative).not.toContain('setDefaultHostnameVerifier')
		expect(updateNative).not.toContain("'http://'")
	})

	it('流式下载到私有缓存目录，边下边算 SHA-256，150 MiB 上限，失败删临时文件，成功原子移动', () => {
		for (const required of [
			'const UPDATE_MAX_APK_BYTES: Long = 157286400',
			"context.getCacheDir().getAbsolutePath() + '/flowtask-update'",
			"update-' + version + '.apk.part'",
			'const digest = MessageDigest.getInstance(\'SHA-256\')',
			'digest.update(buffer, 0, count)',
			'output.getFD().sync()',
			'total > UPDATE_MAX_APK_BYTES',
			"return updateJsonError('SIZE_MISMATCH')",
			"return updateJsonError('HASH_MISMATCH')",
			'Os.rename(tempFile.getAbsolutePath(), finalFile.getAbsolutePath())',
			'updateDownloadProgress'
		]) expect(updateNative, required).toContain(required)
		expect(updateNative).toContain('tempFile.delete()')
		expect(updateNative).not.toContain('Files.write')
	})

	it('安装前再次校验哈希、包名、versionName、更高 versionCode、minSdk、非调试、单签名者与固定证书', () => {
		for (const required of [
			"const UPDATE_PACKAGE_NAME = 'cn.flowtask.mobile'",
			"const UPDATE_CERT_SHA256 = '58b3b60a0bdda0fca8abe82beb1bc47f5e338a72654aa6525f31d9375888fb21'",
			'updateSha256File(file) != expectedSha256.toLowerCase()',
			'archive.packageName != UPDATE_PACKAGE_NAME',
			'archive.versionName != versionName',
			'archive.longVersionCode <= current.longVersionCode',
			'appInfo.minSdkVersion > Build.VERSION.SDK_INT',
			'ApplicationInfo.FLAG_DEBUGGABLE',
			'signingInfo.getApkContentsSigners()',
			'signers.size != 1',
			'constantTimeStringEquals(certSha256, UPDATE_CERT_SHA256)',
			"if (verification.length > 0) return updateJsonStatus(false, 'verification_failed')"
		]) expect(updateNative, required).toContain(required)
	})

	it('仅通过 PackageInstaller 用户确认安装，缺少未知来源权限只引导设置，取消保留已校验包', () => {
		for (const required of [
			'packageManager.canRequestPackageInstalls()',
			"return updateJsonStatus(false, 'install_permission_required')",
			'PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)',
			'installer.createSession(params)',
			'session.openWrite(\'base.apk\'',
			'session.fsync(output)',
			'session.commit(pending.getIntentSender())',
			'PendingIntent.getBroadcast(',
			'FlowTaskInstallResultReceiver',
			'PackageInstaller.STATUS_PENDING_USER_ACTION',
			'PackageInstaller.STATUS_SUCCESS',
			'PackageInstaller.STATUS_FAILURE_ABORTED',
			'Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES',
			'updateInstallState = \'cancelled\''
		]) expect(updateNative, required).toContain(required)
		for (const banned of ['pm install', 'Runtime.getRuntime().exec', 'su -c', 'setRequireUserAction(false)', 'MODE_INSTANT']) {
			expect(updateNative, banned).not.toContain(banned)
		}
		expect(rootManifest).toContain('android.permission.REQUEST_INSTALL_PACKAGES')
		expect(pluginManifest).toContain('FlowTaskInstallResultReceiver')
		for (const exported of [
			'UpdateFetchRelease',
			'UpdateFetchChecksum',
			'UpdateDownloadVerified',
			'UpdateInstallVerified',
			'UpdateInstallStatus',
			'UpdateOpenInstallSettings',
			'UpdateCleanupOldPackages',
			'UpdateDownloadProgress'
		]) expect(nativeInterface).toContain(`export type ${exported}`)
	})

	it('PackageInstaller 结果 PendingIntent 使用 MUTABLE 以接收系统回填的安装状态', () => {
		expect(updateNative).toContain('PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE')
		expect(updateNative).not.toContain('PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE')
		expect(updateNative).toContain('PendingIntent.getBroadcast(')
		expect(updateNative).toContain("intent.action != UPDATE_INSTALL_RESULT_ACTION")
	})
})

describe('M12-05 设置页软件更新体验', () => {
	it('显示当前版本、自动检查、更新源、最近检查、手动检查、新版本/大小/纯文本说明、进度与安装', () => {
		for (const token of [
			'软件更新',
			'当前版本',
			'自动检查更新',
			'autoCheckStatusText',
			'toggleAutoCheck',
			'更新源',
			'updateSourceText',
			'cycleUpdateSource',
			'检查更新',
			'lastUpdateCheckText',
			'手动检查',
			'handleCheckUpdates',
			'发现新版本 v{{ updatePlan.version }}',
			'formatUpdateSize(updatePlan.candidates[0].apkSize)',
			'releaseNotesText',
			'下载更新',
			'downloadProgressText',
			'handleDownloadUpdate',
			'安装更新',
			'installStatusText',
			'handleInstallUpdate',
			'不自动下载、不静默安装',
			'最多每 24 小时',
			'update-notes'
		]) expect(settingsTab, token).toContain(token)
		expect(settingsTab).toContain('checkForAppUpdate(true)')
		expect(settingsTab).toContain('downloadUpdatePlan(plan)')
		expect(settingsTab).toContain('installDownloadedUpdate(plan, candidate)')
		expect(settingsTab).toContain('openInstallPermissionSettings()')
		expect(settingsTab).toContain('white-space: pre-wrap')
	})

	it('下载校验后回到前台或同版本刷新时保留已校验候选，不清空安装入口', () => {
		for (const token of [
			'const previousPlan = updatePlan.value',
			'const previousCandidate = downloadedCandidate.value',
			'const keepDownloaded = plan !== null && previousPlan !== null && previousCandidate !== null',
			'plan.version === previousPlan.version && previousCandidate.version === plan.version',
			'if (!keepDownloaded) {',
			'downloadedCandidate.value = result.candidate'
		]) expect(settingsTab, token).toContain(token)
		const applyBlock = settingsTab.slice(
			settingsTab.indexOf('function applyUpdatePlan'),
			settingsTab.indexOf('function stopUpdateProgressPolling')
		)
		expect(applyBlock).not.toMatch(/updatePlan\.value = plan\s+downloadedCandidate\.value = null/)
	})
})
