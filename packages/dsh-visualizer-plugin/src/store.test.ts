import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionModel } from './model'
import { VisualizerStore } from './store'
import type { SessionEventLike, SessionHeaderLike } from './protocol'

const header: SessionHeaderLike = {
  id: 'store-session',
  createdAt: 1_000,
  cwd: 'D:/workspace',
  version: 1,
  isSeeded: false
}

const events: SessionEventLike[] = [
  { type: 'turn/start', seq: 0, time: 1_000, data: { turn: 0 } },
  { type: 'step/start', seq: 1, time: 1_001, data: { turn: 0, step: 0 } },
  {
    type: 'user/message',
    seq: 2,
    time: 1_002,
    data: { role: 'user', content: [{ type: 'text', text: '测试缓存' }] }
  },
  {
    type: 'tool/call',
    seq: 3,
    time: 1_003,
    data: { turn: 0, step: 0, callId: 'call-store', name: 'read', arguments: '{}' }
  },
  {
    type: 'tool/result',
    seq: 4,
    time: 1_004,
    data: {
      turn: 0,
      step: 0,
      message: { role: 'tool', toolCallId: 'call-store', content: [{ type: 'text', text: 'ok' }] }
    }
  }
]

let directory: string | null = null
let store: VisualizerStore | null = null

afterEach(() => {
  store?.close()
  store = null
  if (directory) fs.rmSync(directory, { recursive: true, force: true })
  directory = null
})

async function openStore(now?: () => number) {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-visualizer-store-'))
  store = await VisualizerStore.open(path.join(directory, 'visualizer.sqlite'), { now })
  expect(store).not.toBeNull()
  return store!
}

describe('VisualizerStore', () => {
  it('完整快照可保存并恢复为离线缓存', async () => {
    const current = await openStore()
    const model = new SessionModel(header.id)
    const snapshot = model.load(header, 0, events, false)
    current.saveSnapshot(snapshot)
    const restored = current.loadSnapshot(header.id)
    expect(restored).not.toBeNull()
    expect(restored?.source).toBe('cache')
    expect(restored?.stale).toBe(true)
    expect(restored?.nodes.map((node) => node.id).sort()).toEqual(
      snapshot.nodes.map((node) => node.id).sort()
    )
    expect(restored?.edges.map((edge) => edge.id).sort()).toEqual(
      snapshot.edges.map((edge) => edge.id).sort()
    )
  })

  it('增量保存幂等，并删除临时节点', async () => {
    const current = await openStore()
    const model = new SessionModel(header.id)
    model.load(header, 0, events, true)
    const initial = model.snapshot()
    current.saveSnapshot(initial)
    const pending = model.applyAssistantStream(
      { type: 'start', attemptId: 'store-attempt', turn: 0, step: 0 },
      5_000
    )
    expect(pending).not.toBeNull()
    current.saveDelta(pending!)
    expect(current.loadSnapshot(header.id)?.nodes.some((node) => node.id.includes('store-attempt'))).toBe(true)
    const end = model.applyAssistantStream(
      {
        type: 'end',
        attemptId: 'store-attempt',
        outcome: { kind: 'committed', eventType: 'assistant/message', seq: 2 }
      },
      5_100
    )
    expect(end).not.toBeNull()
    current.saveDelta(end!)
    expect(current.loadSnapshot(header.id)?.nodes.some((node) => node.id.includes('store-attempt'))).toBe(false)
  })

  it('删除 Session 会清除全部派生数据', async () => {
    const current = await openStore()
    const model = new SessionModel(header.id)
    current.saveSnapshot(model.load(header, 0, events, false))
    expect(current.listCachedSessions()).toHaveLength(1)
    current.deleteSession(header.id)
    expect(current.listCachedSessions()).toHaveLength(0)
    expect(current.loadSnapshot(header.id)).toBeNull()
  })

  it('运行时观察按 TTL 过期', async () => {
    let now = 10_000
    const current = await openStore(() => now)
    const model = new SessionModel(header.id)
    model.load(header, 0, events, true)
    model.applyAssistantStream(
      { type: 'start', attemptId: 'expire-attempt', turn: 0, step: 0 },
      now
    )
    model.applyAssistantStream(
      { type: 'end', attemptId: 'expire-attempt', outcome: { kind: 'abandoned' } },
      now
    )
    current.saveSnapshot(model.snapshot())
    expect(current.loadSnapshot(header.id)?.runtimeOnly.length).toBeGreaterThan(0)
    now += 25 * 60 * 60 * 1000
    expect(current.loadSnapshot(header.id)?.runtimeOnly).toHaveLength(0)
  })
})
