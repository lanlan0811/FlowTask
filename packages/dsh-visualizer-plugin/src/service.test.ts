import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { VisualizerService } from './service'
import { VisualizerStore } from './store'
import type {
  SessionEventLike,
  SessionHeaderLike,
  SessionQueryLike,
  SessionStreamMessage
} from './protocol'

const header: SessionHeaderLike = {
  id: 'service-session',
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
    data: { role: 'user', content: [{ type: 'text', text: '开始' }] }
  }
]

const cleanup: (() => void | Promise<void>)[] = []

afterEach(async () => {
  for (const action of cleanup.splice(0).reverse()) await action()
})

function makeQuery(options: { failRead?: boolean } = {}): SessionQueryLike {
  return {
    async listSessions() {
      return [{ header, live: true, persisted: true }]
    },
    async readSession() {
      if (options.failRead) throw new Error('native unavailable')
      return { session: header, inheritedEventCount: 0, events }
    },
    async readTitleSnapshots(ids) {
      return ids.map((sessionId) => ({
        sessionId,
        status: 'fulfilled' as const,
        value: { title: { title: '服务测试会话' } }
      }))
    }
  }
}

async function makeService(options: {
  query?: SessionQueryLike
  store?: VisualizerStore | null
} = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-visualizer-service-'))
  cleanup.push(() => fs.rmSync(directory, { recursive: true, force: true }))
  const store = options.store === undefined
    ? await VisualizerStore.open(path.join(directory, 'visualizer.sqlite'))
    : options.store
  const service = new VisualizerService({
    sessionQuery: options.query ?? makeQuery(),
    store,
    pluginVersion: 'test'
  })
  cleanup.push(() => service.dispose())
  await service.start()
  return service
}

describe('VisualizerService', () => {
  it('列出原生 Session，并从原生日志生成快照', async () => {
    const service = await makeService()
    const catalog = await service.getCatalog()
    expect(catalog.sessions).toHaveLength(1)
    expect(catalog.sessions[0]?.title).toBe('服务测试会话')
    const snapshot = await service.getSnapshot(header.id)
    expect(snapshot.source).toBe('native')
    expect(snapshot.nodes.some((node) => node.kind === 'user')).toBe(true)
  })

  it('实时 Session 事件与实时流进入同一模型且保持幂等', async () => {
    const service = await makeService()
    await service.getSnapshot(header.id)
    await service.onSessionEvent(
      { id: header.id },
      {
        type: 'assistant/message',
        seq: 3,
        time: 1_003,
        data: {
          turn: 0,
          step: 0,
          message: { role: 'assistant', content: [{ type: 'text', text: '提交结果' }] },
          stream: []
        }
      }
    )
    const first = await service.getSnapshot(header.id)
    await service.onAssistantStream({
      agent: { session: { id: header.id } },
      frame: { type: 'start', attemptId: 'attempt-service', turn: 0, step: 0 }
    })
    await service.onAssistantStream({
      agent: { session: { id: header.id } },
      frame: {
        type: 'end',
        attemptId: 'attempt-service',
        outcome: { kind: 'committed', eventType: 'assistant/message', seq: 3 }
      }
    })
    const second = await service.getSnapshot(header.id)
    expect(second.nodes.filter((node) => node.kind === 'assistant')).toHaveLength(1)
    expect(second.nodes.filter((node) => node.provenance === 'runtime-only')).toHaveLength(0)
    expect(second.nodes.map((node) => node.id).sort()).toEqual(first.nodes.map((node) => node.id).sort())
  })

  it('原生读取失败时回退到缓存快照', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-visualizer-fallback-'))
    cleanup.push(() => fs.rmSync(directory, { recursive: true, force: true }))
    const dbPath = path.join(directory, 'visualizer.sqlite')
    const store = await VisualizerStore.open(dbPath)
    if (!store) throw new Error('missing store')
    const first = new VisualizerService({ sessionQuery: makeQuery(), store, pluginVersion: 'test' })
    await first.start()
    await first.getSnapshot(header.id)
    first.dispose()
    const fallbackStore = await VisualizerStore.open(dbPath)
    if (!fallbackStore) throw new Error('missing fallback store')
    const fallback = new VisualizerService({
      sessionQuery: makeQuery({ failRead: true }),
      store: fallbackStore,
      pluginVersion: 'test'
    })
    cleanup.push(() => fallback.dispose())
    await fallback.start()
    const snapshot = await fallback.getSnapshot(header.id)
    expect(snapshot.source).toBe('cache')
    expect(snapshot.stale).toBe(true)
    expect(snapshot.live).toBe(false)
    expect(snapshot.nodes.some((node) => node.kind === 'user')).toBe(true)
  })

  it('删除 Session 时清理目录与缓存', async () => {
    const service = await makeService()
    await service.getSnapshot(header.id)
    service.onSessionsDeleted({ sessionIds: [header.id] })
    const catalog = await service.getCatalog()
    expect(catalog.sessions).toHaveLength(0)
    expect(await service.getSnapshot(header.id).catch(() => null)).toBeNull()
  })

  it('只读 HTTP 接口返回目录与快照', async () => {
    const service = await makeService()
    const server = http.createServer((request, response) => {
      void service.handleRequest(request, response)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    cleanup.push(() => new Promise<void>((resolve) => server.close(() => resolve())))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('missing address')
    const base = `http://127.0.0.1:${address.port}/flowtask-visualizer/api`
    const catalogResponse = await fetch(`${base}/catalog`)
    expect(catalogResponse.status).toBe(200)
    const catalog = await catalogResponse.json() as { sessions: unknown[] }
    expect(catalog.sessions).toHaveLength(1)
    const snapshotResponse = await fetch(`${base}/sessions/${header.id}`)
    expect(snapshotResponse.status).toBe(200)
    const methodResponse = await fetch(`${base}/catalog`, { method: 'POST' })
    expect(methodResponse.status).toBe(405)
  })

  it('实时流按 revision 续传并发送增量', async () => {
    const service = await makeService()
    const initial = await service.getSnapshot(header.id)
    const server = http.createServer((request, response) => {
      void service.handleRequest(request, response)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    cleanup.push(() => new Promise<void>((resolve) => server.close(() => resolve())))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('missing address')
    const base = `http://127.0.0.1:${address.port}/flowtask-visualizer/api`
    const controller = new AbortController()
    const response = await fetch(
      `${base}/sessions/${header.id}/stream?afterRevision=${initial.revision}`,
      { signal: controller.signal }
    )
    expect(response.status).toBe(200)
    const reader = response.body?.getReader()
    if (!reader) throw new Error('missing stream')
    await service.onSessionEvent(
      { id: header.id },
      {
        type: 'user/message',
        seq: 3,
        time: 1_003,
        data: { role: 'user', content: [{ type: 'text', text: '续传事件' }] }
      }
    )
    const { value } = await reader.read()
    const text = new TextDecoder().decode(value)
    const message = JSON.parse(text.trim()) as SessionStreamMessage
    expect(message.type).toBe('delta')
    if (message.type === 'delta') {
      expect(message.delta.revision).toBeGreaterThan(initial.revision)
      expect(message.delta.upsertNodes.some((node) => node.text === '续传事件')).toBe(true)
    }
    controller.abort()
    await reader.cancel().catch(() => undefined)
  })
})
