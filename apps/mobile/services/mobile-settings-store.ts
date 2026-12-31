import { deleteVaultRecord, readVaultRecord } from './session-vault'
import type { SecureVault } from './session-vault'
import {
	APP_PREFERENCES_VAULT_KEY,
	APP_SECURITY_VAULT_KEY,
	NOTIFICATIONS_STATE_VAULT_KEY
} from './mobile-vault-keys'
import { isIsoDate, isPlainObject } from './validation'

export const APP_LOCK_TIMEOUT_OPTIONS = [0, 60, 300] as const
export type AppLockTimeoutSeconds = (typeof APP_LOCK_TIMEOUT_OPTIONS)[number]
export type UpdateSource = 'auto' | 'github' | 'gitcode'

export interface AppSecuritySettings {
	schemaVersion: 1
	enabled: boolean
	timeoutSeconds: AppLockTimeoutSeconds
}

export interface AppPreferences {
	schemaVersion: 1
	notificationsEnabled: boolean
	autoCheckUpdates: boolean
	updateSource: UpdateSource
	lastUpdateCheckAt: string
}

export interface NotificationState {
	schemaVersion: 1
	lastAttentionCount: number | null
	lastSuccessAt: string
	lastNotifiedAt: string
}

export const DEFAULT_APP_SECURITY_SETTINGS: AppSecuritySettings = {
	schemaVersion: 1,
	enabled: false,
	timeoutSeconds: 60
}

export const DEFAULT_APP_PREFERENCES: AppPreferences = {
	schemaVersion: 1,
	notificationsEnabled: false,
	autoCheckUpdates: true,
	updateSource: 'auto',
	lastUpdateCheckAt: ''
}

export const DEFAULT_NOTIFICATION_STATE: NotificationState = {
	schemaVersion: 1,
	lastAttentionCount: null,
	lastSuccessAt: '',
	lastNotifiedAt: ''
}

export type SettingsLoadStatus = 'ok' | 'missing' | 'reset' | 'unavailable'

export interface SettingsLoadResult<T> {
	value: T
	status: SettingsLoadStatus
	cleared: boolean
	requiresRepair: boolean
}

function isTimeout(value: unknown): value is AppLockTimeoutSeconds {
	return value === 0 || value === 60 || value === 300
}

function isUpdateSource(value: unknown): value is UpdateSource {
	return value === 'auto' || value === 'github' || value === 'gitcode'
}

function emptyDateTime(value: unknown): value is string {
	return value === '' || isIsoDate(value)
}

export function parseAppSecuritySettings(value: unknown): AppSecuritySettings | null {
	if (!isPlainObject(value) || value['schemaVersion'] !== 1 ||
		typeof value['enabled'] !== 'boolean' || !isTimeout(value['timeoutSeconds'])) return null
	return {
		schemaVersion: 1,
		enabled: value['enabled'],
		timeoutSeconds: value['timeoutSeconds']
	}
}

export function parseAppPreferences(value: unknown): AppPreferences | null {
	if (!isPlainObject(value) || value['schemaVersion'] !== 1 ||
		typeof value['notificationsEnabled'] !== 'boolean' ||
		typeof value['autoCheckUpdates'] !== 'boolean' ||
		!isUpdateSource(value['updateSource']) ||
		!emptyDateTime(value['lastUpdateCheckAt'])) return null
	return {
		schemaVersion: 1,
		notificationsEnabled: value['notificationsEnabled'],
		autoCheckUpdates: value['autoCheckUpdates'],
		updateSource: value['updateSource'],
		lastUpdateCheckAt: value['lastUpdateCheckAt']
	}
}

export function parseNotificationState(value: unknown): NotificationState | null {
	if (!isPlainObject(value) || value['schemaVersion'] !== 1) return null
	const count = value['lastAttentionCount']
	if (!(count === null || (typeof count === 'number' && Number.isInteger(count) &&
		count >= 0 && count <= 1_000_000_000))) return null
	if (!emptyDateTime(value['lastSuccessAt']) || !emptyDateTime(value['lastNotifiedAt'])) return null
	return {
		schemaVersion: 1,
		lastAttentionCount: count,
		lastSuccessAt: value['lastSuccessAt'],
		lastNotifiedAt: value['lastNotifiedAt']
	}
}

function parseJson(raw: string): unknown {
	try {
		return JSON.parse(raw)
	} catch (_error) {
		return null
	}
}

