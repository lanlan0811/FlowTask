import { MOBILE_API_PREFIX, MOBILE_API_VERSION } from '../config/mobile'
import {
	validateMobileActivityPage,
	validateMobileAuditItem,
	validateMobileAttentionPage,
	validateMobileAuditPage,
	validateMobileCognitiveCyclePage,
	validateMobileCognitiveSessionDetail,
	validateMobileCognitiveSessionPage,
	validateMobileDashboardResponse,
	validateMobileDeliveryGateOverview,
	validateMobileDeliveryGateRunDetail,
	validateMobileDeliveryGateRunsResponse,
	validateMobileEvidenceItem,
	validateMobileEvidencePage,
	validateMobileGitCommitListResponse,
	validateMobileIssueDetail,
	validateMobileIssuePage,
	validateMobileIssueSummary,
	validateMobileTaskDetail,
	validateMobileTaskPage,
	validateMobileTaskSummary,
	validateMobileTaskTreeResponse
} from '../contracts/mobile-contracts'
import type {
	MobileActivityPage,
	MobileAuditItem,
	MobileAttentionPage,
	MobileAuditPage,
	MobileCognitiveCyclePage,
	MobileCognitiveSessionDetail,
	MobileCognitiveSessionPage,
	MobileCreateEvidenceRequest,
	MobileCreateIssueRequest,
	MobileCreateTaskRequest,
	MobileDashboardResponse,
	MobileDeliveryGateOverview,
	MobileDeliveryGateRunDetail,
	MobileDeliveryGateRunsResponse,
	MobileEvidenceItem,
	MobileEvidencePage,
	MobileGitCommitListResponse,
	MobileIssueDetail,
	MobileIssuePage,
	MobileIssueSummary,
	MobileTaskDetail,
	MobileTaskPage,
	MobileTaskProgressRequest,
	MobileTaskSummary,
	MobileTaskTreeResponse,
	MobileUpdateTaskRequest
} from '../contracts/mobile-contracts'
import type { MobileCapability } from './capabilities'
import type { SecureHttpClient } from './http-client'
import { describeFailure } from './mobile-errors'
import type { SecureConnection } from './models'
import type { Result } from './result'

export interface MobileDataContext {
	connection: SecureConnection
	token: string
	permissions: MobileCapability[]
}

type QueryValue = string | number | boolean | undefined | null
type QueryRecord = Record<string, QueryValue>

function toQuery(query?: QueryRecord): string {
	if (query === undefined) return ''
	const parts: string[] = []
	const keys = Object.keys(query).sort()
	for (const key of keys) {
		const value = query[key]
		if (value === undefined || value === null) continue
		parts.push(encodeURIComponent(key) + '=' + encodeURIComponent(String(value)))
	}
	return parts.length === 0 ? '' : '?' + parts.join('&')
}

function invalidResponse<T>(): Result<T> {
	return { ok: false, failure: describeFailure('INVALID_RESPONSE') }
}

function denied<T>(): Result<T> {
	return { ok: false, failure: describeFailure('INSUFFICIENT_PERMISSION') }
}

/**
 * 类型化 /mobile/v1 REST 客户端（M3-02）。
 * 输入/输出只使用共享契约的 DTO 与运行时校验器；调用前做本地 capability 预检，
 * 绝不接触原生插件、证书、Keystore 或原始 HTTP；Token 只取调用栈内存中的 context。
 */
