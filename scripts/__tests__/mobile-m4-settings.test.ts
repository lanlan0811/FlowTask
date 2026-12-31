import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { resolveGlassMotionMode } from '../../apps/mobile/theme/glass'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')
const readMobile = (relative: string): string => fs.readFileSync(path.join(mobileDir, relative), 'utf8')
const settingsTab = readMobile('components/settings/SettingsTab.uvue')

describe('M4-05 设置 Tab', () => {
	it('保留连接摘要、管理连接与安全、减少动效、关于与诊断；不再内嵌治理或危险操作', () => {
		for (const text of [
			'当前主机',
			'管理连接与安全',
			'减少动效',
			'关于与诊断',
			'诊断信息',
			'FlowTask Mobile',
			'Android 12+',
			'本地优先',
			'固定 CA',
			'Keystore'
		]) {
			expect(settingsTab, text).toContain(text)
		}
		expect(settingsTab).not.toContain('GovernanceTab')
		expect(settingsTab).not.toContain('governance/')
		for (const banned of [
			'重新扫码配对',
			'断开并清除本机凭证',
			'撤销当前设备',
			'clearSavedSession',
			'revokeSavedDevice',
			'重新验证连接',
			'uni.reLaunch'
		]) {
			expect(settingsTab, banned).not.toContain(banned)
		}
		const tabs = readMobile('pages/tabs/index.uvue')
		expect(tabs).toContain('<SettingsTab />')
		expect(tabs).toContain('<GovernanceTab v-else />')
	})

	it('无 P2 空壳，不显示权限明细与 Token', () => {
		for (const banned of [
			'多主机',
			'生物识别',
			'本地通知',
			'通知设置',
			'后台常驻',
			'已授予权限',
			'权限明细',
			'permissionItems',
			'permissions',
			'getMobileCapabilityInfo'
		]) {
			expect(settingsTab, banned).not.toContain(banned)
		}
		expect(settingsTab).not.toContain('v-for')
		expect(settingsTab).not.toMatch(/\btoken\b/i)
	})

	it('管理连接与安全入口与诊断入口均进入连接与安全详情页', () => {
		expect(settingsTab).toContain('title="管理连接与安全"')
		expect(settingsTab).toContain('title="诊断信息"')
		expect(settingsTab).toContain("uni.navigateTo({ url: '/pages/settings/index' })")
		expect(settingsTab).toContain('@action="openSecurityPage"')
		expect(settingsTab).not.toContain('/pages/connect/index')
	})

	it('减少动效通过真实偏好状态即时切换，并关闭按压形变、过渡与持续光效', () => {
		expect(settingsTab).toContain('setReduceMotion(!uiPreferences.reduceMotion)')
		expect(settingsTab).toContain('@action="toggleMotion"')
		expect(settingsTab).toContain("'当前状态：'")
		expect(settingsTab).toContain('按压形变')
		expect(settingsTab).toContain('过渡')
		expect(settingsTab).toContain('持续光效')

		expect(readMobile('state/ui-preferences.ts')).toContain('uiPreferences.reduceMotion = value')
		expect(resolveGlassMotionMode(true)).toBe('reduced')
		expect(resolveGlassMotionMode(false)).toBe('full')
		expect(readMobile('components/glass/GlassButton.uvue')).toContain('uiPreferences.reduceMotion')
		expect(readMobile('components/glass/GlassIconButton.uvue')).toContain('uiPreferences.reduceMotion')
		expect(readMobile('composables/use-glass-runtime.ts')).toContain('resolveGlassMotionMode(uiPreferences.reduceMotion)')
		expect(readMobile('theme/glass.ts')).toContain("reduceMotion ? 'reduced' : 'full'")
	})
})
