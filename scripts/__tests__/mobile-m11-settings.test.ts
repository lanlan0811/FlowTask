import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')
const readMobile = (relative: string): string => fs.readFileSync(path.join(mobileDir, relative), 'utf8')
const settingsTab = readMobile('components/settings/SettingsTab.uvue')
const templateStart = settingsTab.indexOf('<template>')
const templateEnd = settingsTab.indexOf('</template>')
const template = settingsTab.slice(templateStart, templateEnd)
const rows = template.match(/<SettingRow[\s\S]*?\/>/g) ?? []
const rowWith = (title: string): string => rows.find((row) => row.includes('title="' + title + '"')) ?? ''

describe('M11-07 设置与偏好', () => {
	it('保留连接摘要、连接与安全、减少动效、离线缓存、关于与诊断入口，不重复设置大标题', () => {
		expect(rows.length).toBe(4)
		expect(rowWith('管理连接与安全').length).toBeGreaterThan(0)
		expect(rowWith('减少动效').length).toBeGreaterThan(0)
		expect(rowWith('只读缓存').length).toBeGreaterThan(0)
		expect(rowWith('诊断信息').length).toBeGreaterThan(0)
		for (const text of ['当前主机', '最后同步', '关于与诊断', 'FlowTask Mobile {{ appVersion }}']) {
			expect(template, text).toContain(text)
		}
		expect(template).not.toContain('<AppPageHeader')
		expect(template).not.toContain('settings-title')
		expect(template).not.toMatch(/<text[^>]*>\s*设置\s*<\/text>/)
		for (const oldEntry of ['重新验证连接', '重新扫码配对', '断开并清除本机凭证', '撤销当前设备', '审计历史', 'Delivery Gate', '查看 Gate']) {
			expect(settingsTab, oldEntry).not.toContain(oldEntry)
		}
	})

	it('离线缓存入口显示占用与最后同步，清理按钮只清缓存', () => {
		const cacheRow = rowWith('只读缓存')
		expect(cacheRow).toContain(':value="cacheStatusText"')
		expect(cacheRow).toContain('action-label="清理缓存"')
		expect(cacheRow).toContain('@action="handleClearCache"')
		expect(settingsTab).toContain('readOfflineCacheStats()')
		expect(settingsTab).toContain('clearOfflineCache()')
		expect(settingsTab).toContain('不会解除配对')
		expect(settingsTab).toContain('最后同步')
	})

	it('不再内嵌 GovernanceTab，也不在首屏提供任何危险操作', () => {
		expect(settingsTab).not.toContain('GovernanceTab')
		expect(settingsTab).not.toContain('governance/')
		for (const banned of [
			'重新扫码配对',
			'重新配对',
			'断开并清除本机凭证',
			'撤销当前设备',
			'clearSavedSession',
			'revokeSavedDevice',
			'重新验证连接',
			'uni.reLaunch'
		]) {
			expect(settingsTab, banned).not.toContain(banned)
		}
		expect(template).not.toContain('variant="danger"')
		expect(template).not.toContain('tone="danger"')
	})

	it('不铺陈权限明细、不出现 P2 空壳、Token 与开发文案', () => {
		for (const banned of [
			'权限',
			'getMobileCapabilityInfo',
			'permissionItems',
			'permissions',
			'多主机',
			'生物识别',
			'本地通知',
			'通知设置',
			'后台常驻',
			'外壳说明',
			'M3-01',
			'Playground',
			'glass-playground'
		]) {
			expect(settingsTab, banned).not.toContain(banned)
		}
		expect(settingsTab).not.toContain('v-for')
		expect(settingsTab).not.toMatch(/\btoken\b/i)
	})

	it('使用 SectionHeader、SolidSurface、SettingRow、GlassBadge，保留真实连接摘要数据', () => {
		expect(settingsTab).toContain("import GlassBadge from '../glass/GlassBadge.uvue'")
		expect(settingsTab).toContain("import SolidSurface from '../glass/SolidSurface.uvue'")
		expect(settingsTab).toContain("import SectionHeader from '../ui/SectionHeader.uvue'")
		expect(settingsTab).toContain("import SettingRow from '../ui/SettingRow.uvue'")
		expect(template).toContain('<SectionHeader')
		expect(template).toContain('<SolidSurface')
		expect(template).toContain('<GlassBadge')
		expect(template).not.toContain('<GlassCard')
		expect(template).not.toContain('<GlassButton')
		expect(settingsTab).toContain('readSavedSessionSummary()')
		expect(settingsTab).toContain('summary.value.connection.host')
		expect(settingsTab).toContain('summary.value.device.name')
		expect(settingsTab).toContain('formatLocalDateTime(summary.value.lastSyncAt)')
		expect(settingsTab).toContain('MOBILE_APP_VERSION')
		expect(template).toContain(':label="connectionLabel"')
		expect(template).toContain(':tone="connectionTone"')
	})

	it('减少动效与诊断入口使用 SettingRow，关于展示版本、Android 12+ 与安全边界', () => {
		const motionRow = rowWith('减少动效')
		expect(motionRow).toContain(':value="motionStatusText"')
		expect(motionRow).toContain(':action-label="motionActionLabel"')
		expect(motionRow).toContain('@action="toggleMotion"')
		for (const text of ['按压形变', '过渡', '持续光效']) {
			expect(motionRow, text).toContain(text)
		}
		expect(rowWith('管理连接与安全')).toContain('@action="openSecurityPage"')
		const diagnosticRow = rowWith('诊断信息')
		expect(diagnosticRow).toContain('action-label=')
		expect(diagnosticRow).toContain('@action="openSecurityPage"')

		expect(settingsTab).toContain('setReduceMotion(!uiPreferences.reduceMotion)')
		expect(settingsTab).toContain("'当前状态：'")
		for (const text of ['FlowTask Mobile {{ appVersion }}', 'Android 12+', '本地优先', '固定 CA', 'Keystore']) {
			expect(template, text).toContain(text)
		}
		const urls = [...settingsTab.matchAll(/url:\s*'([^']+)'/g)].map((match) => match[1])
		expect(urls).toEqual(['/pages/settings/index'])
	})

	it('不使用 emoji，图标仅引用项目内 SVG', () => {
		expect(settingsTab).not.toMatch(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u)
		expect(settingsTab).not.toMatch(/https?:\/\//)
		const imageSources = [...template.matchAll(/src="([^"]+)"/g)].map((match) => match[1])
		for (const source of imageSources) {
			expect(source.startsWith('/static/icons/'), source).toBe(true)
			expect(source.endsWith('.svg'), source).toBe(true)
			expect(fs.existsSync(path.join(mobileDir, source.slice(1))), source).toBe(true)
		}
	})
})
