import path from 'node:path'
import {
  type ErrorCode
} from '@flowtask/contracts'
import type {
  DomainEvent,
  MobileAccessSnapshot,
  MobileApproveRequestInput,
  MobileDeviceAccessStatus,
  MobileDeviceView,
  MobileEnableInput,
  MobileGatewayView,
  MobilePairingChallengeView
} from '@flowtask/contracts'
import { FlowTaskError } from '@flowtask/core'
import { MobileDeviceAccessService, type MobileAuditSink } from './access'
import type { MobileCoreClient } from './core-client'
import { MOBILE_CAPABILITY_CATALOG } from './capabilities'
import { MobileDeviceStore, type MobileDevicePublicInfo } from './device-store'
import { MobileGatewayManager, type MobileGatewayManagerOptions } from './gateway'
import type { MobileEventHub } from './events'
import { MobileGatewayLogger } from './logger'
import { registerMobileApiRoutes } from './mobile-api'
import { MobilePairingService } from './pairing'
import { MobileGatewayTlsService } from './tls'
import type { SecretProtector } from './dpapi'
import { MobileGatewayError, type MobileGatewayErrorCode } from './types'

export interface MobileDesktopControllerOptions {
  dataDir: string
  securityDir: string
  desktopVersion: string
  serverName: string
  port?: number
  now?: () => Date
  getNetworkInterfaces?: MobileGatewayManagerOptions['getNetworkInterfaces']
  createTransport?: MobileGatewayManagerOptions['createTransport']
  protector?: SecretProtector
  audit?: MobileAuditSink
  core?: MobileCoreClient
  logger?: MobileGatewayLogger
  logFilePath?: string | null
  monitorIntervalMs?: number
}

const GATEWAY_ERROR_TEXT: Partial<Record<string, string>> = {
  INVALID_SELECTION: '所选网卡无效，请重新选择私有 IPv4 局域网网卡',
  INTERFACE_NOT_FOUND: '所选网卡不存在或地址已变化，请重新选择',
  INTERFACE_NOT_PRIVATE: '只能选择私有 IPv4 局域网网卡，不能选择回环、链路本地或公网地址',
  TLS_UNAVAILABLE: '本地证书或安全状态不可用，已拒绝启动移动端访问',
  NETWORK_CHANGED: '网卡地址已变化，移动端访问已关闭；请重新选择网卡并启用',
  START_FAILED: '移动端访问启动失败，请检查所选网卡与端口后重试',
  ALREADY_RUNNING: '移动端访问已在运行，请先关闭',
  DEVICE_STATE_INVALID: '设备安全状态异常，已拒绝继续操作',
  DEVICE_NOT_FOUND: '移动设备不存在',
  DEVICE_ACTIVE: '该设备仍可访问，请先撤销访问再删除记录'
}

const GATEWAY_ERROR_MAP: Partial<Record<MobileGatewayErrorCode, { code: ErrorCode; message: string }>> = {
  INVALID_REQUEST: { code: 'VALIDATION_FAILED', message: '参数无效，或所选权限不在允许的能力目录中' },
  PAIRING_NOT_FOUND: { code: 'NOT_FOUND', message: '配对请求不存在或已失效' },
  PAIRING_EXPIRED: { code: 'STATE_CONFLICT', message: '配对请求或二维码已过期，请刷新后重试' },
  PAIRING_REJECTED: { code: 'STATE_CONFLICT', message: '配对请求已被拒绝' },
  PAIRING_ALREADY_DECIDED: { code: 'STATE_CONFLICT', message: '配对请求已经处理' },
  UNAUTHENTICATED: { code: 'UNAUTHORIZED', message: '身份校验失败' },
  DEVICE_REVOKED: { code: 'FORBIDDEN', message: '设备访问已撤销' },
  DEVICE_ACTIVE: { code: 'STATE_CONFLICT', message: '该设备仍可访问，请先撤销访问再删除记录' },
  INSUFFICIENT_PERMISSION: { code: 'FORBIDDEN', message: '设备权限不足' },
  RATE_LIMITED: { code: 'RATE_LIMITED', message: '请求过于频繁，请稍后再试' },
  DEVICE_NOT_FOUND: { code: 'NOT_FOUND', message: '移动设备不存在' },
  DEVICE_STATE_INVALID: { code: 'STATE_CONFLICT', message: '设备安全状态异常，已拒绝继续操作' },
  INVALID_SELECTION: { code: 'VALIDATION_FAILED', message: '所选网卡无效，请重新选择' },
  INTERFACE_NOT_FOUND: { code: 'VALIDATION_FAILED', message: '所选网卡不存在或地址已变化，请重新选择' },
  INTERFACE_NOT_PRIVATE: {
    code: 'VALIDATION_FAILED',
    message: '只能选择私有 IPv4 局域网网卡，不能选择回环、链路本地或公网地址'
  },
  TLS_UNAVAILABLE: {
    code: 'STATE_CONFLICT',
    message: '本地证书或安全状态不可用，已拒绝启动移动端访问'
  },
  NETWORK_CHANGED: {
    code: 'STATE_CONFLICT',
    message: '网卡地址已变化，移动端访问已关闭；请重新选择网卡并启用'
  },
  START_FAILED: {
    code: 'INTERNAL_ERROR',
    message: '移动端访问启动失败，请检查所选网卡与端口后重试'
  },
  ALREADY_RUNNING: { code: 'STATE_CONFLICT', message: '移动端访问已在运行，请先关闭' }
}

