import type { GlassPerformanceTier, GlassVariant } from './tokens'

export interface GlassMaterialPolicyReport {
	apiLevel: number
	platformSupported: boolean
	runtimeShaderPresent: boolean
	verifiedForProduction: boolean
	mode: 'agsl_liquid' | 'frosted_fallback'
	reason: string
}

export interface GlassPreferenceSnapshot {
	reduceMotion: boolean
	glassPerformance: GlassPerformanceTier
}

export type GlassVisualMode = 'agsl' | 'blur' | 'solid'
export type GlassMotionMode = 'full' | 'reduced'
export type EffectiveGlassTier = 'full' | 'balanced' | 'power_saver'

export function normalizeGlassTier(tier: GlassPerformanceTier): EffectiveGlassTier {
	if (tier === 'full') return 'full'
	if (tier === 'power_saver') return 'power_saver'
	return 'balanced'
}

/**
 * AGSL 仅在同一时刻满足 API33+、平台具备 RuntimeShader/RenderEffect、原生策略已标记
 * verifiedForProduction 且用户未选择省电档时允许。M3-01 真机验证前该值始终为 false。
 */
export function isGlassAgsAllowed(
	policy: GlassMaterialPolicyReport | null,
	prefs: GlassPreferenceSnapshot
): boolean {
	if (policy === null) return false
	if (prefs.glassPerformance === 'power_saver') return false
	return (
		policy.apiLevel >= 33 &&
		policy.platformSupported &&
		policy.runtimeShaderPresent &&
		policy.verifiedForProduction &&
		policy.mode === 'agsl_liquid'
	)
}

export function resolveGlassVisualMode(
	policy: GlassMaterialPolicyReport | null,
	prefs: GlassPreferenceSnapshot
): GlassVisualMode {
	if (prefs.glassPerformance === 'power_saver') return 'solid'
	if (isGlassAgsAllowed(policy, prefs)) return 'agsl'
	return 'blur'
}

export function resolveGlassMotionMode(reduceMotion: boolean): GlassMotionMode {
	return reduceMotion ? 'reduced' : 'full'
}

export function resolveGlassSurfaceClass(
	variant: GlassVariant,
	visualMode: GlassVisualMode,
	tier: GlassPerformanceTier,
	motion: GlassMotionMode
): string {
	const parts = ['glass-surface', 'glass-surface--' + variant, 'glass-surface--' + visualMode]
	if (tier === 'balanced') parts.push('glass-surface--balanced')
	if (motion === 'reduced') parts.push('glass-surface--reduced')
	return parts.join(' ')
}

/** 给业务页面显示的安全摘要，不含任何底层 shader 参数。 */
export function describeGlassMaterial(
	policy: GlassMaterialPolicyReport | null,
	prefs: GlassPreferenceSnapshot
): string {
	const tier = normalizeGlassTier(prefs.glassPerformance)
	const mode = resolveGlassVisualMode(policy, prefs)
	return (
		'mode=' + mode +
		';tier=' + tier +
		';reduceMotion=' + prefs.reduceMotion.toString() +
		';apiLevel=' + (policy === null ? 0 : policy.apiLevel).toString() +
		';agslVerified=' + (policy === null ? false : policy.verifiedForProduction).toString()
	)
}
