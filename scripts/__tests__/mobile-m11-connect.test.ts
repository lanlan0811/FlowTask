import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')
const readMobile = (relative: string): string => fs.readFileSync(path.join(mobileDir, relative), 'utf8')
const connectPage = readMobile('pages/connect/index.uvue')
const settingsPage = readMobile('pages/settings/index.uvue')

function countOccurrences(source: string, needle: string): number {
	let count = 0
	let cursor = 0
	while (cursor < source.length) {
		const index = source.indexOf(needle, cursor)
		if (index < 0) break
		count += 1
		cursor = index + needle.length
	}
	return count
}

describe('M11-03 连接、配对与安全详情页', () => {
	it('连接页使用共享组件与单一品牌眉题，不再暴露开发验收入口或开发文案', () => {
		for (const component of ['AppPageHeader', 'SectionHeader', 'FormField', 'GlassButton', 'SolidSurface']) {
			expect(connectPage, component).toContain('<' + component)
		}
		expect(connectPage).toContain('v-model="deviceName"')
		expect(connectPage).toContain(':maxlength="80"')
		expect(connectPage).toContain('label="此设备的名称"')
		expect(countOccurrences(connectPage, 'FLOWTASK MOBILE')).toBe(1)
		expect(countOccurrences(connectPage, 'class="eyebrow"')).toBe(1)
		expect(settingsPage).not.toContain('FLOWTASK MOBILE')
		expect(settingsPage).not.toContain('class="eyebrow"')
		for (const banned of [
			'M3-01',
			'Glass Playground',
			'glass-playground',
			'boundarySelfTestConfig',
			'openGlassPlaygroundDev',
			'外壳说明',
			'断言使用期望修订',
			'开发验收'
		]) {
			expect(connectPage, banned).not.toContain(banned)
			expect(settingsPage, banned).not.toContain(banned)
		}
	})

	it('等待、成功、错误各只有一个主要下一步，成功主操作直接进入主界面、次操作查看连接与安全', () => {
		expect(connectPage).toContain("uni.reLaunch({ url: '/pages/tabs/index' })")
		expect(connectPage).toContain("uni.reLaunch({ url: '/pages/settings/index' })")

		const waitingStart = connectPage.indexOf('v-if="stage === \'waiting_approval\'" class="process-card"')
		const successStart = connectPage.indexOf('v-else-if="stage === \'success\'"')
		const statusStart = connectPage.indexOf('v-else class="process-card"', successStart)
		expect(waitingStart).toBeGreaterThan(-1)
		expect(successStart).toBeGreaterThan(waitingStart)
		expect(statusStart).toBeGreaterThan(successStart)

		const waitingBlock = connectPage.slice(waitingStart, successStart)
		expect(waitingBlock).toContain('label="取消等待"')
		expect(countOccurrences(waitingBlock, '<GlassButton')).toBe(1)

		const successBlock = connectPage.slice(successStart, statusStart)
		expect(successBlock).toContain('label="进入 FlowTask"')
		expect(successBlock).toContain('variant="primary"')
		expect(successBlock).toContain('@click="openTabs"')
		expect(successBlock).toContain('label="查看连接与安全"')
		expect(successBlock).toContain('variant="secondary"')
		expect(successBlock).toContain('@click="openSettings"')
		expect(countOccurrences(successBlock, 'variant="primary"')).toBe(1)
		expect(successBlock.indexOf('label="进入 FlowTask"')).toBeLessThan(successBlock.indexOf('label="查看连接与安全"'))

		const errorStart = connectPage.indexOf('v-else-if="stage === \'error\'"')
		const errorEnd = connectPage.indexOf('</template>', errorStart)
		expect(errorStart).toBeGreaterThan(-1)
		const errorBlock = connectPage.slice(errorStart, errorEnd)
		expect(countOccurrences(errorBlock, 'variant="primary"')).toBe(1)
		for (const label of ['重新验证连接', '返回修改设备名称', '重试清除本机凭证', '重新扫码', '清除本机凭证并重新扫码']) {
			expect(connectPage, label).toContain(label)
		}
		expect(connectPage).toContain('handleCancelWaiting')
	})

	it('欢迎页安全说明默认折叠为“连接如何受保护”，可展开查看固定 CA、私有局域网与 Keystore', () => {
		expect(connectPage).toContain('const securityExpanded = ref(false)')
		expect(connectPage).toContain('function toggleSecurity(): void')
		expect(connectPage).toContain('连接如何受保护')
		const toggleIndex = connectPage.indexOf('@click="toggleSecurity"')
		const foldStart = connectPage.lastIndexOf('<view class="fold-head"', toggleIndex)
		const foldEnd = connectPage.indexOf('</SolidSurface>', foldStart)
		expect(foldStart).toBeGreaterThan(-1)
		expect(foldEnd).toBeGreaterThan(foldStart)
		const foldBlock = connectPage.slice(foldStart, foldEnd)
		expect(foldBlock).toContain('@click="toggleSecurity"')
		expect(foldBlock).toContain('v-if="securityExpanded"')
		for (const label of ['固定证书身份', '仅私有局域网', '凭证只进 Keystore']) {
			expect(foldBlock, label).toContain(label)
		}
	})

	it('安全详情页按状态、设备、权限、连接操作分组，权限四类分组默认折叠且可展开', () => {
		for (const section of ['当前主机与设备', '当前设备', '已授予权限', '连接操作']) {
			expect(settingsPage, section).toContain(section)
		}
		expect(settingsPage).toContain("const PERMISSION_GROUP_ORDER: PermissionCategoryId[] = ['read', 'write', 'sensitive_read', 'inherent']")
		for (const label of ['读取', '写入', '敏感读取', '设备固有']) {
			expect(settingsPage, label).toContain(label)
		}
		expect(settingsPage).toContain('v-for="group in permissionGroups"')
		expect(settingsPage).toContain('@click="togglePermissionGroup(group.id)"')
		expect(settingsPage).toContain('v-if="isPermissionGroupExpanded(group.id)"')
		expect(settingsPage).toContain('const expandedPermissionGroups = ref<string[]>([])')
		expect(settingsPage).toContain('getMobileCapabilityInfo')
		expect(settingsPage).toContain('permissionGroups')
	})

	it('重新配对、断开并清除、撤销当前设备均有明确取消与确认路径的二次确认', () => {
		for (const handler of ['function handleRepair(): void', 'function handleDisconnect(): void', 'function handleRevoke(): void']) {
			expect(settingsPage, handler).toContain(handler)
		}
		expect(countOccurrences(settingsPage, 'uni.showModal({')).toBeGreaterThanOrEqual(3)
		for (const title of ['重新扫码配对？', '断开并清除本机凭证？', '撤销当前设备？']) {
			expect(settingsPage, title).toContain(title)
		}
		for (const confirmText of ["confirmText: '清除并继续'", "confirmText: '断开并清除'", "confirmText: '撤销设备'"]) {
			expect(settingsPage, confirmText).toContain(confirmText)
		}
		expect(countOccurrences(settingsPage, "cancelText: '取消'")).toBeGreaterThanOrEqual(3)
		expect(countOccurrences(settingsPage, 'if (!result.confirm) return')).toBeGreaterThanOrEqual(3)
		expect(settingsPage).toContain("confirmColor: '#FF6B78'")
		expect(settingsPage).toContain(":disabled=\"state !== 'connected' || state === 'revoking'\"")
		expect(settingsPage).toContain(":disabled=\"state === 'checking' || state === 'revoking'\"")
		expect(settingsPage).toContain('state === \'offline\'')
	})

	it('原始服务器 ID、CA 指纹、接口版本与设备 ID 收进默认折叠的“技术详情”，错误诊断同样折叠', () => {
		expect(settingsPage).toContain('const detailsExpanded = ref(false)')
		expect(settingsPage).toContain('function toggleDetails(): void')
		expect(settingsPage).toContain('技术详情')
		const detailStart = settingsPage.indexOf('v-if="detailsExpanded"')
		const detailEnd = settingsPage.indexOf('</SolidSurface>', detailStart)
		expect(detailStart).toBeGreaterThan(-1)
		expect(detailEnd).toBeGreaterThan(detailStart)
		const detailBlock = settingsPage.slice(detailStart, detailEnd)
		for (const label of ['桌面版本', '接口版本', '服务器 ID', 'CA 指纹', '设备 ID']) {
			expect(detailBlock, label).toContain(label)
		}
		for (const value of ['desktopVersionText', 'apiVersionText', 'serverIdText', 'fingerprintText', 'deviceIdText']) {
			expect(detailBlock, value).toContain(value)
			expect(settingsPage.indexOf(value), value).toBeGreaterThan(detailStart)
		}
		expect(settingsPage).toContain('@click="toggleDetails"')
		expect(settingsPage).toContain('const resultDiagnosticsExpanded = ref(false)')
		expect(settingsPage).toContain('v-if="resultDiagnosticsExpanded"')
		expect(connectPage).toContain('const diagnosticsExpanded = ref(false)')
		expect(connectPage).toContain('v-if="diagnosticsExpanded"')
		expect(connectPage).toContain('技术详情')
	})

	it('页面无 emoji，图标均来自项目内 SVG，不直接访问证书、Keystore、扫描器或普通存储', () => {
		for (const [name, source] of [
			['connect', connectPage],
			['settings', settingsPage]
		] as const) {
			expect(source, name).not.toMatch(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u)
			expect(source, name).not.toContain('flowtask-native')
			expect(source, name).not.toContain('secureHttpsRequest')
			expect(source, name).not.toContain('secureVault')
			expect(source, name).not.toContain('local-qr-scanner')
			expect(source, name).not.toMatch(/\btoken\b/i)
			expect(source, name).not.toContain('setStorage')
			expect(source, name).not.toContain('localStorage')
			expect(source, name).not.toContain('console.log')
			expect(source, name).not.toContain('console.error')
			const icons = [...source.matchAll(/\/static\/icons\/([a-z-]+\.svg)/g)].map((match) => match[1])
			expect(icons.length, name).toBeGreaterThan(0)
			for (const icon of icons) {
				const svg = readMobile('static/icons/' + icon)
				expect(svg, icon).toContain('<svg')
				expect(svg, icon).not.toMatch(/<script|\son[a-z]+\s*=|href=/i)
			}
		}
	})

	it('页面仍通过 native-runtime 适配层完成配对、验证、清除与撤销', () => {
		expect(connectPage).toContain("from '../../services/native-runtime'")
		expect(settingsPage).toContain("from '../../services/native-runtime'")
		for (const fn of [
			'beginPairing',
			'cancelPendingPairing',
			'cancelPendingPairingScan',
			'clearSavedSession',
			'scanPairingQr',
			'suggestDeviceName',
			'verifySavedSession'
		]) {
			expect(connectPage, fn).toContain(fn)
		}
		for (const fn of ['clearSavedSession', 'revokeSavedDevice', 'verifySavedSession']) {
			expect(settingsPage, fn).toContain(fn)
		}
		expect(connectPage).toContain('cancelPendingPairingScan()')
		expect(connectPage).toContain('handleErrorSecondary')
		expect(connectPage).toContain('VAULT_CLEAR_FAILED')
		expect(settingsPage).toContain('withFailureMessage')
	})

	it('页面沿用 28/36、18/26、15/23 排版与 16px 页面边距', () => {
		for (const source of [connectPage, settingsPage]) {
			expect(source).toContain('padding: 20px 16px 40px 16px')
			expect(source).toContain('font-size: 15px')
			expect(source).toContain('line-height: 23px')
			expect(source).toContain('<AppPageHeader')
			expect(source).toContain('<SectionHeader')
		}
		const pageHeader = readMobile('components/ui/AppPageHeader.uvue')
		const sectionHeader = readMobile('components/ui/SectionHeader.uvue')
		expect(pageHeader).toContain('font-size: 28px')
		expect(pageHeader).toContain('line-height: 36px')
		expect(sectionHeader).toContain('font-size: 18px')
		expect(sectionHeader).toContain('line-height: 26px')
	})
})
