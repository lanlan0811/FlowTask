import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import type { AddressInfo } from 'node:net'
import { createServer as createNetServer } from 'node:net'
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest
} from 'fastify'
import { z } from 'zod'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { Server as McpServer } from '@modelcontextprotocol/sdk/server/index.js'
import {
  AddCriterionBodySchema,
  AddEvidenceInputSchema,
  BindGitRepoInputSchema,
  BrainstormIdInputSchema,
  CreateIssueInputSchema,
  CreateTaskInputSchema,
  DeleteCriterionInputSchema,
  DeleteTaskInputSchema,
  DeliveryGateRunIdInputSchema,
  DeliveryGateRootTaskInputSchema,
  IssueIdInputSchema,
  ListAcceptanceSubmissionsInputSchema,
  ListAuditLogsInputSchema,
  ListBrainstormsInputSchema,
  ListEvidenceInputSchema,
  ListGitCommitsInputSchema,
  ListIntegrationLogsInputSchema,
  ListIssuesInputSchema,
  ListDeliveryGateRunsInputSchema,
  ListNotificationLogsInputSchema,
  ListTasksInputSchema,
  MoveTaskInputSchema,
  ProposeNodesInputSchema,
  RecordGitCommitInputSchema,
  SetDependenciesInputSchema,
  SubmitAcceptanceBodySchema,
  SubmitAcceptanceInputSchema,
  SubmitDeliveryCheckResultInputSchema,
  SubmitDeliveryReviewInputSchema,
  TaskIdInputSchema,
  TreeQuerySchema,
  UpdateCriterionBodySchema,
  UpdateCriterionInputSchema,
  UpdateIssueInputSchema,
  UpdateTaskInputSchema,
  VerifyIssueInputSchema,
  type ErrorCode,
  type Source,
  type WriteContext
} from '@flowtask/contracts'
import type { FlowTaskCore } from '@flowtask/core'
import { FlowTaskError } from '@flowtask/core'
import type { ConfigStore } from '@flowtask/core'
import { errorEnvelope, optionalBoolean, optionalNumber, parse, statusForCode, firstQueryValue } from './errors'
import { createMcpServer } from './mcp-server'
import {
  createTools,
  executeTool,
  listToolDefinitions,
  type ToolDefinition
} from './tool-registry'

const BODY_LIMIT = 1024 * 1024
const MAX_API_RESPONSE_BYTES = 1024 * 1024

interface RequestState {
  startedAt: number
  client: string
  errorCode?: ErrorCode
}

function requestState(request: FastifyRequest): RequestState {
  const holder = request as unknown as { flowtaskState?: RequestState }
  if (!holder.flowtaskState) {
    holder.flowtaskState = {
      startedAt: performance.now(),
      client: clientOfHeaders(request.headers)
    }
  }
  return holder.flowtaskState
}

function headerValue(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0]
  return value
}

function clientOfHeaders(headers: Record<string, unknown>): string {
  const explicit = headerValue(headers['x-flowtask-client'] as string | string[] | undefined)
  if (explicit?.trim()) return explicit.trim().slice(0, 200)
  const userAgent = headerValue(headers['user-agent'] as string | string[] | undefined)
  if (userAgent?.trim()) return userAgent.trim().slice(0, 200)
  return 'api-client'
}

function mcpCallConnectionKey(headers: Record<string, unknown>, client: string): string {
  const instance = headerValue(
    headers['x-flowtask-mcp-instance'] as string | string[] | undefined
  )?.trim()
  if (instance && /^[A-Za-z0-9_-]{8,128}$/.test(instance)) return `stdio:${instance}`
  return `call-client:${client}`
}

function extractToken(headers: Record<string, unknown>): string | null {
  const authorization = headerValue(headers.authorization as string | string[] | undefined)
  if (authorization?.toLowerCase().startsWith('bearer ')) {
    const token = authorization.slice(7).trim()
    if (token) return token
  }
  const headerToken = headerValue(headers['x-flowtask-token'] as string | string[] | undefined)
  return headerToken?.trim() || null
}

function tokenEquals(expected: string, received: string): boolean {
  const expectedHash = createHash('sha256').update(expected).digest()
  const receivedHash = createHash('sha256').update(received).digest()
  return timingSafeEqual(expectedHash, receivedHash)
}

function writeContextFor(request: FastifyRequest, source: Source = 'rest'): WriteContext {
  const state = requestState(request)
  return { source, actor: state.client }
}

