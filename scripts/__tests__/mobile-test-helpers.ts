import type { MobileApi } from '../../apps/mobile/services/mobile-api'
import type {
	ClaimApproved,
	ClaimOutcome,
	ConnectionInfo,
	DeviceIdentity,
	DeviceSnapshot,
	MobileDevice,
	PairingCreated,
	SecureConnection,
	ServerInfo,
	SessionSummary,
	StoredSession
} from '../../apps/mobile/services/models'
import { summarizeSession } from '../../apps/mobile/services/models'
import type { PairingPayload } from '../../apps/mobile/services/pairing-payload'
import type { Result } from '../../apps/mobile/services/result'
import type { SecureVault } from '../../apps/mobile/services/session-vault'

export const TEST_NOW_ISO = '2026-12-28T10:00:00.000Z'
export const TEST_NOW_MS = Date.parse(TEST_NOW_ISO)
export const TEST_EXPIRES_AT = '2027-03-28T10:00:00.000Z'
export const TEST_HOST = '192.168.1.20'
export const TEST_PORT = 47443
export const TEST_SERVER_ID = '11111111-1111-4111-8111-111111111111'
export const TEST_DEVICE_ID = '22222222-2222-4222-8222-222222222222'
export const TEST_CHALLENGE_ID = '33333333-3333-4333-8333-333333333333'
export const TEST_REQUEST_ID = '44444444-4444-4444-8444-444444444444'
export const TEST_TOKEN = 'A'.repeat(43)
export const TEST_CHALLENGE_SECRET = 'B'.repeat(43)
export const TEST_POLL_SECRET = 'C'.repeat(43)
export const TEST_FINGERPRINT = 'sha256:' + 'a'.repeat(64)
export const TEST_DEVICE_NAME = 'Pixel 测试机'
export const TEST_DEVICE_IDENTITY: DeviceIdentity = {
	name: TEST_DEVICE_NAME,
	platform: 'android',
	appVersion: '1.0.0'
}
export const TEST_PERMISSIONS = [
	'device:read',
	'device:revoke-self',
	'tasks:read',
	'tasks:create'
] as const

export function createPairingPayload(overrides: Partial<PairingPayload> = {}): PairingPayload {
	return {
		host: TEST_HOST,
		port: TEST_PORT,
		apiVersion: 1,
		serverId: TEST_SERVER_ID,
		challengeId: TEST_CHALLENGE_ID,
		challengeSecret: TEST_CHALLENGE_SECRET,
		caFingerprint: TEST_FINGERPRINT,
		...overrides
	}
}

export function pairingQr(overrides: Partial<PairingPayload> = {}): string {
	return JSON.stringify(createPairingPayload(overrides))
}

export function pairingConnection(overrides: Partial<SecureConnection> = {}): SecureConnection {
	return {
		host: TEST_HOST,
		port: TEST_PORT,
		apiVersion: 1,
		serverId: TEST_SERVER_ID,
		caFingerprint: TEST_FINGERPRINT,
		...overrides
	}
}

export function createMobileDevice(overrides: Partial<MobileDevice> = {}): MobileDevice {
	return {
		id: TEST_DEVICE_ID,
		name: TEST_DEVICE_NAME,
		platform: 'android',
		createdAt: TEST_NOW_ISO,
		expiresAt: TEST_EXPIRES_AT,
		...overrides
	}
}

export function createServerInfo(overrides: Partial<ServerInfo> = {}): ServerInfo {
	return {
		serverId: TEST_SERVER_ID,
		serverName: '开发工作站',
		apiVersion: 1,
		desktopVersion: '2.7.0',
		...overrides
	}
}

export function createConnectionInfo(overrides: Partial<ConnectionInfo> = {}): ConnectionInfo {
	return {
		status: 'connected',
		serverId: TEST_SERVER_ID,
		serverName: '开发工作站',
		apiVersion: 1,
		desktopVersion: '2.7.0',
		serverTime: TEST_NOW_ISO,
		capabilities: ['device:read', 'device:revoke-self'],
		...overrides
	}
}

export function createDeviceSnapshot(overrides: Partial<DeviceSnapshot> = {}): DeviceSnapshot {
	return {
		device: createMobileDevice(),
		permissions: [...TEST_PERMISSIONS],
		server: createServerInfo(),
		serverTime: TEST_NOW_ISO,
		...overrides
	}
}

export function createPairingCreated(overrides: Partial<PairingCreated> = {}): PairingCreated {
	return {
		status: 'pending_approval',
		requestId: TEST_REQUEST_ID,
		pollSecret: TEST_POLL_SECRET,
		expiresAt: '2026-12-28T10:02:00.000Z',
		...overrides
	}
}

export function createClaimApproved(overrides: Partial<ClaimApproved> = {}): ClaimApproved {
	return {
		status: 'approved',
		deviceId: TEST_DEVICE_ID,
		token: TEST_TOKEN,
		device: createMobileDevice(),
		permissions: [...TEST_PERMISSIONS],
		expiresAt: TEST_EXPIRES_AT,
		...overrides
	}
}

