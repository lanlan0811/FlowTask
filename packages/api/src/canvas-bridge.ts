import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { z } from 'zod'
import {
  CANVAS_BRIDGE_PROTOCOL_VERSION,
  CanvasBridgeCommandSchema,
  CanvasBridgeEventSchema,
  CanvasBridgeHelloSchema,
  CanvasBridgePairRequestSchema,
  CanvasBridgePairResponseSchema,
  CanvasBridgeQuerySchema,
  type CanvasBridgeClient,
  type CanvasBridgeEvent,
  type CanvasBridgeTaskOption,
  type TaskTreeNode
} from '@flowtask/contracts'
import { FlowTaskError, type FlowTaskCore } from '@flowtask/core'
import { statusForCode } from './errors'

const BODY_LIMIT = 1024 * 1024
const PAIR_TTL_MS = 10 * 60 * 1000
const MAX_PAIR_ATTEMPTS = 5
const FAILURE_WINDOW_MS = 60 * 1000
const FAILURE_LIMIT = 30

interface PairingCode {
  hash: Buffer
  expiresAt: number
  attempts: number
}

interface StreamConnection {
  clientId: string
  response: ServerResponse
  heartbeat: NodeJS.Timeout
}

export interface CanvasBridgeOptions {
  core: FlowTaskCore
  appVersion: string
  discoveryPath: string
  now?: () => number
  pairTtlMs?: number
}

class BridgeHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown
  ) {
    super(message)
  }
}

function securityHeaders(response: ServerResponse): void {
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('X-Content-Type-Options', 'nosniff')
  response.setHeader('Referrer-Policy', 'no-referrer')
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  securityHeaders(response)
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.end(JSON.stringify(body))
}

function sendError(response: ServerResponse, error: unknown): void {
  if (error instanceof BridgeHttpError) {
    sendJson(response, error.status, {
      ok: false,
      error: { code: error.code, message: error.message, details: error.details }
    })
    return
  }
  if (error instanceof FlowTaskError) {
    sendJson(response, statusForCode(error.code), {
      ok: false,
      error: { code: error.code, message: error.message, details: error.details }
    })
    return
  }
  if (error instanceof z.ZodError) {
    sendJson(response, 400, {
      ok: false,
      error: {
        code: 'VALIDATION_FAILED',
        message: '参数校验失败',
        details: error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }))
      }
    })
    return
  }
  console.error('[flowtask-canvas-bridge] 未处理错误:', error instanceof Error ? error.message : 'unknown')
  sendJson(response, 500, {
    ok: false,
    error: { code: 'INTERNAL_ERROR', message: '画布桥内部错误', details: undefined }
  })
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const contentType = String(request.headers['content-type'] ?? '').toLowerCase()
  if (!contentType.startsWith('application/json')) {
    throw new BridgeHttpError(415, 'VALIDATION_FAILED', '请求必须使用 application/json')
  }
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buffer.length
    if (total > BODY_LIMIT) {
      throw new BridgeHttpError(413, 'BODY_TOO_LARGE', '请求体过大')
    }
    chunks.push(buffer)
  }
  if (total === 0) throw new BridgeHttpError(400, 'VALIDATION_FAILED', '缺少请求体')
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
  } catch {
    throw new BridgeHttpError(400, 'VALIDATION_FAILED', '请求体不是合法 JSON')
  }
}

function bearerToken(request: IncomingMessage): string | null {
  const raw = request.headers.authorization
  if (!raw) return null
  const match = /^Bearer\s+(.+)$/i.exec(Array.isArray(raw) ? raw[0] ?? '' : raw)
  return match?.[1]?.trim() || null
}

function flattenTaskOptions(nodes: TaskTreeNode[]): CanvasBridgeTaskOption[] {
  const result: CanvasBridgeTaskOption[] = []
  for (const node of nodes) {
    result.push({ id: node.id, parentId: node.parentId, title: node.title })
    result.push(...flattenTaskOptions(node.children))
  }
  return result
}

