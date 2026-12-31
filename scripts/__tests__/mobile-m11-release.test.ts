import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (relative: string): string => fs.readFileSync(path.join(root, relative), 'utf8')
const json = <T>(relative: string): T => JSON.parse(read(relative)) as T

const release = json<{
	versionName: string
	versionCode: number
	packageName: string
	appId: string
	minSdkVersion: number
	minimumDesktopVersion: string
	tag: string
	assetName: string
	checksumName: string
	releaseNotes: string
	signingCertificateSha256: string
	hbuilderVersion: string
	minifyEnabled: boolean
	mappings: boolean
}>('scripts/mobile-release-config.json')
const manifest = json<{
	versionName: string
	versionCode: number
	appid: string
	'app-android': { distribute: { packagename: string; minSdkVersion: number } }
}>('apps/mobile/manifest.json')
const mobileConfig = read('apps/mobile/config/mobile.ts')
const workflow = read('.github/workflows/release-app.yml')
const releaseNotes = read(release.releaseNotes)

describe('M12 1.2.0 版本与发布配置冻结', () => {
	it('版本、标签、资产、最低系统与桌面端兼容基线一致', () => {
		expect(release.versionName).toBe('1.2.0')
		expect(release.versionCode).toBe(1020099)
		expect(release.packageName).toBe('cn.flowtask.mobile')
		expect(release.appId).toBe('__UNI__7600027')
		expect(release.minSdkVersion).toBe(31)
		expect(release.minimumDesktopVersion).toBe('2.7.0')
		expect(release.tag).toBe('mobile-v1.2.0')
		expect(release.assetName).toBe('FlowTask-Mobile-1.2.0.apk')
		expect(release.checksumName).toBe('FlowTask-Mobile-1.2.0.apk.sha256')
		expect(release.releaseNotes).toBe('release/release-app-1.2.0.md')
		expect(release.hbuilderVersion).toBe('5.41.2026122701-alpha')
		expect(release.minifyEnabled).toBe(false)
		expect(release.mappings).toBe(false)
		expect(release.signingCertificateSha256).toMatch(/^[0-9a-f]{64}$/)
		expect(manifest.versionName).toBe(release.versionName)
		expect(manifest.versionCode).toBe(release.versionCode)
		expect(manifest.appid).toBe(release.appId)
		expect(manifest['app-android'].distribute.packagename).toBe(release.packageName)
		expect(manifest['app-android'].distribute.minSdkVersion).toBe(release.minSdkVersion)
		expect(mobileConfig).toContain("MOBILE_APP_VERSION = '1.2.0'")
		expect(mobileConfig).toContain("MINIMUM_DESKTOP_VERSION = '2.7.0'")
	})

	it('release-app.yml 的默认标签、GitCode VERSION 与发布 job 名称全部指向 1.2.0', () => {
		expect(workflow).toContain('default: mobile-v1.2.0')
		expect(workflow).toContain("VERSION: '1.2.0'")
		expect(workflow).toContain('name: Publish GitHub mobile-v1.2.0 Release')
		expect(workflow).toContain('name: Publish GitCode mobile-v1.2.0 Release')
		expect(workflow).not.toContain("VERSION: '1.0.0'")
		expect(workflow).not.toContain('default: mobile-v1.0.0')
	})

	it('发布说明覆盖变更、安装升级、兼容、安全、未验证项、版本码、构建、校验与反馈渠道', () => {
		for (const required of [
			'# 简程 FlowTask 移动端 v1.2.0',
			'应用锁',
			'离线只读缓存 v2',
			'系统本地通知',
			'自动更新',
			'Android 12（API 31）',
			'2.7.0',
			'安全边界',
			'未执行项',
			'1020099',
			'mobile-v1.2.0',
			'5.41.2026122701-alpha',
			'minifyEnabled=false',
			'SHA-256',
			'apksigner',
			'问题反馈'
		]) {
			expect(releaseNotes, required).toContain(required)
		}
		expect(releaseNotes).not.toMatch(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u)
	})

	it('README 与移动端设计/架构/安全/API 当前基线已更新，历史 1.0.0 发布记录保持原样', () => {
		expect(read('apps/mobile/README.md')).toContain('versionName=1.2.0')
		expect(read('apps/mobile/README.md')).toContain('versionCode=1020099')
		expect(read('docs/mobile/FlowTask_Mobile_UI_UX_Design_Liquid_Glass.md')).toContain('Operational Glass 2.0')
		expect(read('docs/mobile/FlowTask_Mobile_UI_UX_Design_Liquid_Glass.md')).toContain('1.2.0 开发冻结')
		expect(read('docs/mobile/architecture.md')).toContain('Android 1.2.0')
		expect(read('docs/mobile/architecture.md')).toContain('1020099')
		expect(read('docs/mobile/security.md')).toContain('Android 1.2.0')
		expect(read('docs/mobile/security.md')).toContain('mobile-v1.2.0')
		expect(read('docs/mobile/api.md')).toContain('Android 1.2.0')
		expect(read('docs/mobile/api.md')).toContain('versionName=1.2.0')
		const historical = read('docs/mobile/m6-1.0.0-release.md')
		expect(historical).toContain('Android 1.0.0 发布记录')
		expect(historical).toContain('mobile-v1.0.0')
	})

	it('发布配置检查脚本接受当前 1.2.0 配置并包含工作流/权限/组件/图标防漂移校验', () => {
		const output = execFileSync('node', ['scripts/check-mobile-release-config.mjs'], { cwd: root, encoding: 'utf8' })
		expect(output).toContain('cn.flowtask.mobile 1.2.0 (1020099)')
		expect(output).toContain('mobile-v1.2.0')
		const checker = read('scripts/check-mobile-release-config.mjs')
		expect(checker).toContain('releaseWorkflow.includes')
		expect(checker).toContain('app-android.distribute.icons')
		expect(checker).toContain('icon_foreground.png')
		expect(checker).toContain('合并清单缺少必需权限')
		expect(checker).toContain('FlowTaskNotificationJobService')
	})
})
