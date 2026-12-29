import type {
	MobileAuditItem,
	MobileAuditPage,
	MobileDeliveryGateOverview,
	MobileDeliveryGateRunDetail,
	MobileDeliveryGateRunsResponse
} from '../contracts/mobile-contracts'
import type { MobileDataClient, MobileDataContext } from './mobile-data-client'
import type { SecureVault } from './session-vault'
import { loadStoredSession } from './session-vault'
import { describeFailure, type MobileFailure } from './mobile-errors'
import { presentMobileFailure } from './mobile-view-state'
import type { MobileViewState } from './mobile-view-state'

export interface GovernanceServiceDeps { dataClient: MobileDataClient; vault: SecureVault }
export interface GateOverviewResult { state: MobileViewState; overview: MobileDeliveryGateOverview | null; failure: MobileFailure | null }
export interface GateRunsResult { state: MobileViewState; response: MobileDeliveryGateRunsResponse | null; failure: MobileFailure | null }
export interface GateRunDetailResult { state: MobileViewState; detail: MobileDeliveryGateRunDetail | null; failure: MobileFailure | null }
export interface AuditListResult { state: MobileViewState; page: MobileAuditPage | null; failure: MobileFailure | null }
export interface AuditDetailResult { state: MobileViewState; item: MobileAuditItem | null; failure: MobileFailure | null }

function ctxOf(vault: SecureVault): MobileDataContext | null {
	const loaded = loadStoredSession(vault)
	if (loaded.session === null) return null
	return { connection: loaded.session.connection, token: loaded.session.token, permissions: loaded.session.permissions }
}
function stateFor(f: MobileFailure): MobileViewState { return presentMobileFailure(f).viewState }

export async function loadGateOverview(deps: GovernanceServiceDeps, taskId: string): Promise<GateOverviewResult> {
	const ctx = ctxOf(deps.vault)
	if (ctx === null) return { state: 'error', overview: null, failure: describeFailure('UNAUTHENTICATED') }
	const r = await deps.dataClient.getTaskDeliveryGate(ctx, taskId)
	if (!r.ok) return { state: stateFor(r.failure), overview: null, failure: r.failure }
	return { state: 'success', overview: r.value, failure: null }
}
export async function loadGateRuns(deps: GovernanceServiceDeps, taskId: string): Promise<GateRunsResult> {
	const ctx = ctxOf(deps.vault)
	if (ctx === null) return { state: 'error', response: null, failure: describeFailure('UNAUTHENTICATED') }
	const r = await deps.dataClient.listDeliveryGateRuns(ctx, taskId, { limit: 20 })
	if (!r.ok) return { state: stateFor(r.failure), response: null, failure: r.failure }
	return { state: 'success', response: r.value, failure: null }
}
export async function loadGateRunDetail(deps: GovernanceServiceDeps, runId: string): Promise<GateRunDetailResult> {
	const ctx = ctxOf(deps.vault)
	if (ctx === null) return { state: 'error', detail: null, failure: describeFailure('UNAUTHENTICATED') }
	const r = await deps.dataClient.getDeliveryGateRunDetail(ctx, runId)
	if (!r.ok) return { state: stateFor(r.failure), detail: null, failure: r.failure }
	return { state: 'success', detail: r.value, failure: null }
}
export async function loadAuditList(deps: GovernanceServiceDeps, cursor?: string): Promise<AuditListResult> {
	const ctx = ctxOf(deps.vault)
	if (ctx === null) return { state: 'error', page: null, failure: describeFailure('UNAUTHENTICATED') }
	const r = await deps.dataClient.listAudit(ctx, { limit: 30, cursor: cursor === undefined ? undefined : cursor })
	if (!r.ok) return { state: stateFor(r.failure), page: null, failure: r.failure }
	return { state: r.value.items.length === 0 ? 'empty' : 'success', page: r.value, failure: null }
}
export async function loadAuditDetail(deps: GovernanceServiceDeps, id: string): Promise<AuditDetailResult> {
	const ctx = ctxOf(deps.vault)
	if (ctx === null) return { state: 'error', item: null, failure: describeFailure('UNAUTHENTICATED') }
	const r = await deps.dataClient.getAuditDetail(ctx, id)
	if (!r.ok) return { state: stateFor(r.failure), item: null, failure: r.failure }
	return { state: 'success', item: r.value, failure: null }
}
