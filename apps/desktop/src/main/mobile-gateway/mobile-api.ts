import { randomUUID } from 'node:crypto'
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import {
  MOBILE_ERROR_DEFAULT_MESSAGES,
  MOBILE_ERROR_STATUS_BY_CODE,
  MOBILE_HTTP_HEADERS,
  MOBILE_LIMITS,
  isMobileUuid,
  isValidMobileIdempotencyKey,
  validateMobileActivityPage,
  validateMobileActivityQuery,
  validateMobileAttentionPage,
  validateMobileAttentionQuery,
  validateMobileAuditItem,
  validateMobileAuditPage,
  validateMobileAuditQuery,
  validateMobileClaimRequest,
  validateMobileClaimResponse,
  validateMobileCognitiveCyclePage,
  validateMobileCognitiveCyclesQuery,
  validateMobileCognitiveSessionDetail,
  validateMobileCognitiveSessionPage,
  validateMobileCognitiveSessionsQuery,
  validateMobileConnectionResponse,
  validateMobileCreateEvidenceRequest,
  validateMobileCreateIssueRequest,
  validateMobileCreateTaskRequest,
  validateMobileDashboardResponse,
  validateMobileDeliveryGateOverview,
  validateMobileDeliveryGateRunDetail,
  validateMobileDeliveryGateRunsQuery,
  validateMobileDeliveryGateRunsResponse,
  validateMobileDeviceResponse,
  validateMobileEmptyQuery,
  validateMobileEvidencePage,
  validateMobileEvidencePageQuery,
  validateMobileEvidenceItem,
  validateMobileGitCommitListQuery,
  validateMobileGitCommitListResponse,
  validateMobileIssueDetail,
  validateMobileIssueListQuery,
  validateMobileIssuePage,
  validateMobilePairingCreatedResponse,
  validateMobilePairingRequest,
  validateMobileTaskDetail,
  validateMobileTaskListQuery,
  validateMobileTaskPage,
  validateMobileTaskProgressRequest,
  validateMobileTaskSummary,
  validateMobileTaskTreeQuery,
  validateMobileTaskTreeResponse,
  validateMobileUpdateTaskRequest,
  type MobileCapability,
  type MobileErrorCode,
  type MobileValidationResult
} from '@flowtask/mobile-contracts'
import type { MobileDeviceAccessService, MobileAuthorizedDevice } from './access'
import {
  IMPLEMENTED_MOBILE_CAPABILITIES
} from './capabilities'
import {
  MobileCoreTimeoutError,
  MobileCoreUnavailableError,
  type MobileCoreActor,
  type MobileCoreClient,
  type MobileCoreIdempotentResult
} from './core-client'
import {
  attachMobileEventChannel,
  type MobileEventHub,
  type MobileEventLimitOptions
} from './events'
import type { MobilePairingService } from './pairing'
import type { MobileGatewayLogger } from './logger'
import type { MobileGatewayCaIdentity } from './tls'
import { MobileGatewayError, type MobileGatewayErrorCode } from './types'

export interface MobileApiServices {
  pairing: MobilePairingService
  access: MobileDeviceAccessService
  getIdentity: () => Promise<Pick<MobileGatewayCaIdentity, 'serverId' | 'caFingerprint'>>
  desktopVersion: string
  serverName: string
  implementedCapabilities?: readonly MobileCapability[]
  /** 主进程 Core 移动门面适配器；未提供时业务路由安全返回 HOST_UNAVAILABLE。 */
  core?: MobileCoreClient
  /** Core RPC 调用超时；默认 15 秒。写操作超时返回 RESULT_UNCERTAIN，读操作返回 HOST_UNAVAILABLE。 */
  coreTimeoutMs?: number
  /** 认证业务请求按设备与 IP 的滑动窗口限流；默认各 120 次/60 秒。 */
  rateLimit?: { maxRequests?: number; windowMs?: number }
  /** 与 M1 共用安全日志；只写固定事件与白名单字段，不含 Token/请求体。 */
  logger?: MobileGatewayLogger
  /** WSS 连接/消息/心跳限额；仅主进程测试覆盖，手机客户端不可配置。 */
  eventLimits?: MobileEventLimitOptions
  now?: () => Date
}

interface MobileApiErrorBody {
  code: MobileErrorCode
  message: string
  retryAfterSeconds?: number
  details?: { currentRevision?: number }
}