/**
 * 仅绑定 127.0.0.1 的独立画布桥。它不走 FlowTask 的 /api 或 /mcp 鉴权，
 * 而是要求通过一次性配对码换得的独立客户端凭据。
 */
export class CanvasBridgeServer {
  private server: Server | null = null
  private port: number | null = null
  private readonly instanceId = randomUUID()
  private pairing: PairingCode | null = null
  private readonly streams = new Set<StreamConnection>()
  private readonly lastTouch = new Map<string, number>()
  private failedPairTimes: number[] = []
  private readonly now: () => number
  private readonly pairTtlMs: number
  private unsubscribe: (() => void) | null = null
  private heartbeatTimer: NodeJS.Timeout | null = null
  private startedAt: string | null = null
  private changeRevision = 0

  constructor(private readonly options: CanvasBridgeOptions) {
    this.now = options.now ?? Date.now
    this.pairTtlMs = options.pairTtlMs ?? PAIR_TTL_MS
  }

  get endpoint(): string | null {
    return this.port === null ? null : `http://127.0.0.1:${this.port}`
  }

  async start(signal?: AbortSignal): Promise<number> {
    if (this.server && this.port !== null) return this.port
    signal?.throwIfAborted()
    this.startedAt = new Date(this.now()).toISOString()
    const server = createServer((request, response) => {
      void this.handleRequest(request, response).catch((error: unknown) => sendError(response, error))
    })
    const closeServer = (): Promise<void> =>
      new Promise<void>((resolve) => server.close(() => resolve()))
    const listenResult = new Promise<
      { kind: 'listened' } | { kind: 'error'; error: unknown }
    >((resolve) => {
      server.once('error', (error) => resolve({ kind: 'error', error }))
      server.listen(0, '127.0.0.1', () => resolve({ kind: 'listened' }))
    })
    let outcome: { kind: 'listened' } | { kind: 'error'; error: unknown } | { kind: 'aborted' }
    if (signal) {
      let onAbort: (() => void) | null = null
      const aborted = new Promise<{ kind: 'aborted' }>((resolve) => {
        onAbort = () => resolve({ kind: 'aborted' })
        if (signal.aborted) onAbort()
        else signal.addEventListener('abort', onAbort, { once: true })
      })
      outcome = await Promise.race([listenResult, aborted])
      if (onAbort) signal.removeEventListener('abort', onAbort)
    } else {
      outcome = await listenResult
    }
    if (outcome.kind === 'aborted') {
      // Wait for the pending listen attempt, then close any server it created.
      // The parent still has a hard watchdog for a process that cannot settle.
      const settled = await listenResult
      if (settled.kind === 'listened') await closeServer()
      throw signal?.reason instanceof Error ? signal.reason : new Error('画布桥启动已取消')
    }
    if (outcome.kind === 'error') throw outcome.error
    if (signal?.aborted) {
      await closeServer()
      throw signal.reason instanceof Error ? signal.reason : new Error('画布桥启动已取消')
    }
    const address = server.address() as AddressInfo | null
    if (!address) {
      await closeServer()
      throw new Error('画布桥无法取得监听端口')
    }
    this.server = server
    this.port = address.port
    this.writeDiscovery()
    this.unsubscribe = this.options.core.onDomainEvent((event) => this.onDomainEvent(event))
    this.heartbeatTimer = setInterval(() => this.heartbeat(), 15_000)
    this.heartbeatTimer.unref?.()
    return this.port
  }

  async stop(): Promise<void> {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    this.heartbeatTimer = null
    this.unsubscribe?.()
    this.unsubscribe = null
    for (const connection of this.streams) {
      clearInterval(connection.heartbeat)
      try {
        connection.response.end()
      } catch {
        // 关闭过程中忽略已断开的流
      }
    }
    this.streams.clear()
    this.pairing = null
    const server = this.server
    this.server = null
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
    if (this.port !== null) this.removeOwnDiscovery()
    this.port = null
  }

