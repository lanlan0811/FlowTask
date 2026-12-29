import { describe, expect, it } from 'vitest'
import { createSecureHttpClient } from '../../apps/mobile/services/http-client'
import { createMobileDataClient } from '../../apps/mobile/services/mobile-data-client'
import type { MobileCapability } from '../../apps/mobile/services/capabilities'
import { pairingConnection, TEST_TOKEN } from './mobile-test-helpers'

const connection = pairingConnection()
const permissions: MobileCapability[] = ['tasks:read']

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
})