interface MobileHttpErrorOptions {
  retryAfterSeconds?: number
  details?: { currentRevision?: number }
}

class MobileHttpError extends Error {
  readonly code: MobileErrorCode
  readonly retryAfterSeconds?: number
  readonly details?: { currentRevision?: number }

  constructor(code: MobileErrorCode, message: string, options: MobileHttpErrorOptions = {}) {
    super(message)
    this.code = code
    this.retryAfterSeconds = options.retryAfterSeconds
    this.details = options.details
  }
}

const GATEWAY_ERROR_MAP: Partial<Record<MobileGatewayErrorCode, MobileApiErrorBody>> = {
  INVALID_REQUEST: { code: 'VALIDATION_ERROR', message: '请求参数无效' },
  PAIRING_NOT_FOUND: { code: 'NOT_FOUND', message: '配对请求不存在' },
  PAIRING_EXPIRED: {
    code: 'PAIRING_EXPIRED',
    message: '配对挑战或请求已过期，请重新生成二维码'
  },
  PAIRING_REJECTED: {
    code: 'PAIRING_REJECTED',
    message: '配对请求已被桌面端拒绝'
  },
  PAIRING_ALREADY_DECIDED: {
    code: 'STATE_CONFLICT',
    message: '配对请求已经处理'
  },
  UNAUTHENTICATED: {
    code: 'UNAUTHENTICATED',
    message: '设备凭证无效或已过期'
  },
  DEVICE_REVOKED: { code: 'DEVICE_REVOKED', message: '设备访问已被撤销' },
  INSUFFICIENT_PERMISSION: {
    code: 'INSUFFICIENT_PERMISSION',
    message: '设备权限不足'
  },
  RATE_LIMITED: {
    code: 'RATE_LIMITED',
    message: '请求过于频繁，请稍后再试',
    retryAfterSeconds: 60
  },
  DEVICE_NOT_FOUND: { code: 'NOT_FOUND', message: '资源不存在' },
  DEVICE_STATE_INVALID: {
    code: 'CORE_OPERATION_FAILED',
    message: '服务暂时不可用，请稍后再试'
  }
}

const FALLBACK_ERROR: MobileApiErrorBody = {
  code: 'CORE_OPERATION_FAILED',
  message: MOBILE_ERROR_DEFAULT_MESSAGES.CORE_OPERATION_FAILED
}

const INVALID_REQUEST_ERROR: MobileApiErrorBody = {
  code: 'VALIDATION_ERROR',
  message: MOBILE_ERROR_DEFAULT_MESSAGES.VALIDATION_ERROR
}

const CORE_ERROR_CODE_MAP: Record<string, MobileErrorCode> = {
  VALIDATION_FAILED: 'VALIDATION_ERROR',
  NOT_FOUND: 'NOT_FOUND',
  STATE_CONFLICT: 'STATE_CONFLICT',
  REVISION_CONFLICT: 'REVISION_CONFLICT',
  IDEMPOTENCY_CONFLICT: 'IDEMPOTENCY_CONFLICT',
  FORBIDDEN: 'INSUFFICIENT_PERMISSION',
  MANUAL_REVIEW_FORBIDDEN: 'INSUFFICIENT_PERMISSION',
  UNAUTHORIZED: 'UNAUTHENTICATED',
  RATE_LIMITED: 'RATE_LIMITED',
  BODY_TOO_LARGE: 'REQUEST_TOO_LARGE',
  RESULT_TOO_LARGE: 'RESPONSE_TOO_LARGE',
  DEPENDENCY_CYCLE: 'STATE_CONFLICT',
  DEPENDENCY_INVALID: 'VALIDATION_ERROR',
  VERSION_NOT_FINALIZED: 'STATE_CONFLICT',
  ALREADY_EXISTS: 'STATE_CONFLICT',
  ROLLBACK_CONFLICT: 'STATE_CONFLICT',
  DELIVERY_GATE_REQUIRED: 'STATE_CONFLICT',
  DELIVERY_GATE_STALE: 'STATE_CONFLICT',
  DELIVERY_GATE_FORBIDDEN: 'INSUFFICIENT_PERMISSION',
  DELIVERY_GATE_IDEMPOTENCY_CONFLICT: 'IDEMPOTENCY_CONFLICT',
  CONCURRENT_CALL_REJECTED: 'RATE_LIMITED',
  INTERNAL_ERROR: 'CORE_OPERATION_FAILED'
}