  createPairingCode(): { code: string; expiresAt: string } {
    const code = randomBytes(18).toString('base64url')
    this.pairing = {
      hash: createHash('sha256').update(code).digest(),
      expiresAt: this.now() + this.pairTtlMs,
      attempts: 0
    }
    return { code, expiresAt: new Date(this.now() + this.pairTtlMs).toISOString() }
  }

  listClients(): CanvasBridgeClient[] {
    return this.options.core.dshBridge.listClients()
  }

  revokeClient(clientId: string): boolean {
    const revoked = this.options.core.dshBridge.revokeClient(clientId)
    if (revoked) {
      for (const connection of [...this.streams]) {
        if (connection.clientId !== clientId) continue
        clearInterval(connection.heartbeat)
        this.streams.delete(connection)
        try {
          connection.response.end()
        } catch {
          // 客户端已断开
        }
      }
    }
    return revoked
  }

  private allowedHost(): string {
    return `127.0.0.1:${this.port}`
  }

  private assertTransport(request: IncomingMessage): void {
    if (request.headers.origin !== undefined) {
      throw new BridgeHttpError(403, 'FORBIDDEN', '画布桥不接受浏览器跨站来源')
    }
    if (request.headers.host !== this.allowedHost()) {
      throw new BridgeHttpError(403, 'FORBIDDEN', '画布桥只接受本机回环 Host')
    }
  }

  private authenticate(request: IncomingMessage): CanvasBridgeClient {
    const token = bearerToken(request)
    const client = token ? this.options.core.dshBridge.authenticate(token) : null
    if (!client) throw new BridgeHttpError(401, 'UNAUTHORIZED', '缺少或无效的画布桥凭据')
    const previous = this.lastTouch.get(client.id) ?? 0
    if (this.now() - previous > 60_000) {
      this.options.core.dshBridge.touchClient(client.id)
      this.lastTouch.set(client.id, this.now())
    }
    return client
  }

