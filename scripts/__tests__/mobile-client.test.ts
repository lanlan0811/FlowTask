import { describe, expect, it } from 'vitest'
import { MOBILE_API_PREFIX } from '../../apps/mobile/config/mobile'
import {
	MOBILE_CAPABILITY_CATALOG,
	parseCapabilityList
} from '../../apps/mobile/services/capabilities'
import {
	createSecureHttpClient,
	parseNativeEnvelope
} from '../../apps/mobile/services/http-client'
import { describeFailure, shouldClearCredentials } from '../../apps/mobile/services/mobile-errors'
import { createMobileApi } from '../../apps/mobile/services/mobile-api'
import { summarizeSession } from '../../apps/mobile/services/models'
import { parsePairingQr } from '../../apps/mobile/services/pairing-payload'
import {
	clearStoredSession,
	loadStoredSession,
	parseStoredSession,
	saveStoredSession,
	SESSION_VAULT_KEY
} from '../../apps/mobile/services/session-vault'
import {
	TEST_CHALLENGE_ID,
	TEST_CHALLENGE_SECRET,
	TEST_DEVICE_IDENTITY,
	TEST_FINGERPRINT,
	TEST_HOST,
	TEST_PERMISSIONS,
	TEST_POLL_SECRET,
	TEST_PORT,
	TEST_REQUEST_ID,
	TEST_TOKEN,
	createClaimApproved,
	createConnectionInfo,
	createDeviceSnapshot,
	createMemoryVault,
	createPairingCreated,
	createPairingPayload,
	createStoredSession,
	nativeFailure,
	nativeOk,
	pairingConnection,
	pairingQr
} from './mobile-test-helpers'

describe('移动端二维码与能力目录校验', () => {
	it('仅接受冻结字段、私有 IPv4、标准指纹与 256 位挑战秘密', () => {
		const parsed = parsePairingQr(pairingQr())
		expect(parsed.ok).toBe(true)
		if (parsed.ok) {
			expect(parsed.value).toEqual(createPairingPayload())
		}
	})

	it.each([
		['无效 JSON', '{bad'],
		['空对象', '{}'],
		['额外字段', pairingQr({ extra: true } as never)],
		['公网 IPv4', pairingQr({ host: '8.8.8.8' })],
		['回环地址', pairingQr({ host: '127.0.0.1' })],
		['带前导零地址', pairingQr({ host: '192.168.001.1' })],
		['IPv6', pairingQr({ host: '::1' })],
		['端口越界', pairingQr({ port: 65536 })],
		['版本类型错误', pairingQr({ apiVersion: '1' as never })],
		['serverId 无效', pairingQr({ serverId: 'not-a-uuid' })],
		['challengeId 无效', pairingQr({ challengeId: 'bad' })],
		['challengeSecret 太短', pairingQr({ challengeSecret: 'short' })],
		['指纹非小写十六进制', pairingQr({ caFingerprint: 'sha256:' + 'A'.repeat(64) })],
		['超长二维码', 'x'.repeat(4097)]
	])('拒绝非法二维码：%s', (_label, raw) => {
		const parsed = parsePairingQr(raw)
		expect(parsed.ok).toBe(false)
		if (!parsed.ok) {
			expect(parsed.failure.code).toBe('INVALID_QR')
			expect(JSON.stringify(parsed.failure)).not.toContain(TEST_CHALLENGE_SECRET)
		}
	})

	it('接口版本不兼容时在联网前返回可执行反馈', () => {
		const parsed = parsePairingQr(pairingQr({ apiVersion: 2 }))
		expect(parsed.ok).toBe(false)
		if (!parsed.ok) {
			expect(parsed.failure.code).toBe('VERSION_UNSUPPORTED')
			expect(parsed.failure.message).toContain('升级')
			expect(parsed.failure.recommendedAction).toBe('rescan')
		}
	})

	it('能力目录固定 15 项，拒绝未知、重复或缺少固有能力', () => {
		expect(MOBILE_CAPABILITY_CATALOG).toHaveLength(15)
		expect(new Set(MOBILE_CAPABILITY_CATALOG.map((item) => item.id)).size).toBe(15)
		expect(MOBILE_CAPABILITY_CATALOG[0].id).toBe('device:read')
		expect(MOBILE_CAPABILITY_CATALOG[1].id).toBe('device:revoke-self')
		expect(parseCapabilityList(['device:read', 'device:revoke-self'], true)).toEqual([
			'device:read',
			'device:revoke-self'
		])
		expect(parseCapabilityList(['device:read'], true)).toBeNull()
		expect(parseCapabilityList(['device:read', 'device:read'], true)).toBeNull()
		expect(parseCapabilityList(['device:read', 'unknown:read'], true)).toBeNull()
	})
})

