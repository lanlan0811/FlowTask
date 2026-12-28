import path from 'node:path'
import os from 'node:os'
import { createFastifyHttpsTransport } from './fastify-transport'
import { MobileGatewayLogger } from './logger'
import {
  findSelectedPrivateIPv4Interface,
  listPrivateIPv4Interfaces,
  type NetworkInterfacesProvider
} from './network'
import {
  DEFAULT_MOBILE_GATEWAY_PORT,
  MobileGatewayError,
  type MobileGatewayErrorCode,
  type MobileGatewayInterfaceSelection,
  type MobileGatewayListenOptions,
  type MobileGatewayPhase,
  type MobileGatewayStopReason,
  type MobileGatewayStatus,
  type MobileGatewayTlsMaterial,
  type MobileGatewayTransport,
  type MobileGatewayTransportFactory,
  type MobilePrivateIPv4Interface
} from './types'

export interface MobileGatewayManagerOptions {
  dataDir: string
  port?: number
  getTlsMaterial: (binding: { address: string; port: number }) =>
    | MobileGatewayTlsMaterial
    | null
    | Promise<MobileGatewayTlsMaterial | null>
  createTransport?: MobileGatewayTransportFactory
  getNetworkInterfaces?: NetworkInterfacesProvider
  now?: () => Date
  logFilePath?: string | null
  logSink?: (line: string) => void
  monitorIntervalMs?: number
  configureApp?: MobileGatewayListenOptions['configureApp']
  onStopped?: (
    reason: MobileGatewayStopReason,
    status: MobileGatewayStatus
  ) => void | Promise<void>
}

interface ActiveBinding {
  interfaceName: string
  address: string
  port: number
  startedAt: string
}

function errorCodeOf(error: unknown): MobileGatewayErrorCode {
  return error instanceof MobileGatewayError ? error.code : 'START_FAILED'
}

/**
 * Mobile Gateway 生命周期所有者。
 *
 * - 每次桌面启动默认关闭，只能经明确 enable 打开；不持久化“上次已启用”。
 * - 只绑定用户选择的 RFC1918 私有 IPv4 地址；无 TLS 或网卡变化时 fail closed。
 * - enable/disable/revalidate/shutdown 串行，关闭一定释放监听器。
 * - 本类不写业务数据也不接触设备凭证；TLS 材料由 M1-02 提供。
 */
export class MobileGatewayManager {
  private readonly port: number
  private readonly getTlsMaterial: MobileGatewayManagerOptions['getTlsMaterial']
  private readonly createTransport: MobileGatewayTransportFactory
  private readonly getNetworkInterfaces: NetworkInterfacesProvider
  private readonly now: () => Date
  private readonly monitorIntervalMs: number
  private readonly configureApp: MobileGatewayListenOptions['configureApp']
  private readonly onStopped: MobileGatewayManagerOptions['onStopped']
  private readonly logger: MobileGatewayLogger
  private operation: Promise<unknown> = Promise.resolve()
  private enabled = false
  private phase: MobileGatewayPhase = 'stopped'
  private selection: MobileGatewayInterfaceSelection | null = null
  private active: ActiveBinding | null = null
  private transport: MobileGatewayTransport | null = null
  private lastErrorCode: MobileGatewayErrorCode | null = null
  private monitorTimer: NodeJS.Timeout | null = null

  constructor(options: MobileGatewayManagerOptions) {
    this.port = options.port ?? DEFAULT_MOBILE_GATEWAY_PORT
    this.getTlsMaterial = options.getTlsMaterial
    this.createTransport = options.createTransport ?? createFastifyHttpsTransport
    this.getNetworkInterfaces = options.getNetworkInterfaces ?? os.networkInterfaces
    this.now = options.now ?? (() => new Date())
    this.monitorIntervalMs = options.monitorIntervalMs ?? 5000
    this.configureApp = options.configureApp
    this.onStopped = options.onStopped
    const logFilePath =
      options.logFilePath === undefined
        ? path.join(options.dataDir, 'logs', 'mobile-gateway.log')
        : options.logFilePath
    this.logger = new MobileGatewayLogger({
      ...(logFilePath === null ? {} : { filePath: logFilePath }),
      ...(options.logSink ? { sink: options.logSink } : {}),
      now: this.now
    })
  }

  /** 仅列出可供用户选择的私有 IPv4 网卡，不触发任何监听。 */
  listInterfaces(): MobilePrivateIPv4Interface[] {
    return listPrivateIPv4Interfaces(this.getNetworkInterfaces)
  }

  getStatus(): MobileGatewayStatus {
    return {
      enabled: this.enabled,
      running: this.phase === 'running',
      phase: this.phase,
      interfaceName: this.selection?.interfaceName ?? null,
      address: this.selection?.address ?? null,
      port: this.active?.port ?? null,
      lastErrorCode: this.lastErrorCode,
      startedAt: this.active?.startedAt ?? null
    }
  }

  async enable(selection: MobileGatewayInterfaceSelection): Promise<MobileGatewayStatus> {
    return this.enqueue(() => this.startInternal(selection))
  }

  async disable(): Promise<MobileGatewayStatus> {
    return this.enqueue(() => this.stopInternal('disabled'))
  }

  async shutdown(): Promise<MobileGatewayStatus> {
    return this.enqueue(() => this.stopInternal('shutdown'))
  }

