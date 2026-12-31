import { deleteVaultRecord, readVaultRecord, utf8ByteLength } from './session-vault'
import type { SecureVault } from './session-vault'
import {
	LEGACY_MOBILE_CACHE_VAULT_KEY,
	MOBILE_CACHE_VAULT_KEY
} from './mobile-vault-keys'

export { MOBILE_CACHE_VAULT_KEY } from './mobile-vault-keys'
export const MOBILE_CACHE_MAX_BYTES = 1024 * 1024

export interface MobileCacheLoadResult {
	status: 'ok' | 'empty' | 'corrupted' | 'unavailable'
	raw: string
	cleared: boolean
}

/**
 * 加密只读缓存只经 Keystore 保险库（SecureVault）存取；不写普通 Storage、普通文件或日志。
 * 缓存损坏/超限只删除缓存记录，绝不整库清空或回退明文；普通 I/O 失败保留记录供重试。
 */
export function saveMobileCache(vault: SecureVault, snapshotJson: string): boolean {
	if (typeof snapshotJson !== 'string' || snapshotJson.length === 0 ||
		utf8ByteLength(snapshotJson) > MOBILE_CACHE_MAX_BYTES) return false
	try {
		return vault.put(MOBILE_CACHE_VAULT_KEY, snapshotJson)
	} catch (_error) {
		return false
	}
}

export function loadMobileCache(vault: SecureVault): MobileCacheLoadResult {
	const record = readVaultRecord(vault, MOBILE_CACHE_VAULT_KEY)
	if (record.status === 'missing') return { status: 'empty', raw: '', cleared: false }
	if (record.status === 'io_error') return { status: 'unavailable', raw: '', cleared: false }
	const clearCorrupted = (): MobileCacheLoadResult => {
		const cleared = deleteVaultRecord(vault, MOBILE_CACHE_VAULT_KEY)
		return { status: 'corrupted', raw: '', cleared }
	}
	if (record.status === 'corrupted' || record.status === 'key_unavailable') return clearCorrupted()
	const raw = record.value
	if (raw.length === 0 || utf8ByteLength(raw) > MOBILE_CACHE_MAX_BYTES) return clearCorrupted()
	let parsed: unknown
	try {
		parsed = JSON.parse(raw)
	} catch (_error) {
		return clearCorrupted()
	}
	if (parsed === null || typeof parsed !== 'object') return clearCorrupted()
	const candidate = parsed as Record<string, unknown>
	const version = candidate['schemaVersion']
	if ((version !== 1 && version !== 2) ||
		typeof candidate['lastSuccessfulSyncAt'] !== 'string') {
		return clearCorrupted()
	}
	return { status: 'ok', raw, cleared: false }
}

/** 只清除缓存记录；配对凭证、设置与通知状态必须保留。 */
export function clearMobileCache(vault: SecureVault): boolean {
	const current = deleteVaultRecord(vault, MOBILE_CACHE_VAULT_KEY)
	const legacy = deleteVaultRecord(vault, LEGACY_MOBILE_CACHE_VAULT_KEY)
	return current && legacy
}
