import type {
	MobileCreateEvidenceRequest,
	MobileCreateIssueRequest,
	MobileEvidenceItem,
	MobileEvidencePage,
	MobileGitCommitListResponse,
	MobileIssueDetail,
	MobileIssuePage,
	MobileIssueSeverity,
	MobileIssueStatus
} from '../contracts/mobile-contracts'
import type { MobileDataClient, MobileDataContext } from './mobile-data-client'
import type { SecureVault } from './session-vault'
import { loadStoredSession } from './session-vault'
import { describeFailure, type MobileFailure } from './mobile-errors'
import { presentMobileFailure } from './mobile-view-state'
import type { MobileViewState } from './mobile-view-state'
import { makeIdempotencyKey, taskWriteFailureMessage } from './task-service'
import { mobileWriteBlockedFailure } from './mobile-connection-gate'

/** 问题/证据写入均由调用方带 expectedTaskRevision 与幂等键，经共享 MobileDataClient。 */
export interface IssueServiceDeps { dataClient: MobileDataClient; vault: SecureVault }
export interface IssueListFilters { status?: MobileIssueStatus; severity?: MobileIssueSeverity; taskId?: string }
export interface IssueListResult { state: MobileViewState; page: MobileIssuePage | null; failure: MobileFailure | null }
export interface IssueDetailResult { state: MobileViewState; detail: MobileIssueDetail | null; failure: MobileFailure | null }
export interface EvidenceListResult { state: MobileViewState; page: MobileEvidencePage | null; failure: MobileFailure | null }
export interface GitListResult { state: MobileViewState; list: MobileGitCommitListResponse | null; failure: MobileFailure | null }
export interface IssueWriteResult<T> { ok: boolean; value: T | null; failure: MobileFailure | null; conflict: boolean }

function contextOf(vault: SecureVault): MobileDataContext | null {
	const loaded = loadStoredSession(vault)
	if (loaded.session === null) return null
	return { connection: loaded.session.connection, token: loaded.session.token, permissions: loaded.session.permissions }
}
function stateFor(f: MobileFailure): MobileViewState { return presentMobileFailure(f).viewState }

export async function loadIssueList(deps: IssueServiceDeps, filters: IssueListFilters = {}): Promise<IssueListResult> {
	const ctx = contextOf(deps.vault)
	if (ctx === null) return { state: 'error', page: null, failure: describeFailure('UNAUTHENTICATED') }
	const r = await deps.dataClient.listIssues(ctx, { limit: 50, status: filters.status, severity: filters.severity, taskId: filters.taskId })
	if (!r.ok) return { state: stateFor(r.failure), page: null, failure: r.failure }
	return { state: r.value.items.length === 0 ? 'empty' : 'success', page: r.value, failure: null }
}
export async function loadIssueDetail(deps: IssueServiceDeps, id: string): Promise<IssueDetailResult> {
	const ctx = contextOf(deps.vault)
	if (ctx === null) return { state: 'error', detail: null, failure: describeFailure('UNAUTHENTICATED') }
	const r = await deps.dataClient.getIssueDetail(ctx, id)
	if (!r.ok) return { state: stateFor(r.failure), detail: null, failure: r.failure }
	return { state: 'success', detail: r.value, failure: null }
}
export async function loadEvidenceList(deps: IssueServiceDeps, taskId: string): Promise<EvidenceListResult> {
	const ctx = contextOf(deps.vault)
	if (ctx === null) return { state: 'error', page: null, failure: describeFailure('UNAUTHENTICATED') }
	const r = await deps.dataClient.listEvidence(ctx, taskId, { limit: 50 })
	if (!r.ok) return { state: stateFor(r.failure), page: null, failure: r.failure }
	return { state: r.value.items.length === 0 ? 'empty' : 'success', page: r.value, failure: null }
}
export async function loadGitEvidenceList(deps: IssueServiceDeps, taskId: string): Promise<GitListResult> {
	const ctx = contextOf(deps.vault)
	if (ctx === null) return { state: 'error', list: null, failure: describeFailure('UNAUTHENTICATED') }
	const r = await deps.dataClient.listGitCommits(ctx, taskId, { limit: 20 })
	if (!r.ok) return { state: stateFor(r.failure), list: null, failure: r.failure }
	return { state: 'success', list: r.value, failure: null }
}
export async function createIssue(deps: IssueServiceDeps, body: MobileCreateIssueRequest, key: string = makeIdempotencyKey()): Promise<IssueWriteResult<MobileIssueDetail>> {
	const blocked = mobileWriteBlockedFailure()
	if (blocked !== null) return { ok: false, value: null, failure: blocked, conflict: false }
	const ctx = contextOf(deps.vault)
	if (ctx === null) return { ok: false, value: null, failure: describeFailure('UNAUTHENTICATED'), conflict: false }
	const r = await deps.dataClient.createIssue(ctx, body, key)
	if (!r.ok) return { ok: false, value: null, failure: r.failure, conflict: r.failure.code === 'REVISION_CONFLICT' }
	return { ok: true, value: r.value, failure: null, conflict: false }
}
export async function createEvidence(deps: IssueServiceDeps, taskId: string, body: MobileCreateEvidenceRequest, key: string = makeIdempotencyKey()): Promise<IssueWriteResult<MobileEvidenceItem>> {
	const blocked = mobileWriteBlockedFailure()
	if (blocked !== null) return { ok: false, value: null, failure: blocked, conflict: false }
	const ctx = contextOf(deps.vault)
	if (ctx === null) return { ok: false, value: null, failure: describeFailure('UNAUTHENTICATED'), conflict: false }
	const r = await deps.dataClient.createEvidence(ctx, taskId, body, key)
	if (!r.ok) return { ok: false, value: null, failure: r.failure, conflict: r.failure.code === 'REVISION_CONFLICT' }
	return { ok: true, value: r.value, failure: null, conflict: false }
}
export function issueWriteFailureMessage(failure: MobileFailure): string { return taskWriteFailureMessage(failure) }

/** 证据文本安全渲染：只按纯文本显示，隐藏 Windows/Unix 绝对路径与常见敏感赋值。 */
export function safeEvidenceText(value: string): string {
	return value
		.replace(/[A-Za-z]:\\[^\s]+/g, '[已隐藏本机路径]')
		.replace(/(?:^|\s)\/(?:[^\s/]+\/)+[^\s]+/g, ' [已隐藏本机路径]')
		.replace(/(token|secret|password)\s*[:=]\s*\S+/gi, '[已隐藏敏感字段]')
		.slice(0, 4000)
}
