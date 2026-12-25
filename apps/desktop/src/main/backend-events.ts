import type { DomainEvent } from '@flowtask/contracts'

/**
 * Renderer-facing events are only used for invalidation, notifications and
 * tray counts. Merging identical events in a short window avoids forwarding
 * dozens of duplicate frames after a bulk write without losing distinct
 * entities or actions.
 */
export function domainEventCoalesceKey(event: DomainEvent): string {
  return [event.type, event.action, event.entityId ?? '', event.source].join('|')
}

export class DomainEventCoalescer {
  private readonly pending = new Map<string, DomainEvent>()
  private timer: NodeJS.Timeout | null = null

  constructor(
    private readonly flush: (events: DomainEvent[]) => void,
    private readonly delayMs = 20
  ) {}

  push(event: DomainEvent): void {
    this.pending.set(domainEventCoalesceKey(event), event)
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.flushNow()
    }, this.delayMs)
  }

  flushNow(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.pending.size === 0) return
    const events = [...this.pending.values()]
    this.pending.clear()
    this.flush(events)
  }

  pendingCount(): number {
    return this.pending.size
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.pending.clear()
  }
}
