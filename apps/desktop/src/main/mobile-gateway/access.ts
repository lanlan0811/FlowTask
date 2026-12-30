import { MOBILE_WS_CLOSE_CODES } from '@flowtask/mobile-contracts'
import {
  MOBILE_CAPABILITY_CATALOG,
  capabilitiesSatisfied,
  effectiveDeviceCapabilities,
  isMobileCapability,
  type MobileCapability
} from './capabilities'
import { MobileConnectionRegistry, type MobileGatewayConnection } from './connections'
import type { MobileDevicePublicInfo, MobileDeviceStore } from './device-store'
import { MobileGatewayLogger, type MobileGatewayLogValue } from './logger'
import { MobileGatewayError, type MobileGatewayErrorCode } from './types'

/** api.md §7：设备撤销/到期的 WSS 关闭码。 */
export const MOBILE_WS_CLOSE_REVOKED_OR_EXPIRED = MOBILE_WS_CLOSE_CODES.revokedOrExpired
/** api.md §7：权限变化后关闭连接并让客户端重连刷新。 */
export const MOBILE_WS_CLOSE_PERMISSIONS_CHANGED = MOBILE_WS_CLOSE_CODES.permissionsChanged
/** api.md §7：服务关闭/重启。 */
export const MOBILE_WS_CLOSE_GATEWAY_SHUTDOWN = MOBILE_WS_CLOSE_CODES.gatewayShutdown

const MAX_TIMEOUT_MS = 2_147_483_647

export interface MobileAuthorizedDevice {
  device: MobileDevicePublicInfo
  permissions: MobileCapability[]
}

export interface MobileAuditActor {
  deviceId: string
  deviceName: string
}

export interface MobileAuditEvent {
  actor: MobileAuditActor
  action: string
  entityType: string
  entityId: string
  summary: string
}

export type MobileAuditSink = (event: MobileAuditEvent) => void | Promise<unknown>

export interface MobileDeviceAccessServiceOptions {
  store: MobileDeviceStore
  now?: () => Date
  connections?: MobileConnectionRegistry
  logger?: MobileGatewayLogger
  /** M1-05 接线到 Core 的可信移动审计入口（core.mobile.recordAudit）；不传则只写安全日志。 */
  audit?: MobileAuditSink
}

export interface AuthorizeRequestMeta {
  remoteAddress?: string
}

function parseBearerToken(authorizationHeader: unknown): string | null {
  if (typeof authorizationHeader !== 'string') return null
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(authorizationHeader.trim())
  return match ? match[1] : null
}

function normalizeRequiredCapabilities(
  requiredCapabilities: MobileCapability | readonly MobileCapability[]
): MobileCapability[] {
  const list = Array.isArray(requiredCapabilities) ? requiredCapabilities : [requiredCapabilities]
  if (list.length > MOBILE_CAPABILITY_CATALOG.length) {
    throw new MobileGatewayError('INSUFFICIENT_PERMISSION', '设备权限不足')
  }
  for (const capability of list) {
    if (!isMobileCapability(capability)) {
      throw new MobileGatewayError('INSUFFICIENT_PERMISSION', '设备权限不足')
    }
  }
  return [...list]
}

