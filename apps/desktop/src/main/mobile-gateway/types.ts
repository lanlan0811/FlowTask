import type { FastifyInstance } from 'fastify'

export const DEFAULT_MOBILE_GATEWAY_PORT = 47443

export type MobileGatewayErrorCode =
  | 'INVALID_SELECTION'
  | 'INTERFACE_NOT_FOUND'
  | 'INTERFACE_NOT_PRIVATE'
  | 'TLS_UNAVAILABLE'
  | 'NETWORK_CHANGED'
  | 'START_FAILED'
  | 'ALREADY_RUNNING'
  | 'INVALID_REQUEST'
  | 'PAIRING_NOT_FOUND'
  | 'PAIRING_EXPIRED'
  | 'PAIRING_REJECTED'
  | 'PAIRING_ALREADY_DECIDED'
  | 'UNAUTHENTICATED'
  | 'RATE_LIMITED'
  | 'DEVICE_STATE_INVALID'
  | 'DEVICE_NOT_FOUND'
  | 'DEVICE_REVOKED'
  | 'DEVICE_ACTIVE'
  | 'INSUFFICIENT_PERMISSION'

export class MobileGatewayError extends Error {
  readonly code: MobileGatewayErrorCode

  constructor(code: MobileGatewayErrorCode, message: string) {
    super(message)
    this.name = 'MobileGatewayError'
    this.code = code
  }
}

export interface MobilePrivateIPv4Interface {
  name: string
  address: string
  netmask: string
  cidr: string | null
}

export interface MobileGatewayTlsMaterial {
  key: string | Buffer
  cert: string | Buffer
  ca?: string | Buffer | Array<string | Buffer>
  minVersion?: 'TLSv1.2' | 'TLSv1.3'
}

export interface MobileGatewayListenOptions {
  host: string
  port: number
  tls: MobileGatewayTlsMaterial
  /** 供桌面集成注入移动 HTTP 路由；路由在唯一 HTTPS 监听器上注册，不另开端口。 */
  configureApp?: (app: FastifyInstance) => void | Promise<void>
}

export interface MobileGatewayTransport {
  readonly port: number
  close(): Promise<void>
}

export type MobileGatewayTransportFactory = (
  options: MobileGatewayListenOptions
) => MobileGatewayTransport | Promise<MobileGatewayTransport>

export type MobileGatewayPhase = 'stopped' | 'starting' | 'running' | 'error'
export type MobileGatewayStopReason = 'disabled' | 'shutdown' | 'network_changed'

export interface MobileGatewayStatus {
  enabled: boolean
  running: boolean
  phase: MobileGatewayPhase
  interfaceName: string | null
  address: string | null
  port: number | null
  lastErrorCode: MobileGatewayErrorCode | null
  startedAt: string | null
}

export interface MobileGatewayInterfaceSelection {
  interfaceName: string
  address?: string
}
