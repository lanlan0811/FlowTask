import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DomainEvent } from '@flowtask/contracts'
import type { FlowTaskCore } from '@flowtask/core'
import { CognitiveRuntime } from '../cognitive-runtime'

function fakeCore() {
  let listener: ((event: DomainEvent) => void) | null = null
  let wakeAt: string | null = null
  let nextAutomationAt: string | null = null
  let unsubscribed = false
  const calls = {
    recover: [] as Date[],
    handleDomainEvents: [] as DomainEvent[][],
    handleDueTimers: [] as Date[],
    processAutomationJobs: [] as Date[],
    nextWakeAt: 0
  }
  const cognitive = {
    recover(now: Date) {
      calls.recover.push(now)
    },
    handleDomainEvents(events: DomainEvent[]) {
      calls.handleDomainEvents.push(events)
      return []
    },
    handleDueTimers(now: Date) {
      calls.handleDueTimers.push(now)
      wakeAt = null
      return []
    },
    processAutomationJobs(now: Date) {
      calls.processAutomationJobs.push(now)
      return 0
    },
    nextWakeAt() {
      calls.nextWakeAt += 1
      return wakeAt
    },
    nextAutomationAt() {
      return nextAutomationAt
    }
  }
  const core = {
    cognitive,
    onDomainEvent(callback: (event: DomainEvent) => void) {
      listener = callback
      return () => {
        unsubscribed = true
        listener = null
      }
    }
  } as unknown as FlowTaskCore
  return {
    core,
    calls,
    emit(event: DomainEvent) {
      listener?.(event)
    },
    setWakeAt(value: string | null) {
      wakeAt = value
    },
    setNextAutomationAt(value: string | null) {
      nextAutomationAt = value
    },
    isUnsubscribed: () => unsubscribed
  }
}

const taskEvent: DomainEvent = {
  id: 'runtime-task-event',
  type: 'tasks.changed',
  action: 'task.update',
  entityId: 'task-1',
  source: 'ui',
  createdAt: '2026-01-01T00:00:00.000Z'
}

afterEach(() => {
  vi.useRealTimers()
})

describe('CognitiveRuntime', () => {
  it('启动时恢复、订阅领域事件并只在有唤醒时间时设置定时器', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    const fake = fakeCore()
    fake.setWakeAt('2026-01-01T00:00:01.000Z')
    const runtime = new CognitiveRuntime(fake.core)
    runtime.start(new Date('2026-01-01T00:00:00.000Z'))
    expect(fake.calls.recover).toHaveLength(1)
    expect(fake.calls.handleDueTimers).toHaveLength(0)

    vi.advanceTimersByTime(999)
    expect(fake.calls.handleDueTimers).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(fake.calls.handleDueTimers).toHaveLength(1)
    runtime.stop()
    expect(fake.isUnsubscribed()).toBe(true)
  })

  it('领域事件经短去抖合并处理后触发认知周期，停止后不再响应', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    const fake = fakeCore()
    const runtime = new CognitiveRuntime(fake.core)
    runtime.start(new Date('2026-01-01T00:00:00.000Z'))
    expect(fake.calls.handleDomainEvents).toHaveLength(0)

    fake.emit(taskEvent)
    fake.emit({ ...taskEvent, action: 'task.acceptance.submit' })
    expect(fake.calls.handleDomainEvents).toHaveLength(0)
    vi.advanceTimersByTime(40)
    expect(fake.calls.handleDomainEvents).toHaveLength(1)
    expect(fake.calls.handleDomainEvents[0]!.map((event) => event.action)).toEqual([
      'task.update',
      'task.acceptance.submit'
    ])

    vi.advanceTimersByTime(40)
    expect(fake.calls.handleDomainEvents).toHaveLength(1)

    runtime.stop()
    fake.emit(taskEvent)
    vi.advanceTimersByTime(1000)
    expect(fake.calls.handleDomainEvents).toHaveLength(1)
  })

  it('cognitive.changed 只重算下一次唤醒，不把认知事件当作领域事实', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    const fake = fakeCore()
    const runtime = new CognitiveRuntime(fake.core)
    runtime.start(new Date('2026-01-01T00:00:00.000Z'))
    const before = fake.calls.nextWakeAt
    fake.emit({
      id: 'runtime-cognitive-event',
      type: 'cognitive.changed',
      action: 'cognitive.cycle.continue',
      entityId: 'session-1',
      source: 'fcvm',
      createdAt: '2026-01-01T00:00:00.000Z'
    })
    expect(fake.calls.nextWakeAt).toBeGreaterThan(before)
    vi.advanceTimersByTime(50)
    expect(fake.calls.handleDomainEvents).toHaveLength(0)
    runtime.stop()
  })

  it('过期 wakeAt 使用最小重排间隔，不立即 0ms 唤醒', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    const fake = fakeCore()
    fake.setWakeAt('2025-12-31T23:59:59.000Z')
    const runtime = new CognitiveRuntime(fake.core)
    runtime.start(new Date('2026-01-01T00:00:00.000Z'))
    expect(fake.calls.handleDueTimers).toHaveLength(0)
    vi.advanceTimersByTime(2)
    expect(fake.calls.handleDueTimers).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(fake.calls.handleDueTimers).toHaveLength(1)
    runtime.stop()
  })

  it('启动、去抖后与定时到点都会驱动自动编排工作器', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    const fake = fakeCore()
    fake.setNextAutomationAt('2026-01-01T00:00:00.500Z')
    const runtime = new CognitiveRuntime(fake.core)
    runtime.start(new Date('2026-01-01T00:00:00.000Z'))
    expect(fake.calls.processAutomationJobs).toHaveLength(1)

    fake.emit(taskEvent)
    vi.advanceTimersByTime(40)
    expect(fake.calls.processAutomationJobs.length).toBeGreaterThanOrEqual(2)

    vi.advanceTimersByTime(500)
    expect(fake.calls.processAutomationJobs.length).toBeGreaterThanOrEqual(3)
    runtime.stop()
  })
})
