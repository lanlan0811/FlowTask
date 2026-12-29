import {
	getGlassMaterialPolicy,
	secureHttpsRequest,
	secureVaultClear,
	secureVaultGet,
	secureVaultHas,
	secureVaultPut
} from '@/uni_modules/flowtask-native'
import { MOBILE_APP_VERSION } from '../config/mobile'
import { cancelPendingLocalScan, scanLocalQrCode } from '../utils/local-qr-scanner'
import type { LocalQrScanResult } from '../utils/local-qr-scanner'
import { describeFailure } from './mobile-errors'
import type { MobileFailure } from './mobile-errors'
import { createMobileApi, type MobileApi } from './mobile-api'
import { createMobileDataClient, type MobileDataClient } from './mobile-data-client'
import { loadHomeDashboard as runLoadHomeDashboard, type HomeDashboardResult } from './home-dashboard-service'
import type { DeviceIdentity, SessionSummary } from './models'
import { summarizeSession } from './models'
import { createPairingFlow, type PairingOutcome, type PairingProgress } from './pairing-flow'
import { createSecureHttpClient, type SecureHttpsTransport } from './http-client'
import {
	clearStoredSession,
	loadStoredSession,
	type SecureVault
} from './session-vault'
import {
	revokeStoredSession,
	verifyStoredSessionInVault,
	type RevocationOutcome,
	type SessionServiceDeps,
	type SessionViewState
} from './session-service'
import { normalizeDeviceName } from './validation'
import type { GlassMaterialPolicyReport } from '../theme/glass'

const vault: SecureVault = {
	put: secureVaultPut,
	get: secureVaultGet,
	has: secureVaultHas,
	clear: secureVaultClear
}
const transport: SecureHttpsTransport = {
	request: secureHttpsRequest
}
const api: MobileApi = createMobileApi(createSecureHttpClient(transport))
const dataClient: MobileDataClient = createMobileDataClient(createSecureHttpClient(transport))
const deps: SessionServiceDeps = {
	api,
	vault,
	now: () => Date.now()
}
const pairingFlow = createPairingFlow({
	api,
	vault,
	now: () => Date.now()
})

export function beginPairing(
	rawQr: string,
	deviceName: string,
	onProgress: (progress: PairingProgress) => void
): Promise<PairingOutcome> {
	const device: DeviceIdentity = {
		name: normalizeDeviceName(deviceName),
		platform: 'android',
		appVersion: MOBILE_APP_VERSION
	}
	return pairingFlow.begin(rawQr, device, onProgress)
}

export function cancelPendingPairing(): void {
	pairingFlow.cancelCurrent()
}

export function scanPairingQr(): Promise<LocalQrScanResult> {
	return scanLocalQrCode()
}

export function cancelPendingPairingScan(): void {
	cancelPendingLocalScan()
}

export function suggestDeviceName(): string {
	let label: string
	try {
		const info = uni.getDeviceInfo()
		const brand = typeof info.deviceBrand === 'string' ? info.deviceBrand.trim() : ''
		const model = typeof info.deviceModel === 'string' ? info.deviceModel.trim() : ''
		if (brand.length > 0 && model.length > 0) {
			label = model.toLowerCase().startsWith(brand.toLowerCase())
				? model
				: brand + ' ' + model
		} else if (brand.length > 0) {
			label = brand
		} else {
			label = model
		}
	} catch (_error) {
		return 'Android 手机'
	}
	const normalized = normalizeDeviceName(label)
	return normalized.length > 0 ? normalized : 'Android 手机'
}

export function verifySavedSession(): Promise<SessionViewState> {
	return verifyStoredSessionInVault(deps)
}

export function clearSavedSession(): boolean {
	return clearStoredSession(vault)
}

export function readSavedSessionSummary(): SessionSummary | null {
	const loaded = loadStoredSession(vault)
	return loaded.session === null ? null : summarizeSession(loaded.session)
}

export async function revokeSavedDevice(): Promise<RevocationOutcome> {
	const loaded = loadStoredSession(vault)
	if (loaded.session === null) {
		const failure: MobileFailure = loaded.corrupted
			? describeFailure('VAULT_CORRUPTED')
			: describeFailure('NO_SESSION')
		return {
			revokedConfirmed: false,
			sessionCleared: loaded.corrupted,
			failure
		}
	}
	return await revokeStoredSession(deps, loaded.session)
}

/** 原生 Glass 策略的唯一业务读取入口；失败时按最保守的磨砂降级处理。 */
export function readGlassMaterialPolicy(): GlassMaterialPolicyReport {
	try {
		const policy = getGlassMaterialPolicy()
		return {
			apiLevel: policy.apiLevel,
			platformSupported: policy.platformSupported,
			runtimeShaderPresent: policy.runtimeShaderPresent,
			verifiedForProduction: policy.verifiedForProduction,
			mode: policy.mode,
			reason: policy.reason
		}
	} catch (_error) {
		return {
			apiLevel: 0,
			platformSupported: false,
			runtimeShaderPresent: false,
			verifiedForProduction: false,
			mode: 'frosted_fallback',
			reason: '玻璃策略不可用，使用实色降级'
		}
	}
}

/** 首页 Dashboard 的唯一业务入口：凭证、设备身份与原生网络都留在服务层内。 */
export async function loadHomeDashboard(): Promise<HomeDashboardResult> {
	return await runLoadHomeDashboard({ dataClient, vault, now: () => Date.now() })
}

export { MOBILE_APP_VERSION }
