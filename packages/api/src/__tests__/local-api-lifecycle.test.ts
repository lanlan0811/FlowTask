import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createCore } from '@flowtask/core'
import { LocalApiServer } from '../index'

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => resolve(port))
    })
  })
}

function canListen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.once('error', () => resolve(false))
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)))
  })
}

describe('本地 API 生命周期与精确端口', () => {
  it('不再提供无限 MCP SSE，关闭时有界释放活动连接和端口', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-api-lifecycle-'))
    const core = createCore({ dataDir: dir })
    const server = new LocalApiServer(core, core.configStore, { version: 'test' })
    let socket: net.Socket | null = null
    try {
      const port = await server.start()
      const token = core.configStore.get().apiToken
      const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
        headers: { authorization: `Bearer ${token}` }
      })
      expect(response.status).toBe(405)
      expect(response.headers.get('allow')).toBe('POST, DELETE')
      await response.body?.cancel()

      // An incomplete request keeps a connection active. Fastify's graceful
      // close alone waits for it forever; LocalApiServer must force a bound.
      socket = net.createConnection({ host: '127.0.0.1', port })
      socket.write('POST /mcp HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 999\r\n\r\n{')
      await new Promise<void>((resolve) => socket!.once('connect', () => resolve()))
      const started = Date.now()
      await server.stop()
      expect(Date.now() - started).toBeLessThan(3_000)
      expect(server.isRunning).toBe(false)
      expect(fs.existsSync(path.join(dir, 'server.json'))).toBe(false)
      expect(await canListen(port)).toBe(true)
    } finally {
      socket?.destroy()
      await server.stop().catch(() => undefined)
      core.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('候选端口冲突不改旧监听，成功提交后才释放旧端口', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-api-port-'))
    const core = createCore({ dataDir: dir })
    core.configStore.setPort(await freePort())
    const oldServer = new LocalApiServer(core, core.configStore, { version: 'test' })
    let candidate: LocalApiServer | null = null
    try {
      const oldPort = await oldServer.start()
      const token = core.configStore.get().apiToken
      const occupied = new LocalApiServer(core, core.configStore, { version: 'test' })
      await expect(
        occupied.start(undefined, { port: oldPort, exact: true, publishRuntime: false })
      ).rejects.toMatchObject({ code: 'STATE_CONFLICT', details: { reason: 'PORT_IN_USE' } })
      expect(
        (await fetch(`http://127.0.0.1:${oldPort}/health`, { headers: { connection: 'close' } })).status
      ).toBe(200)

      const nextPort = await freePort()
      candidate = new LocalApiServer(core, core.configStore, { version: 'test' })
      await candidate.start(undefined, { port: nextPort, exact: true, publishRuntime: false })
      core.settings.setPort(nextPort, { source: 'ui', actor: 'user' })
      await oldServer.stop()
      candidate.publishRuntime()

      expect(candidate.port).toBe(nextPort)
      expect(
        (await fetch(`http://127.0.0.1:${nextPort}/health`, { headers: { connection: 'close' } })).status
      ).toBe(200)
      expect(await canListen(oldPort)).toBe(true)
      const runtime = JSON.parse(fs.readFileSync(path.join(dir, 'server.json'), 'utf8')) as {
        port: number
      }
      expect(runtime.port).toBe(nextPort)
      expect(token.length).toBeGreaterThan(20)
    } finally {
      await candidate?.stop().catch(() => undefined)
      await oldServer.stop().catch(() => undefined)
      core.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
