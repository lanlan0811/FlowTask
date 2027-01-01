import { describe, expect, it } from 'vitest'
import { applyDelta, catalogCounts, replayCursorSeqs, visibleNodes } from './client-model'
import type { SessionSnapshot } from './protocol'

const snapshot: SessionSnapshot = {
  session: {
    id: 's',
    createdAt: 1,
    live: true,
    lastSeq: 2,
    turnCount: 1,
    stepCount: 1,
    status: 'running',
    updatedAt: 2
  },
  nodes: [
    {
      id: 'session',
      sessionId: 's',
      parentId: null,
      kind: 'session',
      label: 'Session',
      status: 'info',
      provenance: 'session',
      replayable: true
    },
    {
      id: 'user',
      sessionId: 's',
      parentId: 'session',
      kind: 'user',
      label: '用户消息',
      status: 'completed',
      provenance: 'session',
      replayable: true,
      anchorSeq: 0
    },
    {
      id: 'live',
      sessionId: 's',
      parentId: 'session',
      kind: 'attempt',
      label: '实时',
      status: 'running',
      provenance: 'runtime-only',
      replayable: false,
      anchorSeq: 1
    }
  ],
  edges: [],
  revision: 3,
  asOfSeq: 2,
  source: 'native',
  stale: false,
  live: true,
  inheritedEventCount: 0,
  runtimeOnly: []
}

describe('client-model 增量应用', () => {
  it('忽略重复 revision，不重复追加节点', () => {
    const result = applyDelta(snapshot, {
      sessionId: 's',
      revision: 3,
      asOfSeq: 2,
      upsertNodes: [snapshot.nodes[1]!],
      removeNodeIds: [],
      session: snapshot.session,
      source: 'native',
      stale: false,
      live: true
    })
    expect(result.ignored).toBe(true)
    expect(result.snapshot.nodes).toHaveLength(3)
  })

  it('检测 revision 缺口，并支持删除临时节点', () => {
    const result = applyDelta(snapshot, {
      sessionId: 's',
      revision: 5,
      asOfSeq: 3,
      upsertNodes: [{
        id: 'assistant',
        sessionId: 's',
        parentId: 'session',
        kind: 'assistant',
        label: 'Assistant',
        status: 'completed',
        provenance: 'session',
        replayable: true,
        anchorSeq: 3
      }],
      removeNodeIds: ['live'],
      session: { ...snapshot.session, live: false },
      source: 'native',
      stale: false,
      live: false
    })
    expect(result.gap).toBe(true)
    expect(result.snapshot.nodes.map((node) => node.id)).toEqual(['session', 'user', 'assistant'])
    expect(result.snapshot.live).toBe(false)
  })

  it('历史游标不显示未落盘观察，实时尾部显示', () => {
    expect(visibleNodes(snapshot, null).some((node) => node.id === 'live')).toBe(true)
    expect(visibleNodes(snapshot, 0).some((node) => node.id === 'live')).toBe(false)
    expect(replayCursorSeqs(snapshot)).toEqual([0])
  })
})

describe('client-model 会话目录摘要', () => {
  it('统计全部、实时与历史会话数量', () => {
    expect(catalogCounts([
      { ...snapshot.session, id: 'live-1', live: true },
      { ...snapshot.session, id: 'live-2', live: true },
      { ...snapshot.session, id: 'history-1', live: false }
    ])).toEqual({ all: 3, live: 2, history: 1 })
  })

  it('空目录返回全零', () => {
    expect(catalogCounts([])).toEqual({ all: 0, live: 0, history: 0 })
  })
})