function bodyObject(value: unknown): Record<string, unknown> {
  return parse(z.record(z.string(), z.unknown()), value ?? {}, '请求体')
}

function statusCodeToErrorCode(statusCode: number): ErrorCode {
  if (statusCode === 401) return 'UNAUTHORIZED'
  if (statusCode === 403) return 'FORBIDDEN'
  if (statusCode === 404) return 'NOT_FOUND'
  if (statusCode === 409) return 'STATE_CONFLICT'
  if (statusCode === 413) return 'BODY_TOO_LARGE'
  if (statusCode === 429) return 'RATE_LIMITED'
  if (statusCode >= 400 && statusCode < 500) return 'VALIDATION_FAILED'
  return 'INTERNAL_ERROR'
}

function listQuery(q: Record<string, unknown>) {
  const input: Record<string, unknown> = {}
  for (const key of ['status', 'priority', 'parentId', 'search', 'tag', 'dueBefore', 'cursor', 'rootOnly']) {
    if (q[key] !== undefined) input[key] = key === 'rootOnly' ? q[key] : firstQueryValue(q[key])
  }
  if (input.rootOnly !== undefined) input.rootOnly = optionalBoolean(input.rootOnly, 'rootOnly')
  if (q.limit !== undefined) input.limit = optionalNumber(q.limit, 'limit')
  return parse(ListTasksInputSchema, input, '查询参数')
}

function pagingQuery(q: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const input: Record<string, unknown> = { ...extra }
  if (q.cursor !== undefined) input.cursor = firstQueryValue(q.cursor)
  if (q.limit !== undefined) input.limit = optionalNumber(q.limit, 'limit')
  return input
}

