import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MOBILE_TAB_ITEMS } from '../../apps/mobile/theme/navigation'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')
const readMobile = (relative: string): string => fs.readFileSync(path.join(mobileDir, relative), 'utf8')

function walkUvue(directory: string): string[] {
	const out: string[] = []
	for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
		const full = path.join(directory, entry.name)
		if (entry.isDirectory()) {
			if (entry.name === 'uni_modules' || entry.name === 'unpackage') continue
			out.push(...walkUvue(full))
		} else if (entry.name.endsWith('.uvue')) {
			out.push(full)
		}
	}
	return out
}

const formalFiles = [
	...walkUvue(path.join(mobileDir, 'pages', 'connect')),
	...walkUvue(path.join(mobileDir, 'pages', 'settings')),
	...walkUvue(path.join(mobileDir, 'pages', 'tabs')),
	...walkUvue(path.join(mobileDir, 'components'))
]
const relative = (file: string): string => path.relative(mobileDir, file).replace(/\\/g, '/')
const sources = formalFiles.map((file) => ({ file: relative(file), source: fs.readFileSync(file, 'utf8') }))

describe('M11 全量正式 UI 契约与发布前验收（静态）', () => {
	it('正式页面和组件不出现开发验收文案、调试入口或旧实现提示', () => {
		const banned = [
			'外壳说明',
			'M3-01',
			'断言使用期望修订',
			'开发验收入口',
			'Glass Playground',
			'boundarySelfTest',
			'placeholder="关联任务 ID"',
			'任务当前修订号',
			'输入根任务 ID',
			'placeholder="进度 0-100"'
		]
		for (const item of sources) {
			for (const text of banned) expect(item.source, item.file + ' -> ' + text).not.toContain(text)
		}
		expect(readMobile('pages/connect/index.uvue')).not.toContain('openGlassPlaygroundDev')
	})

	it('正式 UI 不使用 emoji，图标引用均为存在的项目内 SVG 且 SVG 无脚本/事件/外链', () => {
		const emoji = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u
		for (const item of sources) {
			expect(item.source, item.file).not.toMatch(emoji)
			expect(item.source, item.file).not.toMatch(/<image[^>]+(?:src|:src)="https?:/i)
			for (const match of item.source.matchAll(/\/static\/icons\/([a-z0-9-]+\.svg)/g)) {
				expect(fs.existsSync(path.join(mobileDir, 'static', 'icons', match[1])), item.file + ' -> ' + match[1]).toBe(true)
			}
		}
		for (const name of fs.readdirSync(path.join(mobileDir, 'static', 'icons'))) {
			const svg = readMobile('static/icons/' + name)
			expect(svg, name).toContain('<svg')
			expect(svg, name).not.toMatch(/<script|\son[a-z]+\s*=|href=|url\(\s*['"]?https?:/i)
		}
	})

	it('玻璃只用于底部导航、首页/连接摘要和 Sheet/Dialog 等必要浮层，内容表面保持实色', () => {
		const directGlass = sources
			.filter((item) => !item.file.startsWith('components/glass/') && item.source.includes('<GlassSurface'))
			.map((item) => item.file)
			.sort()
		expect(directGlass).toEqual([
			'components/home/HomeDashboard.uvue',
			'pages/connect/index.uvue',
			'pages/settings/index.uvue'
		])
		expect(readMobile('components/glass/GlassCard.uvue')).toContain('<SolidSurface')
		const glassCardUsers = sources
			.filter((item) => !item.file.startsWith('components/glass/') && item.source.includes('<GlassCard'))
			.map((item) => item.file)
		expect(glassCardUsers).toEqual(['components/state/AppStateView.uvue'])
		const primitiveGlass = sources.filter((item) => item.file.startsWith('components/glass/') && item.source.includes('<GlassSurface'))
		expect(primitiveGlass.map((item) => item.file).sort()).toEqual([
			'components/glass/GlassDialog.uvue',
			'components/glass/GlassPopover.uvue',
			'components/glass/GlassSheet.uvue',
			'components/glass/GlassTabBar.uvue'
		])
	})

	it('危险操作具备二次确认，正式导航不包含开发验收页或诊断页', () => {
		const connect = readMobile('pages/connect/index.uvue')
		const security = readMobile('pages/settings/index.uvue')
		expect(connect).toContain('uni.showModal(')
		expect(connect).toContain('清除本机凭证并重新扫码')
		expect(security).toContain('uni.showModal(')
		for (const title of ["title: '撤销当前设备？'", "title: '断开并清除本机凭证？'", "title: '重新扫码配对？'"]) {
			expect(security, title).toContain(title)
		}
		expect(security.match(/uni\.showModal\(/g)?.length).toBeGreaterThanOrEqual(3)
		expect(MOBILE_TAB_ITEMS.some((item) => item.id === 'glass' as never)).toBe(false)
		const tabs = readMobile('pages/tabs/index.uvue')
		expect(tabs).not.toContain('glass-playground')
		expect(tabs).not.toContain('pages/index')
	})

	it('正式 UI 不绕过 native-runtime 直接访问证书、Keystore、Token、扫描器或普通存储', () => {
		const direct = /flowtask-native|secureHttpsRequest|secureVault|local-qr-scanner|uni\.setStorage|localStorage|SharedPreferences|uni\.request\(|fetch\(/
		for (const item of sources) expect(item.source, item.file).not.toMatch(direct)
	})
})