describe('固定 CA 网络出口与 M1 移动 API', () => {
	it('配对请求只提交契约字段，使用固定 CA 配置且无信任绕过字段', async () => {
		const requests: string[] = []
		const api = createMobileApi(createSecureHttpClient({
			async request(requestJson: string): Promise<string> {
				requests.push(requestJson)
				return nativeOk(createPairingCreated(), { status: 202 })
			}
		}))
		const result = await api.submitPairing(
			pairingConnection(),
			TEST_CHALLENGE_ID,
			TEST_CHALLENGE_SECRET,
			TEST_DEVICE_IDENTITY
		)
		expect(result.ok).toBe(true)
		expect(requests).toHaveLength(1)
		const request = JSON.parse(requests[0]) as Record<string, unknown>
		expect(request).toMatchObject({
			host: TEST_HOST,
			port: TEST_PORT,
			caFingerprint: TEST_FINGERPRINT,
			method: 'POST',
			path: MOBILE_API_PREFIX + '/pairing/requests',
			timeoutMs: 12000
		})
		expect(JSON.stringify(request)).not.toContain('sslVerify')
		expect(JSON.stringify(request)).not.toContain('rejectUnauthorized')
		expect(JSON.stringify(request)).not.toContain('http://')
		const headers = request['headers'] as Array<{ name: string; value: string }>
		expect(headers).toEqual([
			{ name: 'Accept', value: 'application/json' },
			{ name: 'Content-Type', value: 'application/json' }
		])
		const body = JSON.parse(request['body'] as string) as Record<string, any>
		expect(body).toEqual({
			challengeId: TEST_CHALLENGE_ID,
			challengeSecret: TEST_CHALLENGE_SECRET,
			device: {
				name: TEST_DEVICE_IDENTITY.name,
				platform: 'android',
				appVersion: '1.0.0'
			}
		})
		expect(Object.keys(body).sort()).toEqual(['challengeId', 'challengeSecret', 'device'])
		expect(Object.keys(body.device).sort()).toEqual(['appVersion', 'name', 'platform'])
	})

	it('领取轮询秘密只放请求体，批准后的 Token 只在认证头中使用且绝不进入 URL', async () => {
		const requests: string[] = []
		const responses = [
			nativeOk({ status: 'pending_approval', expiresAt: createPairingCreated().expiresAt }, { status: 202 }),
			nativeOk(createClaimApproved(), { status: 200 })
		]
		const api = createMobileApi(createSecureHttpClient({
			async request(requestJson: string): Promise<string> {
				requests.push(requestJson)
				return responses.shift() as string
			}
		}))
		const pending = await api.claimPairing(pairingConnection(), TEST_REQUEST_ID, TEST_POLL_SECRET)
		expect(pending.ok).toBe(true)
		if (pending.ok) expect(pending.value.status).toBe('pending_approval')
		const approved = await api.claimPairing(pairingConnection(), TEST_REQUEST_ID, TEST_POLL_SECRET)
		expect(approved.ok).toBe(true)
		if (approved.ok && approved.value.status === 'approved') {
			expect(approved.value.token).toBe(TEST_TOKEN)
			expect(approved.value.permissions).toEqual([...TEST_PERMISSIONS])
		}

		const claimRequests = requests.map((raw) => JSON.parse(raw) as Record<string, any>)
		for (const request of claimRequests) {
			expect(request['method']).toBe('POST')
			expect(request['path']).toBe(
				MOBILE_API_PREFIX + '/pairing/requests/' + TEST_REQUEST_ID + '/claim'
			)
			expect(request['path']).not.toContain(TEST_POLL_SECRET)
			expect(request['path']).not.toContain(TEST_TOKEN)
			expect(JSON.parse(request['body'] as string)).toEqual({ pollSecret: TEST_POLL_SECRET })
			const headers = request['headers'] as Array<{ name: string; value: string }>
			expect(headers.some((item) => item.name === 'Authorization')).toBe(false)
		}

		const authenticatedRequests: string[] = []
		const authApi = createMobileApi(createSecureHttpClient({
			async request(requestJson: string): Promise<string> {
				authenticatedRequests.push(requestJson)
				if (requestJson.includes('"method":"GET"') && requestJson.includes('/connection')) {
					return nativeOk(createConnectionInfo())
				}
				if (requestJson.includes('"method":"GET"') && requestJson.includes('/device')) {
					return nativeOk(createDeviceSnapshot())
				}
				return nativeOk('', { status: 204 })
			}
		}))
		expect((await authApi.getConnection(pairingConnection(), TEST_TOKEN)).ok).toBe(true)
		expect((await authApi.getDevice(pairingConnection(), TEST_TOKEN)).ok).toBe(true)
		expect((await authApi.revokeSelf(pairingConnection(), TEST_TOKEN)).ok).toBe(true)
		expect(authenticatedRequests).toHaveLength(3)
		for (const raw of authenticatedRequests) {
			const request = JSON.parse(raw) as Record<string, any>
			expect(request['path']).not.toContain(TEST_TOKEN)
			expect(request['path'].startsWith(MOBILE_API_PREFIX + '/')).toBe(true)
			expect(['GET', 'DELETE']).toContain(request['method'])
			const headers = request['headers'] as Array<{ name: string; value: string }>
			expect(headers).toContainEqual({
				name: 'Authorization',
				value: 'Bearer ' + TEST_TOKEN
			})
			expect(headers.some((item) => item.name === 'Cookie')).toBe(false)
		}
		const revoke = JSON.parse(authenticatedRequests[2]) as Record<string, any>
		expect(revoke['method']).toBe('DELETE')
		expect(revoke['path']).toBe(MOBILE_API_PREFIX + '/device')
		expect(JSON.parse(revoke['body'] as string)).toEqual({})
		const revokeHeaders = revoke['headers'] as Array<{ name: string; value: string }>
		expect(revokeHeaders).toContainEqual({
			name: 'Content-Type',
			value: 'application/json'
		})
	})

	it('统一映射限速、拒绝、过期、TLS、重定向与非法响应，不展示原始异常', async () => {
		const rateApi = createMobileApi(createSecureHttpClient({
			async request(): Promise<string> {
				return nativeOk({
					error: {
						code: 'RATE_LIMITED',
						message: 'internal-row-detail-should-not-surface',
						requestId: 'req_rate_1'
					}
				}, { status: 429, retryAfterSeconds: 37, requestId: 'req_header_1' })
			}
		}))
		const rate = await rateApi.submitPairing(
			pairingConnection(),
			TEST_CHALLENGE_ID,
			TEST_CHALLENGE_SECRET,
			TEST_DEVICE_IDENTITY
		)
		expect(rate.ok).toBe(false)
		if (!rate.ok) {
			expect(rate.failure.code).toBe('RATE_LIMITED')
			expect(rate.failure.retryAfterSeconds).toBe(37)
			expect(rate.failure.requestId).toBe('req_rate_1')
			expect(rate.failure.message).toContain('37 秒')
			expect(rate.failure.message).not.toContain('internal-row-detail')
			expect(JSON.stringify(rate.failure)).not.toContain(TEST_TOKEN)
		}

		const rejectedApi = createMobileApi(createSecureHttpClient({
			async request(): Promise<string> {
				return nativeOk({
					error: {
						code: 'PAIRING_REJECTED',
						message: 'request rejected',
						requestId: 'req_reject_1'
					}
				}, { status: 403 })
			}
		}))
		const rejected = await rejectedApi.claimPairing(pairingConnection(), TEST_REQUEST_ID, TEST_POLL_SECRET)
		expect(rejected.ok).toBe(false)
		if (!rejected.ok) expect(rejected.failure.code).toBe('PAIRING_REJECTED')

		const expiredApi = createMobileApi(createSecureHttpClient({
			async request(): Promise<string> {
				return nativeOk({
					error: {
						code: 'PAIRING_EXPIRED',
						message: 'expired',
						requestId: 'req_expired_1'
					}
				}, { status: 410 })
			}
		}))
		const expired = await expiredApi.claimPairing(pairingConnection(), TEST_REQUEST_ID, TEST_POLL_SECRET)
		expect(expired.ok).toBe(false)
		if (!expired.ok) expect(expired.failure.code).toBe('PAIRING_EXPIRED')

		const tlsApi = createMobileApi(createSecureHttpClient({
			async request(): Promise<string> {
				return nativeFailure('TLS_PIN_MISMATCH')
			}
		}))
		const tls = await tlsApi.submitPairing(
			pairingConnection(),
			TEST_CHALLENGE_ID,
			TEST_CHALLENGE_SECRET,
			TEST_DEVICE_IDENTITY
		)
		expect(tls.ok).toBe(false)
		if (!tls.ok) {
			expect(tls.failure.code).toBe('TLS_PIN_MISMATCH')
			expect(tls.failure.message).toContain('CA 指纹')
		}

		const redirectApi = createMobileApi(createSecureHttpClient({
			async request(): Promise<string> {
				return nativeOk('', { status: 302 })
			}
		}))
		const redirected = await redirectApi.getConnection(pairingConnection(), TEST_TOKEN)
		expect(redirected.ok).toBe(false)
		if (!redirected.ok) {
			expect(redirected.failure.code).toBe('UNEXPECTED_REDIRECT')
			expect(redirected.failure.message).toContain('不会跟随')
		}

		const brokenApi = createMobileApi(createSecureHttpClient({
			async request(): Promise<string> {
				return nativeOk('{broken-json')
			}
		}))
		const broken = await brokenApi.getConnection(pairingConnection(), TEST_TOKEN)
		expect(broken.ok).toBe(false)
		if (!broken.ok) expect(broken.failure.code).toBe('INVALID_RESPONSE')
	})

	it('版本不兼容、非法 Token 与非法原生响应均在客户端被阻断', async () => {
		let calls = 0
		const incompatibleApi = createMobileApi(createSecureHttpClient({
			async request(): Promise<string> {
				calls += 1
				return nativeOk({ ...createConnectionInfo(), apiVersion: 2 })
			}
		}))
		const incompatible = await incompatibleApi.getConnection(pairingConnection(), TEST_TOKEN)
		expect(incompatible.ok).toBe(false)
		if (!incompatible.ok) expect(incompatible.failure.code).toBe('VERSION_UNSUPPORTED')
		expect(calls).toBe(1)

		const invalidTokenApi = createMobileApi(createSecureHttpClient({
			async request(): Promise<string> {
				calls += 1
				return nativeOk(createConnectionInfo())
			}
		}))
		const invalidToken = await invalidTokenApi.getConnection(pairingConnection(), 'too-short')
		expect(invalidToken.ok).toBe(false)
		if (!invalidToken.ok) expect(invalidToken.failure.code).toBe('UNAUTHENTICATED')
		expect(calls).toBe(1)

		expect(parseNativeEnvelope('not-json')).toEqual({ ok: false, error: 'INVALID_RESPONSE' })
		expect(parseNativeEnvelope(JSON.stringify({ ok: true, status: 700, body: '', requestId: '' })))
			.toEqual({ ok: false, error: 'INVALID_RESPONSE' })
	})

	it('TLS 固定身份/撤销类错误要求 fail closed 清理凭证，临时网络错误保留等待机会', () => {
		for (const code of [
			'UNAUTHENTICATED',
			'DEVICE_REVOKED',
			'TLS_PIN_MISMATCH',
			'TLS_HOSTNAME_MISMATCH',
			'TLS_CERT_EXPIRED',
			'TLS_CHAIN_INVALID',
			'IDENTITY_MISMATCH'
		]) {
			expect(shouldClearCredentials(code), code).toBe(true)
		}
		for (const code of ['NETWORK_ERROR', 'HOST_UNAVAILABLE', 'VERSION_UNSUPPORTED', 'INVALID_RESPONSE']) {
			expect(shouldClearCredentials(code), code).toBe(false)
		}
		for (const code of [
			'TLS_PIN_MISMATCH',
			'TLS_HOSTNAME_MISMATCH',
			'TLS_CERT_EXPIRED',
			'PAIRING_REJECTED',
			'PAIRING_EXPIRED',
			'IDENTITY_MISMATCH',
			'VAULT_UNAVAILABLE',
			'NETWORK_ERROR',
			'VERSION_UNSUPPORTED'
		]) {
			const failure = describeFailure(code)
			expect(failure.title.length, code).toBeGreaterThan(0)
			expect(failure.message.length, code).toBeGreaterThan(10)
			expect(failure.recommendedAction, code).not.toBe('none')
		}
	})
})

