import { afterEach, describe, expect, it } from 'vitest'
import { createTestCore, ui, type TestCore } from './helpers'

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function setup(): TestCore {
  const test = createTestCore()
  cleanups.push(test.cleanup)
  return test
}

describe('通用通知日志', () => {
  it('到期提醒写完整字段且每个 (task,dueAt) 只记一条', () => {
    const { core } = setup()
    const dueAt = '2026-01-01T11:00:00.000Z'
    const task = core.tasks.create({ title: '到期任务', dueAt }, ui())
    const now = new Date('2026-01-01T12:00:00.000Z')

    expect(core.notifications.fireDueNotifications(now)).toHaveLength(1)
    expect(core.notifications.fireDueNotifications(now)).toHaveLength(0)

    const page = core.logs.notifications({ kind: 'due', taskId: task.id })
    expect(page.items).toHaveLength(1)
    expect(page.items[0]).toMatchObject({
      taskId: task.id,
      kind: 'due',
      title: '简程 FlowTask',
      body: '任务到期：到期任务',
      dueAt,
      sessionId: null,
      sourceEventId: null,
      firedAt: now.toISOString()
    })
  })

  it('FCVM 升级通知按事件幂等并支持 kind/taskId 过滤与分页', () => {
    const { core } = setup()
    const taskId = '10000000-0000-4000-8000-000000000101'
    const sessionId = '20000000-0000-4000-8000-000000000101'
    const eventId = '30000000-0000-4000-8000-000000000101'
    const input = {
      eventId,
      sessionId,
      taskId,
      title: 'FCVM 需要人工介入',
      body: '「目标」等待人工确认'
    }

    const first = core.notifications.recordCognitiveEscalation(input)
    const duplicate = core.notifications.recordCognitiveEscalation(input)
    expect(first.recorded).toBe(true)
    expect(duplicate.recorded).toBe(false)
    expect(duplicate.log.id).toBe(first.log.id)
    expect(first.log).toMatchObject({
      taskId,
      sessionId,
      kind: 'cognitive_escalation',
      title: 'FCVM 需要人工介入',
      body: '「目标」等待人工确认',
      dueAt: null,
      sourceEventId: eventId
    })

    const second = core.notifications.recordCognitiveEscalation({
      ...input,
      eventId: '30000000-0000-4000-8000-000000000102',
      title: 'FCVM 需要人工介入'
    })
    expect(second.recorded).toBe(true)

    const page = core.logs.notifications({ kind: 'cognitive_escalation', taskId, limit: 1 })
    expect(page.items).toHaveLength(1)
    expect(page.nextCursor).not.toBeNull()
    const next = core.logs.notifications({
      kind: 'cognitive_escalation',
      taskId,
      limit: 1,
      cursor: page.nextCursor ?? undefined
    })
    expect(next.items).toHaveLength(1)
    expect(next.items[0]!.id).not.toBe(page.items[0]!.id)
    expect(core.logs.notifications({ kind: 'due', taskId }).items).toHaveLength(0)
  })
})
