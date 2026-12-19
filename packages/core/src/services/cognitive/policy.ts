import type { CognitivePolicy, CognitivePolicyInput } from '@flowtask/contracts'
import { COGNITIVE_SCHEMA_VERSION } from '@flowtask/contracts'

export const DEFAULT_COGNITIVE_POLICY: CognitivePolicy = {
  schemaVersion: COGNITIVE_SCHEMA_VERSION,
  maxRetriesPerTask: 3,
  retryBaseDelayMs: 30_000,
  stallThresholdMs: 300_000,
  maxCyclesPerSession: 1000
}

export const MAX_RETRY_DELAY_MS = 86_400_000

export function resolveCognitivePolicy(input?: CognitivePolicyInput): CognitivePolicy {
  return {
    schemaVersion: COGNITIVE_SCHEMA_VERSION,
    maxRetriesPerTask: input?.maxRetriesPerTask ?? DEFAULT_COGNITIVE_POLICY.maxRetriesPerTask,
    retryBaseDelayMs: input?.retryBaseDelayMs ?? DEFAULT_COGNITIVE_POLICY.retryBaseDelayMs,
    stallThresholdMs: input?.stallThresholdMs ?? DEFAULT_COGNITIVE_POLICY.stallThresholdMs,
    maxCyclesPerSession: input?.maxCyclesPerSession ?? DEFAULT_COGNITIVE_POLICY.maxCyclesPerSession
  }
}

/**
 * 指数退避，重试次数越多等待越久；上限 24 小时，避免时间溢出与无限拖延。
 */
export function retryDelayMs(policy: CognitivePolicy, retriesUsed: number): number {
  const exponent = Math.min(Math.max(retriesUsed, 0), 10)
  return Math.min(policy.retryBaseDelayMs * 2 ** exponent, MAX_RETRY_DELAY_MS)
}
