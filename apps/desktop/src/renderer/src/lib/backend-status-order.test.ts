import { describe, expect, it } from 'vitest'
import type { BackendStatus } from '@flowtask/contracts'
import { chooseBackendStatus } from './backend-status-order'

function status(revision: number, phase: BackendStatus['phase']): BackendStatus {
  return {
    phase,
    detail: phase,
    attempt: 0,
    maxAttempts: 6,
    lastError: null,
    changedAt: '2026-01-01T00:00:00.000Z',
    revision,
    generation: 2,
    pid: 1234
  }
}

describe('后台状态版本排序', () => {
  it('晚到的旧快照不能把已就绪界面覆盖回失败状态', () => {
    const ready = status(8, 'ready')
    const staleFailure = status(7, 'failed')
    expect(chooseBackendStatus(ready, staleFailure)).toBe(ready)
    expect(chooseBackendStatus(null, staleFailure)).toBe(staleFailure)
    expect(chooseBackendStatus(staleFailure, ready)).toBe(ready)
  })
})
