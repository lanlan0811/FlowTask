import type { MobileCognitiveCyclePage, MobileCognitiveSessionDetail, MobileCognitiveSessionPage } from '../contracts/mobile-contracts'
import type { MobileDataClient, MobileDataContext } from './mobile-data-client'
import type { SecureVault } from './session-vault'
import { loadStoredSession } from './session-vault'
import { describeFailure, type MobileFailure } from './mobile-errors'
import { presentMobileFailure } from './mobile-view-state'
import type { MobileViewState } from './mobile-view-state'

export interface CognitiveServiceDeps { dataClient: MobileDataClient; vault: SecureVault }
export interface CognitiveSessionsResult { state: MobileViewState; page: MobileCognitiveSessionPage | null; failure: MobileFailure | null }
export interface CognitiveDetailResult { state: MobileViewState; detail: MobileCognitiveSessionDetail | null; failure: MobileFailure | null }
export interface CognitiveCyclesResult { state: MobileViewState; page: MobileCognitiveCyclePage | null; failure: MobileFailure | null }

function ctxOf(vault: SecureVault): MobileDataContext | null {
	const loaded = loadStoredSession(vault)
	if (loaded.session === null) return null
	return { connection: loaded.session.connection, token: loaded.session.token, permissions: loaded.session.permissions }
}
export async function loadCognitiveSessions(deps: CognitiveServiceDeps, cursor?: string): Promise<CognitiveSessionsResult> {
	const ctx = ctxOf(deps.vault)
	if (ctx === null) return { state: 'error', page: null, failure: describeFailure('UNAUTHENTICATED') }
	const r = await deps.dataClient.listCognitiveSessions(ctx, { limit: 30, cursor: cursor === undefined ? undefined : cursor })
	if (!r.ok) return { state: presentMobileFailure(r.failure).viewState, page: null, failure: r.failure }
	return { state: r.value.items.length === 0 ? 'empty' : 'success', page: r.value, failure: null }
}
export async function loadCognitiveSessionDetail(deps: CognitiveServiceDeps, id: string): Promise<CognitiveDetailResult> {
	const ctx = ctxOf(deps.vault)
	if (ctx === null) return { state: 'error', detail: null, failure: describeFailure('UNAUTHENTICATED') }
	const r = await deps.dataClient.getCognitiveSessionDetail(ctx, id)
	if (!r.ok) return { state: presentMobileFailure(r.failure).viewState, detail: null, failure: r.failure }
	return { state: 'success', detail: r.value, failure: null }
}
export async function loadCognitiveCycles(deps: CognitiveServiceDeps, id: string, cursor?: string): Promise<CognitiveCyclesResult> {
	const ctx = ctxOf(deps.vault)
	if (ctx === null) return { state: 'error', page: null, failure: describeFailure('UNAUTHENTICATED') }
	const r = await deps.dataClient.listCognitiveCycles(ctx, id, { limit: 20, cursor: cursor === undefined ? undefined : cursor })
	if (!r.ok) return { state: presentMobileFailure(r.failure).viewState, page: null, failure: r.failure }
	return { state: 'success', page: r.value, failure: null }
}
/** “最近上报”是快照文字，不推断进程存活。 */
export function describeRecentReport(dataUpdatedAt: string | null): string {
	return dataUpdatedAt === null || dataUpdatedAt.length === 0 ? '暂无最近上报' : '最近上报：' + dataUpdatedAt + '（只读快照，不代表进程存活）'
}