export interface MobileDataClient {
	getDashboard(ctx: MobileDataContext): Promise<Result<MobileDashboardResponse>>
	getAttention(ctx: MobileDataContext, query?: QueryRecord): Promise<Result<MobileAttentionPage>>
	getActivity(ctx: MobileDataContext, query?: QueryRecord): Promise<Result<MobileActivityPage>>
	listTasks(ctx: MobileDataContext, query?: QueryRecord): Promise<Result<MobileTaskPage>>
	getTaskTree(ctx: MobileDataContext, query?: QueryRecord): Promise<Result<MobileTaskTreeResponse>>
	getTaskDetail(ctx: MobileDataContext, id: string): Promise<Result<MobileTaskDetail>>
	listIssues(ctx: MobileDataContext, query?: QueryRecord): Promise<Result<MobileIssuePage>>
	getIssueDetail(ctx: MobileDataContext, id: string): Promise<Result<MobileIssueDetail>>
	listEvidence(ctx: MobileDataContext, taskId: string, query?: QueryRecord): Promise<Result<MobileEvidencePage>>
	listGitCommits(ctx: MobileDataContext, taskId: string, query?: QueryRecord): Promise<Result<MobileGitCommitListResponse>>
	listCognitiveSessions(ctx: MobileDataContext, query?: QueryRecord): Promise<Result<MobileCognitiveSessionPage>>
	getCognitiveSessionDetail(ctx: MobileDataContext, id: string): Promise<Result<MobileCognitiveSessionDetail>>
	listCognitiveCycles(ctx: MobileDataContext, id: string, query?: QueryRecord): Promise<Result<MobileCognitiveCyclePage>>
	getTaskDeliveryGate(ctx: MobileDataContext, taskId: string): Promise<Result<MobileDeliveryGateOverview>>
	listDeliveryGateRuns(ctx: MobileDataContext, taskId: string, query?: QueryRecord): Promise<Result<MobileDeliveryGateRunsResponse>>
	getDeliveryGateRunDetail(ctx: MobileDataContext, runId: string): Promise<Result<MobileDeliveryGateRunDetail>>
	listAudit(ctx: MobileDataContext, query?: QueryRecord): Promise<Result<MobileAuditPage>>
	getAuditDetail(ctx: MobileDataContext, id: string): Promise<Result<MobileAuditItem>>
	createTask(ctx: MobileDataContext, body: MobileCreateTaskRequest, idempotencyKey: string): Promise<Result<MobileTaskSummary>>
	updateTask(ctx: MobileDataContext, id: string, body: MobileUpdateTaskRequest): Promise<Result<MobileTaskSummary>>
	reportTaskProgress(ctx: MobileDataContext, id: string, body: MobileTaskProgressRequest, idempotencyKey: string): Promise<Result<MobileTaskSummary>>
	createIssue(ctx: MobileDataContext, body: MobileCreateIssueRequest, idempotencyKey: string): Promise<Result<MobileIssueSummary>>
	createEvidence(ctx: MobileDataContext, taskId: string, body: MobileCreateEvidenceRequest, idempotencyKey: string): Promise<Result<MobileEvidenceItem>>
}

