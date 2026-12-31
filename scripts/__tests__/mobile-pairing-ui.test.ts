import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MOBILE_APP_VERSION, MOBILE_API_PREFIX } from '../../apps/mobile/config/mobile'
import { MOBILE_CAPABILITY_CATALOG } from '../../apps/mobile/services/capabilities'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')
const connectPage = fs.readFileSync(
	path.join(mobileDir, 'pages', 'connect', 'index.uvue'),
	'utf8'
)
const settingsPage = fs.readFileSync(
	path.join(mobileDir, 'pages', 'settings', 'index.uvue'),
	'utf8'
)
const diagnosticPage = fs.readFileSync(
	path.join(mobileDir, 'pages', 'index', 'index.uvue'),
	'utf8'
)
const manifest = JSON.parse(fs.readFileSync(path.join(mobileDir, 'manifest.json'), 'utf8')) as {
	versionName: string
	'uni-app-x': { vapor: boolean }
	'app-android': { distribute: { minSdkVersion: number; packagename: string } }
}
const pagesConfig = JSON.parse(
	fs.readFileSync(path.join(mobileDir, 'pages.json'), 'utf8').replace(/\/\/.*$/gm, '')
) as { pages: Array<{ path: string; style: { navigationBarTitleText: string } }> }
const serviceDir = path.join(mobileDir, 'services')
const serviceFiles = fs.readdirSync(serviceDir)
	.filter((name) => name.endsWith('.ts'))
	.map((name) => ({
		name,
		source: fs.readFileSync(path.join(serviceDir, name), 'utf8')
	}))
const runtimeAdapter = serviceFiles.find((file) => file.name === 'native-runtime.ts')?.source ?? ''

function buttonContents(source: string): string[] {
	const contents: string[] = []
	let cursor = 0
	while (cursor < source.length) {
		const start = source.indexOf('<button', cursor)
		if (start < 0) break
		let index = start + '<button'.length
		let quote = ''
		for (; index < source.length; index++) {
			const char = source[index]
			if (quote.length > 0) {
				if (char === quote) quote = ''
			} else if (char === '"' || char === "'") {
				quote = char
			} else if (char === '>') {
				break
			}
		}
		const end = source.indexOf('</button>', index + 1)
		if (end < 0) break
		contents.push(source.slice(index + 1, end))
		cursor = end + '</button>'.length
	}
	return contents
}

function selfClosingTags(source: string, name: string): string[] {
	const tags: string[] = []
	let cursor = 0
	while (cursor < source.length) {
		const start = source.indexOf('<' + name, cursor)
		if (start < 0) break
		const end = source.indexOf('/>', start)
		if (end < 0) break
		tags.push(source.slice(start, end + 2))
		cursor = end + 2
	}
	return tags
}