function readJsonRecord(vault: SecureVault, key: string): {
	status: 'ok' | 'missing' | 'corrupted' | 'key_unavailable' | 'io_error'
	value: unknown
} {
	const record = readVaultRecord(vault, key)
	if (record.status !== 'ok') return { status: record.status, value: null }
	const parsed = parseJson(record.value)
	return parsed === null ? { status: 'corrupted', value: null } : { status: 'ok', value: parsed }
}

/**
 * 安全设置损坏或密钥不可用必须整库 fail closed；普通 I/O 失败保留全部记录供重试。
 */
export function loadAppSecuritySettings(vault: SecureVault): SettingsLoadResult<AppSecuritySettings> {
	const record = readJsonRecord(vault, APP_SECURITY_VAULT_KEY)
	if (record.status === 'missing') {
		return { value: { ...DEFAULT_APP_SECURITY_SETTINGS }, status: 'missing', cleared: false, requiresRepair: false }
	}
	if (record.status === 'io_error') {
		return { value: { ...DEFAULT_APP_SECURITY_SETTINGS }, status: 'unavailable', cleared: false, requiresRepair: false }
	}
	const parsed = record.status === 'ok' ? parseAppSecuritySettings(record.value) : null
	if (parsed !== null) {
		return { value: parsed, status: 'ok', cleared: false, requiresRepair: false }
	}
	let cleared = false
	try {
		cleared = vault.clear()
	} catch (_error) {
		// 清理失败保持 false，由上层要求重新配对。
	}
	return {
		value: { ...DEFAULT_APP_SECURITY_SETTINGS },
		status: 'reset',
		cleared,
		requiresRepair: true
	}
}

/** 普通偏好损坏只删除偏好记录并重置默认值，保留会话。 */
export function loadAppPreferences(vault: SecureVault): SettingsLoadResult<AppPreferences> {
	const record = readJsonRecord(vault, APP_PREFERENCES_VAULT_KEY)
	if (record.status === 'missing') {
		return { value: { ...DEFAULT_APP_PREFERENCES }, status: 'missing', cleared: false, requiresRepair: false }
	}
	if (record.status === 'io_error') {
		return { value: { ...DEFAULT_APP_PREFERENCES }, status: 'unavailable', cleared: false, requiresRepair: false }
	}
	const parsed = record.status === 'ok' ? parseAppPreferences(record.value) : null
	if (parsed !== null) return { value: parsed, status: 'ok', cleared: false, requiresRepair: false }
	const cleared = deleteVaultRecord(vault, APP_PREFERENCES_VAULT_KEY)
	return { value: { ...DEFAULT_APP_PREFERENCES }, status: 'reset', cleared, requiresRepair: false }
}

/** 通知状态损坏只删除状态；调用方负责同步取消系统通知。 */
export function loadNotificationState(vault: SecureVault): SettingsLoadResult<NotificationState> {
	const record = readJsonRecord(vault, NOTIFICATIONS_STATE_VAULT_KEY)
	if (record.status === 'missing') {
		return { value: { ...DEFAULT_NOTIFICATION_STATE }, status: 'missing', cleared: false, requiresRepair: false }
	}
	if (record.status === 'io_error') {
		return { value: { ...DEFAULT_NOTIFICATION_STATE }, status: 'unavailable', cleared: false, requiresRepair: false }
	}
	const parsed = record.status === 'ok' ? parseNotificationState(record.value) : null
	if (parsed !== null) return { value: parsed, status: 'ok', cleared: false, requiresRepair: false }
	const cleared = deleteVaultRecord(vault, NOTIFICATIONS_STATE_VAULT_KEY)
	return { value: { ...DEFAULT_NOTIFICATION_STATE }, status: 'reset', cleared, requiresRepair: false }
}

export function saveAppSecuritySettings(vault: SecureVault, settings: AppSecuritySettings): boolean {
	const parsed = parseAppSecuritySettings(settings)
	if (parsed === null) return false
	try {
		return vault.put(APP_SECURITY_VAULT_KEY, JSON.stringify(parsed))
	} catch (_error) {
		return false
	}
}

export function saveAppPreferences(vault: SecureVault, preferences: AppPreferences): boolean {
	const parsed = parseAppPreferences(preferences)
	if (parsed === null) return false
	try {
		return vault.put(APP_PREFERENCES_VAULT_KEY, JSON.stringify(parsed))
	} catch (_error) {
		return false
	}
}

export function saveNotificationState(vault: SecureVault, state: NotificationState): boolean {
	const parsed = parseNotificationState(state)
	if (parsed === null) return false
	try {
		return vault.put(NOTIFICATIONS_STATE_VAULT_KEY, JSON.stringify(parsed))
	} catch (_error) {
		return false
	}
}
