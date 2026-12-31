import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { DESIGN_TOKENS } from '../../apps/mobile/theme/tokens'
import {
	presentActivityCategory,
	presentAcceptanceMode,
	presentAuditAction,
	presentBoolean,
	presentCheckKey,
	presentCheckStatus,
	presentCognitiveController,
	presentCognitiveOrigin,
	presentCognitiveStatus,
	presentEvidenceKind,
	presentGateOutcome,
	presentGateStatus,
	presentIssueSeverity,
	presentIssueStatus,
	presentSource,
	presentTaskPriority,
	presentTaskStatus,
	presentVerificationResult,
	progressPreview,
	validateProgressInput
} from '../../apps/mobile/services/mobile-presenters'
import {
	mobileNavigation,
	navigateToMobileTab,
	setRunSection,
	setTaskSection
} from '../../apps/mobile/state/mobile-navigation'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')
const readMobile = (relative: string): string => fs.readFileSync(path.join(mobileDir, relative), 'utf8')

function pngSize(relative: string): { width: number; height: number; colorType: number } {
	const bytes = fs.readFileSync(path.join(mobileDir, relative))
	expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
	return {
		width: bytes.readUInt32BE(16),
		height: bytes.readUInt32BE(20),
		colorType: bytes[25]
	}
}