function toUiError(error: unknown): unknown {
  if (error instanceof FlowTaskError) return error
  if (error instanceof MobileGatewayError) {
    const mapped = GATEWAY_ERROR_MAP[error.code]
    if (mapped) return new FlowTaskError(mapped.code, mapped.message)
  }
  return new FlowTaskError('INTERNAL_ERROR', '移动端访问操作失败，请稍后重试')
}

function operationErrorView(error: unknown): { code: string; message: string } {
  if (error instanceof MobileGatewayError) {
    return {
      code: error.code,
      message:
        GATEWAY_ERROR_TEXT[error.code] ??
        GATEWAY_ERROR_MAP[error.code]?.message ??
        '移动端访问发生错误，请查看诊断日志'
    }
  }
  if (error instanceof FlowTaskError) {
    return { code: error.code, message: error.message }
  }
  return { code: 'START_FAILED', message: '移动端访问发生错误，请查看诊断日志' }
}

function deviceStatus(device: MobileDevicePublicInfo, now: Date): MobileDeviceAccessStatus {
  if (device.revokedAt !== null) return 'revoked'
  if (now.getTime() >= Date.parse(device.expiresAt)) return 'expired'
  return 'active'
}

/**
 * 桌面主进程的移动访问协调器（M1-05）。
 * - 持有同一个 MobileDeviceStore，并在 TLS/Gateway/Pairing/Access 之间共享；
 * - 默认不启用，只在用户显式 enable 后生成二维码并启动 HTTPS；
 * - 关闭/网卡变化/退出会停监听、关闭现有 WSS、使瞬态挑战与请求失效；
 * - snapshot 只返回界面所需字段，不含 Token、哈希、轮询秘密或挑战秘密明文。
 */
export class MobileDesktopController {
  private readonly tls: MobileGatewayTlsService
  private readonly store: MobileDeviceStore
  private readonly access: MobileDeviceAccessService
  private readonly pairing: MobilePairingService
  private readonly gateway: MobileGatewayManager
  private readonly now: () => Date
  private readonly serverName: string
  private readonly desktopVersion: string
  private lastChallenge: MobilePairingChallengeView | null = null
  private lastOperationError: { code: string; message: string } | null = null
  private operation: Promise<unknown> = Promise.resolve()
  private eventHub: MobileEventHub | null = null

  constructor(options: MobileDesktopControllerOptions) {
    this.now = options.now ?? (() => new Date())
    this.serverName = options.serverName
    this.desktopVersion = options.desktopVersion
    const logFilePath =
      options.logFilePath === undefined
        ? path.join(options.dataDir, 'logs', 'mobile-gateway.log')
        : options.logFilePath
    const logger =
      options.logger ??
      new MobileGatewayLogger({
        ...(logFilePath === null ? {} : { filePath: logFilePath }),
        now: this.now
      })
    this.tls = new MobileGatewayTlsService({
      stateDir: options.securityDir,
      ...(options.protector ? { protector: options.protector } : {}),
      now: this.now
    })
    this.store = new MobileDeviceStore({ securityDir: options.securityDir })
    this.access = new MobileDeviceAccessService({
      store: this.store,
      now: this.now,
      logger,
      ...(options.audit ? { audit: options.audit } : {})
    })
    this.pairing = new MobilePairingService({
      deviceStore: this.store,
      getIdentity: () => this.tls.ensureIdentity(),
      now: this.now,
      logger
    })
    this.gateway = new MobileGatewayManager({
      dataDir: options.dataDir,
      ...(options.port === undefined ? {} : { port: options.port }),
      getTlsMaterial: (binding) => this.tls.getTlsMaterial(binding.address),
      ...(options.getNetworkInterfaces ? { getNetworkInterfaces: options.getNetworkInterfaces } : {}),
      ...(options.createTransport ? { createTransport: options.createTransport } : {}),
      ...(options.monitorIntervalMs === undefined ? {} : { monitorIntervalMs: options.monitorIntervalMs }),
      now: this.now,
      logFilePath,
      configureApp: (app) => {
        this.eventHub = registerMobileApiRoutes(app, {
          pairing: this.pairing,
          access: this.access,
          getIdentity: () => this.tls.ensureIdentity(),
          desktopVersion: this.desktopVersion,
          serverName: this.serverName,
          ...(options.core ? { core: options.core } : {}),
          logger,
          now: this.now
        })
      },
      onStopped: () => {
        this.handleGatewayStopped()
      }
    })
  }

