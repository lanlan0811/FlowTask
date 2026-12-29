import { computed } from 'vue'
import { readGlassMaterialPolicy } from '../services/native-runtime'
import { uiPreferences } from '../state/ui-preferences'
import {
	normalizeGlassTier,
	resolveGlassMotionMode,
	resolveGlassSurfaceClass,
	resolveGlassVisualMode
} from '../theme/glass'
import type { GlassVisualMode } from '../theme/glass'
import type { GlassVariant } from '../theme/tokens'

/** 所有 Glass 组件共用的只读运行时策略：读取原生平台判定 + App 偏好。 */
export function useGlassRuntime() {
	const policy = computed(() => readGlassMaterialPolicy())
	const tier = computed(() => normalizeGlassTier(uiPreferences.glassPerformance))
	const visualMode = computed<GlassVisualMode>(() =>
		resolveGlassVisualMode(policy.value, uiPreferences)
	)
	const motionMode = computed(() => resolveGlassMotionMode(uiPreferences.reduceMotion))
	return { policy, tier, visualMode, motionMode }
}

export function glassClassFor(variant: GlassVariant) {
	const runtime = useGlassRuntime()
	return computed(() =>
		resolveGlassSurfaceClass(
			variant,
			runtime.visualMode.value,
			runtime.tier.value,
			runtime.motionMode.value
		)
	)
}
