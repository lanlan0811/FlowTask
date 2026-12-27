import { DEFAULT_COGNITIVE_POLICY, type CognitivePolicy } from '@flowtask/contracts'

/** 以可读文案展示一份认知策略；未显式传入时读取共享默认策略，界面不保存数字副本。 */
export function describeCognitivePolicy(
  policy: CognitivePolicy = DEFAULT_COGNITIVE_POLICY
): string {
  const retryDelaySeconds = Math.max(1, Math.round(policy.retryBaseDelayMs / 1000))
  const stallMinutes = Math.max(1, Math.round(policy.stallThresholdMs / 60_000))
  return `每任务最多重试 ${policy.maxRetriesPerTask} 次，退避基数 ${retryDelaySeconds} 秒，停滞阈值 ${stallMinutes} 分钟，最多 ${policy.maxCyclesPerSession} 个认知周期。`
}