function registerRestRoutes(
  app: FastifyInstance,
  core: FlowTaskCore,
  tools: ToolDefinition[],
  version: string
): void {
  app.get('/health', async () => ({
    status: 'ok',
    name: 'FlowTask',
    version,
    time: new Date().toISOString()
  }))

  app.get('/api/tasks/next', async (request) => {
    const q = request.query as Record<string, unknown>
    const input = parse(
      z.object({ rootTaskId: z.string().uuid().optional() }),
      q.rootTaskId !== undefined ? { rootTaskId: firstQueryValue(q.rootTaskId) } : {},
      '查询参数'
    )
    return core.tasks.next(input)
  })

  app.get('/api/tasks/tree', async (request) => {
    const q = request.query as Record<string, unknown>
    const input = parse(
      TreeQuerySchema,
      {
        ...(q.rootTaskId !== undefined ? { rootTaskId: firstQueryValue(q.rootTaskId) } : {}),
        ...(q.maxDepth !== undefined ? { maxDepth: optionalNumber(q.maxDepth, 'maxDepth') } : {})
      },
      '查询参数'
    )
    return core.tasks.tree(input)
  })

  app.get('/api/tasks', async (request) => {
    return core.tasks.list(listQuery(request.query as Record<string, unknown>))
  })

  app.post('/api/tasks', async (request, reply) => {
    const input = parse(CreateTaskInputSchema, request.body, '任务参数')
    const task = core.tasks.create(input, writeContextFor(request))
    return reply.code(200).send(task)
  })

  app.get('/api/tasks/:id', async (request) => {
    const { taskId: id } = parse(TaskIdInputSchema, { taskId: (request.params as { id: string }).id }, '任务 ID')
    return core.tasks.detail(id)
  })

  app.patch('/api/tasks/:id', async (request) => {
    const { taskId: id } = parse(TaskIdInputSchema, { taskId: (request.params as { id: string }).id }, '任务 ID')
    const body = bodyObject(request.body)
    const input = parse(UpdateTaskInputSchema, { ...body, taskId: id }, '任务参数')
    return core.tasks.update(input, writeContextFor(request))
  })

  app.delete('/api/tasks/:id', async (request) => {
    const { taskId: id } = parse(TaskIdInputSchema, { taskId: (request.params as { id: string }).id }, '任务 ID')
    const q = request.query as Record<string, unknown>
    const input = parse(
      DeleteTaskInputSchema,
      {
        taskId: id,
        ...(q.cascade !== undefined ? { cascade: optionalBoolean(q.cascade, 'cascade') } : {})
      },
      '删除参数'
    )
    return core.tasks.deleteTask(input, writeContextFor(request))
  })

  app.post('/api/tasks/:id/move', async (request) => {
    const { taskId: id } = parse(TaskIdInputSchema, { taskId: (request.params as { id: string }).id }, '任务 ID')
    const body = bodyObject(request.body)
    const input = parse(MoveTaskInputSchema, { ...body, taskId: id }, '移动参数')
    return core.tasks.move(input, writeContextFor(request))
  })

  app.put('/api/tasks/:id/dependencies', async (request) => {
    const { taskId: id } = parse(TaskIdInputSchema, { taskId: (request.params as { id: string }).id }, '任务 ID')
    const body = bodyObject(request.body)
    const input = parse(SetDependenciesInputSchema, { ...body, taskId: id }, '依赖参数')
    return core.tasks.setDependencies(input, writeContextFor(request))
  })

  app.post('/api/tasks/:id/acceptance', async (request) => {
    const { taskId: id } = parse(TaskIdInputSchema, { taskId: (request.params as { id: string }).id }, '任务 ID')
    const body = parse(SubmitAcceptanceBodySchema, request.body, '验收参数')
    const input = parse(SubmitAcceptanceInputSchema, { ...body, taskId: id }, '验收参数')
    return core.acceptance.submit(input, writeContextFor(request))
  })

  app.get('/api/tasks/:id/acceptance-submissions', async (request) => {
    const { taskId: id } = parse(TaskIdInputSchema, { taskId: (request.params as { id: string }).id }, '任务 ID')
    const q = request.query as Record<string, unknown>
    const input = parse(
      ListAcceptanceSubmissionsInputSchema,
      { ...pagingQuery(q), taskId: id },
      '查询参数'
    )
    return core.acceptance.listSubmissions(input)
  })

  app.post('/api/tasks/:id/criteria', async (request) => {
    const { taskId: id } = parse(TaskIdInputSchema, { taskId: (request.params as { id: string }).id }, '任务 ID')
    const body = parse(AddCriterionBodySchema, request.body, '验收标准参数')
    return core.acceptance.addCriterion({ ...body, taskId: id }, writeContextFor(request))
  })

  app.patch('/api/tasks/:id/criteria/:cid', async (request) => {
    const params = request.params as { id: string; cid: string }
    const body = parse(UpdateCriterionBodySchema, request.body, '验收标准参数')
    const input = parse(
      UpdateCriterionInputSchema,
      { ...body, taskId: params.id, criterionId: params.cid },
      '验收标准参数'
    )
    return core.acceptance.updateCriterion(input, writeContextFor(request))
  })

  app.delete('/api/tasks/:id/criteria/:cid', async (request) => {
    const params = request.params as { id: string; cid: string }
    const input = parse(
      DeleteCriterionInputSchema,
      { taskId: params.id, criterionId: params.cid },
      '验收标准参数'
    )
    return core.acceptance.deleteCriterion(input, writeContextFor(request))
  })

  app.get('/api/issues', async (request) => {
    const q = request.query as Record<string, unknown>
    const input: Record<string, unknown> = pagingQuery(q)
    for (const key of ['taskId', 'status', 'severity']) {
      if (q[key] !== undefined) input[key] = firstQueryValue(q[key])
    }
    return core.issues.list(parse(ListIssuesInputSchema, input, '查询参数'))
  })

  app.post('/api/issues', async (request) => {
    const input = parse(CreateIssueInputSchema, request.body, '问题参数')
    return core.issues.create(input, writeContextFor(request))
  })

  app.get('/api/issues/:id', async (request) => {
    const input = parse(
      IssueIdInputSchema,
      { issueId: (request.params as { id: string }).id },
      '问题 ID'
    )
    return core.issues.get(input.issueId)
  })

  app.patch('/api/issues/:id', async (request) => {
    const { issueId: id } = parse(
      IssueIdInputSchema,
      { issueId: (request.params as { id: string }).id },
      '问题 ID'
    )
    const body = bodyObject(request.body)
    const input = parse(UpdateIssueInputSchema, { ...body, issueId: id }, '问题参数')
    return core.issues.update(input, writeContextFor(request))
  })

  app.get('/api/tasks/:id/issues', async (request) => {
    const { taskId: id } = parse(TaskIdInputSchema, { taskId: (request.params as { id: string }).id }, '任务 ID')
    const q = request.query as Record<string, unknown>
    const input = parse(
      z.object({
        taskId: z.string().uuid(),
        status: z.enum(['open', 'in_progress', 'resolved']).optional(),
        severity: z.enum(['fatal', 'serious', 'normal', 'suggestion']).optional(),
        cursor: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional()
      }),
      {
        ...pagingQuery(q),
        ...(q.status !== undefined ? { status: firstQueryValue(q.status) } : {}),
        ...(q.severity !== undefined ? { severity: firstQueryValue(q.severity) } : {}),
        taskId: id
      },
      '查询参数'
    )
    return core.issues.list(input)
  })

  app.post('/api/issues/:id/verify', async (request) => {
    const { issueId: id } = parse(
      IssueIdInputSchema,
      { issueId: (request.params as { id: string }).id },
      '问题 ID'
    )
    const body = bodyObject(request.body)
    const input = parse(VerifyIssueInputSchema, { ...body, issueId: id }, '问题验收参数')
    return core.issues.verify(input, writeContextFor(request))
  })

  app.get('/api/tasks/:id/evidence', async (request) => {
    const { taskId: id } = parse(TaskIdInputSchema, { taskId: (request.params as { id: string }).id }, '任务 ID')
    return core.evidence.list(parse(ListEvidenceInputSchema, { taskId: id }, '查询参数'))
  })

  app.post('/api/tasks/:id/evidence', async (request) => {
    const { taskId: id } = parse(TaskIdInputSchema, { taskId: (request.params as { id: string }).id }, '任务 ID')
    const body = parse(AddEvidenceInputSchema, { ...bodyObject(request.body), taskId: id }, '证据参数')
    return core.evidence.add(body, writeContextFor(request))
  })

  app.get('/api/tasks/:id/git-commits', async (request) => {
    const { taskId: id } = parse(TaskIdInputSchema, { taskId: (request.params as { id: string }).id }, '任务 ID')
    return core.git.listCommits(parse(ListGitCommitsInputSchema, { taskId: id }, '查询参数'))
  })

  app.post('/api/tasks/:id/git-commits', async (request) => {
    const { taskId: id } = parse(TaskIdInputSchema, { taskId: (request.params as { id: string }).id }, '任务 ID')
    const body = bodyObject(request.body)
    const input = parse(RecordGitCommitInputSchema, { ...body, taskId: id }, '提交参数')
    return core.git.recordCommit(input, writeContextFor(request))
  })

  app.put('/api/tasks/:id/git-repo', async (request) => {
    const { taskId: id } = parse(TaskIdInputSchema, { taskId: (request.params as { id: string }).id }, '任务 ID')
    const body = bodyObject(request.body)
    const input = parse(BindGitRepoInputSchema, { ...body, taskId: id }, '仓库参数')
    return core.git.bindRepo(input, writeContextFor(request))
  })

  app.get('/api/brainstorms', async (request) => {
    const q = request.query as Record<string, unknown>
    const input = pagingQuery(q)
    if (q.status !== undefined) input.status = firstQueryValue(q.status)
    return core.brainstorms.list(parse(ListBrainstormsInputSchema, input, '查询参数'))
  })

  app.get('/api/brainstorms/:id', async (request) => {
    const input = parse(
      BrainstormIdInputSchema,
      { brainstormId: (request.params as { id: string }).id },
      '头脑风暴 ID'
    )
    return core.brainstorms.get(input.brainstormId)
  })

  app.post('/api/brainstorms/:id/nodes', async (request) => {
    const { brainstormId: id } = parse(
      BrainstormIdInputSchema,
      { brainstormId: (request.params as { id: string }).id },
      '头脑风暴 ID'
    )
    const body = bodyObject(request.body)
    const input = parse(ProposeNodesInputSchema, { ...body, brainstormId: id }, '提议参数')
    return core.brainstorms.proposeNodes(input, writeContextFor(request))
  })

  app.get('/api/logs/audit', async (request) => {
    const q = request.query as Record<string, unknown>
    const input = pagingQuery(q)
    for (const key of ['entityType', 'entityId', 'action', 'source', 'from', 'to']) {
      if (q[key] !== undefined) input[key] = firstQueryValue(q[key])
    }
    return core.logs.audit(parse(ListAuditLogsInputSchema, input, '查询参数'))
  })

  app.get('/api/logs/integrations', async (request) => {
    const q = request.query as Record<string, unknown>
    const input = pagingQuery(q)
    for (const key of ['kind', 'toolOrRoute', 'client', 'from', 'to']) {
      if (q[key] !== undefined) input[key] = firstQueryValue(q[key])
    }
    if (q.ok !== undefined) input.ok = optionalBoolean(q.ok, 'ok')
    return core.logs.integrations(parse(ListIntegrationLogsInputSchema, input, '查询参数'))
  })

  app.get('/api/logs/notifications', async (request) => {
    const q = request.query as Record<string, unknown>
    const input = pagingQuery(q)
    if (q.taskId !== undefined) input.taskId = firstQueryValue(q.taskId)
    return core.logs.notifications(parse(ListNotificationLogsInputSchema, input, '查询参数'))
  })

  app.get('/api/delivery-gates/current', async (request) => {
    const q = request.query as Record<string, unknown>
    const input = parse(
      DeliveryGateRootTaskInputSchema,
      { rootTaskId: firstQueryValue(q.rootTaskId) },
      '查询参数'
    )
    return core.deliveryGate.getOverview(input.rootTaskId)
  })

  app.get('/api/delivery-gates/runs', async (request) => {
    const q = request.query as Record<string, unknown>
    const input: Record<string, unknown> = { rootTaskId: firstQueryValue(q.rootTaskId) }
    if (q.limit !== undefined) input.limit = optionalNumber(q.limit, 'limit')
    return core.deliveryGate.listRuns(parse(ListDeliveryGateRunsInputSchema, input, '查询参数'))
  })

  app.get('/api/delivery-gates/runs/:runId', async (request) => {
    const params = parse(DeliveryGateRunIdInputSchema, request.params, '路径参数')
    return core.deliveryGate.getRunDetail(params.runId)
  })

  app.get('/api/delivery-gates/runs/:runId/request', async (request) => {
    const params = parse(DeliveryGateRunIdInputSchema, request.params, '路径参数')
    return core.deliveryGate.getRequest({ runId: params.runId })
  })

  app.post('/api/delivery-gates/runs/:runId/start', async (request) => {
    const params = parse(DeliveryGateRunIdInputSchema, request.params, '路径参数')
    return await core.deliveryGate.startValidation(params.runId, writeContextFor(request))
  })

  app.post('/api/delivery-gates/runs/:runId/check-results', async (request) => {
    const params = parse(DeliveryGateRunIdInputSchema, request.params, '路径参数')
    const body = { ...bodyObject(request.body), runId: params.runId }
    return core.deliveryGate.submitCheckResult(
      parse(SubmitDeliveryCheckResultInputSchema, body, '请求体'),
      writeContextFor(request)
    )
  })

  app.post('/api/delivery-gates/runs/:runId/reviews', async (request) => {
    const params = parse(DeliveryGateRunIdInputSchema, request.params, '路径参数')
    const body = { ...bodyObject(request.body), runId: params.runId }
    return core.deliveryGate.submitReview(
      parse(SubmitDeliveryReviewInputSchema, body, '请求体'),
      writeContextFor(request)
    )
  })

  app.post('/api/delivery-gates/runs/:runId/cancel', async (request) => {
    const params = parse(DeliveryGateRunIdInputSchema, request.params, '路径参数')
    return core.deliveryGate.cancelValidation(params.runId, writeContextFor(request))
  })

  app.get('/api/mcp/tools', async () => ({ tools: listToolDefinitions(tools) }))

  app.post('/api/mcp/call', async (request) => {
    const body = parse(
      z.object({ name: z.string().min(1).max(100), arguments: z.unknown().optional() }),
      request.body,
      '工具调用参数'
    )
    const client = requestState(request).client
    return executeTool(core, tools, body.name, body.arguments ?? {}, {
      client,
      connectionKey: mcpCallConnectionKey(request.headers as Record<string, unknown>, client)
    })
  })
}