describe('M1-07 正式配对与连接安全 UI（静态安全约束）', () => {
	it('正式入口为首次连接页和连接与安全页，诊断页不进入正式导航', () => {
		const paths = pagesConfig.pages.map((page) => page.path)
		expect(paths.slice(0, 2)).toEqual(['pages/connect/index', 'pages/settings/index'])
		expect(paths).toContain('pages/index/index')
		expect(paths).toContain('pages/tabs/index')
		expect(pagesConfig.pages[0].style.navigationBarTitleText).toBe('连接桌面端')
		expect(pagesConfig.pages[1].style.navigationBarTitleText).toBe('连接与安全')
		expect(pagesConfig.pages.find((page) => page.path === 'pages/index/index')?.style.navigationBarTitleText).toBe('原生安全边界诊断')
		expect(pagesConfig.pages.find((page) => page.path === 'pages/tabs/index')?.style.navigationBarTitleText).toBe('FlowTask')
		expect(connectPage).not.toContain('pages/index/index')
		expect(settingsPage).not.toContain('pages/index/index')
		expect(connectPage).not.toContain('glass-playground')
	})

	it('配对页可执行状态齐全，扫码取消在 onShow 收敛，成功后主操作进入主界面、次操作查看连接与安全', () => {
		for (const label of [
			'扫描桌面端二维码',
			'等待桌面端批准',
			'验证认证连接',
			'进入 FlowTask',
			'查看连接与安全',
			'取消等待',
			'重新验证连接',
			'重新扫码'
		]) {
			expect(connectPage, label).toContain(label)
		}
		expect(connectPage).toContain('cancelPendingPairingScan()')
		expect(connectPage).toContain('verifySavedSession()')
		expect(connectPage).toContain("uni.reLaunch({ url: '/pages/tabs/index' })")
		expect(connectPage).toContain("uni.reLaunch({ url: '/pages/settings/index' })")
		expect(connectPage).toContain('sessionSaved')
		expect(connectPage).toContain('handleCancelWaiting')
		expect(connectPage).toContain('重新验证连接')
		expect(connectPage).toContain('清除本机凭证并重新扫码')
		const primaryIndex = connectPage.indexOf('label="进入 FlowTask"')
		const secondaryIndex = connectPage.indexOf('label="查看连接与安全"')
		expect(primaryIndex).toBeGreaterThan(-1)
		expect(secondaryIndex).toBeGreaterThan(primaryIndex)
		expect(connectPage.slice(primaryIndex, secondaryIndex)).toContain('variant="primary"')
		expect(connectPage.slice(primaryIndex, secondaryIndex)).toContain('@click="openTabs"')
	})

	it('连接与安全页展示主机、设备、权限、最后同步，并提供重连、重新配对、清除和撤销', () => {
		for (const label of [
			'当前主机与设备',
			'最后同步',
			'桌面版本',
			'接口版本',
			'CA 指纹',
			'当前设备',
			'已授予权限',
			'连接操作',
			'技术详情',
			'重新验证连接',
			'重新扫码配对',
			'断开并清除本机凭证',
			'撤销当前设备',
			'桌面端已确认撤销',
			'无法确认桌面端撤销'
		]) {
			expect(settingsPage, label).toContain(label)
		}
		expect(settingsPage).toContain('formatLocalDateTime')
		expect(settingsPage).toContain('formatExpiryRemaining')
		expect(settingsPage).toContain('revokeSavedDevice()')
		expect(settingsPage).toContain('clearSavedSession()')
		expect(settingsPage).toContain('verifySavedSession()')
		expect(settingsPage).toContain('state !== \'connected\'')
	})

	it('正式页面不直接访问证书、Keystore、Token、扫描器或普通存储，业务网络只走原生固定 CA 出口', () => {
		for (const source of [connectPage, settingsPage]) {
			expect(source).not.toContain('flowtask-native')
			expect(source).not.toContain('secureHttpsRequest')
			expect(source).not.toContain('secureVault')
			expect(source).not.toContain('local-qr-scanner')
			expect(source).not.toMatch(/\btoken\b/i)
			expect(source).not.toContain('setStorage')
			expect(source).not.toContain('localStorage')
			expect(source).not.toContain('console.log')
			expect(source).not.toContain('console.error')
		}
		for (const file of serviceFiles) {
			expect(file.source, file.name).not.toContain('setStorage')
			expect(file.source, file.name).not.toContain('localStorage')
			expect(file.source, file.name).not.toContain('SharedPreferences')
			expect(file.source, file.name).not.toContain('console.log')
			expect(file.source, file.name).not.toContain('console.error')
			expect(file.source, file.name).not.toContain('sslVerify')
			expect(file.source, file.name).not.toContain('rejectUnauthorized')
			expect(file.source, file.name).not.toContain('fetch(')
			expect(file.source, file.name).not.toContain('uni.request')
			expect(file.source, file.name).not.toContain('http://')
		}
		expect(runtimeAdapter).toContain("from '@/uni_modules/flowtask-native'")
		expect(runtimeAdapter).toContain('secureHttpsRequest')
		expect(runtimeAdapter).toContain('secureVaultClear')
		expect(runtimeAdapter).toContain('secureVaultHas')
		expect(runtimeAdapter).toContain('scanLocalQrCode')
		expect(runtimeAdapter).toContain('MOBILE_APP_VERSION')
		const httpClient = serviceFiles.find((file) => file.name === 'http-client.ts')?.source ?? ''
		expect(httpClient).toContain("path.startsWith(MOBILE_API_PREFIX + '/')")
		expect(httpClient).toContain("name: 'Authorization'")
		expect(httpClient).toContain("name: 'Content-Type'")
		expect(httpClient).toContain('caFingerprint: connection.caFingerprint')
	})

	it('Vapor 按钮约束：原生 button 只含纯文本，连接与安全页使用 GlassButton label 且不嵌套子元素', () => {
		for (const [name, source] of [
			['connect', connectPage],
			['settings', settingsPage],
			['diagnostic', diagnosticPage]
		] as const) {
			const contents = buttonContents(source)
			for (const content of contents) {
				expect(content, name).not.toContain('<')
				expect(content, name).not.toContain('>')
			}
		}
		expect(buttonContents(connectPage)).toHaveLength(0)
		expect(buttonContents(settingsPage)).toHaveLength(0)
		expect(buttonContents(diagnosticPage).length).toBeGreaterThan(0)
		for (const [name, source] of [
			['connect', connectPage],
			['settings', settingsPage]
		] as const) {
			const tags = selfClosingTags(source, 'GlassButton')
			expect(tags.length, name).toBeGreaterThan(0)
			for (const tag of tags) {
				expect(tag, name).toContain('label=')
				expect(tag.endsWith('/>'), name).toBe(true)
			}
		}
	})

	it('图标均为项目内 SVG 资产且不含脚本、事件或外部引用', () => {
		const iconPaths = new Set<string>()
		for (const source of [connectPage, settingsPage]) {
			for (const match of source.matchAll(/\/static\/icons\/([a-z-]+\.svg)/g)) {
				iconPaths.add(match[1])
			}
		}
		expect(iconPaths.size).toBeGreaterThanOrEqual(6)
		for (const name of iconPaths) {
			const source = fs.readFileSync(path.join(mobileDir, 'static', 'icons', name), 'utf8')
			expect(source, name).toContain('<svg')
			expect(source, name).not.toContain('<script')
			expect(source, name).not.toContain('href=')
			expect(source, name).not.toMatch(/\son[a-z]+\s*=/i)
		}
	})

	it('应用版本、包名、最低系统与 Vapor 蒸汽模式保持一致', () => {
		expect(manifest.versionName).toBe(MOBILE_APP_VERSION)
		expect(manifest['uni-app-x'].vapor).toBe(true)
		expect(manifest['app-android'].distribute.minSdkVersion).toBe(31)
		expect(manifest['app-android'].distribute.packagename).toBe('cn.flowtask.mobile')
		expect(MOBILE_API_PREFIX).toBe('/mobile/v1')
		expect(MOBILE_CAPABILITY_CATALOG).toHaveLength(15)
	})

	it('所有冻结移动能力与稳定错误码都有可展示说明与用户反馈', () => {
		const errors = serviceFiles.find((file) => file.name === 'mobile-errors.ts')?.source ?? ''
		for (const capability of MOBILE_CAPABILITY_CATALOG) {
			expect(capability.id.length).toBeGreaterThan(0)
			expect(capability.label.length).toBeGreaterThan(0)
			expect(capability.description.length).toBeGreaterThan(0)
			expect(capability.categoryLabel.length).toBeGreaterThan(0)
		}
		for (const code of [
			'INVALID_QR',
			'VERSION_UNSUPPORTED',
			'TLS_PIN_MISMATCH',
			'TLS_HOSTNAME_MISMATCH',
			'TLS_CERT_EXPIRED',
			'NETWORK_ERROR',
			'HOST_UNAVAILABLE',
			'RATE_LIMITED',
			'PAIRING_REJECTED',
			'PAIRING_EXPIRED',
			'UNAUTHENTICATED',
			'DEVICE_REVOKED',
			'INSUFFICIENT_PERMISSION',
			'IDENTITY_MISMATCH',
			'VAULT_UNAVAILABLE',
			'VAULT_CLEAR_FAILED',
			'VAULT_CORRUPTED'
		]) {
			expect(errors, code).toContain(`case '${code}':`)
		}
	})
})
