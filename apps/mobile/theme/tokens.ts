/**
 * FlowTask Mobile 设计令牌（1.1.0 Operational Glass 2.0）。
 *
 * 业务页面只使用这里的受控语义令牌；不得向组件传入 shader、折射、色散等底层参数。
 * 旧字段保留以兼容 1.0.0 组件与测试；新页面优先使用 surface/border/type/layout 语义。
 */
export const DESIGN_TOKENS = {
	color: {
		bgCanvas: '#0B0F17',
		bgElevated: '#121A27',
		bgRaised: '#172132',
		bgSunken: '#0D1420',
		bgOverlay: 'rgba(4, 8, 14, 0.72)',
		textPrimary: '#F4F7FC',
		textSecondary: '#A8B3C5',
		textMuted: '#7D8AA2',
		textLink: '#9DB8FF',
		accentPrimary: '#7C9CFF',
		accentStrong: '#5F82F3',
		accentSoft: 'rgba(124, 156, 255, 0.14)',
		statusSuccess: '#42D6A4',
		statusWarning: '#F4B860',
		statusDanger: '#FF6B78',
		statusInfo: '#68B9FF',
		statusSuccessSurface: '#112D26',
		statusWarningSurface: '#2B2418',
		statusDangerSurface: '#2B1820',
		statusInfoSurface: '#172A3C',
		borderSubtle: 'rgba(220, 232, 255, 0.10)',
		borderDefault: 'rgba(220, 232, 255, 0.16)',
		borderStrong: 'rgba(220, 232, 255, 0.26)',
		borderFocus: 'rgba(124, 156, 255, 0.72)',
		glassTint: '#DCE8FF'
	},
	radius: {
		control: 12,
		field: 12,
		card: 18,
		panel: 22,
		sheet: 28,
		pill: 999
	},
	space: {
		xs: 4,
		sm: 8,
		md: 12,
		lg: 16,
		xl: 20,
		section: 24,
		page: 16
	},
	font: {
		xs: 12,
		sm: 13,
		md: 15,
		lg: 18,
		title: 20,
		page: 28,
		hero: 30
	},
	lineHeight: {
		xs: 18,
		sm: 20,
		body: 23,
		section: 26,
		page: 36
	},
	layout: {
		pagePadding: 16,
		sectionGap: 24,
		cardGap: 12,
		glassLayersPerScreen: 4
	},
	touch: {
		min: 48,
		primary: 52
	},
	motion: {
		press: 120,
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
