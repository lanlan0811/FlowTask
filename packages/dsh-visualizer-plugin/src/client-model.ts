import type {
  ExecutionNode,
  SessionDelta,
  SessionSnapshot,
  SessionSummary
} from './protocol'

export interface ApplyDeltaResult {
  snapshot: SessionSnapshot
  gap: boolean
  ignored: boolean
}

export function applyDelta(
  current: SessionSnapshot | null,
  delta: SessionDelta
): ApplyDeltaResult {
  if (!current || current.session.id !== delta.sessionId) {
    return { snapshot: current ?? ({} as SessionSnapshot), gap: true, ignored: true }
  }
  if (delta.revision <= current.revision) {
    return { snapshot: current, gap: false, ignored: true }
  }
  const gap = delta.revision > current.revision + 1
  const nodes = new Map(current.nodes.map((node) => [node.id, node]))
  for (const node of delta.upsertNodes) nodes.set(node.id, node)
  for (const id of delta.removeNodeIds) nodes.delete(id)
  return {
    snapshot: {
      ...current,
      session: delta.session,
      nodes: [...nodes.values()],
      edges: delta.edges ?? current.edges,
      runtimeOnly: delta.runtimeOnly ?? current.runtimeOnly,
      revision: delta.revision,
      asOfSeq: delta.asOfSeq,
      source: delta.source,
      stale: delta.stale,
      live: delta.live
    },
    gap,
    ignored: false
  }
}

export function replayCursorSeqs(snapshot: SessionSnapshot): number[] {
  return [...new Set(
    snapshot.nodes
      .filter((node) => node.replayable && node.anchorSeq !== undefined && node.anchorSeq >= 0)
      .map((node) => node.anchorSeq as number)
  )].sort((left, right) => left - right)
}

export function visibleNodes(
  snapshot: SessionSnapshot,
  cursorSeq: number | null
): ExecutionNode[] {
  return snapshot.nodes.filter((node) => {
    if (node.provenance === 'runtime-only' || !node.replayable) {
      return cursorSeq === null && snapshot.live && snapshot.source === 'native'
    }
    if (cursorSeq === null) return true
    if (node.anchorSeq === undefined) return true
    return node.anchorSeq <= cursorSeq
  })
}

export function filterNodes(
  nodes: readonly ExecutionNode[],
  query: string,
  kind: string
): ExecutionNode[] {
  const needle = query.trim().toLowerCase()
  return nodes.filter((node) => {
    if (kind !== 'all' && node.kind !== kind) return false
    if (!needle) return true
    return [
      node.label,
      node.text,
      node.reasoning,
      node.toolName,
      node.callId,
      node.error
    ].some((value) => value?.toLowerCase().includes(needle))
  })
}

export function childMap(nodes: readonly ExecutionNode[]): Map<string, ExecutionNode[]> {
  const map = new Map<string, ExecutionNode[]>()
  for (const node of nodes) {
    if (!node.parentId) continue
    const list = map.get(node.parentId) ?? []
    list.push(node)
    map.set(node.parentId, list)
  }
  for (const list of map.values()) {
    list.sort((left, right) =>
      (left.anchorSeq ?? Number.MAX_SAFE_INTEGER) - (right.anchorSeq ?? Number.MAX_SAFE_INTEGER) ||
      (left.startedAt ?? 0) - (right.startedAt ?? 0) ||
      left.id.localeCompare(right.id)
    )
  }
  return map
}

export function turnsOf(nodes: readonly ExecutionNode[]): number[] {
  return [...new Set(
    nodes
      .map((node) => node.turn)
      .filter((turn): turn is number => turn !== undefined)
  )].sort((left, right) => left - right)
}

export function latestTurn(nodes: readonly ExecutionNode[]): number | null {
  const turns = turnsOf(nodes)
  return turns.length > 0 ? turns[turns.length - 1]! : null
}

export interface SessionCatalogCounts {
  all: number
  live: number
  history: number
}

export function catalogCounts(sessions: readonly SessionSummary[]): SessionCatalogCounts {
  const live = sessions.filter((session) => session.live).length
  return {
    all: sessions.length,
    live,
    history: sessions.length - live
  }
}
