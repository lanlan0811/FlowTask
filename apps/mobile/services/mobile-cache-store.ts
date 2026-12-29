import type { SecureVault } from './session-vault'

export const MOBILE_CACHE_VAULT_KEY = 'mobile.cache.v1'
export const MOBILE_CACHE_MAX_BYTES = 1_000_000

export interface MobileCacheLoadResult {
	status: 'ok' | 'empty' | 'corrupted'
	raw: string
	cleared: boolean
}

/**
 * 加密只读缓存只经 Keystore 保险库（SecureVault）存取；不写普通 Storage、普通文件或日志。
 * 读取失败/损坏/超限按 fail closed：清空保险库（含设备凭证，需重新配对），绝不回退明文。
 */
export function saveMobileCache(vault: SecureVault, snapshotJson: string): boolean {
	if (typeof snapshotJson !== 'string' || snapshotJson.length === 0 ||
		snapshotJson.length > MOBILE_CACHE_MAX_BYTES) return false
	try {
		return vault.put(MOBILE_CACHE_VAULT_KEY, snapshotJson)
	} catch (_error) {
		return false
	}
}

export function loadMobileCache(vault: SecureVault): MobileCacheLoadResult {
	try {
		if (!vault.has(MOBILE_CACHE_VAULT_KEY)) return { status: 'empty', raw: '', cleared: false }
	} catch (_error) {
		clearMobileCache(vault)
		return { status: 'corrupted', raw: '', cleared: true }
	}
	let raw: string
	try {
		raw = vault.get(MOBILE_CACHE_VAULT_KEY)
	} catch (_error) {
		clearMobileCache(vault)
		return { status: 'corrupted', raw: '', cleared: true }
	}
	if (raw.length === 0 || raw.length > MOBILE_CACHE_MAX_BYTES) {
		clearMobileCache(vault)
		return { status: 'corrupted', raw: '', cleared: true }
	}
	let parsed: unknown
	try {
		parsed = JSON.parse(raw)
	} catch (_error) {
		clearMobileCache(vault)
		return { status: 'corrupted', raw: '', cleared: true }
	}
	if (parsed === null || typeof parsed !== 'object' ||
		(parsed as Record<string, unknown>)['schemaVersion'] !== 1 ||
		typeof (parsed as Record<string, unknown>)['lastSuccessfulSyncAt'] !== 'string') {
		clearMobileCache(vault)
		return { status: 'corrupted', raw: '', cleared: true }
	}
	return { status: 'ok', raw, cleared: false }
}

/** 清凭证时调用：Keystore 保险库整体清空，会话与业务只读缓存一起消失。 */
export function clearMobileCache(vault: SecureVault): boolean {
	try {
		return vault.clear()
	} catch (_error) {
		return false
	}
}
