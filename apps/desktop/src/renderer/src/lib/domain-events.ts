import type { DomainEvent } from '@flowtask/contracts'
import type { QueryClient } from '@tanstack/react-query'

/**
 * Domain events are coarse ("something in tasks changed"). Instead of nuking
 * every query in the cache, map each event family to the smallest query-key
 * prefixes that can actually be stale. Unknown types fall back to the write
 * families only — never the entire cache.
 */
export function queryPrefixesForEvent(event: DomainEvent): string[] {
  switch (event.type) {
    case 'tasks.changed':
      return ['tasks', 'task', 'logs', 'deliveryGate']
    case 'issues.changed':
      return ['issues', 'tasks', 'task', 'logs', 'deliveryGate']
    case 'evidence.changed':
      return ['evidence', 'tasks', 'task', 'logs', 'deliveryGate']
    case 'git.changed':
      return ['git', 'tasks', 'task', 'logs', 'deliveryGate']
    case 'brainstorms.changed':
      return event.action === 'brainstorm.delete'
        ? ['brainstorms', 'brainstorm', 'logs', 'tasks', 'task']
        : ['brainstorms', 'brainstorm', 'logs']
    case 'templates.changed':
      return ['templates', 'logs']
    case 'logs.changed':
      return ['logs']
    case 'settings.changed':
      return ['settings', 'appearance']
    case 'cognitive.changed':
      return ['cognitive', 'deliveryGate']
    case 'delivery_gate.changed':
      return ['deliveryGate', 'logs', 'tasks', 'task']
    default:
      return ['tasks', 'task']
  }
}

export interface DomainEventInvalidator {
  push: (event: DomainEvent) => void
  flush: () => void
  dispose: () => void
}

/**
 * Query families used after local mutations. These intentionally mirror the
 * domain-event mapping above instead of invalidating the entire cache.
 */
export const QUERY_FAMILY_SETS = {
  taskWrite: ['tasks', 'task', 'logs', 'deliveryGate'],
  templateWrite: ['templates', 'logs'],
  brainstormWrite: ['brainstorms', 'logs'],
  brainstormDelete: ['brainstorms', 'brainstorm', 'logs', 'tasks', 'task'],
  settingsWrite: ['settings', 'appearance'],
  settingsOnly: ['settings'],
  rollbackWrite: ['tasks', 'task', 'logs', 'deliveryGate', 'templates', 'brainstorms']
} as const satisfies Record<string, readonly string[]>

export async function invalidateQueryFamilies(
  queryClient: QueryClient,
  families: readonly string[]
): Promise<void> {
  await Promise.all(
    [...new Set(families)].map((prefix) =>
      queryClient.invalidateQueries({ queryKey: [prefix] }, { cancelRefetch: false })
    )
  )
}

/**
 * Coalesce bursts (e.g. an MCP batch write or a whole outline import) into one
 * invalidation per query family. Returns an object kept for the lifetime of
 * the app shell.
 */
export function createDomainEventInvalidator(
  queryClient: QueryClient,
  windowMs = 120
): DomainEventInvalidator {
  let prefixes = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | null = null
  const flush = () => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (prefixes.size === 0) return
    const pending = prefixes
    prefixes = new Set()
    for (const prefix of pending) {
      // Never cancel a refetch that another caller is awaiting (e.g. a
      // mutation dialog awaiting invalidateQueries). Joining the in-flight
      // promise is cheaper and avoids a permanently pending promise.
      void queryClient.invalidateQueries({ queryKey: [prefix] }, { cancelRefetch: false })
    }
  }
  return {
    push(event) {
      for (const prefix of queryPrefixesForEvent(event)) prefixes.add(prefix)
      // A reconnect event after a backend restart should recover immediately.
      if (event.action === 'backend.ready') {
        for (const prefix of ['tasks', 'task', 'logs', 'settings', 'appearance', 'cognitive', 'deliveryGate', 'brainstorms', 'templates']) {
          prefixes.add(prefix)
        }
      }
      if (!timer) timer = setTimeout(flush, windowMs)
    },
    flush,
    dispose() {
      if (timer) clearTimeout(timer)
      timer = null
      prefixes.clear()
    }
  }
}