describe('Keystore 保险库会话封装', () => {
	it('事实会话以单一 vault 记录往返，页面摘要不包含 Token', () => {
		const memory = createMemoryVault()
		const session = createStoredSession()
		expect(saveStoredSession(memory.vault, session)).toBe(true)
		expect([...memory.entries.keys()]).toEqual([SESSION_VAULT_KEY])
		const loaded = loadStoredSession(memory.vault)
		expect(loaded.corrupted).toBe(false)
		expect(loaded.session).toEqual(session)
		const summary = summarizeSession(session)
		expect(JSON.stringify(summary)).not.toContain(TEST_TOKEN)
		expect(Object.keys(summary)).not.toContain('token')
		expect(JSON.stringify(session)).toContain(TEST_TOKEN)
	})

	it('缺失表示未配对；损坏/结构非法 fail closed，普通读取失败保留记录', () => {
		const absent = createMemoryVault()
		expect(loadStoredSession(absent.vault)).toEqual({ session: null, corrupted: false })

		const corrupted = createMemoryVault({ [SESSION_VAULT_KEY]: '{bad-json' })
		expect(loadStoredSession(corrupted.vault)).toEqual({ session: null, corrupted: true })
		expect(corrupted.entries.size).toBe(0)
		expect(corrupted.controls.clearCount).toBe(1)

		const wrongSchema = createMemoryVault({
			[SESSION_VAULT_KEY]: JSON.stringify({ ...createStoredSession(), schemaVersion: 2 })
		})
		expect(loadStoredSession(wrongSchema.vault)).toEqual({ session: null, corrupted: true })
		expect(wrongSchema.entries.size).toBe(0)

		const unreadable = createMemoryVault({
			[SESSION_VAULT_KEY]: JSON.stringify(createStoredSession())
		})
		unreadable.controls.failGet = true
		expect(loadStoredSession(unreadable.vault)).toEqual({ session: null, corrupted: false, unavailable: true })
		expect(unreadable.controls.clearCount).toBe(0)
		expect(unreadable.entries.has(SESSION_VAULT_KEY)).toBe(true)
	})

	it('保存失败不清既有记录；非法会话不能写入保险库', () => {
		const failing = createMemoryVault({ keep: 'value' })
		failing.controls.failPut = true
		expect(saveStoredSession(failing.vault, createStoredSession())).toBe(false)
		expect(failing.controls.clearCount).toBe(0)
		expect(failing.entries.has('keep')).toBe(true)

		const invalid = createMemoryVault({ keep: 'value' })
		const bad = { ...createStoredSession(), token: 'bad' }
		expect(parseStoredSession(bad)).toBeNull()
		expect(saveStoredSession(invalid.vault, bad)).toBe(false)
		expect(invalid.entries.has('keep')).toBe(true)

		const lackingInherent = {
			...createStoredSession(),
			permissions: ['device:read']
		}
		expect(parseStoredSession(lackingInherent)).toBeNull()
		expect(clearStoredSession(invalid.vault)).toBe(true)
	})
})
