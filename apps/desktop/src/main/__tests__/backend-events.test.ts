import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DomainEvent } from '@flowtask/contracts'
import { DomainEventCoalescer, domainEventCoalesceKey } from '../backend-events'

function event(partial: Partial<DomainEvent> = {}): DomainEvent {
  return {
    id: 'event-1',
    type: 'tasks.changed',
    action: 'task.update',
    entityId: 'task-a',
    source: 'mcp',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...partial
  }
}

afterEach(() => vi.useRealTimers())

describe('DomainEventCoalescer', () => {
  it('merges duplicate events in the short window but keeps distinct entities/actions', () => {
    vi.useFakeTimers()
    const flushed: DomainEvent[][] = []
    const coalescer = new DomainEventCoalescer((events) => flushed.push(events), 20)
    coalescer.push(event({ id: 'a' }))
    coalescer.push(event({ id: 'b' }))
    coalescer.push(event({ entityId: 'task-b', id: 'c' }))
    coalescer.push(event({ action: 'task.create', id: 'd' }))
    coalescer.push(event({ source: 'ui', id: 'e' }))
    expect(coalescer.pendingCount()).toBe(4)
    vi.advanceTimersByTime(20)
    expect(flushed).toHaveLength(1)
    expect(flushed[0]!.map((item) => item.id)).toEqual(['b', 'c', 'd', 'e'])
    expect(flushed[0]!.map(domainEventCoalesceKey)).toHaveLength(4)
  })

  it('flushes pending events immediately and drops the timer', () => {
    vi.useFakeTimers()
    const flushed: DomainEvent[][] = []
    const coalescer = new DomainEventCoalescer((events) => flushed.push(events), 20)
    coalescer.push(event())
    coalescer.flushNow()
    expect(flushed).toHaveLength(1)
    coalescer.flushNow()
    expect(flushed).toHaveLength(1)
    vi.advanceTimersByTime(100)
    expect(flushed).toHaveLength(1)
  })
})