  getSnapshot(): MobileAccessSnapshot {
    const status = this.gateway.getStatus()
    const gateway: MobileGatewayView = {
      enabled: status.enabled,
      running: status.running,
      phase: status.phase,
      interfaceName: status.interfaceName,
      address: status.address,
      port: status.port,
      lastErrorCode: status.lastErrorCode,
      startedAt: status.startedAt
    }
    const now = this.now()
    const devices: MobileDeviceView[] = this.access.listDevices().map((device) => ({
      id: device.id,
      name: device.name,
      platform: device.platform,
      appVersion: device.appVersion,
      permissions: [...device.permissions],
      createdAt: device.createdAt,
      expiresAt: device.expiresAt,
      revokedAt: device.revokedAt,
      lastSeenAt: device.lastSeenAt,
      status: deviceStatus(device, now),
      connections: this.access.connectionCount(device.id)
    }))
    return {
      gateway,
      gatewayError:
        status.lastErrorCode !== null
          ? {
              code: status.lastErrorCode,
              message:
                GATEWAY_ERROR_TEXT[status.lastErrorCode] ?? '移动端访问发生错误，请查看诊断日志'
            }
          : this.lastOperationError,
      interfaces: this.gateway.listInterfaces().map((item) => ({
        name: item.name,
        address: item.address,
        netmask: item.netmask,
        cidr: item.cidr
      })),
      challenge: status.running ? this.lastChallenge : null,
      pendingRequests: status.running ? this.pairing.listPendingRequests() : [],
      devices,
      capabilities: MOBILE_CAPABILITY_CATALOG.map((item) => ({
        id: item.id,
        category: item.category,
        grantable: item.grantable,
        label: item.label
      })),
      serverName: this.serverName,
      desktopVersion: this.desktopVersion,
      generatedAt: now.toISOString()
    }
  }

  /** 订阅桌面主进程转发的 Core 领域事件并只投影为移动端失效通知。 */
  publishDomainEvent(event: DomainEvent): void {
    try {
      this.eventHub?.publishDomainEvent(event)
    } catch {
      // 事件通道异常不能影响桌面主进程或 Core 写入
    }
  }

  async enable(input: MobileEnableInput): Promise<MobileAccessSnapshot> {
    return this.enqueue(async () => {
      if (this.gateway.getStatus().enabled) {
        throw new FlowTaskError('STATE_CONFLICT', '移动端访问已在运行，请先关闭')
      }
      try {
        const status = await this.gateway.enable({
          interfaceName: input.interfaceName,
          ...(input.address ? { address: input.address } : {})
        })
        const address = status.address
        const port = status.port
        if (!address || port === null) throw new FlowTaskError('INTERNAL_ERROR', '移动端访问启动失败')
        await this.createFreshChallenge(address, port)
      } catch (error) {
        const afterFailure = this.gateway.getStatus()
        if (afterFailure.running || afterFailure.enabled || afterFailure.port !== null) {
          try {
            await this.gateway.disable()
          } catch {
            // 启动失败时清理尽力而为；下面统一恢复安全状态
          }
        }
        this.handleGatewayStopped()
        this.lastOperationError = operationErrorView(error)
        throw toUiError(error)
      }
      this.lastOperationError = null
      return this.getSnapshot()
    })
  }

