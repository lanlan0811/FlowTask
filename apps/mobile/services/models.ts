import type { MobileCapability } from './capabilities'

export interface SecureConnection {
	host: string
	port: number
	apiVersion: number
	serverId: string
	caFingerprint: string
}

export interface DeviceIdentity {
	name: string
	platform: 'android'
	appVersion: string
}

export interface MobileDevice {
	id: string
	name: string
	platform: 'android'
	createdAt: string
	expiresAt: string
}

export interface ServerInfo {
	serverId: string
	serverName: string
	apiVersion: number
	desktopVersion: string
}

export interface ConnectionInfo {
	status: 'connected'
	serverId: string
	serverName: string
	apiVersion: number
	desktopVersion: string
	serverTime: string
	capabilities: MobileCapability[]
}

export interface DeviceSnapshot {
	device: MobileDevice
	permissions: MobileCapability[]
	server: ServerInfo
	serverTime: string
}

export interface PairingCreated {
	status: 'pending_approval'
	requestId: string
	pollSecret: string
	expiresAt: string
}

export interface ClaimApproved {
	status: 'approved'
	deviceId: string
	token: string
	device: MobileDevice
	permissions: MobileCapability[]
	expiresAt: string
}

export type ClaimOutcome =
	| { status: 'pending_approval'; expiresAt: string }
	| ClaimApproved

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
