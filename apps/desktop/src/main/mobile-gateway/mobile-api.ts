import { randomUUID } from 'node:crypto'
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import {
  MOBILE_ERROR_DEFAULT_MESSAGES,
  MOBILE_ERROR_STATUS_BY_CODE,
  MOBILE_HTTP_HEADERS,
  validateMobileClaimRequest,
  validateMobilePairingRequest,
  type MobileConnectionResponse,
  type MobileDeviceResponse,
  type MobileErrorCode
} from '@flowtask/mobile-contracts'
import type { MobileDeviceAccessService, MobileAuthorizedDevice } from './access'
import {
  IMPLEMENTED_MOBILE_CAPABILITIES,
  type MobileCapability
} from './capabilities'
import type { MobilePairingService } from './pairing'
import type { MobileGatewayCaIdentity } from './tls'
import { MobileGatewayError, type MobileGatewayErrorCode } from './types'

export interface MobileApiServices {
  pairing: MobilePairingService
  access: MobileDeviceAccessService
  getIdentity: () => Promise<Pick<MobileGatewayCaIdentity, 'serverId' | 'caFingerprint'>>
  desktopVersion: string
  serverName: string
  implementedCapabilities?: readonly MobileCapability[]
  now?: () => Date
}

interface MobileApiErrorBody {
  code: MobileErrorCode
  message: string
  retryAfterSeconds?: number
}

class MobileHttpError extends Error {
  readonly code: MobileErrorCode

  constructor(code: MobileErrorCode, message: string) {
    super(message)
    this.code = code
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

/**
 * 在唯一 Fastify HTTPS 实例上注册 M1 冻结的配对/设备端点。
 * - 只读/设备端点每次调用都会经 access.authorizeRequest 重新鉴权。
 * - 请求 Schema、错误码 HTTP 状态与响应头名称来自 @flowtask/mobile-contracts；
 *   响应对象使用同一契约 DTO 类型，禁止额外内部字段进入序列化结果。
 * - 配对请求与领取只返回契约字段；错误统一为安全错误包，不回显内部异常。
 * - JSON 解析错误、未知字段、超限与不存在路由均由统一错误/404 处理器脱敏。
 */
export function registerMobileApiRoutes(
  app: FastifyInstance,
  services: MobileApiServices
): void {
  const requestIds = new WeakMap<FastifyRequest, string>()
  const requestIdOf = (request: FastifyRequest): string => {
    let id = requestIds.get(request)
    if (!id) {
      id = `req_${randomUUID()}`
      requestIds.set(request, id)
    }
    return id
  }
  const sendError = (reply: FastifyReply, requestId: string, body: MobileApiErrorBody): void => {
    reply
      .code(MOBILE_ERROR_STATUS_BY_CODE[body.code])
      .header(MOBILE_HTTP_HEADERS.requestId, requestId)
      .header(MOBILE_HTTP_HEADERS.contentType, 'application/json; charset=utf-8')
    if (body.retryAfterSeconds !== undefined) {
      reply.header(MOBILE_HTTP_HEADERS.retryAfter, String(body.retryAfterSeconds))
    }
    reply.send({ error: { code: body.code, message: body.message, requestId } })
  }
  const identityOrUnavailable = async (): Promise<Pick<MobileGatewayCaIdentity, 'serverId' | 'caFingerprint'>> => {
    try {
      return await services.getIdentity()
    } catch {
      throw new MobileHttpError('HOST_UNAVAILABLE', '主机身份暂不可用')
    }
  }
  const authorize = (
    request: FastifyRequest,
    required: MobileCapability
  ): MobileAuthorizedDevice =>
    services.access.authorizeRequest(request.headers.authorization, required, {
      remoteAddress: request.ip
    })
  const now = services.now ?? (() => new Date())
  const implemented = new Set<MobileCapability>(
    services.implementedCapabilities ?? IMPLEMENTED_MOBILE_CAPABILITIES
  )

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
        message: error.message
      })
      return
    }
    if (error instanceof MobileGatewayError) {
      const mapped = GATEWAY_ERROR_MAP[error.code]
      if (mapped) {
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

  app.post('/mobile/v1/pairing/requests', async (request, reply) => {
    const parsed = validateMobilePairingRequest(request.body)
    if (!parsed.ok) throw new MobileHttpError('VALIDATION_ERROR', '请求参数无效')
    const created = await services.pairing.submitRequest({
      challengeId: parsed.value.challengeId,
      challengeSecret: parsed.value.challengeSecret,
      device: parsed.value.device,
      clientIp: request.ip
    })
    reply.code(202)
    return created
  })

  app.post<{ Params: { requestId: string } }>(
    '/mobile/v1/pairing/requests/:requestId/claim',
    async (request, reply) => {
      const requestId = request.params.requestId
      if (typeof requestId !== 'string' || requestId.length < 1 || requestId.length > 100) {
        throw new MobileHttpError('VALIDATION_ERROR', '请求参数无效')
      }
      const parsed = validateMobileClaimRequest(request.body)
      if (!parsed.ok) throw new MobileHttpError('VALIDATION_ERROR', '请求参数无效')
      const result = await services.pairing.claimRequest({
        requestId,
        pollSecret: parsed.value.pollSecret,
        clientIp: request.ip
      })
      reply.code(result.status === 'approved' ? 200 : 202)
      return result
    }
  )

  app.get('/mobile/v1/connection', async (request) => {
    const context = authorize(request, 'device:read')
    const identity = await identityOrUnavailable()
    const capabilities = context.permissions.filter((capability) => implemented.has(capability))
    const response: MobileConnectionResponse = {
      status: 'connected',
      serverId: identity.serverId,
      serverName: services.serverName,
      apiVersion: 1,
      desktopVersion: services.desktopVersion,
      serverTime: now().toISOString(),
      capabilities
    }
    return response
  })

  app.get('/mobile/v1/device', async (request) => {
    const context = authorize(request, 'device:read')
    const identity = await identityOrUnavailable()
    const response: MobileDeviceResponse = {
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
        apiVersion: 1,
        desktopVersion: services.desktopVersion
      },
      serverTime: now().toISOString()
    }
    return response
  })

  app.delete('/mobile/v1/device', async (request, reply) => {
    const context = authorize(request, 'device:revoke-self')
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
}
