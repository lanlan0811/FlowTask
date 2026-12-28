import { randomUUID } from 'node:crypto'
import { STATUS_CODES, type IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import type { FastifyInstance } from 'fastify'
import { WebSocket, WebSocketServer, type RawData } from 'ws'
import type { DomainEvent } from '@flowtask/contracts'
import {
  MOBILE_ERROR_DEFAULT_MESSAGES,
  MOBILE_ERROR_STATUS_BY_CODE,
  MOBILE_EVENT_RESOURCE_TYPES,
  MOBILE_WEBSOCKET_PATH,
  MOBILE_WS_CLOSE_CODES,
  canReceiveMobileEvent,
  isMobileIsoDateTime,
  isMobileUuid,
  validateMobileEventNotification,
  type MobileCapability,
  type MobileErrorCode,
  type MobileEventName,
  type MobileEventNotification
} from '@flowtask/mobile-contracts'
import type { MobileAuthorizedDevice, MobileDeviceAccessService } from './access'
import type { MobileGatewayConnection } from './connections'
import type { MobileGatewayLogger } from './logger'
import { MobileGatewayError } from './types'

/**
 * M2-05 WSS 传输边界（主进程测试可覆盖，手机客户端不可配置）。
 * - 单条入站/出站消息 4 KiB；入站仅允许协议级 ping/pong/close。
 * - 每设备最多 3 条连接，全局最多 64 条连接；超限在升级前返回 429。
 * - 心跳 30 秒，90 秒无任何活动（含 pong）以 1008 关闭。
 * - 慢客户端待发送缓冲超过 64 KiB 时断开，防止内存被无界占用。
 */
export const MOBILE_WS_LIMITS = {
  inboundMessageMaxBytes: 4096,
  outboundMessageMaxBytes: 4096,
  maxConnectionsPerDevice: 3,
  maxTotalConnections: 64,
  heartbeatIntervalMs: 30_000,
  idleTimeoutMs: 90_000,
  maxBufferedOutboundBytes: 64 * 1024,
  maxResourceIdsPerDomainEvent: 50
} as const

export interface MobileEventLimitOptions {
  inboundMessageMaxBytes?: number
  outboundMessageMaxBytes?: number
  maxConnectionsPerDevice?: number
  maxTotalConnections?: number
  heartbeatIntervalMs?: number
  idleTimeoutMs?: number
  maxBufferedOutboundBytes?: number
  maxResourceIdsPerDomainEvent?: number
}

export interface MobileEventChannelOptions {
  access: MobileDeviceAccessService
  logger?: MobileGatewayLogger
  now?: () => Date
  limits?: MobileEventLimitOptions
}

interface ResolvedEventLimits {
  inboundMessageMaxBytes: number
  outboundMessageMaxBytes: number
  maxConnectionsPerDevice: number
  maxTotalConnections: number
  heartbeatIntervalMs: number
  idleTimeoutMs: number
  maxBufferedOutboundBytes: number
  maxResourceIdsPerDomainEvent: number
}

interface EventConnectionState {
  ws: WebSocket
  context: MobileAuthorizedDevice
  permissions: MobileCapability[]
  lastActivityMs: number
  timer: NodeJS.Timeout | null
  unregister: (() => void) | null
  cleaned: boolean
}

const DOMAIN_EVENT_TO_MOBILE: Partial<Record<DomainEvent['type'], MobileEventName>> = {
  'tasks.changed': 'task.changed',
  'issues.changed': 'issue.changed',
  'evidence.changed': 'evidence.changed',
  'git.changed': 'git.changed',
  'cognitive.changed': 'cognitive.changed',
  'delivery_gate.changed': 'delivery_gate.changed'
}

function positiveInteger(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback
  return Math.max(1, Math.floor(value))
}

function resolveLimits(overrides: MobileEventLimitOptions = {}): ResolvedEventLimits {
  return {
    inboundMessageMaxBytes: positiveInteger(
      overrides.inboundMessageMaxBytes,
      MOBILE_WS_LIMITS.inboundMessageMaxBytes
    ),
    outboundMessageMaxBytes: positiveInteger(
      overrides.outboundMessageMaxBytes,
      MOBILE_WS_LIMITS.outboundMessageMaxBytes
    ),
    maxConnectionsPerDevice: positiveInteger(
      overrides.maxConnectionsPerDevice,
      MOBILE_WS_LIMITS.maxConnectionsPerDevice
    ),
    maxTotalConnections: positiveInteger(
      overrides.maxTotalConnections,
      MOBILE_WS_LIMITS.maxTotalConnections
    ),
    heartbeatIntervalMs: positiveInteger(
      overrides.heartbeatIntervalMs,
      MOBILE_WS_LIMITS.heartbeatIntervalMs
    ),
    idleTimeoutMs: positiveInteger(overrides.idleTimeoutMs, MOBILE_WS_LIMITS.idleTimeoutMs),
    maxBufferedOutboundBytes: positiveInteger(
      overrides.maxBufferedOutboundBytes,
      MOBILE_WS_LIMITS.maxBufferedOutboundBytes
    ),
    maxResourceIdsPerDomainEvent: positiveInteger(
      overrides.maxResourceIdsPerDomainEvent,
      MOBILE_WS_LIMITS.maxResourceIdsPerDomainEvent
    )
  }
}

function affectedTaskIds(event: DomainEvent): string[] {
  if (Array.isArray(event.scopeTaskIds)) {
    return event.scopeTaskIds.length > 0 ? event.scopeTaskIds : []
  }
  return event.entityId ? [event.entityId] : []
}

function rawDataByteLength(data: RawData): number {
  if (typeof data === 'string') return Buffer.byteLength(data, 'utf8')
  if (Array.isArray(data)) return data.reduce((total, part) => total + part.byteLength, 0)
  return data.byteLength
}

/**
 * 将 Core 领域事件投影为移动端最小失效通知。
 * - 只映射共享契约中列出的 8 个事件；brainstorms/templates/logs/settings 不发送。
 * - 资源类通知固定 `type` → `resourceType`，`resourceId` 只使用 Core 事件中的实体或受影响 task 标识。
 * - 所有业务变更同时产生无载荷的 dashboard.changed / activity.changed，供对应只读页面刷新。
 * - 每次投影生成新的 UUID eventId；同时携带多个通知时避免客户端按 eventId 去重误丢其他类型。
 */
export function projectMobileEventNotifications(
  event: DomainEvent,
  now: Date = new Date(),
  maxResourceIds: number = MOBILE_WS_LIMITS.maxResourceIdsPerDomainEvent
): MobileEventNotification[] {
  const mobileType = DOMAIN_EVENT_TO_MOBILE[event.type]
  if (!mobileType) return []
  const occurredAt = isMobileIsoDateTime(event.createdAt) ? event.createdAt : now.toISOString()
  const resourceType = MOBILE_EVENT_RESOURCE_TYPES[mobileType]
  const notifications: MobileEventNotification[] = []
  const limit = positiveInteger(maxResourceIds, MOBILE_WS_LIMITS.maxResourceIdsPerDomainEvent)
  if (resourceType !== null) {
    const candidates =
      mobileType === 'task.changed'
        ? affectedTaskIds(event)
        : event.entityId
          ? [event.entityId]
          : []
    const seen = new Set<string>()
    for (const candidate of candidates) {
      if (!isMobileUuid(candidate) || seen.has(candidate)) continue
      seen.add(candidate)
      notifications.push({
        eventId: randomUUID(),
        type: mobileType,
        resourceType,
        resourceId: candidate,
        occurredAt
      })
      if (seen.size >= limit) break
    }
  }
  notifications.push({
    eventId: randomUUID(),
    type: 'dashboard.changed',
    resourceType: null,
    resourceId: null,
    occurredAt
  })
  notifications.push({
    eventId: randomUUID(),
    type: 'activity.changed',
    resourceType: null,
    resourceId: null,
    occurredAt
  })
  return notifications
}

function samePermissions(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

function handshakeError(error: unknown): MobileErrorCode {
  if (!(error instanceof MobileGatewayError)) return 'CORE_OPERATION_FAILED'
  switch (error.code) {
    case 'UNAUTHENTICATED':
      return 'UNAUTHENTICATED'
    case 'DEVICE_REVOKED':
      return 'DEVICE_REVOKED'
    case 'INSUFFICIENT_PERMISSION':
      return 'INSUFFICIENT_PERMISSION'
    case 'INVALID_REQUEST':
      return 'VALIDATION_ERROR'
    case 'RATE_LIMITED':
      return 'RATE_LIMITED'
    default:
      return 'CORE_OPERATION_FAILED'
  }
}

function rejectUpgrade(
  socket: Duplex,
  code: MobileErrorCode,
  retryAfterSeconds?: number
): void {
  const status = MOBILE_ERROR_STATUS_BY_CODE[code]
  const requestId = `req_${randomUUID()}`
  const body = JSON.stringify({
    error: {
      code,
      message: MOBILE_ERROR_DEFAULT_MESSAGES[code],
      requestId
    }
  })
  const headers = [
    `HTTP/1.1 ${status} ${STATUS_CODES[status] ?? 'Error'}`,
    'Connection: close',
    'Content-Type: application/json; charset=utf-8',
    `Content-Length: ${Buffer.byteLength(body, 'utf8')}`,
    `X-Request-Id: ${requestId}`,
    'X-Content-Type-Options: nosniff',
    'Cache-Control: no-store',
    ...(retryAfterSeconds === undefined ? [] : [`Retry-After: ${retryAfterSeconds}`]),
    '',
    body
  ].join('\r\n')
  try {
    socket.end(headers)
  } catch {
    // 对端已断开时拒绝响应尽力而为
  }
}

/**
 * Gateway WSS 事件通道。仅持有已认证设备连接；不查询业务数据库、不保存事件回放。
 * 连接生命周期（撤销/到期/权限变化/关闭）由共享 MobileDeviceAccessService 驱动。
 */
export class MobileEventHub {
  private readonly access: MobileDeviceAccessService
  private readonly logger: MobileGatewayLogger | undefined
  private readonly now: () => Date
  private readonly limits: ResolvedEventLimits
  private readonly connections = new Set<EventConnectionState>()
  private wss: WebSocketServer | null = null
  private upgradeListener: ((request: IncomingMessage, socket: Duplex, head: Buffer) => void) | null =
    null

  constructor(options: MobileEventChannelOptions) {
    this.access = options.access
    this.logger = options.logger
    this.now = options.now ?? (() => new Date())
    this.limits = resolveLimits(options.limits)
  }

  get connectionCount(): number {
    return this.connections.size
  }

  attach(app: FastifyInstance): void {
    const wss = new WebSocketServer({
      noServer: true,
      clientTracking: false,
      perMessageDeflate: false,
      // 协议库硬帧上限只用于在应用层 4 KiB 校验前阻止无界帧；正常超限消息由下方以 1008 关闭。
      maxPayload: Math.max(this.limits.inboundMessageMaxBytes * 16, 64 * 1024)
    })
    this.wss = wss
    const listener = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
      this.handleUpgrade(request, socket, head)
    }
    this.upgradeListener = listener
    app.server.on('upgrade', listener)
    app.addHook('preClose', async () => {
      // Node 关闭 HTTPS server 前先关掉已升级的 WSS 套接字，避免 server.close 等待长连接。
      this.closeAll(MOBILE_WS_CLOSE_CODES.gatewayShutdown, 'gateway_shutdown')
    })
    app.addHook('onClose', async () => {
      app.server.off('upgrade', listener)
      if (this.upgradeListener === listener) this.upgradeListener = null
      this.closeAll(MOBILE_WS_CLOSE_CODES.gatewayShutdown, 'gateway_shutdown')
      this.wss = null
    })
  }

  /** 推送领域事件；任何投影/发送异常都不会影响 Core 写入或桌面主进程。 */
  publishDomainEvent(event: DomainEvent): void {
    if (this.connections.size === 0) return
    try {
      const raw = projectMobileEventNotifications(
        event,
        this.now(),
        this.limits.maxResourceIdsPerDomainEvent
      )
      if (raw.length === 0) return
      const prepared: Array<{ type: MobileEventName; payload: string }> = []
      for (const candidate of raw) {
        const parsed = validateMobileEventNotification(candidate)
        if (!parsed.ok) {
          this.logger?.log('gateway.ws.event_rejected', {
            action: 'event.project',
            result: 'rejected',
            reason: 'invalid_notification',
            protocol: 'wss'
          })
          continue
        }
        const payload = JSON.stringify(parsed.value)
        if (Buffer.byteLength(payload, 'utf8') > this.limits.outboundMessageMaxBytes) {
          this.logger?.log('gateway.ws.event_rejected', {
            action: 'event.project',
            result: 'rejected',
            reason: 'outbound_message_too_large',
            protocol: 'wss'
          })
          continue
        }
        prepared.push({ type: parsed.value.type, payload })
      }
      if (prepared.length === 0) return
      for (const state of [...this.connections]) {
        if (state.cleaned) continue
        let current: MobileAuthorizedDevice
        try {
          current = this.access.revalidateContext(state.context)
        } catch (error) {
          const permissionsChanged =
            error instanceof MobileGatewayError && error.code === 'INSUFFICIENT_PERMISSION'
          this.closeConnection(
            state,
            permissionsChanged
              ? MOBILE_WS_CLOSE_CODES.permissionsChanged
              : MOBILE_WS_CLOSE_CODES.revokedOrExpired,
            permissionsChanged ? 'permissions_changed' : 'device_revoked'
          )
          continue
        }
        if (!samePermissions(current.permissions, state.permissions)) {
          this.closeConnection(
            state,
            MOBILE_WS_CLOSE_CODES.permissionsChanged,
            'permissions_changed'
          )
          continue
        }
        for (const item of prepared) {
          if (!canReceiveMobileEvent(current.permissions, item.type)) continue
          this.sendPayload(state, item.payload)
        }
      }
    } catch {
      // 事件只是失效通知；投影/发送失败不能影响 Core 事务或桌面主进程。
      this.logger?.log('gateway.ws.event_rejected', {
        action: 'event.project',
        result: 'rejected',
        reason: 'projection_failed',
        protocol: 'wss'
      })
    }
  }

  closeAll(code: number, reason: string): void {
    for (const state of [...this.connections]) this.closeConnection(state, code, reason)
  }

  private handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    socket.on('error', () => undefined)
    try {
      const rawUrl = request.url ?? ''
      let url: URL
      try {
        url = new URL(rawUrl, 'https://mobile-gateway.local')
      } catch {
        this.reject(request, socket, 'VALIDATION_ERROR', 'invalid_url', 'INVALID_REQUEST')
        return
      }
      if (url.pathname !== MOBILE_WEBSOCKET_PATH) {
        this.reject(request, socket, 'NOT_FOUND', 'unknown_path', 'INVALID_REQUEST')
        return
      }
      if (request.method !== 'GET') {
        this.reject(request, socket, 'VALIDATION_ERROR', 'invalid_method', 'INVALID_REQUEST')
        return
      }
      let context: MobileAuthorizedDevice
      try {
        context = this.access.authorizeRequest(
          request.headers.authorization,
          'device:read',
          { remoteAddress: request.socket.remoteAddress }
        )
      } catch (error) {
        const code = handshakeError(error)
        const gatewayCode = error instanceof MobileGatewayError ? error.code : 'INVALID_REQUEST'
        this.logger?.log('gateway.ws.rejected', {
          action: 'ws.connect',
          result: 'rejected',
          errorCode: gatewayCode,
          reason: 'auth_failed',
          protocol: 'wss',
          ...(request.socket.remoteAddress
            ? { remoteAddress: request.socket.remoteAddress }
            : {})
        })
        rejectUpgrade(socket, code)
        return
      }
      if (url.search !== '') {
        this.reject(request, socket, 'VALIDATION_ERROR', 'query_not_allowed', 'INVALID_REQUEST', {
          deviceId: context.device.id
        })
        return
      }
      const limit = this.connectionLimitFor(context.device.id)
      if (limit !== null) {
        this.reject(request, socket, 'RATE_LIMITED', limit, 'RATE_LIMITED', {
          deviceId: context.device.id,
          retryAfterSeconds: 5
        })
        return
      }
      const wss = this.wss
      if (!wss) {
        this.reject(request, socket, 'HOST_UNAVAILABLE', 'channel_unavailable', 'START_FAILED', {
          deviceId: context.device.id
        })
        return
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        this.acceptConnection(ws, context, request)
      })
    } catch {
      this.logger?.log('gateway.ws.rejected', {
        action: 'ws.connect',
        result: 'rejected',
        errorCode: 'INVALID_REQUEST',
        reason: 'upgrade_failed',
        protocol: 'wss'
      })
      try {
        socket.destroy()
      } catch {
        // 对端已断开时清理尽力而为
      }
    }
  }

  private reject(
    request: IncomingMessage,
    socket: Duplex,
    code: MobileErrorCode,
    reason: string,
    gatewayCode: 'INVALID_REQUEST' | 'RATE_LIMITED' | 'START_FAILED',
    options: { deviceId?: string; retryAfterSeconds?: number } = {}
  ): void {
    this.logger?.log('gateway.ws.rejected', {
      action: 'ws.connect',
      result: 'rejected',
      errorCode: gatewayCode,
      reason,
      protocol: 'wss',
      ...(options.deviceId ? { deviceId: options.deviceId } : {}),
      ...(request.socket.remoteAddress ? { remoteAddress: request.socket.remoteAddress } : {})
    })
    rejectUpgrade(socket, code, options.retryAfterSeconds)
  }

  private connectionLimitFor(deviceId: string): string | null {
    if (this.connections.size >= this.limits.maxTotalConnections) {
      return 'connection_limit_total'
    }
    let forDevice = 0
    for (const state of this.connections) {
      if (!state.cleaned && state.context.device.id === deviceId) forDevice += 1
    }
    if (forDevice >= this.limits.maxConnectionsPerDevice) {
      return 'connection_limit_per_device'
    }
    return null
  }

  private acceptConnection(
    ws: WebSocket,
    context: MobileAuthorizedDevice,
    request: IncomingMessage
  ): void {
    const state: EventConnectionState = {
      ws,
      context,
      permissions: [...context.permissions],
      lastActivityMs: this.now().getTime(),
      timer: null,
      unregister: null,
      cleaned: false
    }
    this.connections.add(state)
    const connection: MobileGatewayConnection = {
      close: (code, reason) => {
        this.closeConnection(state, code, reason)
      }
    }
    ws.on('close', () => {
      this.cleanupState(state)
    })
    ws.on('error', () => {
      if (state.cleaned) return
      this.logger?.log('gateway.ws.transport_error', {
        action: 'ws.transport',
        result: 'failed',
        reason: 'socket_error',
        deviceId: context.device.id,
        protocol: 'wss'
      })
      this.cleanupState(state)
    })
    try {
      const unregister = this.access.registerConnection(context, connection)
      state.unregister = unregister
    } catch (error) {
      this.logger?.log('gateway.ws.rejected', {
        action: 'ws.connect',
        result: 'rejected',
        errorCode: error instanceof MobileGatewayError ? error.code : 'DEVICE_STATE_INVALID',
        reason: 'register_failed',
        deviceId: context.device.id,
        protocol: 'wss',
        ...(request.socket.remoteAddress
          ? { remoteAddress: request.socket.remoteAddress }
          : {})
      })
      this.closeConnection(
        state,
        MOBILE_WS_CLOSE_CODES.revokedOrExpired,
        'connection_rejected'
      )
      return
    }
    if (state.cleaned) {
      const unregister = state.unregister
      state.unregister = null
      try {
        unregister?.()
      } catch {
        // 连接登记后的清理失败不影响拒绝结果
      }
      return
    }
    ws.on('message', (data) => {
      const oversized = rawDataByteLength(data) > this.limits.inboundMessageMaxBytes
      this.logger?.log('gateway.ws.protocol_violation', {
        action: 'ws.message',
        result: 'denied',
        errorCode: 'INVALID_REQUEST',
        reason: oversized ? 'inbound_message_too_large' : 'inbound_message_not_allowed',
        deviceId: state.context.device.id,
        protocol: 'wss'
      })
      this.closeConnection(
        state,
        MOBILE_WS_CLOSE_CODES.protocolViolation,
        oversized ? 'message_too_large' : 'protocol_violation'
      )
    })
    ws.on('ping', () => {
      state.lastActivityMs = this.now().getTime()
    })
    ws.on('pong', () => {
      state.lastActivityMs = this.now().getTime()
    })
    this.startHeartbeat(state)
  }

  private startHeartbeat(state: EventConnectionState): void {
    const timer = setInterval(() => {
      if (state.cleaned) return
      if (this.now().getTime() - state.lastActivityMs >= this.limits.idleTimeoutMs) {
        this.logger?.log('gateway.ws.idle_timeout', {
          action: 'ws.lifecycle',
          result: 'closed',
          reason: 'idle_timeout',
          deviceId: state.context.device.id,
          protocol: 'wss'
        })
        this.closeConnection(state, MOBILE_WS_CLOSE_CODES.protocolViolation, 'idle_timeout')
        return
      }
      if (state.ws.readyState !== WebSocket.OPEN) return
      try {
        state.ws.ping()
      } catch {
        this.closeConnection(
          state,
          MOBILE_WS_CLOSE_CODES.gatewayShutdown,
          'heartbeat_failed'
        )
      }
    }, this.limits.heartbeatIntervalMs)
    timer.unref?.()
    state.timer = timer
  }

  private sendPayload(state: EventConnectionState, payload: string): void {
    if (state.cleaned || state.ws.readyState !== WebSocket.OPEN) return
    if (state.ws.bufferedAmount > this.limits.maxBufferedOutboundBytes) {
      this.logger?.log('gateway.ws.event_rejected', {
        action: 'event.send',
        result: 'rejected',
        reason: 'outbound_backpressure',
        deviceId: state.context.device.id,
        protocol: 'wss'
      })
      this.closeConnection(state, MOBILE_WS_CLOSE_CODES.protocolViolation, 'outbound_backpressure')
      return
    }
    try {
      state.ws.send(payload, (error) => {
        if (!error) return
        this.logger?.log('gateway.ws.transport_error', {
          action: 'event.send',
          result: 'failed',
          reason: 'send_failed',
          deviceId: state.context.device.id,
          protocol: 'wss'
        })
        this.cleanupState(state)
      })
    } catch {
      this.cleanupState(state)
    }
  }

  private closeConnection(state: EventConnectionState, code: number, reason: string): void {
    if (state.cleaned) return
    const ws = state.ws
    try {
      if (ws.readyState === WebSocket.OPEN) ws.close(code, reason)
    } catch {
      // 连接已不可写时仍继续清理登记与心跳
    }
    if (ws.readyState !== WebSocket.CLOSED) {
      const timer = setTimeout(() => {
        try {
          if (ws.readyState !== WebSocket.CLOSED) ws.terminate()
        } catch {
          // 对端未响应关闭帧时兜底释放套接字
        }
      }, 1000)
      timer.unref?.()
    }
    this.cleanupState(state)
  }

  private cleanupState(state: EventConnectionState): void {
    if (state.cleaned) return
    state.cleaned = true
    if (state.timer) {
      clearInterval(state.timer)
      state.timer = null
    }
    this.connections.delete(state)
    const unregister = state.unregister
    state.unregister = null
    if (unregister) {
      try {
        unregister()
      } catch {
        // 注销失败时安全日志由访问服务尽力记录，不阻塞连接释放
      }
    }
  }
}

/** 在唯一 Fastify HTTPS 实例上挂载 /mobile/v1/events 的 Upgrade 处理；不新增 REST 路由。 */
export function attachMobileEventChannel(
  app: FastifyInstance,
  options: MobileEventChannelOptions
): MobileEventHub {
  const hub = new MobileEventHub(options)
  hub.attach(app)
  return hub
}
