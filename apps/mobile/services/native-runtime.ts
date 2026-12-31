import {
	getGlassMaterialPolicy,
	appLockCapability,
	appLockDisable,
	appLockEnable,
	appLockEnsureUnlocked,
	appLockGetState,
	appLockLockNow,
	appLockSetTimeout,
	notificationCancel,
	notificationConsumeRoute,
	notificationOpenSettings,
	notificationPermissionProbe,
	notificationRequestPermission,
	notificationSchedule,
	notificationSyncNow,
	updateCleanupOldPackages,
	updateDownloadProgress,
	updateDownloadVerified,
	updateFetchChecksum,
	updateFetchRelease,
	updateInstallStatus,
	updateInstallVerified,
	updateOpenInstallSettings,
	secureHttpsRequest,
	secureVaultClear,
	secureVaultDelete,
	secureVaultGet,
	secureVaultHas,
	secureVaultPut,
	secureVaultRead
} from '@/uni_modules/flowtask-native'
import { MOBILE_APP_VERSION } from '../config/mobile'
import { cancelPendingLocalScan, scanLocalQrCode } from '../utils/local-qr-scanner'
import type { LocalQrScanResult } from '../utils/local-qr-scanner'
import { describeFailure } from './mobile-errors'
import type { MobileFailure } from './mobile-errors'
import { createMobileApi, type MobileApi } from './mobile-api'
import { createMobileDataClient, type MobileDataClient } from './mobile-data-client'
import { loadHomeDashboard as runLoadHomeDashboard, type HomeDashboardResult } from './home-dashboard-service'
import {
	createTask as runCreateTask,
	loadTaskDetail as runLoadTaskDetail,
	loadTaskList as runLoadTaskList,
	loadTaskTree as runLoadTaskTree,
	reportTaskProgress as runReportTaskProgress,
	updateTask as runUpdateTask,
	type TaskDetailResult,
	type TaskListFilters,
	type TaskListResult,
	type TaskTreeResult,
	type TaskWriteResult
} from './task-service'
import type { MobileCreateEvidenceRequest, MobileCreateIssueRequest, MobileCreateTaskRequest, MobileTaskProgressRequest, MobileTaskSummary, MobileUpdateTaskRequest } from '../contracts/mobile-contracts'
import { loadActivityList as runLoadActivityList, type ActivityListResult } from './activity-service'
import {
	loadCognitiveCycles as runLoadCognitiveCycles,
	loadCognitiveSessionDetail as runLoadCognitiveSessionDetail,
	loadCognitiveSessions as runLoadCognitiveSessions,
	type CognitiveCyclesResult,
	type CognitiveDetailResult,
	type CognitiveSessionsResult
} from './cognitive-service'
import {
	loadAuditDetail as runLoadAuditDetail,
	loadAuditList as runLoadAuditList,
	loadGateOverview as runLoadGateOverview,
	loadGateRunDetail as runLoadGateRunDetail,
	loadGateRuns as runLoadGateRuns,
	type AuditDetailResult,
	type AuditListResult,
	type GateOverviewResult,
	type GateRunDetailResult,
	type GateRunsResult
} from './governance-service'
import {
	createEvidence as runCreateEvidence,
	createIssue as runCreateIssue,
	loadEvidenceList as runLoadEvidenceList,
	loadGitEvidenceList as runLoadGitEvidenceList,
	loadIssueDetail as runLoadIssueDetail,
	loadIssueList as runLoadIssueList,
	type EvidenceListResult,
	type GitListResult,
	type IssueDetailResult,
	type IssueListFilters,
	type IssueListResult,
	type IssueWriteResult
} from './issue-service'
import type { DeviceIdentity, SessionSummary } from './models'
import { summarizeSession } from './models'
import { createPairingFlow, type PairingOutcome, type PairingProgress } from './pairing-flow'
import { createSecureHttpClient, type SecureHttpsTransport } from './http-client'
import {
	clearStoredSession,
	loadStoredSession,
	type SecureVault,
	type VaultRecordReadResult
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
import { clearMobileCache } from './mobile-cache-store'
import {
	canEnterOfflineReadOnly,
	hasReadableOfflineCache,
	readOfflineCacheStats as runReadOfflineCacheStats,
	type OfflineCacheStats
} from './mobile-offline-cache'
import {
	getMobileConnectionGate,
	isMobileWriteAllowed,
	setMobileConnectionGate
} from './mobile-connection-gate'
import {
	disableAppLockWithAuth,
	enableAppLockWithAuth,
	ensureAppUnlocked as runEnsureAppUnlocked,
	lockAppNow as runLockAppNow,
	readAppLockCapability as readAppLockCapabilityReport,
	readAppLockState as readAppLockStateReport,
	setAppLockTimeout,
	type AppLockAuthResult,
	type AppLockBridge,
	type AppLockCapabilityReport,
	type AppLockState
} from './app-lock-service'
import {
	loadAppPreferences,
	loadNotificationState,
	saveAppPreferences,
	type UpdateSource
} from './mobile-settings-store'
import {
	checkNotificationEnableEligibility,
	parseNotificationPermissionState,
	parseNotificationSyncResult,
	type NotificationPermissionState,
	type NotificationStatusSnapshot,
	type NotificationSyncResult
} from './notification-service'
import {
	parseUpdateFetchEnvelope,
	parseReleaseList,
	resolveUpdatePlan,
	selectUpdateCandidates,
	shouldAutoCheckUpdates,
	type ReleaseProbe,
	type UpdateChannel,
	type UpdateCheckOutcome,
	type UpdateDownloadOutcome,
	type UpdateInstallOutcome,
	type UpdatePlan,
	type UpdateProgressSnapshot,
	type VerifiedUpdateCandidate
} from './update-service'

const vault: SecureVault = {
	put: secureVaultPut,
	get: secureVaultGet,
	has: secureVaultHas,
	delete: secureVaultDelete,
	read: (name: string): VaultRecordReadResult => {
		try {
			const raw = secureVaultRead(name)
			const parsed: unknown = JSON.parse(raw)
			if (parsed === null || typeof parsed !== 'object') {
				return { status: 'io_error', value: '' }
			}
			const candidate = parsed as Record<string, unknown>
			const status = candidate['status']
			const value = candidate['value']
			if ((status === 'ok' || status === 'missing' || status === 'corrupted' ||
				status === 'key_unavailable' || status === 'io_error') &&
				typeof value === 'string') {
				return { status, value }
			}
			return { status: 'io_error', value: '' }
		} catch (_error) {
			return { status: 'io_error', value: '' }
		}
	},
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
const appLockBridge: AppLockBridge = {
	capability: appLockCapability,
	getState: appLockGetState,
	enable: appLockEnable,
	disable: appLockDisable,
	lockNow: appLockLockNow,
	ensureUnlocked: appLockEnsureUnlocked,
	setTimeout: appLockSetTimeout
}
let pendingUpdatePlan: UpdatePlan | null = null
let updateCheckInFlight: Promise<UpdateCheckOutcome> | null = null

export async function beginPairing(
	rawQr: string,
	deviceName: string,
	onProgress: (progress: PairingProgress) => void
): Promise<PairingOutcome> {
	const device: DeviceIdentity = {
		name: normalizeDeviceName(deviceName),
		platform: 'android',
		appVersion: MOBILE_APP_VERSION
	}
	const outcome = await pairingFlow.begin(rawQr, device, onProgress)
	if (outcome.status === 'success') {
		setMobileConnectionGate('ready')
		coordinateNotificationJob()
	} else if (outcome.status === 'error' && outcome.sessionSaved) {
		setMobileConnectionGate('offline')
	} else {
		setMobileConnectionGate('unauthenticated')
	}
	return outcome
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

export async function verifySavedSession(): Promise<SessionViewState> {
	setMobileConnectionGate('refreshing')
	const verified = await verifyStoredSessionInVault(deps)
	if (verified.status === 'connected') {
		const refreshed = await runLoadHomeDashboard({ dataClient, vault, now: () => Date.now() })
		if (refreshed.failure === null) {
			setMobileConnectionGate('ready')
			coordinateNotificationJob()
			return verified
		}
		const readOnly = offlineReadOnlyState(verified.summary, refreshed.failure)
		if (readOnly !== null) {
			setMobileConnectionGate('offline')
			return readOnly
		}
		setMobileConnectionGate('offline')
		return { status: 'offline', summary: verified.summary, failure: refreshed.failure }
	}
	if (verified.status === 'offline' && verified.failure !== null && verified.summary !== null) {
		const readOnly = offlineReadOnlyState(verified.summary, verified.failure)
		if (readOnly !== null) {
			setMobileConnectionGate('offline')
			return readOnly
		}
	}
	setMobileConnectionGate(verified.status === 'offline' ? 'offline' : 'unauthenticated')
	return verified
}

function offlineReadOnlyState(
	summary: SessionSummary | null,
	failure: MobileFailure
): SessionViewState | null {
	if (summary === null) return null
	const loaded = loadStoredSession(vault)
	if (loaded.session === null) return null
	const now = Date.now()
	if (!canEnterOfflineReadOnly(
		loaded.session,
		failure.code,
		hasReadableOfflineCache(vault, loaded.session, now),
		now
	)) return null
	return { status: 'offline', summary, failure, readOnly: true }
}

export function clearSavedSession(): boolean {
	const cleared = clearStoredSession(vault)
	if (cleared) {
		setMobileConnectionGate('unauthenticated')
		cancelNotificationSync()
	}
	return cleared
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
	const outcome = await revokeStoredSession(deps, loaded.session)
	if (outcome.sessionCleared) {
		setMobileConnectionGate('unauthenticated')
		cancelNotificationSync()
	}
	return outcome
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

export function readAppLockCapability(): AppLockCapabilityReport {
	return readAppLockCapabilityReport(appLockBridge)
}

export function readAppLockState(): AppLockState {
	return readAppLockStateReport(appLockBridge)
}

export function enableSavedAppLock(timeoutSeconds: number): Promise<AppLockAuthResult> {
	return enableAppLockWithAuth(appLockBridge, timeoutSeconds)
}

export function disableSavedAppLock(): Promise<AppLockAuthResult> {
	return disableAppLockWithAuth(appLockBridge)
}

export function lockAppNow(): boolean {
	return runLockAppNow(appLockBridge)
}

export function ensureAppUnlocked(): Promise<AppLockAuthResult> {
	return runEnsureAppUnlocked(appLockBridge)
}

export function updateAppLockTimeout(timeoutSeconds: number): boolean {
	return setAppLockTimeout(appLockBridge, timeoutSeconds)
}

export function readOfflineCacheStats(): OfflineCacheStats {
	const loaded = loadStoredSession(vault)
	if (loaded.session === null) return { bytes: 0, entries: 0, lastSyncAt: '', scopes: [] }
	return runReadOfflineCacheStats(vault, loaded.session, Date.now())
}

export function clearOfflineCache(): boolean {
	return clearMobileCache(vault)
}

export function consumeNotificationRoute(): boolean {
	try {
		return notificationConsumeRoute()
	} catch (_error) {
		return false
	}
}

function readNotificationPermissionState(): NotificationPermissionState {
	try {
		return parseNotificationPermissionState(notificationPermissionProbe())
	} catch (_error) {
		return parseNotificationPermissionState('')
	}
}

export function readNotificationStatus(): NotificationStatusSnapshot {
	const session = loadStoredSession(vault).session
	const preferences = loadAppPreferences(vault).value
	const permission = readNotificationPermissionState()
	const state = loadNotificationState(vault)
	if (state.status === 'reset') cancelNotificationSync()
	const eligibility = checkNotificationEnableEligibility(session, permission)
	return {
		enabled: preferences.notificationsEnabled,
		permission,
		canEnable: eligibility.ok,
		reason: eligibility.reason,
		lastSuccessAt: state.value.lastSuccessAt,
		lastNotifiedAt: state.value.lastNotifiedAt,
		lastAttentionCount: state.value.lastAttentionCount
	}
}

export function coordinateNotificationJob(): boolean {
	try {
		return notificationSchedule()
	} catch (_error) {
		return false
	}
}

export function cancelNotificationSync(): boolean {
	try {
		return notificationCancel()
	} catch (_error) {
		return false
	}
}

export function openSystemNotificationSettings(): boolean {
	try {
		return notificationOpenSettings()
	} catch (_error) {
		return false
	}
}

export async function syncNotificationsNow(): Promise<NotificationSyncResult> {
	try {
		return parseNotificationSyncResult(await notificationSyncNow())
	} catch (_error) {
		return { ok: false, status: 'failed', attentionCount: null }
	}
}

export async function setNotificationsEnabled(enabled: boolean): Promise<{ ok: boolean; reason: string }> {
	if (!enabled) {
		const current = loadAppPreferences(vault).value
		if (!saveAppPreferences(vault, { ...current, notificationsEnabled: false })) {
			return { ok: false, reason: 'storage_failed' }
		}
		cancelNotificationSync()
		return { ok: true, reason: 'disabled' }
	}
	const session = loadStoredSession(vault).session
	if (session === null) return { ok: false, reason: 'unpaired' }
	let permission = readNotificationPermissionState()
	if (permission.runtimePermissionRequired && !permission.granted) {
		try {
			permission = parseNotificationPermissionState(await notificationRequestPermission())
		} catch (_error) {
			permission = readNotificationPermissionState()
		}
	}
	const eligibility = checkNotificationEnableEligibility(session, permission)
	if (!eligibility.ok) return { ok: false, reason: eligibility.reason }
	const current = loadAppPreferences(vault).value
	if (!saveAppPreferences(vault, { ...current, notificationsEnabled: true })) {
		return { ok: false, reason: 'storage_failed' }
	}
	if (!coordinateNotificationJob()) {
		saveAppPreferences(vault, { ...current, notificationsEnabled: false })
		cancelNotificationSync()
		return { ok: false, reason: 'schedule_failed' }
	}
	return { ok: true, reason: 'ready' }
}

function parseNativeUpdateObject(raw: string): Record<string, unknown> | null {
	try {
		const parsed: unknown = JSON.parse(raw)
		if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
		return parsed as Record<string, unknown>
	} catch (_error) {
		return null
	}
}

async function probeUpdateSource(source: UpdateChannel): Promise<ReleaseProbe> {
	const started = Date.now()
	try {
		const envelope = parseUpdateFetchEnvelope(await updateFetchRelease(source))
		const latency = Math.max(0, Date.now() - started)
		if (!envelope.ok) {
			return { source, ok: false, candidates: [], latencyMs: latency, error: envelope.error }
		}
		if (envelope.status !== 200) {
			return { source, ok: false, candidates: [], latencyMs: latency, error: 'HTTP_' + envelope.status.toString() }
		}
		return parseReleaseList(source, envelope.body, latency)
	} catch (_error) {
		return { source, ok: false, candidates: [], latencyMs: Math.max(0, Date.now() - started), error: 'NETWORK_ERROR' }
	}
}

async function fetchUpdateChecksumText(source: UpdateChannel, version: string): Promise<string | null> {
	try {
		const envelope = parseUpdateFetchEnvelope(await updateFetchChecksum(source, version))
		if (!envelope.ok || envelope.status !== 200) return null
		return envelope.body
	} catch (_error) {
		return null
	}
}

async function runUpdateCheck(manual: boolean): Promise<UpdateCheckOutcome> {
	const current = loadAppPreferences(vault).value
	const now = Date.now()
	const checkedAt = new Date(now).toISOString()
	if (!manual && (!current.autoCheckUpdates || !shouldAutoCheckUpdates(current.lastUpdateCheckAt, now))) {
		return { status: 'skipped', plan: null, reason: 'interval', checkedAt, probes: [] }
	}
	saveAppPreferences(vault, { ...current, lastUpdateCheckAt: checkedAt })
	const preference: UpdateSource = current.updateSource
	const probes: ReleaseProbe[] = preference === 'auto'
		? await Promise.all([probeUpdateSource('github'), probeUpdateSource('gitcode')])
		: [await probeUpdateSource(preference)]
	if (!probes.some((probe) => probe.ok)) {
		return { status: 'error', plan: null, reason: 'ALL_SOURCES_FAILED', checkedAt, probes }
	}
	const selection = selectUpdateCandidates(probes, MOBILE_APP_VERSION, preference)
	if (selection === null) {
		return { status: 'up_to_date', plan: null, reason: '', checkedAt, probes }
	}
	const resolved = await resolveUpdatePlan(selection, fetchUpdateChecksumText)
	if (resolved.plan === null) {
		return { status: 'error', plan: null, reason: resolved.error, checkedAt, probes }
	}
	pendingUpdatePlan = resolved.plan
	return { status: 'update_available', plan: resolved.plan, reason: '', checkedAt, probes }
}

export async function checkForAppUpdate(manual: boolean = true): Promise<UpdateCheckOutcome> {
	if (updateCheckInFlight !== null) return updateCheckInFlight
	const task = runUpdateCheck(manual)
	updateCheckInFlight = task
	try {
		return await task
	} finally {
		if (updateCheckInFlight === task) updateCheckInFlight = null
	}
}

export function autoCheckUpdatesOnForeground(): Promise<UpdateCheckOutcome> {
	return checkForAppUpdate(false)
}

export function readPendingUpdatePlan(): UpdatePlan | null {
	return pendingUpdatePlan
}

export function clearPendingUpdatePlan(): void {
	pendingUpdatePlan = null
}

export async function downloadUpdatePlan(plan: UpdatePlan): Promise<UpdateDownloadOutcome> {
	let lastError = 'DOWNLOAD_FAILED'
	for (const candidate of plan.candidates) {
		let raw: string
		try {
			raw = await updateDownloadVerified(candidate.source, plan.version, candidate.sha256, candidate.apkSize)
		} catch (_error) {
			lastError = 'NETWORK_ERROR'
			continue
		}
		const result = parseNativeUpdateObject(raw)
		if (result !== null && result['ok'] === true) {
			const bytes = result['bytes']
			return {
				ok: true,
				status: 'ok',
				candidate,
				bytes: typeof bytes === 'number' && Number.isFinite(bytes) ? bytes : candidate.apkSize,
				error: ''
			}
		}
		lastError = result !== null && typeof result['error'] === 'string' ? result['error'] : 'DOWNLOAD_FAILED'
	}
	return { ok: false, status: 'download_failed', candidate: null, bytes: 0, error: lastError }
}

export async function installDownloadedUpdate(
	plan: UpdatePlan,
	candidate: VerifiedUpdateCandidate
): Promise<UpdateInstallOutcome> {
	try {
		const result = parseNativeUpdateObject(
			await updateInstallVerified(plan.version, candidate.sha256, candidate.apkSize)
		)
		if (result === null) return { ok: false, status: 'failed' }
		return {
			ok: result['ok'] === true,
			status: typeof result['status'] === 'string' ? result['status'] : 'failed'
		}
	} catch (_error) {
		return { ok: false, status: 'failed' }
	}
}

export function readUpdateInstallStatus(): { status: string; versionName: string } {
	try {
		const result = parseNativeUpdateObject(updateInstallStatus())
		if (result === null) return { status: 'none', versionName: '' }
		return {
			status: typeof result['status'] === 'string' ? result['status'] : 'none',
			versionName: typeof result['versionName'] === 'string' ? result['versionName'] : ''
		}
	} catch (_error) {
		return { status: 'none', versionName: '' }
	}
}

export function readUpdateDownloadProgress(): UpdateProgressSnapshot {
	try {
		const result = parseNativeUpdateObject(updateDownloadProgress())
		if (result === null) return { version: '', downloaded: 0, total: 0, active: false }
		return {
			version: typeof result['version'] === 'string' ? result['version'] : '',
			downloaded: typeof result['downloaded'] === 'number' ? result['downloaded'] : 0,
			total: typeof result['total'] === 'number' ? result['total'] : 0,
			active: result['active'] === true
		}
	} catch (_error) {
		return { version: '', downloaded: 0, total: 0, active: false }
	}
}

export function openInstallPermissionSettings(): boolean {
	try {
		return updateOpenInstallSettings()
	} catch (_error) {
		return false
	}
}

export function cleanupUpdateCache(): boolean {
	try {
		return updateCleanupOldPackages()
	} catch (_error) {
		return false
	}
}

export function readUpdatePreferences(): {
	autoCheckUpdates: boolean
	updateSource: UpdateSource
	lastUpdateCheckAt: string
} {
	const value = loadAppPreferences(vault).value
	return {
		autoCheckUpdates: value.autoCheckUpdates,
		updateSource: value.updateSource,
		lastUpdateCheckAt: value.lastUpdateCheckAt
	}
}

export function setUpdateAutoCheck(enabled: boolean): boolean {
	const current = loadAppPreferences(vault).value
	return saveAppPreferences(vault, { ...current, autoCheckUpdates: enabled })
}

export function setUpdateSourcePreference(source: UpdateSource): boolean {
	if (source !== 'auto' && source !== 'github' && source !== 'gitcode') return false
	const current = loadAppPreferences(vault).value
	return saveAppPreferences(vault, { ...current, updateSource: source })
}

/** 首页 Dashboard 的唯一业务入口：凭证、设备身份与原生网络都留在服务层内。 */
export async function loadHomeDashboard(): Promise<HomeDashboardResult> {
	const result = await runLoadHomeDashboard({ dataClient, vault, now: () => Date.now() })
	if (result.state === 'stale' || result.state === 'offline') {
		setMobileConnectionGate('offline')
	} else if (result.failure !== null &&
		(result.failure.code === 'UNAUTHENTICATED' || result.failure.code === 'DEVICE_REVOKED' ||
			result.failure.code === 'VAULT_CORRUPTED' || result.failure.code.startsWith('TLS_'))) {
		setMobileConnectionGate('unauthenticated')
	}
	return result
}

export function loadTaskListData(filters: TaskListFilters = {}): Promise<TaskListResult> {
	return runLoadTaskList({ dataClient, vault }, filters)
}

export function loadTaskTreeData(maxDepth: number = 8): Promise<TaskTreeResult> {
	return runLoadTaskTree({ dataClient, vault }, maxDepth)
}

export function loadTaskDetailData(taskId: string): Promise<TaskDetailResult> {
	return runLoadTaskDetail({ dataClient, vault }, taskId)
}

export function createTaskData(body: MobileCreateTaskRequest, key: string): Promise<TaskWriteResult<MobileTaskSummary>> {
	return runCreateTask({ dataClient, vault }, body, key)
}

export function updateTaskData(taskId: string, body: MobileUpdateTaskRequest): Promise<TaskWriteResult<MobileTaskSummary>> {
	return runUpdateTask({ dataClient, vault }, taskId, body)
}

export function reportTaskProgressData(taskId: string, body: MobileTaskProgressRequest, key: string): Promise<TaskWriteResult<MobileTaskSummary>> {
	return runReportTaskProgress({ dataClient, vault }, taskId, body, key)
}

export function loadIssueListData(filters: IssueListFilters = {}): Promise<IssueListResult> {
	return runLoadIssueList({ dataClient, vault }, filters)
}
export function loadIssueDetailData(id: string): Promise<IssueDetailResult> {
	return runLoadIssueDetail({ dataClient, vault }, id)
}
export function loadEvidenceListData(taskId: string): Promise<EvidenceListResult> {
	return runLoadEvidenceList({ dataClient, vault }, taskId)
}
export function loadGitEvidenceListData(taskId: string): Promise<GitListResult> {
	return runLoadGitEvidenceList({ dataClient, vault }, taskId)
}
export function createIssueData(body: MobileCreateIssueRequest, key: string): Promise<IssueWriteResult<import('../contracts/mobile-contracts').MobileIssueSummary>> {
	return runCreateIssue({ dataClient, vault }, body, key)
}
export function createEvidenceData(taskId: string, body: MobileCreateEvidenceRequest, key: string): Promise<IssueWriteResult<import('../contracts/mobile-contracts').MobileEvidenceItem>> {
	return runCreateEvidence({ dataClient, vault }, taskId, body, key)
}
export function loadActivityData(cursor?: string): Promise<ActivityListResult> {
	return runLoadActivityList({ dataClient, vault }, cursor)
}
export function loadCognitiveSessionsData(cursor?: string): Promise<CognitiveSessionsResult> {
	return runLoadCognitiveSessions({ dataClient, vault }, cursor)
}
export function loadCognitiveSessionDetailData(id: string): Promise<CognitiveDetailResult> {
	return runLoadCognitiveSessionDetail({ dataClient, vault }, id)
}
export function loadCognitiveCyclesData(id: string, cursor?: string): Promise<CognitiveCyclesResult> {
	return runLoadCognitiveCycles({ dataClient, vault }, id, cursor)
}
export function loadGateOverviewData(taskId: string): Promise<GateOverviewResult> { return runLoadGateOverview({ dataClient, vault }, taskId) }
export function loadGateRunsData(taskId: string): Promise<GateRunsResult> { return runLoadGateRuns({ dataClient, vault }, taskId) }
export function loadGateRunDetailData(runId: string): Promise<GateRunDetailResult> { return runLoadGateRunDetail({ dataClient, vault }, runId) }
export function loadAuditListData(cursor?: string): Promise<AuditListResult> { return runLoadAuditList({ dataClient, vault }, cursor) }
export function loadAuditDetailData(id: string): Promise<AuditDetailResult> { return runLoadAuditDetail({ dataClient, vault }, id) }

export { MOBILE_APP_VERSION }
export { getMobileConnectionGate, isMobileWriteAllowed }