describe('M11 设计系统 2.0 与共享组件', () => {
	it('令牌覆盖表面、边框、排版、间距、圆角、状态与动效，保持深色 Operational Glass 基线', () => {
		expect(DESIGN_TOKENS.color.bgCanvas).toBe('#0B0F17')
		expect(DESIGN_TOKENS.color.bgElevated).toBe('#121A27')
		expect(DESIGN_TOKENS.color.accentPrimary).toBe('#7C9CFF')
		expect(DESIGN_TOKENS.color.borderDefault).toContain('rgba')
		expect(DESIGN_TOKENS.color.statusDangerSurface).toBe('#2B1820')
		expect(DESIGN_TOKENS.radius.card).toBe(18)
		expect(DESIGN_TOKENS.radius.sheet).toBe(28)
		expect(DESIGN_TOKENS.space.section).toBe(24)
		expect(DESIGN_TOKENS.font.page).toBe(28)
		expect(DESIGN_TOKENS.font.lg).toBe(18)
		expect(DESIGN_TOKENS.font.md).toBe(15)
		expect(DESIGN_TOKENS.lineHeight.page).toBe(36)
		expect(DESIGN_TOKENS.lineHeight.section).toBe(26)
		expect(DESIGN_TOKENS.lineHeight.body).toBe(23)
		expect(DESIGN_TOKENS.touch.min).toBe(48)
		expect(DESIGN_TOKENS.touch.primary).toBe(52)
		expect(DESIGN_TOKENS.motion.reduced).toBe(0)
		expect(DESIGN_TOKENS.layout.glassLayersPerScreen).toBe(4)
	})

	it('共享组件齐全，交互控件触控高度不低于 48dp，玻璃组件仍不暴露 shader 参数', () => {
		const shared = [
			'AppPageHeader.uvue',
			'SectionHeader.uvue',
			'FormField.uvue',
			'SegmentedControl.uvue',
			'FilterChip.uvue',
			'TaskPickerSheet.uvue',
			'SettingRow.uvue',
			'ProgressStepper.uvue'
		]
		for (const file of shared) {
			const source = readMobile('components/ui/' + file)
			expect(source, file).toContain('<template>')
			expect(source, file).toContain('<script setup lang="ts">')
		}
		for (const file of ['GlassButton.uvue', 'GlassIconButton.uvue', 'GlassTabBar.uvue']) {
			const source = readMobile('components/glass/' + file)
			expect(source, file).toContain('min-height: 48px')
		}
		for (const file of ['FilterChip.uvue', 'SegmentedControl.uvue', 'FormField.uvue']) {
			expect(readMobile('components/ui/' + file), file).toContain('min-height: 48px')
		}
		for (const file of ['GlassSurface.uvue', 'GlassDialog.uvue', 'GlassSheet.uvue']) {
			const source = readMobile('components/glass/' + file)
			expect(source, file).not.toMatch(/refractionStrength|chromaticAberration|edgeGlowIntensity|tintColor|blurRadius/)
		}
		const sheet = readMobile('components/glass/GlassSheet.uvue')
		expect(sheet).toContain('name="footer"')
		expect(sheet).toContain('onKeyboardHeightChange')
		expect(sheet).toContain('safeAreaInsets.bottom')
		const dialog = readMobile('components/glass/GlassDialog.uvue')
		expect(dialog).toContain('busy?: boolean')
		expect(dialog).toContain("tone === 'danger'")
		expect(readMobile('components/glass/GlassCard.uvue')).toContain('SolidSurface')
		expect(readMobile('components/glass/SolidSurface.uvue')).toContain('border-radius: 18px')
	})

	it('展示层统一映射中文状态、布尔值与动作，原始枚举不直接出现在主路径', () => {
		expect(presentTaskStatus('in_progress')).toEqual({ label: '进行中', tone: 'info' })
		expect(presentTaskStatus('cancelled').label).toBe('已取消')
		expect(presentTaskStatus('unknown').label).toBe('未知状态')
		expect(presentTaskPriority('urgent')).toEqual({ label: '紧急', tone: 'danger' })
		expect(presentIssueStatus('resolved').label).toBe('已解决')
		expect(presentIssueSeverity('serious')).toEqual({ label: '严重', tone: 'danger' })
		expect(presentEvidenceKind('link').label).toBe('链接证据')
		expect(presentActivityCategory('delivery_gate')).toEqual({ label: '交付门禁', tone: 'neutral', icon: '/static/icons/shield.svg' })
		expect(presentCognitiveStatus('escalated')).toEqual({ label: '待人工处理', tone: 'danger' })
		expect(presentCognitiveOrigin('mcp-auto')).toBe('MCP 自动触发')
		expect(presentCognitiveController('user')).toBe('用户接管')
		expect(presentGateStatus('repair_required').label).toBe('需要修复')
		expect(presentGateOutcome(null).label).toBe('尚无结论')
		expect(presentGateOutcome('passed').label).toBe('通过')
		expect(presentCheckStatus('skipped').label).toBe('已跳过')
		expect(presentCheckKey('unit_test')).toBe('单元测试')
		expect(presentAuditAction('update')).toBe('更新')
		expect(presentAcceptanceMode('user_manual')).toBe('用户人工验收')
		expect(presentSource('fcvm')).toBe('FCVM')
		expect(presentVerificationResult('failed')).toEqual({ label: '未通过', tone: 'danger' })
		expect(presentBoolean(true)).toBe('是')
		expect(presentBoolean(false, '允许', '禁止')).toBe('禁止')
	})

	it('进度输入严格校验 0–100 整数并给出当前值到新值预览', () => {
		expect(validateProgressInput('')).toEqual({ valid: false, value: null, message: '请输入 0–100 的整数进度。' })
		expect(validateProgressInput('-1').valid).toBe(false)
		expect(validateProgressInput('101').valid).toBe(false)
		expect(validateProgressInput('12.5').valid).toBe(false)
		expect(validateProgressInput(' 42 ')).toEqual({ valid: true, value: 42, message: '' })
		expect(progressPreview(null, 42)).toBe('未记录 → 42%')
		expect(progressPreview(30, null)).toBe('30% → 待填写')
	})

	it('轻量导航只改变 Tab/分段状态，不引入新路由', () => {
		mobileNavigation.activeTab = 'home'
		mobileNavigation.taskSection = 'tasks'
		mobileNavigation.runSection = 'runs'
		navigateToMobileTab('tasks', 'issues')
		expect(mobileNavigation.activeTab).toBe('tasks')
		expect(mobileNavigation.taskSection).toBe('issues')
		setTaskSection('tasks')
		navigateToMobileTab('runs', 'governance')
		expect(mobileNavigation.runSection).toBe('governance')
		setRunSection('runs')
		expect(mobileNavigation.runSection).toBe('runs')
	})

	it('应用图标由品牌 SVG 生成，四档传统图标与自适应前景尺寸/透明通道正确', () => {
		const manifest = JSON.parse(readMobile('manifest.json')) as {
			'app-android': { distribute: { icons: Record<string, string> } }
		}
		const icons = manifest['app-android'].distribute.icons
		expect(icons).toEqual({
			hdpi: 'static/app-icons/android/icon-72.png',
			xhdpi: 'static/app-icons/android/icon-96.png',
			xxhdpi: 'static/app-icons/android/icon-144.png',
			xxxhdpi: 'static/app-icons/android/icon-192.png'
		})
		for (const [density, size] of [['hdpi', 72], ['xhdpi', 96], ['xxhdpi', 144], ['xxxhdpi', 192]] as const) {
			const info = pngSize(icons[density])
			expect(info.width, density).toBe(size)
			expect(info.height, density).toBe(size)
			expect(info.colorType, density).toBe(6)
		}
		for (const [density, size] of [['hdpi', 162], ['xhdpi', 216], ['xxhdpi', 324], ['xxxhdpi', 432]] as const) {
			const info = pngSize('nativeResources/android/res/drawable-' + density + '/icon_foreground.png')
			expect(info.width, density).toBe(size)
			expect(info.height, density).toBe(size)
			expect(info.colorType, density).toBe(6)
		}
		const adaptive = readMobile('nativeResources/android/res/mipmap-anydpi-v26/icon.xml')
		expect(adaptive).toContain('@drawable/icon_background')
		expect(adaptive).toContain('@drawable/icon_foreground')
		const background = readMobile('nativeResources/android/res/drawable/icon_background.xml')
		expect(background).toContain('android:width="108dp"')
		expect(background).toContain('android:height="108dp"')
		expect(background).toContain('#0B0F17')
		const script = fs.readFileSync(path.join(root, 'scripts', 'generate-mobile-icons.mjs'), 'utf8')
		expect(script).toContain("'apps', 'desktop', 'resources', 'icon.svg'")
		expect(script).toContain('flowtask-icon-check')
		expect(script).not.toContain('__UNI__')
	})

	it('新增界面与图标不使用 emoji 或外部 SVG 引用', () => {
		const newSources = [
			...fs.readdirSync(path.join(mobileDir, 'components', 'ui')).filter((name) => name.endsWith('.uvue'))
				.map((name) => readMobile('components/ui/' + name)),
			readMobile('services/mobile-presenters.ts'),
			readMobile('state/mobile-navigation.ts')
		].join('\n')
		expect(newSources).not.toMatch(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u)
		for (const name of fs.readdirSync(path.join(mobileDir, 'static', 'icons'))) {
			const svg = readMobile('static/icons/' + name)
			expect(svg, name).toContain('<svg')
			expect(svg, name).not.toMatch(/<script|\son[a-z]+\s*=|href=/i)
		}
	})
})
