import type { CognitivePolicy, CognitivePolicyInput } from '@flowtask/contracts'
import { COGNITIVE_SCHEMA_VERSION } from '@flowtask/contracts'

export const DEFAULT_COGNITIVE_POLICY: CognitivePolicy = {
  schemaVersion: COGNITIVE_SCHEMA_VERSION,
  maxRetriesPerTask: 3,
  retryBaseDelayMs: 60_000,
  stallThresholdMs: 900_000,
  maxCyclesPerSession: 1000
}

export const MAX_RETRY_DELAY_MS = 86_400_000

function clampInt(value: number | undefined, min: number, max: number, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback
  return Math.min(Math.max(Math.trunc(value), min), max)
}

export function resolveCognitivePolicy(input?: CognitivePolicyInput): CognitivePolicy {
  return {
    schemaVersion: COGNITIVE_SCHEMA_VERSION,
    maxRetriesPerTask: clampInt(
      input?.maxRetriesPerTask,
      0,
      50,
      DEFAULT_COGNITIVE_POLICY.maxRetriesPerTask
    ),
    retryBaseDelayMs: clampInt(
      input?.retryBaseDelayMs,
      1,
      86_400_000,
      DEFAULT_COGNITIVE_POLICY.retryBaseDelayMs
    ),
    stallThresholdMs: clampInt(
      input?.stallThresholdMs,
      1,
      604_800_000,
      DEFAULT_COGNITIVE_POLICY.stallThresholdMs
    ),
    maxCyclesPerSession: clampInt(
      input?.maxCyclesPerSession,
      1,
      100_000,
      DEFAULT_COGNITIVE_POLICY.maxCyclesPerSession
    )
  }
}

/**
 * 指数退避，重试次数越多等待越久；上限 24 小时，避免时间溢出与无限拖延。
 * 即使历史会话策略里 retryBaseDelayMs 为 0，也保证最小 1ms 退避，防止退避失效。
 */
export function retryDelayMs(policy: CognitivePolicy, retriesUsed: number): number {
  const exponent = Math.min(Math.max(retriesUsed, 0), 10)
  const base = Math.max(policy.retryBaseDelayMs, 1)
  return Math.min(base * 2 ** exponent, MAX_RETRY_DELAY_MS)
}
