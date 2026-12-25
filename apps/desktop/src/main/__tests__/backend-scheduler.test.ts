import { afterEach, describe, expect, it, vi } from 'vitest'
import { BackendScheduler, type BackendSlowCall } from '../backend-scheduler'

const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

function deferred<T = void>(): {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: unknown) => void
} {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('BackendScheduler', () => {
  it('interactive requests jump ahead of queued background requests', async () => {
    const scheduler = new BackendScheduler()
    const blocker = deferred()
    const active = scheduler.schedule('background', 'blocker', () => blocker.promise)
    await nextTurn()
    const order: string[] = []
    const background = scheduler.schedule('background', 'bg', () => {
      order.push('bg')
    })
    const interactive = scheduler.schedule('interactive', 'ui', () => {
      order.push('ui')
    })
    blocker.resolve()
    await Promise.all([active, background, interactive])
    expect(order).toEqual(['ui', 'bg'])
    expect(scheduler.stats().active).toBeNull()
  })

  it('does not starve background work: after the burst one background task runs', async () => {
    const scheduler = new BackendScheduler({ foregroundBurst: 2 })
    const blocker = deferred()
    const active = scheduler.schedule('background', 'blocker', () => blocker.promise)
    await nextTurn()
    const order: string[] = []
    const tasks = [
      scheduler.schedule('interactive', 'i1', () => order.push('i1')),
      scheduler.schedule('interactive', 'i2', () => order.push('i2')),
      scheduler.schedule('interactive', 'i3', () => order.push('i3')),
      scheduler.schedule('interactive', 'i4', () => order.push('i4')),
      scheduler.schedule('background', 'b1', () => order.push('b1')),
      scheduler.schedule('background', 'b2', () => order.push('b2'))
    ]
    blocker.resolve()
    await Promise.all([active, ...tasks])
    expect(order).toEqual(['i1', 'i2', 'b1', 'i3', 'i4', 'b2'])
  })

  it('rejects requests over the queue limit with RATE_LIMITED', async () => {
    const scheduler = new BackendScheduler({ maxQueue: 2 })
    const blocker = deferred()
    const active = scheduler.schedule('background', 'blocker', () => blocker.promise)
    await nextTurn()
    const first = scheduler.schedule('background', 'q1', () => undefined)
    const second = scheduler.schedule('background', 'q2', () => undefined)
    await expect(
      scheduler.schedule('background', 'over', () => undefined)
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' })
    expect(scheduler.stats().rejected).toBe(1)
    expect(scheduler.queuedCount()).toBe(2)
    blocker.resolve()
    await Promise.all([active, first, second])
  })

  it('cancels a queued request by AbortSignal without running it', async () => {
    const scheduler = new BackendScheduler()
    const blocker = deferred()
    const active = scheduler.schedule('background', 'blocker', () => blocker.promise)
    await nextTurn()
    const controller = new AbortController()
    let ran = false
    const queued = scheduler.schedule(
      'interactive',
      'cancelled',
      () => {
        ran = true
      },
      controller.signal
    )
    controller.abort()
    await expect(queued).rejects.toThrow('已取消')
    expect(ran).toBe(false)
    expect(scheduler.stats().cancelled).toBe(1)
    blocker.resolve()
    await active
  })

  it('records slow calls and exposes scheduler statistics', async () => {
    const slow: BackendSlowCall[] = []
    const scheduler = new BackendScheduler({
      slowThresholdMs: 5,
      onSlow: (call) => slow.push(call)
    })
    await scheduler.schedule('interactive', 'slow.task', async () => {
      await new Promise((resolve) => setTimeout(resolve, 12))
    })
    await scheduler.schedule('interactive', 'fast.task', () => undefined)
    const stats = scheduler.stats()
    expect(stats.completed).toBe(2)
    expect(stats.slowCalls).toBe(1)
    expect(slow).toHaveLength(1)
    expect(slow[0]).toMatchObject({ label: 'slow.task', priority: 'interactive' })
    expect(stats.lastSlowCall?.label).toBe('slow.task')
  })

  it('keeps the slot for acquire() until release and lets interactive work follow', async () => {
    const scheduler = new BackendScheduler()
    const release = await scheduler.acquire('interactive', 'hold')
    expect(scheduler.isBusy()).toBe(true)
    const order: string[] = []
    const next = scheduler.schedule('interactive', 'next', () => {
      order.push('next')
    })
    await nextTurn()
    expect(order).toEqual([])
    release()
    release()
    await next
    expect(order).toEqual(['next'])
    await scheduler.waitForIdle()
    expect(scheduler.isBusy()).toBe(false)
  })
})