function registerMcpRoutes(
  app: FastifyInstance,
  core: FlowTaskCore,
  tools: ToolDefinition[],
  version: string
): void {
  interface Session {
    transport: StreamableHTTPServerTransport
    server: McpServer
  }
  const sessions = new Map<string, Session>()

  const createSession = async (): Promise<Session> => {
    let sessionKey: string | undefined
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      enableJsonResponse: true,
      maxRequestBodySize: BODY_LIMIT,
      onsessioninitialized: (id) => {
        sessionKey = id
        sessions.set(id, session)
      },
      onsessionclosed: (id) => {
        sessions.delete(id)
      }
    })
    const server = createMcpServer(core, tools, { version })
    const session: Session = { transport, server }
    transport.onclose = () => {
      if (sessionKey) sessions.delete(sessionKey)
    }
    await server.connect(transport)
    return session
  }

  app.post('/mcp', async (request, reply) => {
    const sessionId = headerValue(request.headers['mcp-session-id'] as string | string[] | undefined)
    if (sessionId) {
      const session = sessions.get(sessionId)
      if (!session) {
        requestState(request).errorCode = 'NOT_FOUND'
        return reply.code(404).send(errorEnvelope('NOT_FOUND', 'MCP 会话不存在'))
      }
      reply.hijack()
      await session.transport.handleRequest(request.raw, reply.raw, request.body)
      return reply
    }
    const session = await createSession()
    reply.hijack()
    await session.transport.handleRequest(request.raw, reply.raw, request.body)
    if (!session.transport.sessionId) {
      await session.transport.close().catch(() => undefined)
      await session.server.close().catch(() => undefined)
    }
    return reply
  })

  const handleSessionRequest = async (request: FastifyRequest, reply: FastifyReply) => {
    const sessionId = headerValue(request.headers['mcp-session-id'] as string | string[] | undefined)
    if (!sessionId) {
      requestState(request).errorCode = 'VALIDATION_FAILED'
      return reply.code(400).send(errorEnvelope('VALIDATION_FAILED', '缺少 MCP 会话 ID'))
    }
    const session = sessions.get(sessionId)
    if (!session) {
      requestState(request).errorCode = 'NOT_FOUND'
      return reply.code(404).send(errorEnvelope('NOT_FOUND', 'MCP 会话不存在'))
    }
    reply.hijack()
    await session.transport.handleRequest(request.raw, reply.raw)
    return reply
  }

  // FlowTask has no MCP server-initiated notifications. Offering GET SSE
  // makes clients keep a request open forever, which in turn keeps the API
  // process alive and blocks DSH shutdown/update and local port changes.
  // MCP allows a server that does not offer an SSE stream to answer 405.
  app.get('/mcp', async (_request, reply) => {
    reply.header('allow', 'POST, DELETE')
    return reply.code(405).send()
  })
  app.delete('/mcp', handleSessionRequest)

  app.addHook('onClose', async () => {
    for (const session of sessions.values()) {
      await session.transport.close().catch(() => undefined)
      await session.server.close().catch(() => undefined)
    }
    sessions.clear()
  })
}