export function createStoredSession(overrides: Partial<StoredSession> = {}): StoredSession {
	return {
		schemaVersion: 1,
		connection: pairingConnection(),
		token: TEST_TOKEN,
		device: createMobileDevice(),
		permissions: [...TEST_PERMISSIONS],
		server: createServerInfo(),
		pairedAt: TEST_NOW_ISO,
		lastSyncAt: TEST_NOW_ISO,
		...overrides
	}
}

export function createSummary(overrides: Partial<SessionSummary> = {}): SessionSummary {
	return { ...summarizeSession(createStoredSession()), ...overrides }
}

export interface MemoryVault {
	entries: Map<string, string>
	controls: {
		failPut: boolean
		failGet: boolean
		failHas: boolean
		failClear: boolean
		failDelete: boolean
		clearCount: number
		putCount: number
		deleteCount: number
	}
	vault: SecureVault
}

export function createMemoryVault(initial: Record<string, string> = {}): MemoryVault {
	const entries = new Map<string, string>(Object.entries(initial))
	const controls = {
		failPut: false,
		failGet: false,
		failHas: false,
		failClear: false,
		failDelete: false,
		clearCount: 0,
		putCount: 0,
		deleteCount: 0
	}
	const vault: SecureVault = {
		put(name: string, plaintext: string): boolean {
			if (controls.failPut) return false
			controls.putCount += 1
			entries.set(name, plaintext)
			return true
		},
		get(name: string): string {
			if (controls.failGet) throw new Error('vault read failed')
			return entries.get(name) ?? ''
		},
		has(name: string): boolean {
			if (controls.failHas) throw new Error('vault has failed')
			return entries.has(name)
		},
		read(name: string) {
			if (controls.failGet) throw new Error('vault read failed')
			if (!entries.has(name)) return { status: 'missing', value: '' }
			return { status: 'ok', value: entries.get(name) ?? '' }
		},
		delete(name: string): boolean {
			controls.deleteCount += 1
			if (controls.failDelete) return false
			entries.delete(name)
			return true
		},
		clear(): boolean {
			controls.clearCount += 1
			if (controls.failClear) return false
			entries.clear()
			return true
		}
	}
	return { entries, controls, vault }
}

export function nativeOk(
	body: unknown,
	options: { status?: number; requestId?: string; retryAfterSeconds?: number } = {}
): string {
	const responseBody = typeof body === 'string' ? body : JSON.stringify(body)
	const envelope: Record<string, unknown> = {
		ok: true,
		status: options.status ?? 200,
		body: responseBody,
		requestId: options.requestId ?? 'req_test'
	}
	if (options.retryAfterSeconds !== undefined) {
		envelope['retryAfterSeconds'] = options.retryAfterSeconds
	}
	return JSON.stringify(envelope)
}

export function nativeFailure(error: string): string {
	return JSON.stringify({ ok: false, error })
}

type ApiHandler<K extends keyof MobileApi> = (
	...args: Parameters<MobileApi[K]>
) => ReturnType<MobileApi[K]> | Awaited<ReturnType<MobileApi[K]>>

export interface StubApi {
	api: MobileApi
	calls: Array<{ method: keyof MobileApi; args: unknown[] }>
}

export function createStubApi(overrides: { [K in keyof MobileApi]?: ApiHandler<K> } = {}): StubApi {
	const calls: Array<{ method: keyof MobileApi; args: unknown[] }> = []
	const handlers: { [K in keyof MobileApi]?: ApiHandler<K> } = {
		async submitPairing(): Promise<Result<PairingCreated>> {
			return { ok: true, value: createPairingCreated() }
		},
		async claimPairing(): Promise<Result<ClaimOutcome>> {
			return { ok: true, value: createClaimApproved() }
		},
		async getConnection(): Promise<Result<ConnectionInfo>> {
			return { ok: true, value: createConnectionInfo() }
		},
		async getDevice(): Promise<Result<DeviceSnapshot>> {
			return { ok: true, value: createDeviceSnapshot() }
		},
		async revokeSelf(): Promise<Result<null>> {
			return { ok: true, value: null }
		},
		...overrides
	}
	function wrap<K extends keyof MobileApi>(name: K): MobileApi[K] {
		return (async (...args: Parameters<MobileApi[K]>) => {
			calls.push({ method: name, args: [...args] as unknown[] })
			const handler = handlers[name]
			if (!handler) throw new Error('missing stub handler: ' + String(name))
			return await handler(...args)
		}) as MobileApi[K]
	}
	return {
		api: {
			submitPairing: wrap('submitPairing'),
			claimPairing: wrap('claimPairing'),
			getConnection: wrap('getConnection'),
			getDevice: wrap('getDevice'),
			revokeSelf: wrap('revokeSelf')
		},
		calls
	}
}
