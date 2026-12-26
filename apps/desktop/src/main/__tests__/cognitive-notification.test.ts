import { describe, expect, it } from 'vitest'
import type { CognitiveSessionDetail, DomainEvent } from '@flowtask/contracts'
import {
  buildCognitiveEscalationNotice,
  dispatchCognitiveEscalationNotification,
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

  it('发出系统通知后以事件 id 记录通知日志，并在点击时打开对应会话', async () => {
    const events: string[] = []
    const opened: string[] = []
    const errors: unknown[] = []
    const recorded: Array<Record<string, unknown>> = []
    const event: DomainEvent = {
      id: '30000000-0000-4000-8000-000000000301',
      type: 'cognitive.changed',
      action: 'cognitive.cycle.escalate',
      entityId: 'session-1',
      source: 'fcvm',
      createdAt: '2026-01-01T00:00:00.000Z'
    }
    const result = await dispatchCognitiveEscalationNotification(event, {
      notificationsEnabled: true,
      notificationSupported: true,
      getSession: async () => detail({}, '等待人工确认'),
      show: (notice, onClick) => {
        events.push('show')
        expect(notice.title).toBe('FCVM 需要人工介入')
        onClick()
      },
      record: async (input) => {
        events.push('record')
        recorded.push(input)
      },
      openSession: (sessionId) => opened.push(sessionId),
      reportError: (error) => errors.push(error)
    })

    expect(result).toBe(true)
    expect(events).toEqual(['show', 'record'])
    expect(opened).toEqual(['session-1'])
    expect(errors).toEqual([])
    expect(recorded[0]).toMatchObject({
      eventId: event.id,
      sessionId: 'session-1',
      taskId: 'task-1',
      title: 'FCVM 需要人工介入'
    })
    expect(String(recorded[0]?.body)).toContain('等待人工确认')
  })

  it('通知关闭、平台不支持或事件不匹配时不取会话、不显示也不记录', async () => {
    const event: DomainEvent = {
      id: '30000000-0000-4000-8000-000000000302',
      type: 'cognitive.changed',
      action: 'cognitive.cycle.escalate',
      entityId: 'session-1',
      source: 'fcvm',
      createdAt: '2026-01-01T00:00:00.000Z'
    }
    for (const [notificationsEnabled, notificationSupported] of [
      [false, true],
      [true, false]
    ] as const) {
      let touched = 0
      const result = await dispatchCognitiveEscalationNotification(event, {
        notificationsEnabled,
        notificationSupported,
        getSession: async () => {
          touched += 1
          return detail()
        },
        show: () => {
          touched += 1
        },
        record: async () => {
          touched += 1
        },
        openSession: () => {
          touched += 1
        },
        reportError: () => {
          touched += 1
        }
      })
      expect(result).toBe(false)
      expect(touched).toBe(0)
    }
  })

  it('记录失败不吞错：已经显示的通知仍报告错误', async () => {
    const errors: unknown[] = []
    const event: DomainEvent = {
      id: '30000000-0000-4000-8000-000000000303',
      type: 'cognitive.changed',
      action: 'cognitive.cycle.escalate',
      entityId: 'session-1',
      source: 'fcvm',
      createdAt: '2026-01-01T00:00:00.000Z'
    }
    const result = await dispatchCognitiveEscalationNotification(event, {
      notificationsEnabled: true,
      notificationSupported: true,
      getSession: async () => detail({}, '等待人工确认'),
      show: () => undefined,
      record: async () => {
        throw new Error('database is locked')
      },
      openSession: () => undefined,
      reportError: (error) => errors.push(error)
    })
    expect(result).toBe(false)
    expect(errors).toHaveLength(1)
    expect(String(errors[0])).toContain('database is locked')
  })
})
