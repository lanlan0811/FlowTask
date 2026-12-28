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
}

export interface MobileGatewayTransport {
  readonly port: number
  close(): Promise<void>
}

export type MobileGatewayTransportFactory = (
  options: MobileGatewayListenOptions
) => MobileGatewayTransport | Promise<MobileGatewayTransport>

export type MobileGatewayPhase = 'stopped' | 'starting' | 'running' | 'error'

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
