import { APP_LOCK_TIMEOUT_OPTIONS } from './mobile-settings-store'
import type { AppLockTimeoutSeconds } from './mobile-settings-store'

export interface AppLockCapabilityReport {
	available: boolean
	secureLock: boolean
	biometricStrong: boolean
	deviceCredential: boolean
	reason: string
}

export interface AppLockState {
	enabled: boolean
	locked: boolean
	timeoutSeconds: number
	secure: boolean
	flagSecure: boolean
	authInProgress: boolean
}

export interface AppLockAuthResult {
	ok: boolean
	status: string
}

export interface AppLockBridge {
	capability(): string
	getState(): string
	enable(timeoutSeconds: number): Promise<string>
	disable(): Promise<string>
	lockNow(): boolean
	ensureUnlocked(): Promise<string>
	setTimeout(timeoutSeconds: number): boolean
}

function parseObject(raw: string): Record<string, unknown> | null {
	try {
		const parsed: unknown = JSON.parse(raw)
		if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
		return parsed as Record<string, unknown>
	} catch (_error) {
		return null
	}
}

export function parseAppLockCapability(raw: string): AppLockCapabilityReport {
	const value = parseObject(raw)
	if (value === null) {
		return {
			available: false,
			secureLock: false,
			biometricStrong: false,
			deviceCredential: false,
			reason: 'unavailable'
		}
	}
	return {
		available: value['available'] === true,
		secureLock: value['secureLock'] === true,
		biometricStrong: value['biometricStrong'] === true,
		deviceCredential: value['deviceCredential'] === true,
		reason: typeof value['reason'] === 'string' ? value['reason'] : 'unavailable'
	}
}

export function parseAppLockState(raw: string): AppLockState {
	const value = parseObject(raw)
	if (value === null) {
		return {
			enabled: false,
			locked: true,
			timeoutSeconds: 60,
			secure: false,
			flagSecure: false,
			authInProgress: false
		}
	}
	const timeout = value['timeoutSeconds']
	return {
		enabled: value['enabled'] === true,
		locked: value['locked'] !== false,
		timeoutSeconds: timeout === 0 || timeout === 60 || timeout === 300 ? timeout : 60,
		secure: value['secure'] === true,
		flagSecure: value['flagSecure'] === true,
		authInProgress: value['authInProgress'] === true
	}
}

export function parseAppLockAuthResult(raw: string): AppLockAuthResult {
	const value = parseObject(raw)
	if (value === null) return { ok: false, status: 'failed' }
	return {
		ok: value['ok'] === true,
		status: typeof value['status'] === 'string' ? value['status'] : (value['ok'] === true ? 'authenticated' : 'failed')
	}
}

export function isAppLockTimeout(value: number): value is AppLockTimeoutSeconds {
	return APP_LOCK_TIMEOUT_OPTIONS.indexOf(value as AppLockTimeoutSeconds) >= 0
}

export function appLockTimeoutLabel(seconds: number): string {
	if (seconds === 0) return '立即'
	if (seconds === 60) return '1 分钟'
	if (seconds === 300) return '5 分钟'
	return '1 分钟'
}

export function appLockReasonText(reason: string): string {
	if (reason === 'no_secure_lock') return '请先在系统设置中设置锁屏密码、图案或生物识别。'
	if (reason === 'prompt_unavailable') return '系统认证服务当前不可用，请稍后重试。'
	if (reason === 'cancelled') return '已取消系统认证，应用锁设置未改变。'
	if (reason === 'locked_out') return '系统认证已被暂时锁定，请稍后再试。'
	if (reason === 'storage_failed') return '无法安全保存应用锁设置，原设置保持不变。'
	if (reason === 'auth_in_progress') return '系统认证正在进行，请完成后再操作。'
	return '系统认证未通过，请重试。'
}

export function readAppLockCapability(bridge: AppLockBridge): AppLockCapabilityReport {
	try {
		return parseAppLockCapability(bridge.capability())
	} catch (_error) {
		return parseAppLockCapability('')
	}
}

export function readAppLockState(bridge: AppLockBridge): AppLockState {
	try {
		return parseAppLockState(bridge.getState())
	} catch (_error) {
		return parseAppLockState('')
	}
}

export async function enableAppLockWithAuth(bridge: AppLockBridge, timeoutSeconds: number): Promise<AppLockAuthResult> {
	if (!isAppLockTimeout(timeoutSeconds)) return { ok: false, status: 'invalid_timeout' }
	const capability = readAppLockCapability(bridge)
	if (!capability.available) return { ok: false, status: capability.reason }
	try {
		return parseAppLockAuthResult(await bridge.enable(timeoutSeconds))
	} catch (_error) {
		return { ok: false, status: 'failed' }
	}
}

export async function disableAppLockWithAuth(bridge: AppLockBridge): Promise<AppLockAuthResult> {
	try {
		return parseAppLockAuthResult(await bridge.disable())
	} catch (_error) {
		return { ok: false, status: 'failed' }
	}
}

export function lockAppNow(bridge: AppLockBridge): boolean {
	try {
		return bridge.lockNow()
	} catch (_error) {
		return false
	}
}

export async function ensureAppUnlocked(bridge: AppLockBridge): Promise<AppLockAuthResult> {
	try {
		return parseAppLockAuthResult(await bridge.ensureUnlocked())
	} catch (_error) {
		return { ok: false, status: 'failed' }
	}
}

export function setAppLockTimeout(bridge: AppLockBridge, timeoutSeconds: number): boolean {
	if (!isAppLockTimeout(timeoutSeconds)) return false
	try {
		return bridge.setTimeout(timeoutSeconds)
	} catch (_error) {
		return false
	}
}
