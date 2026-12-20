import type { CognitiveStatePayload, CognitiveTaskRetry } from '@flowtask/contracts'

export function emptyRetryEntry(): CognitiveTaskRetry {
  return { retriesUsed: 0, nextRetryAt: null, basisFingerprint: null }
}

/**
 * 每任务重试账本。旧状态（v2.3.0 无 retryByTask）按 execution 的当前任务字段初始化；
 * 其余任务从 0 开始，切换 active task 不再丢预算。
 */
export function retryLedgerForState(
  state: CognitiveStatePayload | null
): Record<string, CognitiveTaskRetry> {
  if (!state) return {}
  if (state.execution.retryByTask) {
    const ledger: Record<string, CognitiveTaskRetry> = {}
    for (const [taskId, entry] of Object.entries(state.execution.retryByTask)) {
      ledger[taskId] = { ...entry }
    }
    return ledger
  }
  const ledger: Record<string, CognitiveTaskRetry> = {}
  if (state.execution.currentTaskId) {
    ledger[state.execution.currentTaskId] = {
      retriesUsed: state.execution.retriesUsed,
      nextRetryAt: state.execution.nextRetryAt,
      basisFingerprint: state.perception.factsHash ?? null
    }
  }
  return ledger
}

export function retryEntryForTask(
  state: CognitiveStatePayload | null,
  taskId: string
): CognitiveTaskRetry {
  if (!state) return emptyRetryEntry()
  return retryLedgerForState(state)[taskId] ?? emptyRetryEntry()
}