export interface ApiAppOptions {
  core: FlowTaskCore
  configStore: ConfigStore
  version?: string
  /** Shared gate used by the desktop backend to prioritise interactive IPC. */
  backgroundGate?: ApiBackgroundGate
}

export interface ApiBackgroundGate {
  acquire(label: string, signal?: AbortSignal): Promise<() => void>
}

export function createApiApp(options: ApiAppOptions): FastifyInstance {
  const { core, configStore } = options
    const version = options.version ?? '2.5.3'
  const tools = createTools(core)
  const app = Fastify({
    logger: false,
    bodyLimit: BODY_LIMIT,
    exposeHeadRoutes: false
  })

  app.addHook('onRequest', async (request, reply) => {
    requestState(request)
    const path = request.url.split('?')[0] ?? '/'
    const needsAuth = path === '/mcp' || path === '/api' || path.startsWith('/api/')
    if (!needsAuth) return
    const received = extractToken(request.headers as Record<string, unknown>)
    const expected = configStore.get().apiToken
    if (!received || !tokenEquals(expected, received)) {
      requestState(request).errorCode = 'UNAUTHORIZED'
      return reply.code(401).send(errorEnvelope('UNAUTHORIZED', '缺少或无效的访问令牌'))
    }
  })

  const backgroundGate = options.backgroundGate
  if (backgroundGate) {
    const releases = new WeakMap<FastifyRequest, () => void>()
    const release = (request: FastifyRequest): void => {
      const done = releases.get(request)
      if (!done) return
      releases.delete(request)
      done()
    }
    app.addHook('preHandler', async (request) => {
      const path = request.url.split('?')[0] ?? '/'
      const shouldGate =
        path.startsWith('/api/') || (path === '/mcp' && request.method === 'POST')
      if (!shouldGate) return
      const aborter = new AbortController()
      // IncomingMessage emits "close" once the request body is complete on
      // modern Node versions, so it must not be treated as an abort. "aborted"
      // only fires when the client really disconnects before the body ends.
      request.raw.once('aborted', () => aborter.abort())
      const done = await backgroundGate.acquire(`${request.method} ${path}`, aborter.signal)
      if (aborter.signal.aborted) {
        done()
        return
      }
      releases.set(request, done)
    })
    app.addHook('onResponse', async (request) => release(request))
    app.addHook('onError', async (request) => release(request))
    app.addHook('onRequestAbort', async (request) => release(request))
  }

  app.addHook('preSerialization', async (request, _reply, payload) => {
    if (!request.url.startsWith('/api/') || request.url.startsWith('/api/mcp/')) return payload
    if (payload === undefined || payload === null) return payload
    const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload)
    if (Buffer.byteLength(serialized, 'utf8') > MAX_API_RESPONSE_BYTES) {
      throw new FlowTaskError('RESULT_TOO_LARGE', '响应结果过大，请收窄查询条件')
    }
    return payload
  })

  app.addHook('onSend', async (request, reply, payload) => {
    if (request.url.startsWith('/api/') || request.url === '/health' || request.url.startsWith('/health?')) {
      reply.header('Cache-Control', 'no-store')
      reply.header('X-Content-Type-Options', 'nosniff')
    }
    return payload
  })

  app.addHook('onResponse', async (request, reply) => {
    const state = (request as unknown as { flowtaskState?: RequestState }).flowtaskState
    if (!state) return
    const path = request.url.split('?')[0] ?? '/'
    if (!path.startsWith('/api') || path.startsWith('/api/mcp/') || path === '/health') return
    if (!request.routeOptions.url) return
    const ok = reply.statusCode < 400
    const errorCode = ok ? null : (state.errorCode ?? statusCodeToErrorCode(reply.statusCode))
    try {
      core.logs.recordIntegration({
        kind: 'rest',
        toolOrRoute: `${request.method} ${request.routeOptions.url}`,
        client: state.client,
        durationMs: Math.round(performance.now() - state.startedAt),
        ok,
        errorCode,
        requestSummary: JSON.stringify({
          params: request.params,
          query: request.query,
          body: request.body ?? null
        }).slice(0, 2000)
      })
    } catch {
      // 调用日志失败不能影响已完成的业务响应
    }
  })

  app.setErrorHandler((error, request, reply) => {
    let code: ErrorCode = 'INTERNAL_ERROR'
    let status = 500
    let message = '服务器内部错误'
    let details: unknown
    if (error instanceof FlowTaskError) {
      code = error.code
      status = statusForCode(error.code)
      message = error.message
      details = error.details
    } else if (error instanceof z.ZodError) {
      code = 'VALIDATION_FAILED'
      status = 400
      message = '参数校验失败'
      details = error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }))
    } else if ((error as { statusCode?: number }).statusCode === 413) {
      code = 'BODY_TOO_LARGE'
      status = 413
      message = '请求体过大'
    } else if ((error as { statusCode?: number }).statusCode === 400) {
      code = 'VALIDATION_FAILED'
      status = 400
      message = '请求格式无效'
    }
    if (status >= 500) {
      console.error('[flowtask-api] 未处理的错误:', error instanceof Error ? error.message : String(error))
    }
    requestState(request).errorCode = code
    return reply.code(status).send(errorEnvelope(code, message, details))
  })

  app.setNotFoundHandler((request, reply) => {
    requestState(request).errorCode = 'NOT_FOUND'
    return reply.code(404).send(errorEnvelope('NOT_FOUND', '接口不存在'))
  })

  registerRestRoutes(app, core, tools, version)
  registerMcpRoutes(app, core, tools, version)
  return app
}

