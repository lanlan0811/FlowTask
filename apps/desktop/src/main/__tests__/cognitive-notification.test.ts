import { describe, expect, it } from 'vitest'
import type { CognitiveSessionDetail } from '@flowtask/contracts'
import {
  buildCognitiveEscalationNotice,
  shouldNotifyCognitiveEscalation
} from '../cognitive-notification'

function detail(overrides: Partial<CognitiveSessionDetail['session']> = {}, reason?: string): CognitiveSessionDetail {
  const session = {
    id: 'session-1',
    rootTaskId: 'task-1',
    status: 'escalated',
    origin: 'mcp-auto',
    triggerTool: null,
    triggerClient: null,
    triggeredAt: null,
    policy: {
      schemaVersion: 1,
      maxRetriesPerTask: 3,
      retryBaseDelayMs: 60000,
      stallThresholdMs: 900000,
      maxCyclesPerSession: 1000
    },
    objective: {
      schemaVersion: 1,
      rootTaskId: 'task-1',
      title: '目标任务',
      description: '',
      capturedAt: '2026-01-01T00:00:00.000Z',
      successCondition: { allTasksCompleted: true, noUnresolvedIssues: true }
    },
    revision: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    startedAt: '2026-01-01T00:00:00.000Z',
    endedAt: null,
    lastCycleAt: '2026-01-01T00:00:00.000Z',
    ...overrides
  } as CognitiveSessionDetail['session']
  return {
    session,
    state: reason
      ? ({
          sessionId: 'session-1',
          revision: 1,
          updatedAt: '2026-01-01T00:00:00.000Z',
          state: {
            control: {
              waitReason: 'x',
              waitReasonText: reason
            }
          }
        } as unknown as CognitiveSessionDetail['state'])
      : null,
    cycleCount: 1,
    decisionCount: 1
  }
}

describe('FCVM 升级桌面通知', () => {
  it('只对 escalate 周期、且通知开关开启与平台支持时通知', () => {
    const escalate = { type: 'cognitive.changed' as const, action: 'cognitive.cycle.escalate' }
    expect(shouldNotifyCognitiveEscalation(escalate, true, true)).toBe(true)
    expect(shouldNotifyCognitiveEscalation(escalate, false, true)).toBe(false)
    expect(shouldNotifyCognitiveEscalation(escalate, true, false)).toBe(false)
    expect(
      shouldNotifyCognitiveEscalation(
        { type: 'cognitive.changed', action: 'cognitive.cycle.continue' },
        true,
        true
      )
    ).toBe(false)
    expect(
      shouldNotifyCognitiveEscalation({ type: 'tasks.changed', action: 'task.update' }, true, true)
    ).toBe(false)
  })

  it('通知标题与正文包含根目标与等待原因并做长度截断', () => {
    const notice = buildCognitiveEscalationNotice(detail({}, '任务验收失败且重试预算已用尽，需要人工介入'))
    expect(notice.title).toBe('FCVM 需要人工介入')
    expect(notice.body).toContain('目标任务')
    expect(notice.body).toContain('重试预算已用尽')
    const long = buildCognitiveEscalationNotice(detail({}, '很长的原因'.repeat(100)))
    expect(long.body.length).toBeLessThanOrEqual(220)
    expect(long.body.endsWith('…')).toBe(true)
    expect(buildCognitiveEscalationNotice(detail({ objective: { ...detail().session.objective, title: '目标任务' } })).body).toContain('目标任务')
  })
})
