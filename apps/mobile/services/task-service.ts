import type {
	MobileCreateTaskRequest,
	MobileTaskDetail,
	MobileTaskPage,
	MobileTaskPriority,
	MobileTaskProgressRequest,
	MobileTaskStatus,
	MobileTaskSummary,
	MobileTaskTreeResponse,
	MobileUpdateTaskRequest
} from '../contracts/mobile-contracts'
import type { MobileDataClient, MobileDataContext } from './mobile-data-client'
import type { MobileFailure } from './mobile-errors'
import { describeFailure } from './mobile-errors'
import { loadStoredSession, type SecureVault } from './session-vault'
import { mobileWriteBlockedFailure } from './mobile-connection-gate'
import { presentMobileFailure } from './mobile-view-state'
import type { MobileViewState } from './mobile-view-state'
import type { StoredSession } from './models'
import {
	offlineCacheFailureAllowed,
	readOfflineCacheEntry,
	taskDetailCacheKey,
	taskListCacheKey,
	taskTreeCacheKey,
	writeOfflineCacheEntry
} from './mobile-offline-cache'

export interface TaskServiceDeps {
	dataClient: MobileDataClient
	vault: SecureVault
	now?: () => number
}

export interface TaskListFilters {
	status?: MobileTaskStatus
	priority?: MobileTaskPriority
	search?: string
	tag?: string
	rootOnly?: boolean
}

export interface TaskListResult {
	state: MobileViewState
	page: MobileTaskPage | null
	failure: MobileFailure | null
	source: 'network' | 'cache'
	lastSuccessfulSyncAt: string
}

export interface TaskTreeResult {
	state: MobileViewState
	tree: MobileTaskTreeResponse | null
	failure: MobileFailure | null
	source: 'network' | 'cache'
	lastSuccessfulSyncAt: string
}

export interface TaskDetailResult {
	state: MobileViewState
	detail: MobileTaskDetail | null
	failure: MobileFailure | null
	source: 'network' | 'cache'
	lastSuccessfulSyncAt: string
}

export interface TaskWriteResult<T> {
	ok: boolean
	value: T | null
	failure: MobileFailure | null
	conflict: boolean
}

function sessionOf(vault: SecureVault): StoredSession | null {
	return loadStoredSession(vault).session
}

function contextOf(session: StoredSession): MobileDataContext {
	return {
		connection: session.connection,
		token: session.token,
		permissions: session.permissions
	}
}

function nowMs(deps: TaskServiceDeps): number {
	return deps.now !== undefined ? deps.now() : Date.now()
}

function stateFor(failure: MobileFailure): MobileViewState {
	return presentMobileFailure(failure).viewState
}

export async function loadTaskList(deps: TaskServiceDeps, filters: TaskListFilters = {}): Promise<TaskListResult> {
	const session = sessionOf(deps.vault)
	if (session === null) {
		return { state: 'error', page: null, failure: describeFailure('UNAUTHENTICATED'), source: 'network', lastSuccessfulSyncAt: '' }
	}
	const key = taskListCacheKey(filters)
	const now = nowMs(deps)
	const result = await deps.dataClient.listTasks(contextOf(session), {
		limit: 50,
		status: filters.status,
		priority: filters.priority,
		search: filters.search,
		tag: filters.tag,
		rootOnly: filters.rootOnly
	})
	if (!result.ok) {
		if (offlineCacheFailureAllowed(result.failure.code)) {
			const hit = readOfflineCacheEntry<MobileTaskPage>(deps.vault, session, key, now)
			if (hit !== null) {
				return { state: 'stale', page: hit.value, failure: result.failure, source: 'cache', lastSuccessfulSyncAt: hit.lastSuccessfulSyncAt }
			}
		}
		return { state: stateFor(result.failure), page: null, failure: result.failure, source: 'network', lastSuccessfulSyncAt: '' }
	}
	writeOfflineCacheEntry(deps.vault, session, key, 'tasks', result.value, now)
	return {
		state: result.value.items.length === 0 ? 'empty' : 'success',
		page: result.value,
		failure: null,
		source: 'network',
		lastSuccessfulSyncAt: new Date(now).toISOString()
	}
}

export async function loadTaskTree(deps: TaskServiceDeps, maxDepth: number = 8): Promise<TaskTreeResult> {
	const session = sessionOf(deps.vault)
	if (session === null) {
		return { state: 'error', tree: null, failure: describeFailure('UNAUTHENTICATED'), source: 'network', lastSuccessfulSyncAt: '' }
	}
	const key = taskTreeCacheKey(maxDepth)
	const now = nowMs(deps)
	const result = await deps.dataClient.getTaskTree(contextOf(session), { maxDepth: maxDepth })
	if (!result.ok) {
		if (offlineCacheFailureAllowed(result.failure.code)) {
			const hit = readOfflineCacheEntry<MobileTaskTreeResponse>(deps.vault, session, key, now)
			if (hit !== null) {
				return { state: 'stale', tree: hit.value, failure: result.failure, source: 'cache', lastSuccessfulSyncAt: hit.lastSuccessfulSyncAt }
			}
		}
		return { state: stateFor(result.failure), tree: null, failure: result.failure, source: 'network', lastSuccessfulSyncAt: '' }
	}
	writeOfflineCacheEntry(deps.vault, session, key, 'tasks', result.value, now)
	return {
		state: result.value.items.length === 0 ? 'empty' : 'success',
		tree: result.value,
		failure: null,
		source: 'network',
		lastSuccessfulSyncAt: new Date(now).toISOString()
	}
}

