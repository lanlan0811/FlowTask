import { parseCapabilityList } from './capabilities'
import type { MobileCapability } from './capabilities'
import type { StoredSession } from './models'
import { SESSION_OWNED_VAULT_KEYS, SESSION_VAULT_KEY } from './mobile-vault-keys'
import {
	isFingerprint,
	isIsoDate,
	isOpaqueSecret,
	isPlainObject,
	isPrivateIPv4,
	isSafeText,
	isUuid
} from './validation'

export type VaultRecordStatus = 'ok' | 'missing' | 'corrupted' | 'key_unavailable' | 'io_error'

export interface VaultRecordReadResult {
	status: VaultRecordStatus
	value: string
}

export interface SecureVault {
	put(name: string, plaintext: string): boolean
	get(name: string): string
	has(name: string): boolean
	/** 原生带状态读取；旧测试替身可省略，回退到 has/get。 */
	read?(name: string): VaultRecordReadResult
	/** 按记录删除；旧测试替身可省略，回退为整库清理。 */
	delete?(name: string): boolean
	clear(): boolean
}

export interface SessionLoadResult {
	session: StoredSession | null
	corrupted: boolean
	/** 普通 I/O 失败：不清除凭证，仅报告本次读取不可用。 */
	unavailable?: boolean
}

export { SESSION_VAULT_KEY } from './mobile-vault-keys'

const SESSION_MAX_BYTES = 16384

/** 与原生保险库相同的 UTF-8 字节计数，不能使用 JS 字符长度代替。 */
export function utf8ByteLength(value: string): number {
	let bytes = 0
	for (let index = 0; index < value.length; index++) {
		const code = value.charCodeAt(index)
		if (code < 0x80) {
			bytes += 1
		} else if (code < 0x800) {
			bytes += 2
		} else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
			const next = value.charCodeAt(index + 1)
			if (next >= 0xdc00 && next <= 0xdfff) {
				bytes += 4
				index += 1
			} else {
				bytes += 3
			}
		} else {
			bytes += 3
		}
	}
	return bytes
}

function isVaultRecordStatus(value: unknown): value is VaultRecordStatus {
	return value === 'ok' || value === 'missing' || value === 'corrupted' ||
		value === 'key_unavailable' || value === 'io_error'
}

export function readVaultRecord(vault: SecureVault, name: string): VaultRecordReadResult {
	if (vault.read !== undefined) {
		try {
			const result = vault.read(name)
			if (isVaultRecordStatus(result.status) && typeof result.value === 'string') {
				return { status: result.status, value: result.value }
			}
			return { status: 'corrupted', value: '' }
		} catch (_error) {
			return { status: 'io_error', value: '' }
		}
	}
	try {
		if (!vault.has(name)) return { status: 'missing', value: '' }
	} catch (_error) {
		return { status: 'io_error', value: '' }
	}
	try {
		const value = vault.get(name)
		if (value.length === 0) return { status: 'corrupted', value: '' }
		return { status: 'ok', value }
	} catch (_error) {
		return { status: 'io_error', value: '' }
	}
}

export function deleteVaultRecord(vault: SecureVault, name: string): boolean {
	if (vault.delete !== undefined) {
		try {
			return vault.delete(name)
		} catch (_error) {
			return false
		}
	}
	try {
		return vault.clear()
	} catch (_error) {
		return false
	}
}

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

/** 读取加密保险库；缺失表示未配对，损坏/密钥不可用才整库 fail closed，普通 I/O 失败不清凭证。 */
export function loadStoredSession(vault: SecureVault): SessionLoadResult {
	const record = readVaultRecord(vault, SESSION_VAULT_KEY)
	if (record.status === 'missing') return { session: null, corrupted: false }
	if (record.status === 'io_error') return { session: null, corrupted: false, unavailable: true }
	if (record.status === 'corrupted' || record.status === 'key_unavailable') {
		clearStoredSession(vault)
		try {
			vault.clear()
		} catch (_error) {
			// fail closed 尽力清理；本次仍返回损坏，绝不回退为可用会话。
		}
		return { session: null, corrupted: true }
	}
	const raw = record.value
	if (raw.length === 0 || utf8ByteLength(raw) > SESSION_MAX_BYTES) {
		clearStoredSession(vault)
		try {
			vault.clear()
		} catch (_error) {
			// 同上。
		}
		return { session: null, corrupted: true }
	}
	let parsed: unknown
	try {
		parsed = JSON.parse(raw)
	} catch (_error) {
		clearStoredSession(vault)
		try {
			vault.clear()
		} catch (_error) {
			// 同上。
		}
		return { session: null, corrupted: true }
	}
	const session = parseStoredSession(parsed)
	if (session === null) {
		clearStoredSession(vault)
		try {
			vault.clear()
		} catch (_error) {
			// 同上。
		}
		return { session: null, corrupted: true }
	}
	return { session, corrupted: false }
}

/** 仅通过 Keystore 保险库写入完整会话；普通保存失败返回 false，但不清除既有凭证。 */
export function saveStoredSession(vault: SecureVault, session: StoredSession): boolean {
	if (parseStoredSession(session) === null) return false
	let serialized: string
	try {
		serialized = JSON.stringify(session)
	} catch (_error) {
		return false
	}
	if (utf8ByteLength(serialized) > SESSION_MAX_BYTES) return false
	try {
		return vault.put(SESSION_VAULT_KEY, serialized)
	} catch (_error) {
		return false
	}
}

/** 解除配对/撤销：只清除会话、缓存和通知状态，保留应用锁与用户偏好。 */
export function clearStoredSession(vault: SecureVault): boolean {
	let ok = true
	for (const key of SESSION_OWNED_VAULT_KEYS) {
		if (!deleteVaultRecord(vault, key)) ok = false
	}
	return ok
}
