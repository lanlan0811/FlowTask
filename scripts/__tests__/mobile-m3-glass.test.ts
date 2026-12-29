import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
	DESIGN_TOKENS,
	GLASS_PERFORMANCE_TIERS,
	GLASS_VARIANT_PRESETS,
	GLASS_VARIANTS
} from '../../apps/mobile/theme/tokens'
import {
	describeGlassMaterial,
	isGlassAgsAllowed,
	normalizeGlassTier,
	resolveGlassMotionMode,
	resolveGlassSurfaceClass,
	resolveGlassVisualMode
} from '../../apps/mobile/theme/glass'
import type { GlassMaterialPolicyReport } from '../../apps/mobile/theme/glass'
import { MOBILE_TAB_ITEMS, isMobileTabId } from '../../apps/mobile/theme/navigation'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')
const componentDir = path.join(mobileDir, 'components', 'glass')
const readMobile = (relative: string): string => fs.readFileSync(path.join(mobileDir, relative), 'utf8')
const glassComponents = fs
	.readdirSync(componentDir)
	.filter((name) => name.endsWith('.uvue'))
	.map((name) => ({ name, source: fs.readFileSync(path.join(componentDir, name), 'utf8') }))

const verifiedPolicy: GlassMaterialPolicyReport = {
	apiLevel: 34,
	platformSupported: true,
	runtimeShaderPresent: true,
	verifiedForProduction: true,
	mode: 'agsl_liquid',
	reason: 'test'
}
const fallbackPolicy: GlassMaterialPolicyReport = {
	apiLevel: 34,
	platformSupported: true,
	runtimeShaderPresent: true,
	verifiedForProduction: false,
	mode: 'frosted_fallback',
	reason: 'test'
}