  async disable(): Promise<MobileAccessSnapshot> {
    return this.enqueue(async () => {
      try {
        await this.gateway.disable()
      } catch (error) {
        this.handleGatewayStopped()
        this.lastOperationError = operationErrorView(error)
        throw toUiError(error)
      }
      this.handleGatewayStopped()
      this.lastOperationError = null
      return this.getSnapshot()
    })
  }

  async refreshChallenge(): Promise<MobileAccessSnapshot> {
    return this.enqueue(async () => {
      const status = this.gateway.getStatus()
      if (!status.running || !status.address || status.port === null) {
        throw new FlowTaskError('STATE_CONFLICT', '请先开启移动端访问')
      }
      try {
        this.pairing.invalidateChallenges()
        await this.createFreshChallenge(status.address, status.port)
      } catch (error) {
        throw toUiError(error)
      }
      return this.getSnapshot()
    })
  }

  async approveRequest(input: MobileApproveRequestInput): Promise<MobileAccessSnapshot> {
    return this.enqueue(async () => {
      try {
        await this.pairing.approveRequest(input.requestId, { permissions: input.permissions })
      } catch (error) {
        throw toUiError(error)
      }
      return this.getSnapshot()
    })
  }

  async rejectRequest(requestId: string): Promise<MobileAccessSnapshot> {
    return this.enqueue(async () => {
      try {
        await this.pairing.rejectRequest(requestId)
      } catch (error) {
        throw toUiError(error)
      }
      return this.getSnapshot()
    })
  }

  async updatePermissions(deviceId: string, permissions: string[]): Promise<MobileAccessSnapshot> {
    return this.enqueue(async () => {
      try {
        this.access.updatePermissions(deviceId, permissions)
      } catch (error) {
        throw toUiError(error)
      }
      return this.getSnapshot()
    })
  }

  async revokeDevice(deviceId: string): Promise<MobileAccessSnapshot> {
    return this.enqueue(async () => {
      try {
        await this.access.revokeDevice(deviceId)
      } catch (error) {
        throw toUiError(error)
      }
      return this.getSnapshot()
    })
  }

  async deleteDeviceRecord(deviceId: string): Promise<MobileAccessSnapshot> {
    return this.enqueue(async () => {
      try {
        await this.access.deleteDeviceRecord(deviceId)
      } catch (error) {
        throw toUiError(error)
      }
      return this.getSnapshot()
    })
  }

  async disconnectDevice(deviceId: string): Promise<MobileAccessSnapshot> {
    return this.enqueue(async () => {
      try {
        this.access.disconnectDevice(deviceId)
      } catch (error) {
        throw toUiError(error)
      }
      return this.getSnapshot()
    })
  }

  /** 重置本地 CA 并撤销全部设备：先撤销所有设备，再轮换 CA；成功后保持关闭。 */
  async rotateSecurityIdentity(): Promise<MobileAccessSnapshot> {
    return this.enqueue(async () => {
      let errorToThrow: unknown = null
      try {
        await this.gateway.disable()
      } catch (error) {
        errorToThrow = error
      }
      this.handleGatewayStopped()
      if (errorToThrow) throw toUiError(errorToThrow)
      this.lastOperationError = null
      try {
        await this.access.revokeAllDevices()
        await this.tls.rotateCa()
      } catch (error) {
        this.lastOperationError = operationErrorView(error)
        throw toUiError(error)
      }
      this.lastOperationError = null
      return this.getSnapshot()
    })
  }

  async shutdown(): Promise<void> {
    await this.enqueue(async () => {
      try {
        await this.gateway.shutdown()
      } catch {
        // 关闭阶段尽力释放监听器与状态
      }
      this.handleGatewayStopped()
    })
  }

  private async createFreshChallenge(host: string, port: number): Promise<void> {
    const challenge = await this.pairing.createChallenge({ host, port })
    this.lastChallenge = {
      expiresAt: challenge.expiresAt,
      host: challenge.payload.host,
      port: challenge.payload.port,
      serverId: challenge.payload.serverId,
      caFingerprint: challenge.payload.caFingerprint,
      qrSvg: challenge.qrSvg
    }
  }

  private handleGatewayStopped(): void {
    this.access.shutdown()
    this.eventHub = null
    this.pairing.invalidateTransientPairings()
    this.lastChallenge = null
  }

  private enqueue<T>(operation: () => Promise<T> | T): Promise<T> {
    const run = this.operation.then(operation, operation)
    this.operation = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }
}

export function createMobileDesktopController(
  options: MobileDesktopControllerOptions
): MobileDesktopController {
  return new MobileDesktopController(options)
}
