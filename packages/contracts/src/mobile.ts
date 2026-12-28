import { z } from 'zod'
import { UUIDSchema } from './common'

/** 桌面主进程 ↔ 渲染进程的移动端访问控制 IPC；手机 API DTO 由 M2 的 mobile-contracts 冻结。 */

export const MobileEmptyInputSchema = z.object({}).strict()
export type MobileEmptyInput = z.input<typeof MobileEmptyInputSchema>

export const MobileEnableInputSchema = z
  .object({
    interfaceName: z.string().trim().min(1).max(200),
    address: z.string().trim().min(1).max(64).optional()
  })
  .strict()
export type MobileEnableInput = z.input<typeof MobileEnableInputSchema>

export const MobileApproveRequestInputSchema = z
  .object({
    requestId: UUIDSchema,
    permissions: z.array(z.string().min(1).max(80)).max(15)
  })
  .strict()
export type MobileApproveRequestInput = z.input<typeof MobileApproveRequestInputSchema>

export const MobileRequestIdInputSchema = z.object({ requestId: UUIDSchema }).strict()
export type MobileRequestIdInput = z.input<typeof MobileRequestIdInputSchema>

export const MobileDeviceIdInputSchema = z.object({ deviceId: UUIDSchema }).strict()
export type MobileDeviceIdInput = z.input<typeof MobileDeviceIdInputSchema>

export const MobileUpdatePermissionsInputSchema = z
  .object({
    deviceId: UUIDSchema,
    permissions: z.array(z.string().min(1).max(80)).max(15)
  })
  .strict()
export type MobileUpdatePermissionsInput = z.input<typeof MobileUpdatePermissionsInputSchema>

export type MobileAccessPhase = 'stopped' | 'starting' | 'running' | 'error'

export interface MobileGatewayView {
  enabled: boolean
  running: boolean
  phase: MobileAccessPhase
  interfaceName: string | null
  address: string | null
  port: number | null
  lastErrorCode: string | null
  startedAt: string | null
}

export interface MobileInterfaceView {
  name: string
  address: string
  netmask: string
  cidr: string | null
}

export interface MobileCapabilityView {
  id: string
  category: 'inherent' | 'read' | 'write' | 'sensitive_read'
  grantable: boolean
  label: string
}

export interface MobilePairingChallengeView {
  expiresAt: string
  host: string
  port: number
  serverId: string
  caFingerprint: string
  qrSvg: string
}

export interface MobilePendingRequestView {
  requestId: string
  device: {
    name: string
    platform: 'android'
    appVersion: string
  }
  requestedAt: string
  expiresAt: string
}

export type MobileDeviceAccessStatus = 'active' | 'revoked' | 'expired'

export interface MobileDeviceView {
  id: string
  name: string
  platform: 'android'
  appVersion: string
  permissions: string[]
  createdAt: string
  expiresAt: string
  revokedAt: string | null
  lastSeenAt: string | null
  status: MobileDeviceAccessStatus
  connections: number
}

export interface MobileAccessErrorView {
  code: string
  message: string
}

export interface MobileAccessSnapshot {
  gateway: MobileGatewayView
  gatewayError: MobileAccessErrorView | null
  interfaces: MobileInterfaceView[]
  challenge: MobilePairingChallengeView | null
  pendingRequests: MobilePendingRequestView[]
  devices: MobileDeviceView[]
  capabilities: MobileCapabilityView[]
  serverName: string
  desktopVersion: string
  generatedAt: string
}