function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createNetServer()
    server.once('error', () => resolve(false))
    server.once('listening', () => {
      server.close(() => resolve(true))
    })
    server.listen(port, '127.0.0.1')
  })
}

function startupAbortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('本地服务启动已取消')
}

type ListenOutcome =
  | { kind: 'listened' }
  | { kind: 'error'; error: unknown }
  | { kind: 'aborted' }

async function listenOrAbort(
  app: FastifyInstance,
  port: number,
  signal?: AbortSignal
): Promise<ListenOutcome> {
  if (signal?.aborted) return { kind: 'aborted' }
  let onAbort: (() => void) | null = null
  const listenResult = app.listen({ host: '127.0.0.1', port }).then(
    () => ({ kind: 'listened' as const }),
    (error: unknown) => ({ kind: 'error' as const, error })
  )
  if (!signal) return listenResult
  const aborted = new Promise<ListenOutcome>((resolve) => {
    onAbort = () => resolve({ kind: 'aborted' })
    signal.addEventListener('abort', onAbort, { once: true })
  })
  const outcome = await Promise.race([listenResult, aborted])
  if (onAbort) signal.removeEventListener('abort', onAbort)
  if (outcome.kind === 'aborted') {
    // Do not report cancellation until the underlying listen has settled and
    // any socket it created has been closed. The parent can still kill a
    // process that is unable to settle this operation.
    await listenResult
    await app.close().catch(() => undefined)
    return { kind: 'aborted' }
  }
  return outcome
}

