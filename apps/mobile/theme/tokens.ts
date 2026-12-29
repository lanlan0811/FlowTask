/**
 * FlowTask Mobile 设计令牌（M3-01 冻结的基线）。
 *
 * 业务页面只使用这里的受控语义令牌；不得向组件传入 shader、折射、色散等底层参数。
 * 组件样式中的数值必须与本文件保持一致，由 scripts/__tests__/mobile-m3-glass.test.ts 静态校验。
 */
export const DESIGN_TOKENS = {
	color: {
		bgCanvas: '#0B0F17',
		bgElevated: '#121A27',
		bgSunken: '#0D1420',
		textPrimary: '#F4F7FC',
		textSecondary: '#A8B3C5',
		textMuted: '#7D8AA2',
		accentPrimary: '#7C9CFF',
		statusSuccess: '#42D6A4',
		statusWarning: '#F4B860',
		statusDanger: '#FF6B78',
		statusInfo: '#68B9FF',
		glassTint: '#DCE8FF'
	},
	radius: {
		control: 12,
		card: 20,
		panel: 24,
		sheet: 30,
		pill: 999
	},
	space: {
		xs: 4,
		sm: 8,
		md: 12,
		lg: 16,
		xl: 20,
		page: 16
	},
	font: {
		xs: 12,
		sm: 13,
		md: 14,
		lg: 16,
		title: 22,
		hero: 26
	},
	touch: {
		min: 48
	},
	motion: {
		fast: 120,
		base: 200,
		sheet: 300,
		reduced: 0
	}
} as const

export const GLASS_VARIANTS = ['clear', 'regular', 'frosted', 'accent'] as const
export type GlassVariant = (typeof GLASS_VARIANTS)[number]

export interface GlassVariantPreset {
	blurRadius: number
	tintOpacity: number
	borderOpacity: number
	highlightOpacity: number
	shadowOpacity: number
}

/** 受控的玻璃材质预设；仅这四个 variant 可用于业务组件。 */
export const GLASS_VARIANT_PRESETS: Record<GlassVariant, GlassVariantPreset> = {
	clear: { blurRadius: 12, tintOpacity: 0.06, borderOpacity: 0.16, highlightOpacity: 0.16, shadowOpacity: 0.08 },
	regular: { blurRadius: 14, tintOpacity: 0.09, borderOpacity: 0.2, highlightOpacity: 0.2, shadowOpacity: 0.12 },
	frosted: { blurRadius: 18, tintOpacity: 0.14, borderOpacity: 0.22, highlightOpacity: 0.22, shadowOpacity: 0.16 },
	accent: { blurRadius: 14, tintOpacity: 0.16, borderOpacity: 0.35, highlightOpacity: 0.22, shadowOpacity: 0.12 }
}

export const GLASS_PERFORMANCE_TIERS = ['auto', 'full', 'balanced', 'power_saver'] as const
export type GlassPerformanceTier = (typeof GLASS_PERFORMANCE_TIERS)[number]

export const GLASS_PERFORMANCE_TIER_LABELS: Record<GlassPerformanceTier, string> = {
	auto: '自动',
	full: '完整',
	balanced: '均衡',
	power_saver: '省电'
}

export const BADGE_TONES = ['neutral', 'success', 'warning', 'danger', 'info'] as const
export type BadgeTone = (typeof BADGE_TONES)[number]

export const BUTTON_VARIANTS = ['primary', 'secondary', 'danger', 'ghost'] as const
export type ButtonVariant = (typeof BUTTON_VARIANTS)[number]
