import os from 'node:os'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type {
  AgentLike,
  SessionQueryLike,
  SubagentRunInfoLike
} from './protocol'
import { VisualizerService, type AgentRegistryLike } from './service'
import { VisualizerStore } from './store'

const PLUGIN_VERSION = '2.7.18'
const API_PREFIX = '/flowtask-visualizer/api'
export const ROUTE_AUTH = 'required' as const

export const inject = ['webServer', 'sessionQuery']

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
  sessionQuery: SessionQueryLike
  on(event: string, listener: (...args: unknown[]) => void): () => void
  effect(callback: () => () => void): void
  get(name: string): unknown
}

export interface VisualizerConfig {
  dbPath?: string
  cacheMaxBytes?: number
  runtimeTtlHours?: number
  artifactSnapshots?: boolean
  artifactSnapshotMaxFileBytes?: number
  artifactSnapshotMaxSessionBytes?: number
}

export function resolveVisualizerDbPath(
  config: VisualizerConfig,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir()
): string {
  if (config.dbPath && config.dbPath.trim()) return path.resolve(config.dbPath.trim())
  const configuredHome = env.DSH_HOME?.trim()
  const dshHome = configuredHome || path.join(homeDir, '.dsh')
  return path.join(dshHome, 'state', 'flowtask-visualizer', 'visualizer.sqlite')
}

function safeAgentRegistry(ctx: PluginContext): AgentRegistryLike | undefined {
  try {
    const value = ctx.get('agents')
    if (
      typeof value === 'object' &&
      value !== null &&
      typeof (value as { list?: unknown }).list === 'function'
    ) {
      return value as AgentRegistryLike
    }
  } catch {
    // 可选运行时服务缺失时继续只读原生 Session。
  }
  return undefined
}

function sessionIdFromAgentPayload(payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined
  const agent = (payload as { agent?: AgentLike }).agent
  return agent?.session?.id ?? agent?.session?.header?.id
}

export function apply(ctx: PluginContext, config: VisualizerConfig = {}): void {
  ctx.effect(() => {
    let disposed = false
    let service: VisualizerService | null = null
    const offs: (() => void)[] = []

    const ready = (async () => {
      const dbPath = resolveVisualizerDbPath(config)
      const store = await VisualizerStore.open(dbPath, {
        ...(config.cacheMaxBytes ? { maxBytes: config.cacheMaxBytes } : {}),
        ...(config.runtimeTtlHours
          ? { runtimeTtlMs: config.runtimeTtlHours * 60 * 60 * 1000 }
          : {})
      })
      const current = new VisualizerService({
        sessionQuery: ctx.sessionQuery,
        agents: safeAgentRegistry(ctx),
        store,
        pluginVersion: PLUGIN_VERSION,
        artifactSnapshots: config.artifactSnapshots === true,
        ...(config.artifactSnapshotMaxFileBytes !== undefined
          ? { artifactSnapshotMaxFileBytes: config.artifactSnapshotMaxFileBytes }
          : {}),
        ...(config.artifactSnapshotMaxSessionBytes !== undefined
          ? { artifactSnapshotMaxSessionBytes: config.artifactSnapshotMaxSessionBytes }
          : {})
      })
      service = current
      await current.start()
      if (disposed) {
        current.dispose()
        return
      }
      const register = (event: string, listener: (...args: unknown[]) => void): void => {
        offs.push(ctx.on(event, listener))
      }
      register('session/event', (session, event) => {
        void current.onSessionEvent(
          session as { id?: string; header?: { id?: string } },
          event as Parameters<VisualizerService['onSessionEvent']>[1]
        )
      })
      register('agent/assistant-stream', (payload) => {
        void current.onAssistantStream(payload)
      })
      register('agent/status', (payload) => current.onAgentStatus(payload))
      register('agent/created', (payload) => current.onAgentCreated(payload))
      register('agent/disposed', (payload) => current.onAgentDisposed(payload))
      register('subagent/start', (info) => {
        current.onSubagent('start', info as SubagentRunInfoLike)
      })
      register('subagent/end', (info) => {
        current.onSubagent('end', info as SubagentRunInfoLike)
      })
      register('session/created', (session) => {
        current.onSessionCreated(session as { id?: string })
      })
      register('workspace/session-deleted', (request) => current.onSessionsDeleted(request))
      register('session-persistence/flush', () => current.onPersistenceFlush())
    })()

    const routeDispose = ctx.webServer.register({
      kind: 'prefix',
      path: API_PREFIX,
      auth: ROUTE_AUTH,
      async handler(request, response): Promise<void> {
        try {
          await ready
        } catch (error) {
          if (!response.destroyed) {
            response.statusCode = 503
            response.setHeader('Content-Type', 'application/json; charset=utf-8')
            response.end(
              JSON.stringify({
                ok: false,
                error: error instanceof Error ? error.message : 'DSH Visualizer 尚未就绪'
              })
            )
          }
          return
        }
        if (!service) {
          response.statusCode = 503
          response.end(JSON.stringify({ ok: false, error: 'DSH Visualizer 已停止' }))
          return
        }
        await service.handleRequest(request, response)
      }
    })

    void ready.catch(() => {
      // 路由会在请求时返回真实错误；启动阶段不抛出未处理拒绝。
    })

    return () => {
      disposed = true
      for (const off of offs.splice(0)) off()
      routeDispose()
      const current = service
      service = null
      if (current) current.dispose()
    }
  })
}

export { PLUGIN_VERSION, sessionIdFromAgentPayload }
