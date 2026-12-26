import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  CanvasBridgeManager,
  CanvasBridgeManagerError,
  type BridgeCredentialRecord,
  type BridgeCredentialStore
} from './manager'

const PLUGIN_VERSION = '2.6.1'
const BODY_LIMIT = 1024 * 1024
const API_PREFIX = '/flowtask-brainstorm/api'

interface WebServerLike {
  register(route: {
    kind: 'prefix'
    path: string
    auth: 'required'
    handler: (request: IncomingMessage, response: ServerResponse) => void | Promise<void>
  }): () => void
}

interface PluginContext {
  webServer: WebServerLike
  credentials: BridgeCredentialStore
  effect(callback: () => () => void): void
}

export const inject = ['webServer', 'credentials']
export const ROUTE_AUTH = 'required' as const

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('X-Content-Type-Options', 'nosniff')
  response.end(JSON.stringify(body))
}

function writeError(response: ServerResponse, status: number, code: string, message: string, details?: unknown): void {
  sendJson(response, status, { ok: false, error: { code, message, details } })
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const contentType = String(request.headers['content-type'] ?? '').toLowerCase()
  if (!contentType.startsWith('application/json')) {
    throw new CanvasBridgeManagerError('VALIDATION_FAILED', '请求必须使用 application/json')
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > BODY_LIMIT) throw new CanvasBridgeManagerError('BODY_TOO_LARGE', '请求体过大')
    chunks.push(buffer)
  }
  if (size === 0) return {}
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('object required')
    }
    return parsed as Record<string, unknown>
  } catch {
    throw new CanvasBridgeManagerError('VALIDATION_FAILED', '请求体不是合法 JSON')
  }
}

function statusForManagerError(error: CanvasBridgeManagerError): number {
  if (error.code === 'VALIDATION_FAILED' || error.code === 'BODY_TOO_LARGE') return 400
  if (error.code === 'BRIDGE_UNAVAILABLE') return 503
  if (error.code === 'NOT_PAIRED' || error.code === 'INCOMPATIBLE_PROTOCOL' || error.code === 'UNAUTHORIZED') return 409
  return 409
}

export function apply(ctx: PluginContext): void {
  const manager = new CanvasBridgeManager({
    credentials: ctx.credentials as BridgeCredentialStore,
    pluginVersion: PLUGIN_VERSION
  })
  ctx.effect(() => {
    let disposed = false
    void manager.start().catch(() => {
      // 凭据服务不可读时保持未配对状态，不阻塞 DSH 启动
    })
    const dispose = ctx.webServer.register({
      kind: 'prefix',
      path: API_PREFIX,
      auth: ROUTE_AUTH,
      async handler(request, response): Promise<void> {
        try {
          const url = new URL(request.url ?? '/', 'http://127.0.0.1')
          const relative = url.pathname.slice(API_PREFIX.length)
          if (request.method === 'GET' && relative === '/status') {
            sendJson(response, 200, { ok: true, status: manager.status() })
            return
          }
          if (request.method === 'GET' && relative === '/notifications') {
            const since = Number(url.searchParams.get('since') ?? '0')
            const result = await manager.waitForChange(Number.isSafeInteger(since) ? since : 0, 15_000)
            if (!disposed) sendJson(response, 200, { ok: true, ...result })
            return
          }
          if (request.method === 'POST' && relative === '/pair') {
            const body = await readJson(request)
            if (typeof body.code !== 'string') {
              writeError(response, 400, 'VALIDATION_FAILED', '缺少配对码')
              return
            }
            const status = await manager.pair(body.code)
            sendJson(response, 200, { ok: true, status })
            return
          }
          if (request.method === 'POST' && relative === '/unpair') {
            await manager.unpair()
            sendJson(response, 200, { ok: true, status: manager.status() })
            return
          }
          if (request.method === 'POST' && relative === '/query') {
            const data = await manager.query(await readJson(request))
            sendJson(response, 200, { ok: true, data })
            return
          }
          if (request.method === 'POST' && relative === '/command') {
            const result = await manager.command(await readJson(request))
            sendJson(response, 200, { ok: true, ...result })
            return
          }
          writeError(response, 404, 'NOT_FOUND', '接口不存在')
        } catch (error) {
          if (error instanceof CanvasBridgeManagerError) {
            sendJson(response, statusForManagerError(error), {
              ok: false,
              error: { code: error.code, message: error.message, details: error.details }
            })
            return
          }
          console.error('[flowtask-brainstorm-dsh] 请求失败:', error instanceof Error ? error.message : 'unknown')
          writeError(response, 500, 'INTERNAL_ERROR', '插件内部错误')
        }
      }
    })
    return () => {
      disposed = true
      dispose()
      void manager.dispose()
    }
  })
}

export type { BridgeCredentialRecord }