class MobileRateLimiter {
  private readonly buckets = new Map<string, number[]>()
  private readonly maxRequests: number
  private readonly windowMs: number
  private readonly now: () => Date

  constructor(options: { maxRequests?: number; windowMs?: number }, now: () => Date) {
    this.maxRequests = Math.max(1, Math.floor(options.maxRequests ?? 120))
    this.windowMs = Math.max(1, Math.floor(options.windowMs ?? 60_000))
    this.now = now
  }

  retryAfter(keys: readonly string[]): number {
    const current = this.now().getTime()
    const cutoff = current - this.windowMs
    const active: Array<{ key: string; entries: number[] }> = []
    for (const key of keys) {
      const entries = (this.buckets.get(key) ?? []).filter((timestamp) => timestamp > cutoff)
      if (entries.length >= this.maxRequests) {
        const oldest = entries[0] ?? current
        return Math.max(1, Math.ceil((oldest + this.windowMs - current) / 1000))
      }
      active.push({ key, entries })
    }
    for (const bucket of active) {
      bucket.entries.push(current)
      this.buckets.set(bucket.key, bucket.entries)
    }
    return 0
  }
}

function parseWith<T>(
  validator: (value: unknown) => MobileValidationResult<T>,
  value: unknown
): T {
  const parsed = validator(value)
  if (!parsed.ok) throw new MobileHttpError('VALIDATION_ERROR', MOBILE_ERROR_DEFAULT_MESSAGES.VALIDATION_ERROR)
  return parsed.value
}

function sanitizeCoreFailure(error: unknown): MobileHttpError {
  if (error instanceof MobileHttpError) return error
  if (error instanceof MobileCoreTimeoutError) {
    return new MobileHttpError('HOST_UNAVAILABLE', MOBILE_ERROR_DEFAULT_MESSAGES.HOST_UNAVAILABLE)
  }
  if (error instanceof MobileCoreUnavailableError) {
    return new MobileHttpError('HOST_UNAVAILABLE', MOBILE_ERROR_DEFAULT_MESSAGES.HOST_UNAVAILABLE)
  }
  const candidate = error as { code?: unknown; details?: unknown } | null
  const coreCode = candidate && typeof candidate.code === 'string' ? candidate.code : ''
  const mapped = CORE_ERROR_CODE_MAP[coreCode]
  if (!mapped) {
    return new MobileHttpError('CORE_OPERATION_FAILED', MOBILE_ERROR_DEFAULT_MESSAGES.CORE_OPERATION_FAILED)
  }
  if (mapped === 'REVISION_CONFLICT') {
    const details = candidate?.details as { currentRevision?: unknown } | undefined
    const currentRevision =
      details && typeof details.currentRevision === 'number' && Number.isSafeInteger(details.currentRevision) && details.currentRevision >= 1
        ? details.currentRevision
        : undefined
    return new MobileHttpError(
      mapped,
      MOBILE_ERROR_DEFAULT_MESSAGES.REVISION_CONFLICT,
      currentRevision === undefined ? {} : { details: { currentRevision } }
    )
  }
  if (mapped === 'RATE_LIMITED') {
    return new MobileHttpError(mapped, MOBILE_ERROR_DEFAULT_MESSAGES.RATE_LIMITED, {
      retryAfterSeconds: 60
    })
  }
  return new MobileHttpError(mapped, MOBILE_ERROR_DEFAULT_MESSAGES[mapped])
}

/**
 * 在唯一 Fastify HTTPS 实例上注册 1.0.0 冻结的移动 REST 端点。
 * - 每个设备端点在业务调用前重新鉴权、检查能力、限流；非配对路由要求独立 Bearer Token。
 * - 业务读写只经 `MobileCoreClient`（Core 移动门面）；Gateway 不访问 SQLite/Repository。
 * - 请求体/查询/路径严格校验，允许字段与上限来自 @flowtask/mobile-contracts。
 * - 成功响应二次校验契约 DTO 与 1 MiB 上限；错误统一脱敏错误包，不回显内部异常、堆栈、路径或秘密。
 */