export function createMobileDataClient(http: SecureHttpClient): MobileDataClient {
	async function read<T>(
		ctx: MobileDataContext,
		capability: MobileCapability,
		path: string,
		query: QueryRecord | undefined,
		validator: (value: unknown) => { ok: true; value: T } | { ok: false; issues: unknown[] }
	): Promise<Result<T>> {
		if (ctx.permissions.indexOf(capability) < 0) return denied<T>()
		if (ctx.connection.apiVersion !== MOBILE_API_VERSION) {
			return { ok: false, failure: describeFailure('VERSION_UNSUPPORTED') }
		}
		const response = await http.requestJson({
			connection: ctx.connection,
			method: 'GET',
			path: MOBILE_API_PREFIX + path + toQuery(query),
			token: ctx.token
		})
		if (!response.ok) return response
		const parsed = validator(response.value.value)
		if (!parsed.ok) return invalidResponse<T>()
		return { ok: true, value: parsed.value }
	}

	async function write<T>(
		ctx: MobileDataContext,
		capability: MobileCapability,
		method: 'POST' | 'PATCH',
		path: string,
		body: unknown,
		idempotencyKey: string | undefined,
		validator: (value: unknown) => { ok: true; value: T } | { ok: false; issues: unknown[] }
	): Promise<Result<T>> {
		if (ctx.permissions.indexOf(capability) < 0) return denied<T>()
		if (idempotencyKey !== undefined && (idempotencyKey.length < 16 || idempotencyKey.length > 128)) {
			return { ok: false, failure: describeFailure('VALIDATION_ERROR') }
		}
		const response = await http.requestJson({
			connection: ctx.connection,
			method,
			path: MOBILE_API_PREFIX + path,
			token: ctx.token,
			body: idempotencyKey === undefined ? body : { ...(body as Record<string, unknown>), idempotencyKey }
		})
		if (!response.ok) return response
		const parsed = validator(response.value.value)
		if (!parsed.ok) return invalidResponse<T>()
		return { ok: true, value: parsed.value }
	}

	const id = (value: string): string => encodeURIComponent(value)

	return {
		getDashboard: (ctx) => read(ctx, 'dashboard:read', '/dashboard', undefined, validateMobileDashboardResponse),
		getAttention: (ctx, query) => read(ctx, 'dashboard:read', '/dashboard/attention', query, validateMobileAttentionPage),
		getActivity: (ctx, query) => read(ctx, 'activity:read', '/activity', query, validateMobileActivityPage),
		listTasks: (ctx, query) => read(ctx, 'tasks:read', '/tasks', query, validateMobileTaskPage),
		getTaskTree: (ctx, query) => read(ctx, 'tasks:read', '/tasks/tree', query, validateMobileTaskTreeResponse),
		getTaskDetail: (ctx, taskId) => read(ctx, 'tasks:read', '/tasks/' + id(taskId), undefined, validateMobileTaskDetail),
		listIssues: (ctx, query) => read(ctx, 'issues:read', '/issues', query, validateMobileIssuePage),
		getIssueDetail: (ctx, issueId) => read(ctx, 'issues:read', '/issues/' + id(issueId), undefined, validateMobileIssueDetail),
		listEvidence: (ctx, taskId, query) => read(ctx, 'evidence:read', '/tasks/' + id(taskId) + '/evidence', query, validateMobileEvidencePage),
		listGitCommits: (ctx, taskId, query) => read(ctx, 'evidence:read', '/tasks/' + id(taskId) + '/git-commits', query, validateMobileGitCommitListResponse),
		listCognitiveSessions: (ctx, query) => read(ctx, 'runs:read', '/cognitive/sessions', query, validateMobileCognitiveSessionPage),
		getCognitiveSessionDetail: (ctx, sessionId) => read(ctx, 'runs:read', '/cognitive/sessions/' + id(sessionId), undefined, validateMobileCognitiveSessionDetail),
		listCognitiveCycles: (ctx, sessionId, query) => read(ctx, 'runs:read', '/cognitive/sessions/' + id(sessionId) + '/cycles', query, validateMobileCognitiveCyclePage),
		getTaskDeliveryGate: (ctx, taskId) => read(ctx, 'gates:read', '/tasks/' + id(taskId) + '/delivery-gate', undefined, validateMobileDeliveryGateOverview),
		listDeliveryGateRuns: (ctx, taskId, query) => read(ctx, 'gates:read', '/tasks/' + id(taskId) + '/delivery-gate/runs', query, validateMobileDeliveryGateRunsResponse),
		getDeliveryGateRunDetail: (ctx, runId) => read(ctx, 'gates:read', '/delivery-gates/runs/' + id(runId), undefined, validateMobileDeliveryGateRunDetail),
		listAudit: (ctx, query) => read(ctx, 'audit:read', '/audit', query, validateMobileAuditPage),
		getAuditDetail: (ctx, auditId) => read(ctx, 'audit:read', '/audit/' + id(auditId), undefined, validateMobileAuditItem),
		createTask: (ctx, body, key) => write(ctx, 'tasks:create', 'POST', '/tasks', body, key, validateMobileTaskSummary),
		updateTask: (ctx, taskId, body) => write(ctx, 'tasks:update', 'PATCH', '/tasks/' + id(taskId), body, undefined, validateMobileTaskSummary),
		reportTaskProgress: (ctx, taskId, body, key) => write(ctx, 'tasks:progress', 'POST', '/tasks/' + id(taskId) + '/progress', body, key, validateMobileTaskSummary),
		createIssue: (ctx, body, key) => write(ctx, 'issues:create', 'POST', '/issues', body, key, validateMobileIssueSummary),
		createEvidence: (ctx, taskId, body, key) => write(ctx, 'evidence:create', 'POST', '/tasks/' + id(taskId) + '/evidence', body, key, validateMobileEvidenceItem)
	}
}

/** WSS 地址只由已校验的私有 IPv4 连接信息拼出；客户端只是消费者（连接实现在 M4）。 */
export function mobileWebSocketUrl(connection: SecureConnection): string {
	return 'wss://' + connection.host + ':' + connection.port.toString() + '/mobile/v1/events'
}
