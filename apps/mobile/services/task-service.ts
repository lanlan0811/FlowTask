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

export interface TaskServiceDeps {
	dataClient: MobileDataClient
	vault: SecureVault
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
}

export interface TaskTreeResult {
	state: MobileViewState
	tree: MobileTaskTreeResponse | null
	failure: MobileFailure | null
}

export interface TaskDetailResult {
	state: MobileViewState
	detail: MobileTaskDetail | null
	failure: MobileFailure | null
}

export interface TaskWriteResult<T> {
	ok: boolean
	value: T | null
	failure: MobileFailure | null
	conflict: boolean
}

function contextOf(vault: SecureVault): MobileDataContext | null {
	const loaded = loadStoredSession(vault)
	if (loaded.session === null) return null
	return {
		connection: loaded.session.connection,
		token: loaded.session.token,
		permissions: loaded.session.permissions
	}
}

function stateFor(failure: MobileFailure): MobileViewState {
	return presentMobileFailure(failure).viewState
}

export async function loadTaskList(deps: TaskServiceDeps, filters: TaskListFilters = {}): Promise<TaskListResult> {
	const ctx = contextOf(deps.vault)
	if (ctx === null) return { state: 'error', page: null, failure: describeFailure('UNAUTHENTICATED') }
	const result = await deps.dataClient.listTasks(ctx, {
		limit: 50,
		status: filters.status,
		priority: filters.priority,
		search: filters.search,
		tag: filters.tag,
		rootOnly: filters.rootOnly
	})
	if (!result.ok) return { state: stateFor(result.failure), page: null, failure: result.failure }
	return { state: result.value.items.length === 0 ? 'empty' : 'success', page: result.value, failure: null }
}

export async function loadTaskTree(deps: TaskServiceDeps, maxDepth: number = 8): Promise<TaskTreeResult> {
	const ctx = contextOf(deps.vault)
	if (ctx === null) return { state: 'error', tree: null, failure: describeFailure('UNAUTHENTICATED') }
	const result = await deps.dataClient.getTaskTree(ctx, { maxDepth: maxDepth })
	if (!result.ok) return { state: stateFor(result.failure), tree: null, failure: result.failure }
	return { state: result.value.items.length === 0 ? 'empty' : 'success', tree: result.value, failure: null }
}

export async function loadTaskDetail(deps: TaskServiceDeps, taskId: string): Promise<TaskDetailResult> {
	const ctx = contextOf(deps.vault)
	if (ctx === null) return { state: 'error', detail: null, failure: describeFailure('UNAUTHENTICATED') }
	const result = await deps.dataClient.getTaskDetail(ctx, taskId)
	if (!result.ok) return { state: stateFor(result.failure), detail: null, failure: result.failure }
	return { state: 'success', detail: result.value, failure: null }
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
	const ctx = contextOf(deps.vault)
	if (ctx === null) return { ok: false, value: null, failure: describeFailure('UNAUTHENTICATED'), conflict: false }
	const result = await deps.dataClient.createTask(ctx, body, idempotencyKey)
	if (!result.ok) return { ok: false, value: null, failure: result.failure, conflict: conflictOf(result.failure) }
	return { ok: true, value: result.value, failure: null, conflict: false }
}

export async function updateTask(deps: TaskServiceDeps, taskId: string, body: MobileUpdateTaskRequest): Promise<TaskWriteResult<MobileTaskSummary>> {
	const blocked = mobileWriteBlockedFailure()
	if (blocked !== null) return { ok: false, value: null, failure: blocked, conflict: false }
	const ctx = contextOf(deps.vault)
	if (ctx === null) return { ok: false, value: null, failure: describeFailure('UNAUTHENTICATED'), conflict: false }
	const result = await deps.dataClient.updateTask(ctx, taskId, body)
	if (!result.ok) return { ok: false, value: null, failure: result.failure, conflict: conflictOf(result.failure) }
	return { ok: true, value: result.value, failure: null, conflict: false }
}

export async function reportTaskProgress(deps: TaskServiceDeps, taskId: string, body: MobileTaskProgressRequest, idempotencyKey: string): Promise<TaskWriteResult<MobileTaskSummary>> {
	const blocked = mobileWriteBlockedFailure()
	if (blocked !== null) return { ok: false, value: null, failure: blocked, conflict: false }
	const ctx = contextOf(deps.vault)
	if (ctx === null) return { ok: false, value: null, failure: describeFailure('UNAUTHENTICATED'), conflict: false }
	const result = await deps.dataClient.reportTaskProgress(ctx, taskId, body, idempotencyKey)
	if (!result.ok) return { ok: false, value: null, failure: result.failure, conflict: conflictOf(result.failure) }
	return { ok: true, value: result.value, failure: null, conflict: false }
}

/** 写成功后的失效范围：任务列表/树/详情 + 首页 Dashboard + 动态（下轮刷新时读取）。 */
export function taskInvalidationScopes(): string[] {
	return ['tasks', 'dashboard', 'activity']
}