export function registerMobileApiRoutes(
  app: FastifyInstance,
  services: MobileApiServices
): MobileEventHub {
  const requestIds = new WeakMap<FastifyRequest, string>()
  const requestIdOf = (request: FastifyRequest): string => {
    let id = requestIds.get(request)
    if (!id) {
      id = `req_${randomUUID()}`
      requestIds.set(request, id)
    }
    return id
  }
  const now = services.now ?? (() => new Date())
  const limiter = new MobileRateLimiter(services.rateLimit ?? {}, now)
  const coreTimeoutMs = Math.max(1, Math.floor(services.coreTimeoutMs ?? 15_000))
  const implemented = new Set<MobileCapability>(
    services.implementedCapabilities ?? IMPLEMENTED_MOBILE_CAPABILITIES
  )
  const logger = services.logger

  const sendError = (reply: FastifyReply, requestId: string, body: MobileApiErrorBody): void => {
    reply
      .code(MOBILE_ERROR_STATUS_BY_CODE[body.code])
      .header(MOBILE_HTTP_HEADERS.requestId, requestId)
      .header(MOBILE_HTTP_HEADERS.contentType, 'application/json; charset=utf-8')
    if (body.retryAfterSeconds !== undefined) {
      reply.header(MOBILE_HTTP_HEADERS.retryAfter, String(body.retryAfterSeconds))
    }
    const error: Record<string, unknown> = {
      code: body.code,
      message: body.message,
      requestId
    }
    if (body.details && Object.keys(body.details).length > 0) error.details = body.details
    reply.send({ error })
  }
  const identityOrUnavailable = async (): Promise<Pick<MobileGatewayCaIdentity, 'serverId' | 'caFingerprint'>> => {
    try {
      return await services.getIdentity()
    } catch {
      throw new MobileHttpError('HOST_UNAVAILABLE', '主机身份暂不可用')
    }
  }
  const authorize = (request: FastifyRequest, required: MobileCapability): MobileAuthorizedDevice => {
    const context = services.access.authorizeRequest(request.headers.authorization, required, {
      remoteAddress: request.ip
    })
    const retryAfter = limiter.retryAfter([
      `device:${context.device.id}`,
      `ip:${request.ip}`
    ])
    if (retryAfter > 0) {
      logger?.log('gateway.rate_limited', {
        action: 'rate_limit',
        result: 'denied',
        deviceId: context.device.id,
        remoteAddress: request.ip
      })
      throw new MobileHttpError('RATE_LIMITED', MOBILE_ERROR_DEFAULT_MESSAGES.RATE_LIMITED, {
        retryAfterSeconds: retryAfter
      })
    }
    return context
  }
  const coreOrUnavailable = (): MobileCoreClient => {
    if (!services.core) {
      throw new MobileHttpError('HOST_UNAVAILABLE', MOBILE_ERROR_DEFAULT_MESSAGES.HOST_UNAVAILABLE)
    }
    return services.core
  }
  const actorOf = (context: MobileAuthorizedDevice): MobileCoreActor => ({
    deviceId: context.device.id,
    deviceName: context.device.name
  })
  const callCore = async <T>(
    operation: () => Promise<T>,
    options: { uncertainOnTimeout: boolean }
  ): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new MobileCoreTimeoutError()), coreTimeoutMs)
        if (typeof (timer as { unref?: () => void }).unref === 'function') {
          ;(timer as { unref: () => void }).unref()
        }
      })
      return await Promise.race([Promise.resolve().then(operation), timeout])
    } catch (error) {
      if (error instanceof MobileHttpError) throw error
      if (error instanceof MobileCoreTimeoutError && options.uncertainOnTimeout) {
        throw new MobileHttpError('RESULT_UNCERTAIN', MOBILE_ERROR_DEFAULT_MESSAGES.RESULT_UNCERTAIN)
      }
      throw sanitizeCoreFailure(error)
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }
  const sendValidated = <T>(
    reply: FastifyReply,
    status: number,
    validator: (value: unknown) => MobileValidationResult<T>,
    value: unknown
  ): T => {
    const parsed = validator(value)
    if (!parsed.ok) {
      throw new MobileHttpError('CORE_OPERATION_FAILED', MOBILE_ERROR_DEFAULT_MESSAGES.CORE_OPERATION_FAILED)
    }
    let size: number
    try {
      const serialized = JSON.stringify(parsed.value)
      if (typeof serialized !== 'string') {
        throw new Error('invalid response payload')
      }
      size = Buffer.byteLength(serialized, 'utf8')
    } catch {
      throw new MobileHttpError('CORE_OPERATION_FAILED', MOBILE_ERROR_DEFAULT_MESSAGES.CORE_OPERATION_FAILED)
    }
    if (size > MOBILE_LIMITS.responseBodyBytes) {
      throw new MobileHttpError('RESPONSE_TOO_LARGE', MOBILE_ERROR_DEFAULT_MESSAGES.RESPONSE_TOO_LARGE)
    }
    reply.code(status)
    return parsed.value
  }
  const requireIdempotencyKey = (request: FastifyRequest): string => {
    const raw = request.headers[MOBILE_HTTP_HEADERS.idempotencyKey.toLowerCase()]
    if (typeof raw !== 'string' || !isValidMobileIdempotencyKey(raw)) {
      throw new MobileHttpError('VALIDATION_ERROR', MOBILE_ERROR_DEFAULT_MESSAGES.VALIDATION_ERROR)
    }
    return raw
  }
  const requirePathUuid = (params: unknown, name: string): string => {
    const value = params && typeof params === 'object' ? (params as Record<string, unknown>)[name] : undefined
    if (!isMobileUuid(value)) {
      throw new MobileHttpError('VALIDATION_ERROR', MOBILE_ERROR_DEFAULT_MESSAGES.VALIDATION_ERROR)
    }
    return value
  }

  app.addHook('onRequest', async (request, reply) => {
    const id = `req_${randomUUID()}`
    requestIds.set(request, id)
    reply.header(MOBILE_HTTP_HEADERS.requestId, id)
  })
  app.setNotFoundHandler((request, reply) => {
    sendError(reply, requestIdOf(request), {
      code: 'NOT_FOUND',
      message: '接口不存在'
    })
  })
  app.setErrorHandler((error: FastifyError | Error, request, reply) => {
    const requestId = requestIdOf(request)
    if (error instanceof MobileHttpError) {
      sendError(reply, requestId, {
        code: error.code,
        message: error.message,
        ...(error.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: error.retryAfterSeconds }),
        ...(error.details === undefined ? {} : { details: error.details })
      })
      return
    }
    if (error instanceof MobileGatewayError) {
      const mapped = GATEWAY_ERROR_MAP[error.code]
      if (mapped) {
        if (error.code === 'RATE_LIMITED') {
          logger?.log('gateway.rate_limited', {
            action: 'rate_limit',
            result: 'denied',
            remoteAddress: request.ip
          })
        }
        sendError(reply, requestId, mapped)
        return
      }
    }
    const statusCode = (error as FastifyError).statusCode
    if (statusCode === 413) {
      sendError(reply, requestId, {
        code: 'REQUEST_TOO_LARGE',
        message: '请求体超过大小限制'
      })
      return
    }
    if (statusCode !== undefined && statusCode >= 400 && statusCode < 500) {
      sendError(reply, requestId, INVALID_REQUEST_ERROR)
      return
    }
    sendError(reply, requestId, FALLBACK_ERROR)
  })

  const registerQuery = <TQuery, TResult>(
    method: 'GET',
    path: string,
    capability: MobileCapability,
    queryValidator: (value: unknown) => MobileValidationResult<TQuery>,
    responseValidator: (value: unknown) => MobileValidationResult<TResult>,
    handler: (
      context: MobileAuthorizedDevice,
      query: TQuery,
      params: Record<string, unknown>,
      core: MobileCoreClient
    ) => Promise<TResult>
  ): void => {
    app.route({
      method,
      url: '/mobile/v1' + path,
      handler: async (request, reply) => {
        const context = authorize(request, capability)
        const query = parseWith(queryValidator, request.query)
        const core = coreOrUnavailable()
        const value = await callCore(
          () =>
            handler(
              context,
              query,
              (request.params ?? {}) as Record<string, unknown>,
              core
            ),
          { uncertainOnTimeout: false }
        )
        return sendValidated(reply, 200, responseValidator, value)
      }
    })
  }

  const registerIdempotentWrite = <TBody, TResult>(
    path: string,
    capability: MobileCapability,
    bodyValidator: (value: unknown) => MobileValidationResult<TBody>,
    responseValidator: (value: unknown) => MobileValidationResult<TResult>,
    status: number,
    handler: (
      context: MobileAuthorizedDevice,
      body: TBody,
      params: Record<string, unknown>,
      idempotencyKey: string,
      core: MobileCoreClient
    ) => Promise<MobileCoreIdempotentResult<TResult>>
  ): void => {
    app.post('/mobile/v1' + path, async (request, reply) => {
      const context = authorize(request, capability)
      parseWith(validateMobileEmptyQuery, request.query)
      const body = parseWith(bodyValidator, request.body)
      const idempotencyKey = requireIdempotencyKey(request)
      const core = coreOrUnavailable()
      const write = await callCore(
        () =>
          handler(
            context,
            body,
            (request.params ?? {}) as Record<string, unknown>,
            idempotencyKey,
            core
          ),
        { uncertainOnTimeout: true }
      )
      if (write.statusCode !== status) {
        throw new MobileHttpError(
          'CORE_OPERATION_FAILED',
          MOBILE_ERROR_DEFAULT_MESSAGES.CORE_OPERATION_FAILED
        )
      }
      if (write.replayed) {
        reply.header(MOBILE_HTTP_HEADERS.idempotencyReplayed, 'true')
      }
      return sendValidated(reply, status, responseValidator, write.result)
    })
  }

  // ---------------------------------------------------------------------------
  // 配对、连接与当前设备（保持 M1 冻结行为）
  // ---------------------------------------------------------------------------

  app.post('/mobile/v1/pairing/requests', async (request, reply) => {
    parseWith(validateMobileEmptyQuery, request.query)
    const parsed = parseWith(validateMobilePairingRequest, request.body)
    const created = await services.pairing.submitRequest({
      challengeId: parsed.challengeId,
      challengeSecret: parsed.challengeSecret,
      device: parsed.device,
      clientIp: request.ip
    })
    return sendValidated(reply, 202, validateMobilePairingCreatedResponse, created)
  })

  app.post<{ Params: { requestId: string } }>(
    '/mobile/v1/pairing/requests/:requestId/claim',
    async (request, reply) => {
      const requestId = request.params.requestId
      if (typeof requestId !== 'string' || requestId.length < 1 || requestId.length > 100) {
        throw new MobileHttpError('VALIDATION_ERROR', '请求参数无效')
      }
      parseWith(validateMobileEmptyQuery, request.query)
      const parsed = parseWith(validateMobileClaimRequest, request.body)
      const result = await services.pairing.claimRequest({
        requestId,
        pollSecret: parsed.pollSecret,
        clientIp: request.ip
      })
      // 领取成功只投影冻结 DTO 字段；设备公开记录中的内部字段不进入响应。
      const response = result.status === 'approved'
        ? {
            status: 'approved' as const,
            deviceId: result.deviceId,
            token: result.token,
            device: {
              id: result.device.id,
              name: result.device.name,
              platform: result.device.platform,
              createdAt: result.device.createdAt,
              expiresAt: result.device.expiresAt
            },
            permissions: [...result.permissions],
            expiresAt: result.expiresAt
          }
        : result
      return sendValidated(
        reply,
        result.status === 'approved' ? 200 : 202,
        validateMobileClaimResponse,
        response
      )
    }
  )

  app.get('/mobile/v1/connection', async (request, reply) => {
    const context = authorize(request, 'device:read')
    parseWith(validateMobileEmptyQuery, request.query)
    const identity = await identityOrUnavailable()
    const capabilities = context.permissions.filter((capability) => implemented.has(capability))
    const response = {
      status: 'connected' as const,
      serverId: identity.serverId,
      serverName: services.serverName,
      apiVersion: 1 as const,
      desktopVersion: services.desktopVersion,
      serverTime: now().toISOString(),
      capabilities
    }
    return sendValidated(reply, 200, validateMobileConnectionResponse, response)
  })

  app.get('/mobile/v1/device', async (request, reply) => {
    const context = authorize(request, 'device:read')
    parseWith(validateMobileEmptyQuery, request.query)
    const identity = await identityOrUnavailable()
    const response = {
      device: {
        id: context.device.id,
        name: context.device.name,
        platform: context.device.platform,
        createdAt: context.device.createdAt,
        expiresAt: context.device.expiresAt
      },
      permissions: [...context.permissions],
      server: {
        serverId: identity.serverId,
        serverName: services.serverName,
        apiVersion: 1 as const,
        desktopVersion: services.desktopVersion
      },
      serverTime: now().toISOString()
    }
    return sendValidated(reply, 200, validateMobileDeviceResponse, response)
  })

  app.delete('/mobile/v1/device', async (request, reply) => {
    const context = authorize(request, 'device:revoke-self')
    parseWith(validateMobileEmptyQuery, request.query)
    if (
      request.body !== undefined &&
      request.body !== null &&
      (typeof request.body !== 'object' ||
        Array.isArray(request.body) ||
        Object.keys(request.body as Record<string, unknown>).length > 0)
    ) {
      throw new MobileHttpError('VALIDATION_ERROR', '请求参数无效')
    }
    await services.access.revokeSelf(context)
    reply.code(204).send()
  })

  // ---------------------------------------------------------------------------
  // 首页、关注项与动态
  // ---------------------------------------------------------------------------

  registerQuery(
    'GET',
    '/dashboard',
    'dashboard:read',
    validateMobileEmptyQuery,
    validateMobileDashboardResponse,
    (context, _query, _params, core) => core.getDashboard(context.permissions)
  )
  registerQuery(
    'GET',
    '/dashboard/attention',
    'dashboard:read',
    validateMobileAttentionQuery,
    validateMobileAttentionPage,
    (context, query, _params, core) => core.getAttention(context.permissions, query)
  )
  registerQuery(
    'GET',
    '/activity',
    'activity:read',
    validateMobileActivityQuery,
    validateMobileActivityPage,
    (context, query, _params, core) => core.getActivities(context.permissions, query)
  )

  // ---------------------------------------------------------------------------
  // 任务
  // ---------------------------------------------------------------------------

  registerQuery(
    'GET',
    '/tasks',
    'tasks:read',
    validateMobileTaskListQuery,
    validateMobileTaskPage,
    (context, query, _params, core) => core.listTasks(context.permissions, query)
  )
  registerQuery(
    'GET',
    '/tasks/tree',
    'tasks:read',
    validateMobileTaskTreeQuery,
    validateMobileTaskTreeResponse,
    (context, query, _params, core) => core.getTaskTree(context.permissions, query)
  )
  registerQuery(
    'GET',
    '/tasks/:id',
    'tasks:read',
    validateMobileEmptyQuery,
    validateMobileTaskDetail,
    (context, _query, params, core) =>
      core.getTaskDetail(context.permissions, requirePathUuid(params, 'id'))
  )
  registerIdempotentWrite(
    '/tasks',
    'tasks:create',
    validateMobileCreateTaskRequest,
    validateMobileTaskSummary,
    201,
    (context, body, _params, idempotencyKey, core) =>
      core.createTask(actorOf(context), body, idempotencyKey)
  )
  app.patch('/mobile/v1/tasks/:id', async (request, reply) => {
    const context = authorize(request, 'tasks:update')
    parseWith(validateMobileEmptyQuery, request.query)
    const body = parseWith(validateMobileUpdateTaskRequest, request.body)
    const taskId = requirePathUuid(request.params, 'id')
    const core = coreOrUnavailable()
    const result = await callCore(
      () => core.updateTask(actorOf(context), taskId, body),
      { uncertainOnTimeout: true }
    )
    return sendValidated(reply, 200, validateMobileTaskSummary, result)
  })
  registerIdempotentWrite(
    '/tasks/:id/progress',
    'tasks:progress',
    validateMobileTaskProgressRequest,
    validateMobileTaskSummary,
    200,
    (context, body, params, idempotencyKey, core) =>
      core.reportTaskProgress(
        actorOf(context),
        requirePathUuid(params, 'id'),
        body,
        idempotencyKey
      )
  )

  // ---------------------------------------------------------------------------
  // 问题与证据
  // ---------------------------------------------------------------------------

  registerQuery(
    'GET',
    '/issues',
    'issues:read',
    validateMobileIssueListQuery,
    validateMobileIssuePage,
    (context, query, _params, core) => core.listIssues(context.permissions, query)
  )
  registerQuery(
    'GET',
    '/issues/:id',
    'issues:read',
    validateMobileEmptyQuery,
    validateMobileIssueDetail,
    (context, _query, params, core) =>
      core.getIssueDetail(context.permissions, requirePathUuid(params, 'id'))
  )
  registerIdempotentWrite(
    '/issues',
    'issues:create',
    validateMobileCreateIssueRequest,
    validateMobileIssueDetail,
    201,
    (context, body, _params, idempotencyKey, core) =>
      core.createIssue(actorOf(context), body, idempotencyKey)
  )
  registerQuery(
    'GET',
    '/tasks/:id/evidence',
    'evidence:read',
    validateMobileEvidencePageQuery,
    validateMobileEvidencePage,
    (context, query, params, core) =>
      core.listEvidence(
        context.permissions,
        requirePathUuid(params, 'id'),
        query
      )
  )
  registerIdempotentWrite(
    '/tasks/:id/evidence',
    'evidence:create',
    validateMobileCreateEvidenceRequest,
    validateMobileEvidenceItem,
    201,
    (context, body, params, idempotencyKey, core) =>
      core.createEvidence(
        actorOf(context),
        requirePathUuid(params, 'id'),
        body,
        idempotencyKey
      )
  )
  registerQuery(
    'GET',
    '/tasks/:id/git-commits',
    'evidence:read',
    validateMobileGitCommitListQuery,
    validateMobileGitCommitListResponse,
    (context, query, params, core) =>
      core.listGitCommits(context.permissions, requirePathUuid(params, 'id'), query)
  )

  // ---------------------------------------------------------------------------
  // 运行只读（认知会话/周期）
  // ---------------------------------------------------------------------------

  registerQuery(
    'GET',
    '/cognitive/sessions',
    'runs:read',
    validateMobileCognitiveSessionsQuery,
    validateMobileCognitiveSessionPage,
    (context, query, _params, core) => core.listCognitiveSessions(context.permissions, query)
  )
  registerQuery(
    'GET',
    '/cognitive/sessions/:id',
    'runs:read',
    validateMobileEmptyQuery,
    validateMobileCognitiveSessionDetail,
    (context, _query, params, core) =>
      core.getCognitiveSessionDetail(context.permissions, requirePathUuid(params, 'id'))
  )
  registerQuery(
    'GET',
    '/cognitive/sessions/:id/cycles',
    'runs:read',
    validateMobileCognitiveCyclesQuery,
    validateMobileCognitiveCyclePage,
    (context, query, params, core) =>
      core.listCognitiveCycles(
        context.permissions,
        requirePathUuid(params, 'id'),
        query
      )
  )

  // ---------------------------------------------------------------------------
  // Gate 只读
  // ---------------------------------------------------------------------------

  registerQuery(
    'GET',
    '/tasks/:id/delivery-gate',
    'gates:read',
    validateMobileEmptyQuery,
    validateMobileDeliveryGateOverview,
    (context, _query, params, core) =>
      core.getTaskDeliveryGate(context.permissions, requirePathUuid(params, 'id'))
  )
  registerQuery(
    'GET',
    '/tasks/:id/delivery-gate/runs',
    'gates:read',
    validateMobileDeliveryGateRunsQuery,
    validateMobileDeliveryGateRunsResponse,
    (context, query, params, core) =>
      core.listDeliveryGateRuns(context.permissions, requirePathUuid(params, 'id'), query)
  )
  registerQuery(
    'GET',
    '/delivery-gates/runs/:runId',
    'gates:read',
    validateMobileEmptyQuery,
    validateMobileDeliveryGateRunDetail,
    (context, _query, params, core) =>
      core.getDeliveryGateRunDetail(context.permissions, requirePathUuid(params, 'runId'))
  )

  // ---------------------------------------------------------------------------
  // 审计只读
  // ---------------------------------------------------------------------------

  registerQuery(
    'GET',
    '/audit',
    'audit:read',
    validateMobileAuditQuery,
    validateMobileAuditPage,
    (context, query, _params, core) => core.listAudit(context.permissions, query)
  )
  registerQuery(
    'GET',
    '/audit/:id',
    'audit:read',
    validateMobileEmptyQuery,
    validateMobileAuditItem,
    (context, _query, params, core) =>
      core.getAuditDetail(context.permissions, requirePathUuid(params, 'id'))
  )

  return attachMobileEventChannel(app, {
    access: services.access,
    ...(services.logger ? { logger: services.logger } : {}),
    now,
    ...(services.eventLimits ? { limits: services.eventLimits } : {})
  })
}