  private async handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      this.assertTransport(request)
      const url = new URL(request.url ?? '/', this.endpoint ?? 'http://127.0.0.1')
      if (url.pathname === '/v1/hello' && request.method === 'GET') {
        sendJson(response, 200, {
          ok: true,
          data: CanvasBridgeHelloSchema.parse({
            service: 'flowtask-canvas-bridge',
            protocolVersion: CANVAS_BRIDGE_PROTOCOL_VERSION,
            appVersion: this.options.appVersion
          })
        })
        return
      }
      if (url.pathname === '/v1/pair' && request.method === 'POST') {
        await this.handlePair(request, response)
        return
      }
      if (url.pathname === '/v1/query' && request.method === 'POST') {
        const client = this.authenticate(request)
        const query = CanvasBridgeQuerySchema.parse(await readJsonBody(request))
        sendJson(response, 200, { ok: true, data: this.runQuery(client, query) })
        return
      }
      if (url.pathname === '/v1/command' && request.method === 'POST') {
        const client = this.authenticate(request)
        const command = CanvasBridgeCommandSchema.parse(await readJsonBody(request))
        const result = this.runCommand(client, command)
        sendJson(response, 200, { ok: true, ...result })
        return
      }
      if (url.pathname === '/v1/events' && request.method === 'GET') {
        const client = this.authenticate(request)
        this.openStream(request, response, client)
        return
      }
      if (url.pathname === '/v1/changes' && request.method === 'GET') {
        this.authenticate(request)
        sendJson(response, 200, { ok: true, revision: this.changeRevision })
        return
      }
      throw new BridgeHttpError(404, 'NOT_FOUND', '画布桥接口不存在')
    } catch (error) {
      sendError(response, error)
    }
  }

  private async handlePair(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const now = this.now()
    this.failedPairTimes = this.failedPairTimes.filter((time) => now - time < FAILURE_WINDOW_MS)
    if (this.failedPairTimes.length >= FAILURE_LIMIT) {
      throw new BridgeHttpError(429, 'RATE_LIMITED', '配对尝试过于频繁，请稍后再试')
    }
    const body = CanvasBridgePairRequestSchema.parse(await readJsonBody(request))
    const pairing = this.pairing
    const received = createHash('sha256').update(body.code).digest()
    const valid = pairing !== null && pairing.expiresAt > now && timingSafeEqual(pairing.hash, received)
    if (!valid && pairing) {
      pairing.attempts += 1
      if (pairing.attempts >= MAX_PAIR_ATTEMPTS) this.pairing = null
    }
    if (!valid) {
      this.failedPairTimes.push(now)
      throw new BridgeHttpError(401, 'UNAUTHORIZED', '配对码无效或已过期')
    }
    this.pairing = null
    const issued = this.options.core.dshBridge.issueClient(body.label)
    this.lastTouch.set(issued.client.id, now)
    sendJson(response, 200, {
      ok: true,
      data: CanvasBridgePairResponseSchema.parse({
        clientId: issued.client.id,
        label: issued.client.label,
        credential: issued.credential
      })
    })
  }

  private openStream(request: IncomingMessage, response: ServerResponse, client: CanvasBridgeClient): void {
    securityHeaders(response)
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    })
    response.write(': flowtask canvas bridge\n\n')
    response.write('retry: 2000\n\n')
    const heartbeat = setInterval(() => {
      try {
        response.write(': heartbeat\n\n')
      } catch {
        // 连接断开时由 close 清理
      }
    }, 15_000)
    heartbeat.unref?.()
    const connection: StreamConnection = { clientId: client.id, response, heartbeat }
    this.streams.add(connection)
    const cleanup = (): void => {
      clearInterval(heartbeat)
      this.streams.delete(connection)
    }
    request.once('close', cleanup)
    response.once('close', cleanup)
  }

  private onDomainEvent(event: { type: string; entityId?: string }): void {
    if (event.type === 'brainstorms.changed' && event.entityId) {
      const revision = (() => {
        try {
          return this.options.core.brainstorms.overview(event.entityId!).brainstorm.revision
        } catch {
          return null
        }
      })()
      this.broadcast({
        type: 'invalidate',
        brainstormId: event.entityId,
        revision
      })
      return
    }
    if (event.type === 'tasks.changed' || event.type === 'brainstorms.changed') {
      this.broadcast({ type: 'invalidate', brainstormId: null, revision: null })
    }
  }

  private broadcast(event: CanvasBridgeEvent): void {
    this.changeRevision += 1
    const parsed = CanvasBridgeEventSchema.parse(event)
    const payload = `data: ${JSON.stringify(parsed)}\n\n`
    for (const connection of this.streams) {
      try {
        connection.response.write(payload)
      } catch {
        // 关闭由原生命令或下一次心跳处理
      }
    }
  }

  private heartbeat(): void {
    for (const connection of this.streams) {
      try {
        connection.response.write(': heartbeat\n\n')
      } catch {
        // 忽略断开的连接
      }
    }
  }

  private runQuery(
    _client: CanvasBridgeClient,
    query: z.infer<typeof CanvasBridgeQuerySchema>
  ): unknown {
    const core = this.options.core
    switch (query.type) {
      case 'brainstorm.list':
        return core.brainstorms.list(query.input)
      case 'brainstorm.counts':
        return core.brainstorms.counts()
      case 'brainstorm.overview':
        return core.brainstorms.overview(query.input.brainstormId)
      case 'brainstorm.readiness':
        return core.brainstorms.readiness(query.input.brainstormId)
      case 'brainstorm.traceability':
        return core.brainstorms.traceability(query.input.brainstormId)
      case 'brainstorm.similarGroups':
        return core.brainstorms.similarProposals(query.input.brainstormId)
      case 'brainstorm.version':
        return core.brainstorms.version(query.input.versionId)
      case 'brainstorm.versionDiff':
        return core.brainstorms.versionDiff(query.input)
      case 'brainstorm.generatePreview':
        return core.brainstorms.generatePreview(query.input)
      case 'canvas.taskOptions':
        return flattenTaskOptions(core.tasks.tree({ maxDepth: 100 }))
    }
  }

  private runCommand(
    client: CanvasBridgeClient,
    command: z.infer<typeof CanvasBridgeCommandSchema>
  ): { data: unknown; revision: number } {
    const core = this.options.core
    const wc = { source: 'ui' as const, actor: `dsh:${client.label}` }
    let data: unknown
    let brainstormId = ''
    switch (command.type) {
      case 'brainstorm.create':
        data = core.brainstorms.create(command.input, wc)
        brainstormId = (data as { brainstorm: { id: string } }).brainstorm.id
        break
      case 'brainstorm.update':
        data = core.brainstorms.update(command.input, wc)
        brainstormId = command.input.brainstormId
        break
      case 'brainstorm.createNode':
        data = core.brainstorms.createNode(command.input, wc)
        brainstormId = command.input.brainstormId
        break
      case 'brainstorm.updateNode':
        data = core.brainstorms.updateNode(command.input, wc)
        brainstormId = command.input.brainstormId
        break
      case 'brainstorm.acceptNode':
        data = core.brainstorms.acceptNode(command.input, wc)
        brainstormId = command.input.brainstormId
        break
      case 'brainstorm.acceptSubtree':
        data = core.brainstorms.acceptSubtree(command.input, wc)
        brainstormId = command.input.brainstormId
        break
      case 'brainstorm.rejectNode':
        data = core.brainstorms.rejectNode(command.input, wc)
        brainstormId = command.input.brainstormId
        break
      case 'brainstorm.mergeNodes':
        data = core.brainstorms.mergeNodes(command.input, wc)
        brainstormId = command.input.brainstormId
        break
      case 'brainstorm.vote':
        data = core.brainstorms.vote(command.input, wc)
        brainstormId = command.input.brainstormId
        break
      case 'brainstorm.moveNode':
        data = core.brainstorms.moveNode(command.input, wc)
        brainstormId = command.input.brainstormId
        break
      case 'brainstorm.deleteNode':
        data = core.brainstorms.deleteNode(command.input, wc)
        brainstormId = command.input.brainstormId
        break
      case 'brainstorm.undo':
        data = core.brainstorms.undo(command.input, wc)
        brainstormId = command.input.brainstormId
        break
      case 'brainstorm.startRound':
        data = core.brainstorms.startRound(command.input, wc)
        brainstormId = command.input.brainstormId
        break
      case 'brainstorm.closeRound':
        data = core.brainstorms.closeRound(command.input, wc)
        brainstormId = command.input.brainstormId
        break
      case 'brainstorm.finalize':
        data = core.brainstorms.finalize(command.input, wc)
        brainstormId = command.input.brainstormId
        break
      case 'brainstorm.generateTasks':
        data = core.brainstorms.generateTasks(command.input, wc)
        brainstormId = command.input.brainstormId
        break
      case 'brainstorm.fork':
        data = core.brainstorms.fork(command.input, wc)
        brainstormId = (data as { brainstorm: { id: string } }).brainstorm.id
        break
    }
    return {
      data,
      revision: core.brainstorms.overview(brainstormId).brainstorm.revision
    }
  }

  private writeDiscovery(): void {
    if (this.port === null) return
    const file = this.options.discoveryPath
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const payload = {
      service: 'flowtask-canvas-bridge',
      protocolVersion: CANVAS_BRIDGE_PROTOCOL_VERSION,
      port: this.port,
      instanceId: this.instanceId,
      appVersion: this.options.appVersion,
      startedAt: this.startedAt
    }
    const temporary = `${file}.${process.pid}.tmp`
    fs.writeFileSync(temporary, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 })
    fs.rmSync(file, { force: true })
    fs.renameSync(temporary, file)
  }

  private removeOwnDiscovery(): void {
    try {
      if (!fs.existsSync(this.options.discoveryPath)) return
      const parsed = JSON.parse(fs.readFileSync(this.options.discoveryPath, 'utf8')) as { instanceId?: string }
      if (parsed.instanceId === this.instanceId) fs.rmSync(this.options.discoveryPath, { force: true })
    } catch {
      // 损坏的发现文件不应阻塞应用关闭
    }
  }
}