describe('M3-01 Glass 组件基线与五 Tab 外壳（静态与纯逻辑）', () => {
	it('集中设计令牌与设计规范一致，玻璃只暴露四个受控 variant', () => {
		expect(DESIGN_TOKENS.color.bgCanvas).toBe('#0B0F17')
		expect(DESIGN_TOKENS.color.bgElevated).toBe('#121A27')
		expect(DESIGN_TOKENS.color.textPrimary).toBe('#F4F7FC')
		expect(DESIGN_TOKENS.color.textSecondary).toBe('#A8B3C5')
		expect(DESIGN_TOKENS.color.accentPrimary).toBe('#7C9CFF')
		expect(DESIGN_TOKENS.color.statusSuccess).toBe('#42D6A4')
		expect(DESIGN_TOKENS.color.statusWarning).toBe('#F4B860')
		expect(DESIGN_TOKENS.color.statusDanger).toBe('#FF6B78')
		expect(DESIGN_TOKENS.color.statusInfo).toBe('#68B9FF')
		expect(DESIGN_TOKENS.touch.min).toBe(48)
		expect(DESIGN_TOKENS.motion.reduced).toBe(0)
		expect(GLASS_VARIANTS).toEqual(['clear', 'regular', 'frosted', 'accent'])
		expect(Object.keys(GLASS_VARIANT_PRESETS).sort()).toEqual([...GLASS_VARIANTS].sort())
		for (const variant of GLASS_VARIANTS) {
			const preset = GLASS_VARIANT_PRESETS[variant]
			expect(preset.blurRadius).toBeGreaterThanOrEqual(8)
			expect(preset.blurRadius).toBeLessThanOrEqual(20)
			expect(preset.tintOpacity).toBeGreaterThanOrEqual(0.06)
			expect(preset.tintOpacity).toBeLessThanOrEqual(0.16)
			expect(preset.borderOpacity).toBeGreaterThanOrEqual(0.16)
			expect(preset.borderOpacity).toBeLessThanOrEqual(0.35)
		}
		expect(GLASS_PERFORMANCE_TIERS).toEqual(['auto', 'full', 'balanced', 'power_saver'])
	})

	it('11 个受控组件齐全，GlassSurface 只接受 variant，不向业务页面暴露 shader 参数', () => {
		expect(glassComponents.map((item) => item.name).sort()).toEqual(
			[
				'GlassBadge.uvue',
				'GlassButton.uvue',
				'GlassCard.uvue',
				'GlassDialog.uvue',
				'GlassIconButton.uvue',
				'GlassPopover.uvue',
				'GlassSheet.uvue',
				'GlassSurface.uvue',
				'GlassTabBar.uvue',
				'GlassToast.uvue',
				'SolidSurface.uvue'
			].sort()
		)
		for (const component of glassComponents) {
			expect(component.source, component.name).toContain('<template>')
			expect(component.source, component.name).toContain('<script setup lang="ts">')
		}
		const surface = glassComponents.find((item) => item.name === 'GlassSurface.uvue')!.source
		expect(surface).toContain('variant?: GlassVariant')
		expect(surface).toContain('resolveGlassSurfaceClass')
		expect(surface).toContain('glass-surface--solid')
		expect(surface).toContain('backdrop-filter: blur(')
		expect(surface).not.toMatch(/refraction|chromaticAberration|edgeGlow|tintColor|blurRadius/)
		for (const component of glassComponents) {
			expect(component.source, component.name).not.toMatch(
				/\b(?:refractionStrength|chromaticAberration|edgeGlowIntensity|tintColor|blurRadius)\b/
			)
		}
	})

	it('AGSL 只在 API33+ 且平台能力与真机验证全部通过时允许，省电档与默认策略保持磨砂/实色', () => {
		expect(isGlassAgsAllowed(verifiedPolicy, { reduceMotion: false, glassPerformance: 'auto' })).toBe(true)
		expect(isGlassAgsAllowed(fallbackPolicy, { reduceMotion: false, glassPerformance: 'auto' })).toBe(false)
		expect(isGlassAgsAllowed(null, { reduceMotion: false, glassPerformance: 'auto' })).toBe(false)
		expect(
			isGlassAgsAllowed(
				{ ...verifiedPolicy, apiLevel: 32, platformSupported: false },
				{ reduceMotion: false, glassPerformance: 'auto' }
			)
		).toBe(false)
		expect(
			isGlassAgsAllowed(verifiedPolicy, { reduceMotion: false, glassPerformance: 'power_saver' })
		).toBe(false)
		expect(resolveGlassVisualMode(fallbackPolicy, { reduceMotion: false, glassPerformance: 'auto' })).toBe('blur')
		expect(resolveGlassVisualMode(verifiedPolicy, { reduceMotion: false, glassPerformance: 'auto' })).toBe('agsl')
		expect(resolveGlassVisualMode(verifiedPolicy, { reduceMotion: false, glassPerformance: 'power_saver' })).toBe('solid')
		expect(resolveGlassMotionMode(true)).toBe('reduced')
		expect(normalizeGlassTier('auto')).toBe('balanced')
		expect(normalizeGlassTier('full')).toBe('full')
		expect(resolveGlassSurfaceClass('regular', 'solid', 'power_saver', 'reduced')).toContain(
			'glass-surface--solid'
		)
		expect(resolveGlassSurfaceClass('regular', 'solid', 'power_saver', 'reduced')).toContain(
			'glass-surface--reduced'
		)
		expect(describeGlassMaterial(fallbackPolicy, { reduceMotion: false, glassPerformance: 'auto' })).toContain(
			'mode=blur'
		)
		const uts = fs.readFileSync(
			path.join(mobileDir, 'uni_modules', 'flowtask-native', 'utssdk', 'app-android', 'index.uts'),
			'utf8'
		)
		expect(uts).toContain('const GLASS_AGSL_VERIFIED_FOR_PRODUCTION = false')
	})

	it('五 Tab 顺序冻结，Tabs 外壳用 v-show 保留各 Tab 状态并处理返回键/键盘/Insets', () => {
		expect(MOBILE_TAB_ITEMS.map((item) => item.label)).toEqual(['首页', '任务', '运行', '动态', '设置'])
		expect(MOBILE_TAB_ITEMS.map((item) => item.id)).toEqual(['home', 'tasks', 'runs', 'activity', 'settings'])
		expect(isMobileTabId('home')).toBe(true)
		expect(isMobileTabId('projects')).toBe(false)
		for (const item of MOBILE_TAB_ITEMS) {
			const icon = fs.readFileSync(path.join(mobileDir, 'static', 'icons', path.basename(item.icon)), 'utf8')
			expect(icon).toContain('<svg')
			expect(icon).not.toContain('<script')
			expect(icon).not.toMatch(/\son[a-z]+\s*=/i)
			expect(icon).not.toContain('href=')
		}
		const tabs = readMobile('pages/tabs/index.uvue')
		expect(tabs.match(/<scroll-view v-show="activeTab === '/g)?.length).toBe(5)
		expect(tabs).toContain('stateCounts')
		expect(tabs).toContain('@change="handleTabChange"')
		expect(tabs).toContain('onBackPress(')
		expect(tabs).toContain('if (helpVisible.value)')
		expect(tabs).toContain("if (activeTab.value !== 'home')")
		expect(tabs).toContain('uni.onKeyboardHeightChange')
		expect(tabs).toContain('uni.offKeyboardHeightChange')
		expect(tabs).toContain('safeAreaInsets.top')
		expect(tabs).toContain('safeAreaInsets.bottom')
		expect(tabs).toContain('keyboardHeight')
		expect(tabs).toContain(':bottom-inset="safeBottom + keyboardHeight"')
		expect(tabs).not.toContain('glass-playground')
		const tabBar = glassComponents.find((item) => item.name === 'GlassTabBar.uvue')!.source
		expect(tabBar).toContain('min-height: 48px')
		expect(tabBar).toContain('min-width: 48px')
		expect(tabBar).toContain('{{ item.label }}')
	})

	it('触控目标 >=48dp，图标均为项目内 SVG 且无 emoji，Playground 不在正式导航', () => {
		for (const source of [readMobile('components/glass/GlassButton.uvue'), readMobile('components/glass/GlassIconButton.uvue')]) {
			expect(source).toContain('min-height: 48px')
		}
		expect(readMobile('components/glass/GlassIconButton.uvue')).toContain('width: 48px')
		expect(readMobile('components/glass/GlassIconButton.uvue')).toContain('{{ label }}')
		const pagesConfig = JSON.parse(
			readMobile('pages.json').replace(/\/\/.*$/gm, '')
		) as { pages: Array<{ path: string; style: { navigationStyle?: string } }> }
		const paths = pagesConfig.pages.map((page) => page.path)
		expect(paths).toContain('pages/tabs/index')
		expect(paths).toContain('pages/glass-playground/index')
		expect(pagesConfig.pages.find((page) => page.path === 'pages/glass-playground/index')?.style.navigationStyle).toBe('custom')
		expect(MOBILE_TAB_ITEMS.some((item) => item.id === 'glass' as never)).toBe(false)
		const playground = readMobile('pages/glass-playground/index.uvue')
		for (const label of ['Glass Playground', '减少动效', '性能档位', 'GlassSheet', 'GlassDialog', 'GlassPopover']) {
			expect(playground, label).toContain(label)
		}
		expect(playground).toContain('onBackPress(')
		expect(playground).toContain('uni.onKeyboardHeightChange')
		expect(playground).toContain('safeAreaInsets.top')
		expect(readMobile('pages/index/index.uvue')).toContain('/pages/glass-playground/index')
		const allNewSources = [
			...glassComponents.map((item) => item.source),
			readMobile('pages/tabs/index.uvue'),
			readMobile('pages/glass-playground/index.uvue')
		].join('\n')
		expect(allNewSources).not.toMatch(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u)
	})
})
