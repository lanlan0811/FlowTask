import { parseCapabilityList } from './capabilities'
import type { MobileCapability } from './capabilities'
import type { StoredSession } from './models'
import {
	isFingerprint,
	isIsoDate,
	isOpaqueSecret,
	isPlainObject,
	isPrivateIPv4,
	isSafeText,
	isUuid
} from './validation'

export interface SecureVault {
	put(name: string, plaintext: string): boolean
	get(name: string): string
	has(name: string): boolean
	clear(): boolean
}

export interface SessionLoadResult {
	session: StoredSession | null
	corrupted: boolean
}

export const SESSION_VAULT_KEY = 'session.v1'

function validateConnection(value: unknown): StoredSession['connection'] | null {
	if (!isPlainObject(value)) return null
	const host = value['host']
	const port = value['port']
	const apiVersion = value['apiVersion']
	const serverId = value['serverId']
	const caFingerprint = value['caFingerprint']
	if (!isPrivateIPv4(host) ||
		typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535 ||
		apiVersion !== 1 ||
		!isUuid(serverId) ||
		!isFingerprint(caFingerprint)) {
		return null
	}
	return { host, port, apiVersion: 1, serverId, caFingerprint }
}

export function parseStoredSession(value: unknown): StoredSession | null {
	if (!isPlainObject(value) || value['schemaVersion'] !== 1) return null
	const connection = validateConnection(value['connection'])
	const token = value['token']
	const deviceValue = value['device']
	const permissions = parseCapabilityList(value['permissions'], true)
	const serverValue = value['server']
	const pairedAt = value['pairedAt']
	const lastSyncAt = value['lastSyncAt']
	if (connection === null ||
		!isOpaqueSecret(token) ||
		!isPlainObject(deviceValue) ||
		permissions === null ||
		!isPlainObject(serverValue) ||
		!isIsoDate(pairedAt) ||
		!(lastSyncAt === '' || isIsoDate(lastSyncAt))) {
		return null
	}

	const deviceId = deviceValue['id']
	const deviceName = deviceValue['name']
	const devicePlatform = deviceValue['platform']
	const deviceCreatedAt = deviceValue['createdAt']
	const deviceExpiresAt = deviceValue['expiresAt']
	if (!isUuid(deviceId) ||
		!isSafeText(deviceName, 1, 80) ||
		devicePlatform !== 'android' ||
		!isIsoDate(deviceCreatedAt) ||
		!isIsoDate(deviceExpiresAt)) {
		return null
	}

	const serverId = serverValue['serverId']
	const serverName = serverValue['serverName']
	const apiVersion = serverValue['apiVersion']
	const desktopVersion = serverValue['desktopVersion']
	if (!isUuid(serverId) ||
		serverId !== connection.serverId ||
		!isSafeText(serverName, 0, 120) ||
		apiVersion !== 1 ||
		!isSafeText(desktopVersion, 0, 64)) {
		return null
	}
	if (lastSyncAt !== '' && (serverName.length === 0 || desktopVersion.length === 0)) return null

	return {
		schemaVersion: 1,
		connection,
		token,
		device: {
			id: deviceId,
			name: deviceName,
			platform: 'android',
			createdAt: deviceCreatedAt,
			expiresAt: deviceExpiresAt
		},
		permissions: [...permissions] as MobileCapability[],
		server: { serverId, serverName, apiVersion: 1, desktopVersion },
		pairedAt,
		lastSyncAt
	}
}

/** 读取加密保险库；缺失表示未配对，损坏/不可解密则立即 fail closed 并清理。 */
export function loadStoredSession(vault: SecureVault): SessionLoadResult {
	let exists: boolean
	try {
		exists = vault.has(SESSION_VAULT_KEY)
	} catch (_error) {
		return { session: null, corrupted: false }
	}
	if (!exists) return { session: null, corrupted: false }
	let raw: string
	try {
		raw = vault.get(SESSION_VAULT_KEY)
	} catch (_error) {
		raw = ''
	}
	if (raw.length === 0 || raw.length > 16384) {
		clearStoredSession(vault)
		return { session: null, corrupted: true }
	}
	let parsed: unknown
	try {
		parsed = JSON.parse(raw)
	} catch (_error) {
		clearStoredSession(vault)
		return { session: null, corrupted: true }
	}
	const session = parseStoredSession(parsed)
	if (session === null) {
		clearStoredSession(vault)
		return { session: null, corrupted: true }
	}
	return { session, corrupted: false }
}

/** 仅通过 Keystore 保险库写入完整会话；任何保存失败都 fail closed 清理并返回 false。 */
export function saveStoredSession(vault: SecureVault, session: StoredSession): boolean {
	if (parseStoredSession(session) === null) {
		clearStoredSession(vault)
		return false
	}
	let serialized: string
	try {
		serialized = JSON.stringify(session)
	} catch (_error) {
		clearStoredSession(vault)
		return false
	}
	let written: boolean
	try {
		written = vault.put(SESSION_VAULT_KEY, serialized)
	} catch (_error) {
		written = false
	}
	if (!written) {
		clearStoredSession(vault)
		return false
	}
	return true
}

export function clearStoredSession(vault: SecureVault): boolean {
	try {
		return vault.clear()
	} catch (_error) {
		return false
	}
}