  /**
   * 定时/显式检查所选网卡是否仍是同一私有 IPv4 地址；变化时立即停止监听并 fail closed。
   */
  async revalidateNetwork(): Promise<boolean> {
    return this.enqueue(() => this.revalidateInternal())
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.operation.then(operation, operation)
    this.operation = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  private async startInternal(
    selection: MobileGatewayInterfaceSelection
  ): Promise<MobileGatewayStatus> {
    if (this.phase === 'running' && this.transport) {
      throw new MobileGatewayError('ALREADY_RUNNING', '移动网关已在运行')
    }
    let iface: MobilePrivateIPv4Interface
    try {
      iface = findSelectedPrivateIPv4Interface(selection, this.getNetworkInterfaces)
    } catch (error) {
      this.logger.log('gateway.start.refused', {
        errorCode: errorCodeOf(error),
        interfaceName: selection?.interfaceName,
        address: selection?.address
      })
      throw error
    }

    this.enabled = true
    this.phase = 'starting'
    this.selection = { interfaceName: iface.name, address: iface.address }
    this.lastErrorCode = null
    this.logger.log('gateway.start.requested', {
      interfaceName: iface.name,
      address: iface.address,
      port: this.port
    })

    let transport: MobileGatewayTransport | null = null
    try {
      const tls = await this.getTlsMaterial({ address: iface.address, port: this.port })
      if (!tls || !tls.key || !tls.cert) {
        throw new MobileGatewayError('TLS_UNAVAILABLE', '移动网关 TLS 材料尚未就绪')
      }
      // TLS 材料获取可能包含异步步骤，绑定前必须再次确认网卡地址未变化。
      try {
        iface = findSelectedPrivateIPv4Interface(
          { interfaceName: iface.name, address: iface.address },
          this.getNetworkInterfaces
        )
      } catch {
        throw new MobileGatewayError(
          'NETWORK_CHANGED',
          '选择的网卡地址在启动期间发生变化，请重新选择后启用'
        )
      }
      transport = await this.createTransport({
        host: iface.address,
        port: this.port,
        tls,
        ...(this.configureApp ? { configureApp: this.configureApp } : {})
      })
      if (
        !transport ||
        typeof transport.port !== 'number' ||
        typeof transport.close !== 'function'
      ) {
        throw new MobileGatewayError('START_FAILED', '移动网关监听器返回值无效')
      }
      this.transport = transport
      this.active = {
        interfaceName: iface.name,
        address: iface.address,
        port: transport.port,
        startedAt: this.now().toISOString()
      }
      this.phase = 'running'
      this.startMonitor()
      this.logger.log('gateway.started', {
        interfaceName: iface.name,
        address: iface.address,
        port: transport.port
      })
      return this.getStatus()
    } catch (error) {
      const code = errorCodeOf(error)
      this.transport = null
      this.active = null
      this.enabled = false
      this.phase = 'error'
      this.lastErrorCode = code
      if (transport) {
        try {
          await transport.close()
        } catch {
          this.logger.log('gateway.close.failed', {
            errorCode: 'START_FAILED',
            reason: 'start_cleanup'
          })
        }
      }
      this.logger.log('gateway.start.failed', {
        errorCode: code,
        interfaceName: iface.name,
        address: iface.address
      })
      throw error instanceof MobileGatewayError
        ? error
        : new MobileGatewayError(code, '移动网关启动失败，请查看诊断日志')
    }
  }

  private async stopInternal(
    reason: MobileGatewayStopReason
  ): Promise<MobileGatewayStatus> {
    this.clearMonitor()
    const transport = this.transport
    this.transport = null
    this.active = null
    this.enabled = false
    this.phase = reason === 'network_changed' ? 'error' : 'stopped'
    if (reason === 'network_changed') {
      this.lastErrorCode = 'NETWORK_CHANGED'
    } else if (reason === 'disabled') {
      this.lastErrorCode = null
    }
    if (transport) {
      try {
        await transport.close()
      } catch {
        if (this.lastErrorCode === null) this.lastErrorCode = 'START_FAILED'
        this.logger.log('gateway.close.failed', {
          errorCode: this.lastErrorCode,
          reason
        })
      }
    }
    this.logger.log('gateway.stopped', {
      reason,
      phase: this.phase,
      errorCode: this.lastErrorCode
    })
    if (this.onStopped) {
      try {
        await this.onStopped(reason, this.getStatus())
      } catch {
        this.logger.log('gateway.stop_callback.failed', {
          reason,
          errorCode: 'START_FAILED'
        })
      }
    }
    return this.getStatus()
  }

  private async revalidateInternal(): Promise<boolean> {
    if (!this.enabled || !this.selection) return true
    try {
      findSelectedPrivateIPv4Interface(
        {
          interfaceName: this.selection.interfaceName,
          address: this.selection.address
        },
        this.getNetworkInterfaces
      )
      return true
    } catch {
      this.logger.log('gateway.network_changed', {
        interfaceName: this.selection.interfaceName,
        address: this.selection.address,
        errorCode: 'NETWORK_CHANGED'
      })
      await this.stopInternal('network_changed')
      return false
    }
  }

  private startMonitor(): void {
    if (this.monitorIntervalMs <= 0 || this.monitorTimer) return
    this.monitorTimer = setInterval(() => {
      void this.revalidateNetwork().catch(() => undefined)
    }, this.monitorIntervalMs)
    this.monitorTimer.unref?.()
  }

  private clearMonitor(): void {
    if (!this.monitorTimer) return
    clearInterval(this.monitorTimer)
    this.monitorTimer = null
  }
}
