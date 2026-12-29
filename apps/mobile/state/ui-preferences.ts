import { reactive } from 'vue'
import { GLASS_PERFORMANCE_TIERS } from '../theme/tokens'
import type { GlassPerformanceTier } from '../theme/tokens'

/**
 * App 内 UI 偏好（非敏感，不写入普通存储）。
 * 1.0.0 在设置页/Playground 提供“减少动效”和“玻璃性能档位”控制；
 * 这里的默认值是安全基线，真机校准结果写入 M3-01 验收记录。
 */
export const uiPreferences = reactive({
	reduceMotion: false,
	glassPerformance: 'auto' as GlassPerformanceTier
})

export function setReduceMotion(value: boolean): void {
	uiPreferences.reduceMotion = value
}

export function setGlassPerformance(value: GlassPerformanceTier): void {
	if (GLASS_PERFORMANCE_TIERS.indexOf(value) < 0) return
	uiPreferences.glassPerformance = value
}