function sameCapabilities(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

/**
 * 设备鉴权、权限管理与 WSS 连接生命周期。
 *
 * - 每次请求都从安全存储重新校验 Token、撤销状态、到期与能力；不从请求读取
 *   source/actor/deviceId，移动端写上下文只能由 Core 可信门面基于已认证设备构造。
 * - 权限更新持久化成功后立即关闭该设备全部 WSS（4403）；撤销与到期以 4401
 *   关闭现有 WSS，已批准或未过期的连接到期由定时器主动关闭，不依赖下一次请求。
 * - 所有日志只写固定事件与白名单字段，不写 Token、请求头或载荷。
 */
export class MobileDeviceAccessService {
  private readonly store: MobileDeviceStore
  private readonly now: () => Date
  private readonly connections: MobileConnectionRegistry
  private readonly logger: MobileGatewayLogger
  private readonly audit: MobileAuditSink | undefined
  private readonly expiryTimers = new Map<string, NodeJS.Timeout>()

  constructor(options: MobileDeviceAccessServiceOptions) {
    this.store = options.store
    this.now = options.now ?? (() => new Date())
    this.connections = options.connections ?? new MobileConnectionRegistry()
    this.logger = options.logger ?? new MobileGatewayLogger()
    this.audit = options.audit
  }

  listDevices(): MobileDevicePublicInfo[] {
    return this.store.listDevices()
  }

  connectionCount(deviceId: string): number {
    return this.connections.countForDevice(deviceId)
  }

  /**
   * 校验 Authorization: Bearer <device-token>。只接受单个、精确的请求头；
   * 不接受数组、查询参数或 Cookie 中的 Token。每次调用都重新读取设备状态与权限。
   */
  authorizeRequest(
    authorizationHeader: unknown,
    requiredCapabilities: MobileCapability | readonly MobileCapability[],
    meta: AuthorizeRequestMeta = {}
  ): MobileAuthorizedDevice {
    const required = normalizeRequiredCapabilities(requiredCapabilities)
    const token = parseBearerToken(authorizationHeader)
    if (!token) {
      this.logAuthDenied('UNAUTHENTICATED', 'malformed_authorization', null, meta.remoteAddress)
      throw new MobileGatewayError('UNAUTHENTICATED', '缺少或无效的设备凭证')
    }
    const verified = this.store.verifyToken(token, this.now())
    if (verified.status === 'invalid') {
      this.logAuthDenied('UNAUTHENTICATED', 'invalid_token', null, meta.remoteAddress)
      throw new MobileGatewayError('UNAUTHENTICATED', '缺少或无效的设备凭证')
    }
    if (verified.status === 'revoked') {
      this.logAuthDenied('DEVICE_REVOKED', 'device_revoked', verified.device.id, meta.remoteAddress)
      this.closeWsForDevice(verified.device.id, MOBILE_WS_CLOSE_REVOKED_OR_EXPIRED, 'device_revoked', 'ws.auth_rejected')
      throw new MobileGatewayError('DEVICE_REVOKED', '设备访问已被撤销')
    }
    if (verified.status === 'expired') {
      this.logAuthDenied('UNAUTHENTICATED', 'device_expired', verified.device.id, meta.remoteAddress)
      this.closeWsForDevice(verified.device.id, MOBILE_WS_CLOSE_REVOKED_OR_EXPIRED, 'device_expired', 'ws.auth_rejected')
      throw new MobileGatewayError('UNAUTHENTICATED', '设备凭证已过期，请重新配对')
    }
    const permissions = effectiveDeviceCapabilities(verified.device.permissions)
    if (!capabilitiesSatisfied(permissions, required)) {
      this.logAuthDenied('INSUFFICIENT_PERMISSION', 'insufficient_permission', verified.device.id, meta.remoteAddress)
      throw new MobileGatewayError('INSUFFICIENT_PERMISSION', '设备权限不足')
    }
    this.logger.log('gateway.auth.allowed', {
      action: 'authorize',
      result: 'allowed',
      deviceId: verified.device.id,
      ...(typeof meta.remoteAddress === 'string' ? { remoteAddress: meta.remoteAddress } : {})
    })
    return { device: verified.device, permissions }
  }

  /**
   * 资源级复核：已通过请求认证的上下文在访问具体资源或发送 WSS 事件前，
   * 必须按设备 ID 重新读取安全存储，确认仍未撤销、未到期且仍具备所需能力。
   * 不接收客户端提交的身份字段，始终以认证上下文中的 device.id 为准。
   */
  revalidateContext(
    context: MobileAuthorizedDevice,
    requiredCapabilities: MobileCapability | readonly MobileCapability[] = []
  ): MobileAuthorizedDevice {
    const required = normalizeRequiredCapabilities(requiredCapabilities)
    const deviceId = context?.device?.id
    if (typeof deviceId !== 'string' || deviceId.length === 0) {
      throw new MobileGatewayError('INVALID_REQUEST', '缺少已认证设备上下文')
    }
    const status = this.store.getDeviceStatus(deviceId, this.now())
    if (status.status === 'missing' || !status.device) {
      this.logAuthDenied('UNAUTHENTICATED', 'device_unavailable', deviceId, undefined, 'revalidate')
      throw new MobileGatewayError('UNAUTHENTICATED', '设备凭证无效')
    }
    if (status.status === 'revoked') {
      this.logAuthDenied('DEVICE_REVOKED', 'device_revoked', deviceId, undefined, 'revalidate')
      this.closeWsForDevice(
        deviceId,
        MOBILE_WS_CLOSE_REVOKED_OR_EXPIRED,
        'device_revoked',
        'ws.auth_rejected'
      )
      throw new MobileGatewayError('DEVICE_REVOKED', '设备访问已被撤销')
    }
    if (status.status === 'expired') {
      this.logAuthDenied('UNAUTHENTICATED', 'device_expired', deviceId, undefined, 'revalidate')
      this.closeWsForDevice(
        deviceId,
        MOBILE_WS_CLOSE_REVOKED_OR_EXPIRED,
        'device_expired',
        'ws.auth_rejected'
      )
      throw new MobileGatewayError('UNAUTHENTICATED', '设备凭证已过期，请重新配对')
    }
    const permissions = effectiveDeviceCapabilities(status.device.permissions)
    if (!capabilitiesSatisfied(permissions, required)) {
      this.logAuthDenied(
        'INSUFFICIENT_PERMISSION',
        'insufficient_permission',
        deviceId,
        undefined,
        'revalidate'
      )
      throw new MobileGatewayError('INSUFFICIENT_PERMISSION', '设备权限不足')
    }
    this.logger.log('gateway.auth.allowed', {
      action: 'revalidate',
      result: 'allowed',
      deviceId
    })
    return { device: status.device, permissions }
  }

  /** 桌面端修改能力；持久化成功后立即关闭该设备现有 WSS（4403），下次请求按新权限鉴权。 */
  updatePermissions(deviceId: string, requestedPermissions: unknown): MobileDevicePublicInfo {
    try {
      const before = this.store.getDevice(deviceId)
      if (!before) throw new MobileGatewayError('DEVICE_NOT_FOUND', '移动设备不存在')
      const updated = this.store.setPermissions(deviceId, requestedPermissions)
      const changed = !sameCapabilities(
        effectiveDeviceCapabilities(before.permissions),
        updated.permissions
      )
      if (changed) {
        const closed = this.closeWsForDevice(
          deviceId,
          MOBILE_WS_CLOSE_PERMISSIONS_CHANGED,
          'permissions_changed',
          'ws.permissions_changed'
        )
        this.logger.log('gateway.device.permissions_updated', {
          action: 'device.permissions.update',
          result: closed > 0 ? 'updated_and_closed_ws' : 'updated',
          deviceId
        })
      } else {
        this.logger.log('gateway.device.permissions_updated', {
          action: 'device.permissions.update',
          result: 'unchanged',
          deviceId
        })
      }
      return updated
    } catch (error) {
      this.logger.log('gateway.device.permissions_updated', {
        action: 'device.permissions.update',
        result: 'failed',
        errorCode: error instanceof MobileGatewayError ? error.code : 'DEVICE_STATE_INVALID',
        deviceId
      })
      throw error
    }
  }

  /** 桌面端撤销任意设备；立即生效并关闭该设备全部现有 WSS。 */
  async revokeDevice(deviceId: string): Promise<MobileDevicePublicInfo> {
    return this.revokeInternal(deviceId, false)
  }

  /**
   * 桌面端删除已撤销或已过期设备记录。先移除持久化凭证，再关闭任何残留 WSS；
   * 删除后旧 Token 立即无效，且不会写入冒充设备发起的移动审计。
   */
  async deleteDeviceRecord(deviceId: string): Promise<MobileDevicePublicInfo> {
    try {
      const removed = this.store.removeDeviceRecord(deviceId, this.now())
      const closed = this.closeWsForDevice(
        deviceId,
        MOBILE_WS_CLOSE_REVOKED_OR_EXPIRED,
        'device_removed',
        'ws.device_removed'
      )
      this.logger.log('gateway.device.deleted', {
        action: 'device.delete',
        result: closed > 0 ? 'deleted_and_closed_ws' : 'deleted',
        deviceId
      })
      return removed
    } catch (error) {
      this.logger.log('gateway.device.deleted', {
        action: 'device.delete',
        result: 'failed',
        errorCode: error instanceof MobileGatewayError ? error.code : 'DEVICE_STATE_INVALID',
        deviceId
      })
      throw error
    }
  }

  /** 桌面端主动断开某设备当前 WSS，但不撤销其设备凭证；设备可重新认证连接。 */
  disconnectDevice(deviceId: string): number {
    if (!this.store.getDevice(deviceId)) {
      throw new MobileGatewayError('DEVICE_NOT_FOUND', '移动设备不存在')
    }
    const closed = this.closeWsForDevice(
      deviceId,
      MOBILE_WS_CLOSE_GATEWAY_SHUTDOWN,
      'desktop_disconnect',
      'ws.desktop_disconnect'
    )
    this.logger.log('gateway.device.disconnected', {
      action: 'device.disconnect',
      result: closed > 0 ? 'disconnected' : 'none',
      deviceId,
      protocol: 'wss'
    })
    return closed
  }

  /**
   * 撤销全部未撤销设备（供 CA 轮换/关闭移动访问等管理员动作调用）。
   * 逐台持久化并关闭各自 WSS；任意一步失败会抛出，后续可重试，已撤销设备保持不可逆。
   */
  async revokeAllDevices(): Promise<MobileDevicePublicInfo[]> {
    const revoked: MobileDevicePublicInfo[] = []
    try {
      for (const device of this.store.listDevices()) {
        if (device.revokedAt !== null) continue
        revoked.push(await this.revokeDevice(device.id))
      }
      this.logger.log('gateway.devices.revoked_all', {
        action: 'device.revoke_all',
        result: revoked.length > 0 ? 'revoked' : 'none'
      })
      return revoked
    } catch (error) {
      this.logger.log('gateway.devices.revoked_all', {
        action: 'device.revoke_all',
        result: 'failed',
        errorCode: error instanceof MobileGatewayError ? error.code : 'DEVICE_STATE_INVALID'
      })
      throw error
    }
  }

  /**
   * 当前设备自行撤销（DELETE /device）。只使用已认证的 context.device.id，
   * 不接受客户端传入的设备 ID，因此设备 A 不能撤销或冒充设备 B。
   */
  async revokeSelf(context: MobileAuthorizedDevice): Promise<MobileDevicePublicInfo> {
    const deviceId = context?.device?.id
    if (typeof deviceId !== 'string' || deviceId.length === 0) {
      throw new MobileGatewayError('INVALID_REQUEST', '缺少已认证设备上下文')
    }
    return this.revokeInternal(deviceId, true)
  }

  /**
   * 为已认证设备登记 WSS 连接。登记时再次确认设备仍在有效期内、未被撤销且权限未变化；
   * 定时器会在 Token 到期时主动关闭连接（4401）。返回的函数用于连接关闭时注销。
   */
  registerConnection(
    context: MobileAuthorizedDevice,
    connection: MobileGatewayConnection
  ): () => void {
    const deviceId = context?.device?.id
    if (typeof deviceId !== 'string' || deviceId.length === 0) {
      throw new MobileGatewayError('INVALID_REQUEST', '缺少已认证设备上下文')
    }
    const status = this.store.getDeviceStatus(deviceId, this.now())
    const closeCode = MOBILE_WS_CLOSE_REVOKED_OR_EXPIRED
    if (status.status !== 'active' || !status.device) {
      const reason =
        status.status === 'revoked'
          ? 'device_revoked'
          : status.status === 'expired'
            ? 'device_expired'
            : 'device_unavailable'
      this.closeRejectedConnection(connection, closeCode, reason)
      const errorCode: MobileGatewayErrorCode =
        status.status === 'revoked' ? 'DEVICE_REVOKED' : 'UNAUTHENTICATED'
      this.logger.log('gateway.ws.rejected', {
        action: 'ws.connect',
        result: 'rejected',
        errorCode,
        reason,
        deviceId,
        protocol: 'wss'
      })
      throw new MobileGatewayError(
        errorCode,
        status.status === 'revoked' ? '设备访问已被撤销' : '设备凭证无效或已过期'
      )
    }
    const effective = effectiveDeviceCapabilities(status.device.permissions)
    if (!sameCapabilities(effective, context.permissions)) {
      this.closeRejectedConnection(connection, MOBILE_WS_CLOSE_PERMISSIONS_CHANGED, 'permissions_changed')
      this.logger.log('gateway.ws.rejected', {
        action: 'ws.connect',
        result: 'rejected',
        errorCode: 'INSUFFICIENT_PERMISSION',
        reason: 'permissions_changed',
        deviceId,
        protocol: 'wss'
      })
      throw new MobileGatewayError('INSUFFICIENT_PERMISSION', '设备权限已变更，请重新认证')
    }
    this.connections.register(deviceId, connection)
    this.scheduleExpiry(deviceId)
    this.logger.log('gateway.ws.connected', {
      action: 'ws.connect',
      result: 'connected',
      deviceId,
      protocol: 'wss'
    })
    return () => {
      const removed = this.connections.unregister(deviceId, connection)
      if (!this.connections.hasConnections(deviceId)) this.clearExpiryTimer(deviceId)
      this.logger.log('gateway.ws.disconnected', {
        action: 'ws.disconnect',
        result: removed ? 'closed' : 'already_closed',
        deviceId,
        protocol: 'wss'
      })
    }
  }

  /** 网关关闭时调用：清理到期定时器并以 1012 关闭所有现有 WSS。 */
  shutdown(): number {
    for (const timer of this.expiryTimers.values()) clearTimeout(timer)
    this.expiryTimers.clear()
    const closed = this.connections.closeAll(MOBILE_WS_CLOSE_GATEWAY_SHUTDOWN, 'gateway_shutdown')
    this.logger.log('gateway.ws.shutdown', {
      action: 'ws.shutdown',
      result: closed > 0 ? 'closed' : 'none',
      reason: 'gateway_shutdown',
      protocol: 'wss'
    })
    return closed
  }

  private async revokeInternal(
    deviceId: string,
    recordMobileAudit: boolean
  ): Promise<MobileDevicePublicInfo> {
    try {
      const before = this.store.getDeviceStatus(deviceId, this.now())
      const previousStatus = before.status
      const updated = this.store.revokeDevice(deviceId, this.now().toISOString())
      const closed = this.closeWsForDevice(
        deviceId,
        MOBILE_WS_CLOSE_REVOKED_OR_EXPIRED,
        'device_revoked',
        'ws.revoked'
      )
      if (previousStatus === 'revoked') {
        this.logger.log('gateway.device.revoked', {
          action: 'device.revoke',
          result: closed > 0 ? 'already_revoked_ws_closed' : 'already_revoked',
          deviceId
        })
      } else {
        this.logger.log('gateway.device.revoked', {
          action: 'device.revoke',
          result: closed > 0 ? 'revoked_and_closed_ws' : 'revoked',
          deviceId
        })
      }

      if (recordMobileAudit && previousStatus !== 'revoked') {
        try {
          await this.audit?.({
            actor: { deviceId: updated.id, deviceName: updated.name },
            action: 'device.revoke',
            entityType: 'device',
            entityId: updated.id,
            summary: '设备主动撤销访问'
          })
        } catch {
          // 撤销已经持久化并关闭连接；审计失败只记安全日志，不误导设备重试造成状态不明。
          this.logger.log('gateway.audit.failed', {
            action: 'device.revoke',
            result: 'failed',
            errorCode: 'INTERNAL_ERROR',
            reason: 'audit_unavailable',
            deviceId
          })
        }
      }
      return updated
    } catch (error) {
      this.logger.log('gateway.device.revoked', {
        action: 'device.revoke',
        result: 'failed',
        errorCode: error instanceof MobileGatewayError ? error.code : 'DEVICE_STATE_INVALID',
        deviceId
      })
      throw error
    }
  }

  private scheduleExpiry(deviceId: string): void {
    this.clearExpiryTimer(deviceId)
    if (!this.connections.hasConnections(deviceId)) return
    const status = this.store.getDeviceStatus(deviceId, this.now())
    if (!status.device || status.status === 'missing') {
      this.closeWsForDevice(
        deviceId,
        MOBILE_WS_CLOSE_REVOKED_OR_EXPIRED,
        'device_unavailable',
        'ws.expiry'
      )
      return
    }
    if (status.status === 'revoked' || status.status === 'expired') {
      const reason = status.status === 'revoked' ? 'device_revoked' : 'device_expired'
      this.closeWsForDevice(
        deviceId,
        MOBILE_WS_CLOSE_REVOKED_OR_EXPIRED,
        reason,
        'ws.expiry',
        status.status === 'revoked' ? 'DEVICE_REVOKED' : 'UNAUTHENTICATED'
      )
      return
    }
    const remainingMs = Date.parse(status.device.expiresAt) - this.now().getTime()
    if (remainingMs <= 0) {
      this.closeWsForDevice(
        deviceId,
        MOBILE_WS_CLOSE_REVOKED_OR_EXPIRED,
        'device_expired',
        'ws.expiry',
        'UNAUTHENTICATED'
      )
      return
    }
    const timer = setTimeout(() => {
      this.expiryTimers.delete(deviceId)
      this.handleExpiryTimer(deviceId)
    }, Math.min(remainingMs, MAX_TIMEOUT_MS))
    timer.unref?.()
    this.expiryTimers.set(deviceId, timer)
  }

  private handleExpiryTimer(deviceId: string): void {
    if (!this.connections.hasConnections(deviceId)) return
    const status = this.store.getDeviceStatus(deviceId, this.now())
    if (status.status === 'active') {
      this.scheduleExpiry(deviceId)
      return
    }
    const reason =
      status.status === 'revoked'
        ? 'device_revoked'
        : status.status === 'expired'
          ? 'device_expired'
          : 'device_unavailable'
    const errorCode =
      status.status === 'revoked'
        ? 'DEVICE_REVOKED'
        : status.status === 'expired'
          ? 'UNAUTHENTICATED'
          : 'DEVICE_NOT_FOUND'
    this.closeWsForDevice(deviceId, MOBILE_WS_CLOSE_REVOKED_OR_EXPIRED, reason, 'ws.expiry', errorCode)
  }

  private closeWsForDevice(
    deviceId: string,
    code: number,
    reason: string,
    action: string,
    errorCode?: MobileGatewayErrorCode
  ): number {
    const closed = this.connections.closeDevice(deviceId, code, reason)
    this.clearExpiryTimer(deviceId)
    if (closed > 0) {
      const fields: Record<string, MobileGatewayLogValue> = {
        action,
        result: 'closed',
        reason,
        deviceId,
        protocol: 'wss'
      }
      if (errorCode) fields.errorCode = errorCode
      this.logger.log('gateway.ws.closed', fields)
    }
    return closed
  }

  private closeRejectedConnection(
    connection: MobileGatewayConnection,
    code: number,
    reason: string
  ): void {
    try {
      connection.close(code, reason)
    } catch {
      // 拒绝登记时仍尽力关闭调用方交来的连接。
    }
  }

  private clearExpiryTimer(deviceId: string): void {
    const timer = this.expiryTimers.get(deviceId)
    if (!timer) return
    clearTimeout(timer)
    this.expiryTimers.delete(deviceId)
  }

  private logAuthDenied(
    errorCode: MobileGatewayErrorCode,
    reason: string,
    deviceId: string | null,
    remoteAddress?: string,
    action = 'authorize'
  ): void {
    this.logger.log('gateway.auth.denied', {
      action,
      result: 'denied',
      errorCode,
      reason,
      ...(deviceId ? { deviceId } : {}),
      ...(typeof remoteAddress === 'string' ? { remoteAddress } : {})
    })
  }
}
