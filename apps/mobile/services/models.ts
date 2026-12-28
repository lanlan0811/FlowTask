import type {
	MobileCapability,
	MobileClaimApprovedResponse,
	MobileClaimResponse,
	MobileConnectionResponse,
	MobileDeviceIdentity,
	MobileDeviceInfo,
	MobileDeviceResponse,
	MobilePairingCreatedResponse,
	MobileServerInfo
} from '../contracts/mobile-contracts'

/** 共享 API DTO 的本地别名；业务层保留 M1 已有命名，避免页面无意义改动。 */
export type DeviceIdentity = MobileDeviceIdentity
export type MobileDevice = MobileDeviceInfo
export type ServerInfo = MobileServerInfo
export type ConnectionInfo = MobileConnectionResponse
export type DeviceSnapshot = MobileDeviceResponse
export type PairingCreated = MobilePairingCreatedResponse
export type ClaimApproved = MobileClaimApprovedResponse
export type ClaimOutcome = MobileClaimResponse
export type { MobileCapability }

export interface SecureConnection {
	host: string
	port: number
	apiVersion: number
	serverId: string
	caFingerprint: string
}

export interface StoredSession {
	schemaVersion: 1
	connection: SecureConnection
	token: string
	device: MobileDevice
	permissions: MobileCapability[]
	server: ServerInfo
	pairedAt: string
	lastSyncAt: string
}

/** 只暴露给页面的非敏感视图；Token 永远不进入页面状态。 */
export interface SessionSummary {
	connection: SecureConnection
	device: MobileDevice
	permissions: MobileCapability[]
	server: ServerInfo
	pairedAt: string
	lastSyncAt: string
}

export function summarizeSession(session: StoredSession): SessionSummary {
	return {
		connection: {
			host: session.connection.host,
			port: session.connection.port,
			apiVersion: session.connection.apiVersion,
			serverId: session.connection.serverId,
			caFingerprint: session.connection.caFingerprint
		},
		device: {
			id: session.device.id,
			name: session.device.name,
			platform: session.device.platform,
			createdAt: session.device.createdAt,
			expiresAt: session.device.expiresAt
		},
		permissions: [...session.permissions],
		server: {
			serverId: session.server.serverId,
			serverName: session.server.serverName,
			apiVersion: session.server.apiVersion,
			desktopVersion: session.server.desktopVersion
		},
		pairedAt: session.pairedAt,
		lastSyncAt: session.lastSyncAt
	}
}
