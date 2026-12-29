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