export async function loadTaskDetail(deps: TaskServiceDeps, taskId: string): Promise<TaskDetailResult> {
	const session = sessionOf(deps.vault)
	if (session === null) {
		return { state: 'error', detail: null, failure: describeFailure('UNAUTHENTICATED'), source: 'network', lastSuccessfulSyncAt: '' }
	}
	const key = taskDetailCacheKey(taskId)
	const now = nowMs(deps)
	const result = await deps.dataClient.getTaskDetail(contextOf(session), taskId)
	if (!result.ok) {
		if (offlineCacheFailureAllowed(result.failure.code)) {
			const hit = readOfflineCacheEntry<MobileTaskDetail>(deps.vault, session, key, now)
			if (hit !== null) {
				return { state: 'stale', detail: hit.value, failure: result.failure, source: 'cache', lastSuccessfulSyncAt: hit.lastSuccessfulSyncAt }
			}
		}
		return { state: stateFor(result.failure), detail: null, failure: result.failure, source: 'network', lastSuccessfulSyncAt: '' }
	}
	writeOfflineCacheEntry(deps.vault, session, key, 'tasks', result.value, now)
	return { state: 'success', detail: result.value, failure: null, source: 'network', lastSuccessfulSyncAt: new Date(now).toISOString() }
}

function conflictOf(failure: MobileFailure | null): boolean {
	return failure !== null && failure.code === 'REVISION_CONFLICT'
}

/** 保存冲突提示：必须重载，不允许静默覆盖。 */
export function taskWriteFailureMessage(failure: MobileFailure): string {
	if (failure.code === 'REVISION_CONFLICT') return '数据已被其他端更新，请重新加载后再保存；不会覆盖其他端的修改。'
	return presentMobileFailure(failure).message
}

export function makeIdempotencyKey(): string {
	const random = Math.floor(Math.random() * 0x7fffffff).toString(36)
	return 'm3-04-' + Date.now().toString(36) + '-' + random
}

export async function createTask(deps: TaskServiceDeps, body: MobileCreateTaskRequest, idempotencyKey: string): Promise<TaskWriteResult<MobileTaskSummary>> {
	const blocked = mobileWriteBlockedFailure()
	if (blocked !== null) return { ok: false, value: null, failure: blocked, conflict: false }
	const session = sessionOf(deps.vault)
	if (session === null) return { ok: false, value: null, failure: describeFailure('UNAUTHENTICATED'), conflict: false }
	const result = await deps.dataClient.createTask(contextOf(session), body, idempotencyKey)
	if (!result.ok) return { ok: false, value: null, failure: result.failure, conflict: conflictOf(result.failure) }
	return { ok: true, value: result.value, failure: null, conflict: false }
}

export async function updateTask(deps: TaskServiceDeps, taskId: string, body: MobileUpdateTaskRequest): Promise<TaskWriteResult<MobileTaskSummary>> {
	const blocked = mobileWriteBlockedFailure()
	if (blocked !== null) return { ok: false, value: null, failure: blocked, conflict: false }
	const session = sessionOf(deps.vault)
	if (session === null) return { ok: false, value: null, failure: describeFailure('UNAUTHENTICATED'), conflict: false }
	const result = await deps.dataClient.updateTask(contextOf(session), taskId, body)
	if (!result.ok) return { ok: false, value: null, failure: result.failure, conflict: conflictOf(result.failure) }
	return { ok: true, value: result.value, failure: null, conflict: false }
}

export async function reportTaskProgress(deps: TaskServiceDeps, taskId: string, body: MobileTaskProgressRequest, idempotencyKey: string): Promise<TaskWriteResult<MobileTaskSummary>> {
	const blocked = mobileWriteBlockedFailure()
	if (blocked !== null) return { ok: false, value: null, failure: blocked, conflict: false }
	const session = sessionOf(deps.vault)
	if (session === null) return { ok: false, value: null, failure: describeFailure('UNAUTHENTICATED'), conflict: false }
	const result = await deps.dataClient.reportTaskProgress(contextOf(session), taskId, body, idempotencyKey)
	if (!result.ok) return { ok: false, value: null, failure: result.failure, conflict: conflictOf(result.failure) }
	return { ok: true, value: result.value, failure: null, conflict: false }
}

/** 写成功后的失效范围：任务列表/树/详情 + 首页 Dashboard + 动态（下轮刷新时读取）。 */
export function taskInvalidationScopes(): string[] {
	return ['tasks', 'dashboard', 'activity']
}