export interface LocalApiServerOptions {
  version?: string
  maxPortAttempts?: number
  backgroundGate?: ApiBackgroundGate
}

export interface LocalApiServerStartOptions {
  /** Explicit port for a candidate listener; defaults to the configured port. */
  port?: number
  /** Manual port changes must bind the requested port, never a later one. */
  exact?: boolean
  /** Candidate listeners publish server.json only after the switch commits. */
  publishRuntime?: boolean
}

export class LocalApiServer {
  private app: FastifyInstance | null = null
  private _port: number | null = null
  private running = false
  private runtimePublished = false
  private stopTask: Promise<void> | null = null

  constructor(
    private readonly core: FlowTaskCore,
    private readonly configStore: ConfigStore,
    private readonly options: LocalApiServerOptions = {}
  ) {}

  get port(): number | null {
    return this._port
  }

  get isRunning(): boolean {
    return this.running
  }

  async start(
    signal?: AbortSignal,
    options: LocalApiServerStartOptions = {}
  ): Promise<number> {
    if (this.running && this._port) return this._port
    if (this.stopTask) await this.stopTask
    signal?.throwIfAborted()
    const configured = options.port ?? this.configStore.get().port
    const attempts = options.exact ? 1 : (this.options.maxPortAttempts ?? 20)
    for (let offset = 0; offset < attempts; offset += 1) {
      const port = configured + offset
      if (port > 65535) break
      signal?.throwIfAborted()
      if (!(await isPortFree(port))) continue
      const app = createApiApp({
        core: this.core,
        configStore: this.configStore,
        version: this.options.version,
        ...(this.options.backgroundGate
          ? { backgroundGate: this.options.backgroundGate }
          : {})
      })
      const outcome = await listenOrAbort(app, port, signal)
      if (outcome.kind === 'aborted') throw startupAbortReason(signal!)
      if (outcome.kind === 'error') {
        await app.close().catch(() => undefined)
        continue
      }
      if (signal?.aborted) {
        await app.close().catch(() => undefined)
        throw startupAbortReason(signal)
      }
      const address = app.server.address() as AddressInfo | null
      const actualPort = address?.port ?? port
      this.app = app
      this._port = actualPort
      this.running = true
      if (options.publishRuntime !== false) this.publishRuntime()
      return actualPort
    }
    if (options.exact) {
      throw new FlowTaskError(
        'STATE_CONFLICT',
        `端口 ${configured} 已被占用或无法使用，当前服务未切换。`,
        { reason: 'PORT_IN_USE', port: configured }
      )
    }
    throw new FlowTaskError('INTERNAL_ERROR', '无法在配置端口附近找到可用的本地端口')
  }

