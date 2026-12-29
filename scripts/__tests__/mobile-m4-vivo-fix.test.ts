import { describe, expect, it } from 'vitest'
import { createSecureHttpClient } from '../../apps/mobile/services/http-client'
import { createMobileDataClient } from '../../apps/mobile/services/mobile-data-client'
import type { MobileCapability } from '../../apps/mobile/services/capabilities'
import { pairingConnection, TEST_TOKEN } from './mobile-test-helpers'

const connection = pairingConnection()
const permissions: MobileCapability[] = ['tasks:read']
const writePermissions: MobileCapability[] = ['tasks:progress', 'issues:create']
const summary = {
	id: '00000000-0000-4000-8000-000000000010',
	parentId: null,
	title: '任务 A',
	description: '',
	status: 'in_progress' as const,
	priority: 'high' as const,
	dueAt: null,
	blockDeep: false,
	position: 0,
	tags: [],
	startedAt: null,
	completedAt: null,
	progressPercent: 60,
	progressNote: 'vivo E2E',
	progressUpdatedAt: new Date(0).toISOString(),
	createdAt: new Date(0).toISOString(),
	updatedAt: new Date(0).toISOString(),
	revision: 4
}

function nativeTaskPage(): string {
	return JSON.stringify({
		ok: true,
		status: 200,
		body: JSON.stringify({ items: [], nextCursor: null }),
		requestId: 'req-query'
	})
}

describe('M4-07 vivo 真机回归：带查询参数的只读请求', () => {
	it('listTasks 的查询字符串通过安全校验并原样送达固定 CA 传输层', async () => {
		let requestText = ''
		const client = createMobileDataClient(
			createSecureHttpClient({
				async request(value: string): Promise<string> {
					requestText = value
					return nativeTaskPage()
				}
			})
		)
		const result = await client.listTasks(
			{ connection, token: TEST_TOKEN, permissions },
			{ limit: 30, cursor: 'next page' }
		)
		expect(result.ok).toBe(true)
		const request = JSON.parse(requestText) as { path: string; method: string }
		expect(request.method).toBe('GET')
		expect(request.path).toBe('/mobile/v1/tasks?cursor=next%20page&limit=30')
	})

	it.each([
		'/mobile/v1/tasks?limit=30#fragment',
		'/mobile/v1/tasks?limit=30?extra=1',
		'/mobile/v1/tasks?',
		'/mobile/v1/tasks?limit=30\r\nX-Test: 1'
	])('非法目标 %s 在传输前被拒绝为 SECURITY_BLOCKED', async (path) => {
		let called = false
		const http = createSecureHttpClient({
			async request(): Promise<string> {
				called = true
				return nativeTaskPage()
			}
		})
		const result = await http.requestJson({ connection, token: TEST_TOKEN, method: 'GET', path })
		expect(result.ok).toBe(false)
		if (!result.ok) expect(result.failure.code).toBe('SECURITY_BLOCKED')
		expect(called).toBe(false)
	})

	it('写操作幂等键放在 Idempotency-Key 请求头，绝不混入请求体', async () => {
		let requestText = ''
		const client = createMobileDataClient(
			createSecureHttpClient({
				async request(value: string): Promise<string> {
					requestText = value
					return JSON.stringify({ ok: true, status: 200, body: JSON.stringify(summary), requestId: 'req-write' })
				}
			})
		)
		const key = 'm3-04-test-1234567890'
		const result = await client.reportTaskProgress(
			{ connection, token: TEST_TOKEN, permissions: writePermissions },
			summary.id,
			{ expectedRevision: 3, percent: 60, note: 'vivo E2E' },
			key
		)
		expect(result.ok).toBe(true)
		const request = JSON.parse(requestText) as { headers: Array<{ name: string; value: string }>; body: string; path: string }
		expect(request.path).toBe('/mobile/v1/tasks/' + summary.id + '/progress')
		expect(request.headers).toContainEqual({ name: 'Idempotency-Key', value: key })
		expect(request.headers).not.toContainEqual({ name: 'Idempotency-Key', value: '' })
		expect(JSON.parse(request.body)).toEqual({ expectedRevision: 3, percent: 60, note: 'vivo E2E' })
	})

	it('非法幂等键在传输前被拒绝，避免无效写入到达网关', async () => {
		let called = false
		const http = createSecureHttpClient({
			async request(): Promise<string> {
				called = true
				return nativeTaskPage()
			}
		})
		const result = await http.requestJson({
			connection,
			token: TEST_TOKEN,
			method: 'POST',
			path: '/mobile/v1/tasks',
			body: { title: 'x' },
			idempotencyKey: 'short'
		})
		expect(result.ok).toBe(false)
		if (!result.ok) expect(result.failure.code).toBe('VALIDATION_ERROR')
		expect(called).toBe(false)
	})

	it('createIssue 接受网关返回的问题详情（含 criteria/verifications）', async () => {
		const issueDetail = {
			id: '00000000-0000-4000-8000-000000000020',
			taskId: summary.id,
			title: 'vivo-e2e-issue',
			description: '',
			severity: 'normal',
			status: 'open',
			acceptanceMode: 'ai_self',
			revision: 1,
			createdAt: new Date(0).toISOString(),
			updatedAt: new Date(0).toISOString(),
			resolvedAt: null,
			criteria: [{ id: '00000000-0000-4000-8000-000000000021', content: '复现并确认', status: 'pending', position: 0 }],
			verifications: []
		}
		const client = createMobileDataClient(
			createSecureHttpClient({
				async request(): Promise<string> {
					return JSON.stringify({ ok: true, status: 201, body: JSON.stringify(issueDetail), requestId: 'req-issue' })
				}
			})
		)
		const result = await client.createIssue(
			{ connection, token: TEST_TOKEN, permissions: writePermissions },
			{ taskId: summary.id, expectedTaskRevision: 1, title: 'vivo-e2e-issue' },
			'm3-04-test-issue-123456'
		)
		expect(result.ok).toBe(true)
		if (result.ok) expect(result.value.verifications).toEqual([])
	})
})
