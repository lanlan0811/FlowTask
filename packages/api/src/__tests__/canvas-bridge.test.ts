import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createCore, type FlowTaskCore } from '@flowtask/core'
import { CanvasBridgeServer, createApiApp } from '../index'

interface BridgeTest {
  core: FlowTaskCore
  server: CanvasBridgeServer
  dir: string
  base: string
  advance: (ms: number) => void
  cleanup: () => Promise<void>
}

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.()
})

async function setup(): Promise<BridgeTest> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-canvas-bridge-'))
  let current = Date.now()
  const core = createCore({ dataDir: dir, now: () => new Date(current) })
  const server = new CanvasBridgeServer({
    core,
    appVersion: '2.5.3-test',
    discoveryPath: path.join(dir, 'canvas-bridge.json'),
    now: () => current
  })
  await server.start()
  const cleanup = async (): Promise<void> => {
    await server.stop()
    core.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
  cleanups.push(cleanup)
  return {
    core,
    server,
    dir,
    base: server.endpoint!,
    advance: (ms) => {
      current += ms
    },
    cleanup
  }
}

async function jsonRequest(
  base: string,
  pathname: string,
  options: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`${base}${pathname}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      ...options.headers
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  })
  const text = await response.text()
  return { status: response.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} }
}

async function pair(base: string, server: CanvasBridgeServer, label = 'DSH 0.3.0-rc.4'): Promise<string> {
  const { code } = server.createPairingCode()
  const response = await jsonRequest(base, '/v1/pair', {
    method: 'POST',
    body: { code, label }
  })
  expect(response.status).toBe(200)
  const data = response.body.data as { credential: string; clientId: string }
  return data.credential
}

async function nextSseData(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  timeoutMs = 5000
): Promise<Record<string, unknown>> {
  const decoder = new TextDecoder()
  let buffer = ''
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const result = await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('等待画布桥事件超时')), Math.max(1, deadline - Date.now()))
      )
    ])
    if (result.done) throw new Error('事件流已关闭')
    buffer += decoder.decode(result.value, { stream: true })
    for (const block of buffer.split('\n\n')) {
      const data = block
        .split('\n')
        .find((line) => line.startsWith('data: '))
        ?.slice('data: '.length)
      if (data) return JSON.parse(data) as Record<string, unknown>
    }
    if (!buffer.endsWith('\n\n')) continue
  }
  throw new Error('等待画布桥事件超时')
}

describe('FlowTask 独立画布桥', () => {
  it('发现文件只含公开信息；配对凭据哈希保存，且与普通 API 令牌互不通用', async () => {
    const test = await setup()
    const discovery = JSON.parse(
      fs.readFileSync(path.join(test.dir, 'canvas-bridge.json'), 'utf8')
    ) as Record<string, unknown>
    expect(discovery).toMatchObject({
      service: 'flowtask-canvas-bridge',
      protocolVersion: 1,
      port: Number(new URL(test.base).port)
    })
    expect(JSON.stringify(discovery)).not.toContain('credential')
    expect(JSON.stringify(discovery)).not.toContain('token')

    const hello = await jsonRequest(test.base, '/v1/hello')
    expect(hello.status).toBe(200)
    expect(hello.body.data).toMatchObject({ service: 'flowtask-canvas-bridge', protocolVersion: 1 })

    const apiToken = test.core.configStore.get().apiToken
    const wrong = await jsonRequest(test.base, '/v1/query', {
      method: 'POST',
      token: apiToken,
      body: { type: 'brainstorm.list', input: {} }
    })
    expect(wrong.status).toBe(401)

    const { code } = test.server.createPairingCode()
    const invalid = await jsonRequest(test.base, '/v1/pair', {
      method: 'POST',
      body: { code: `${code}-wrong`, label: 'DSH' }
    })
    expect(invalid.status).toBe(401)
    const paired = await jsonRequest(test.base, '/v1/pair', {
      method: 'POST',
      body: { code, label: 'DSH 0.3.0-rc.4' }
    })
    expect(paired.status).toBe(200)
    const data = paired.body.data as { credential: string; clientId: string; label: string }
    expect(data.credential.length).toBeGreaterThan(40)
    expect(data.label).toBe('DSH 0.3.0-rc.4')
    const reused = await jsonRequest(test.base, '/v1/pair', {
      method: 'POST',
      body: { code, label: 'DSH 重复' }
    })
    expect(reused.status).toBe(401)

    const stored = test.core.sqlite
      .prepare('SELECT token_hash FROM dsh_bridge_clients WHERE id = ?')
      .get(data.clientId) as { token_hash: string }
    expect(stored.token_hash).toHaveLength(64)
    expect(stored.token_hash).not.toBe(data.credential)
    expect(JSON.stringify(test.server.listClients())).not.toContain(data.credential)

    const app = createApiApp({ core: test.core, configStore: test.core.configStore, version: '2.5.3-test' })
    try {
      const cross = await app.inject({
        method: 'GET',
        url: '/api/tasks/next',
        headers: { authorization: `Bearer ${data.credential}` }
      })
      expect(cross.statusCode).toBe(401)
    } finally {
      await app.close()
    }

    const origin = await jsonRequest(test.base, '/v1/hello', {
      headers: { origin: 'https://evil.example' }
    })
    expect(origin.status).toBe(403)

    await test.server.stop()
    expect(fs.existsSync(path.join(test.dir, 'canvas-bridge.json'))).toBe(false)
  })

  it('查询/命令走 Core 的 UI 写入边界，过期或缺失修订零覆盖并带客户端审计操作者', async () => {
    const test = await setup()
    const token = await pair(test.base, test.server)
    const create = await jsonRequest(test.base, '/v1/command', {
      method: 'POST',
      token,
      body: { type: 'brainstorm.create', input: { title: '桥接风暴', seedIdea: '桥接种子' } }
    })
    expect(create.status).toBe(200)
    expect(create.body.revision).toBe(0)
    const detail = create.body.data as {
      brainstorm: { id: string }
      nodes: Array<{ id: string }>
    }
    const brainstormId = detail.brainstorm.id
    const seedId = detail.nodes[0]!.id

    const listed = await jsonRequest(test.base, '/v1/query', {
      method: 'POST',
      token,
      body: { type: 'brainstorm.list', input: {} }
    })
    expect(listed.status).toBe(200)
    expect(JSON.stringify(listed.body.data)).toContain('桥接风暴')

    const created = await jsonRequest(test.base, '/v1/command', {
      method: 'POST',
      token,
      body: {
        type: 'brainstorm.createNode',
        input: {
          brainstormId,
          parentId: seedId,
          type: 'idea',
          content: '来自 DSH 的节点',
          expectedRevision: 0
        }
      }
    })
    expect(created.status).toBe(200)
    expect(created.body.revision).toBe(1)
    const nodeId = (created.body.data as { id: string }).id

    const missing = await jsonRequest(test.base, '/v1/command', {
      method: 'POST',
      token,
      body: { type: 'brainstorm.updateNode', input: { brainstormId, nodeId, content: '缺失令牌覆盖' } }
    })
    expect(missing.status).toBe(409)
    expect((missing.body.error as { details: { code: string } }).details.code).toBe(
      'BRAINSTORM_REVISION_CONFLICT'
    )

    const stale = await jsonRequest(test.base, '/v1/command', {
      method: 'POST',
      token,
      body: {
        type: 'brainstorm.updateNode',
        input: { brainstormId, nodeId, content: '旧界面覆盖', expectedRevision: 0 }
      }
    })
    expect(stale.status).toBe(409)
    const overview = await jsonRequest(test.base, '/v1/query', {
      method: 'POST',
      token,
      body: { type: 'brainstorm.overview', input: { brainstormId } }
    })
    expect(JSON.stringify(overview.body.data)).toContain('来自 DSH 的节点')
    expect(JSON.stringify(overview.body.data)).not.toContain('旧界面覆盖')
    expect((overview.body.data as { brainstorm: { revision: number } }).brainstorm.revision).toBe(1)

    const updated = await jsonRequest(test.base, '/v1/command', {
      method: 'POST',
      token,
      body: {
        type: 'brainstorm.updateNode',
        input: { brainstormId, nodeId, content: '合法更新', expectedRevision: 1 }
      }
    })
    expect(updated.status).toBe(200)
    expect(updated.body.revision).toBe(2)

    const audit = test.core.sqlite
      .prepare("SELECT source, actor FROM audit_logs WHERE entity_id = ? AND action = 'brainstorm.node.update'")
      .get(brainstormId) as { source: string; actor: string }
    expect(audit).toEqual({ source: 'ui', actor: 'dsh:DSH 0.3.0-rc.4' })

    const taskOptions = await jsonRequest(test.base, '/v1/query', {
      method: 'POST',
      token,
      body: { type: 'canvas.taskOptions' }
    })
    expect(taskOptions.status).toBe(200)
    expect(Array.isArray(taskOptions.body.data)).toBe(true)
  })

  it('失效事件在提交后广播，撤销立即拒绝旧凭据并关闭其事件流', async () => {
    const test = await setup()
    const { code } = test.server.createPairingCode()
    const paired = await jsonRequest(test.base, '/v1/pair', {
      method: 'POST',
      body: { code, label: '事件测试' }
    })
    const data = paired.body.data as { credential: string; clientId: string }
    const created = await jsonRequest(test.base, '/v1/command', {
      method: 'POST',
      token: data.credential,
      body: { type: 'brainstorm.create', input: { title: '事件风暴', seedIdea: '事件种子' } }
    })
    const brainstormId = (created.body.data as { brainstorm: { id: string } }).brainstorm.id

    const controller = new AbortController()
    const stream = await fetch(`${test.base}/v1/events`, {
      headers: { authorization: `Bearer ${data.credential}` },
      signal: controller.signal
    })
    expect(stream.status).toBe(200)
    expect(stream.body).not.toBeNull()
    const reader = stream.body!.getReader()
    const eventPromise = nextSseData(reader)
    const mutation = await jsonRequest(test.base, '/v1/command', {
      method: 'POST',
      token: data.credential,
      body: { type: 'brainstorm.update', input: { brainstormId, title: '事件改名', expectedRevision: 0 } }
    })
    expect(mutation.status).toBe(200)
    const event = await eventPromise
    expect(event).toMatchObject({ type: 'invalidate', brainstormId, revision: 1 })
    controller.abort()

    const before = test.server.listClients().find((client) => client.id === data.clientId)
    expect(before?.revokedAt).toBeNull()
    expect(test.server.revokeClient(data.clientId)).toBe(true)
    const after = test.server.listClients().find((client) => client.id === data.clientId)
    expect(after?.revokedAt).toBeTruthy()
    const denied = await jsonRequest(test.base, '/v1/query', {
      method: 'POST',
      token: data.credential,
      body: { type: 'brainstorm.overview', input: { brainstormId } }
    })
    expect(denied.status).toBe(401)
  })

  it('配对码过期或尝试耗尽后拒绝，重新生成才能配对', async () => {
    const test = await setup()
    const expired = test.server.createPairingCode()
    test.advance(10 * 60 * 1000 + 1)
    const expiredAttempt = await jsonRequest(test.base, '/v1/pair', {
      method: 'POST',
      body: { code: expired.code, label: '过期客户端' }
    })
    expect(expiredAttempt.status).toBe(401)

    const exhausted = test.server.createPairingCode()
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const wrong = await jsonRequest(test.base, '/v1/pair', {
        method: 'POST',
        body: { code: `wrong-${attempt}`, label: '暴力尝试' }
      })
      expect(wrong.status).toBe(401)
    }
    const afterExhausted = await jsonRequest(test.base, '/v1/pair', {
      method: 'POST',
      body: { code: exhausted.code, label: '迟到的正确码' }
    })
    expect(afterExhausted.status).toBe(401)

    const fresh = test.server.createPairingCode()
    const success = await jsonRequest(test.base, '/v1/pair', {
      method: 'POST',
      body: { code: fresh.code, label: '重新配对' }
    })
    expect(success.status).toBe(200)
  })

  it('已删除头脑风暴的 similarGroups 画布桥查询返回 NOT_FOUND', async () => {
    const test = await setup()
    const token = await pair(test.base, test.server)
    const created = test.core.brainstorms.create(
      { title: '桥接待删风暴', seedIdea: '桥接种子' },
      { source: 'ui', actor: 'bridge-test' }
    )
    const brainstormId = created.brainstorm.id
    const before = await jsonRequest(test.base, '/v1/query', {
      method: 'POST',
      token,
      body: { type: 'brainstorm.similarGroups', input: { brainstormId } }
    })
    expect(before.status).toBe(200)
    expect(before.body.data).toEqual([])

    test.core.brainstorms.deleteStorm(
      { brainstormId, expectedRevision: created.brainstorm.revision },
      { source: 'ui', actor: 'bridge-test' }
    )
    const after = await jsonRequest(test.base, '/v1/query', {
      method: 'POST',
      token,
      body: { type: 'brainstorm.similarGroups', input: { brainstormId } }
    })
    expect(after.status).toBe(404)
    expect((after.body.error as { code: string }).code).toBe('NOT_FOUND')
  })
})