  /** Publish the active listener only after a candidate port switch commits. */
  publishRuntime(): void {
    if (!this.running || !this._port) {
      throw new FlowTaskError('STATE_CONFLICT', '本地服务尚未运行，无法发布端口信息')
    }
    this.configStore.writeServerRuntime({
      port: this._port,
      pid: process.pid,
      startedAt: new Date().toISOString()
    })
    this.runtimePublished = true
  }

  async stop(): Promise<void> {
    if (this.stopTask) return this.stopTask
    const task = this.performStop()
    this.stopTask = task
    try {
      await task
    } finally {
      if (this.stopTask === task) this.stopTask = null
    }
  }

  private async performStop(): Promise<void> {
    const app = this.app
    const shouldClearRuntime = this.runtimePublished
    // Stop reporting a live server before waiting for connections to drain.
    this.running = false
    this.app = null
    this._port = null
    if (app) {
      const server = app.server
      let closed = false
      const closing = app.close().then(
        () => {
          closed = true
        },
        () => {
          closed = true
        }
      )
      server.closeIdleConnections?.()
      await Promise.race([closing, new Promise<void>((resolve) => setTimeout(resolve, 1_000))])
      if (!closed) {
        // Graceful shutdown cannot settle while a client keeps a request open.
        // Bound the wait, then let Node terminate the remaining sockets so the
        // port is genuinely reusable when stop() resolves.
        server.closeAllConnections?.()
        server.closeIdleConnections?.()
        await Promise.race([closing, new Promise<void>((resolve) => setTimeout(resolve, 1_000))])
      }
    }
    if (shouldClearRuntime) this.configStore.clearServerRuntime()
    this.runtimePublished = false
  }
}
