import { describe, expect, it } from 'vitest'
import { isDesktopVersionSupported } from '../../apps/mobile/services/desktop-compatibility'
import { describeFailure } from '../../apps/mobile/services/mobile-errors'
import { SESSION_VAULT_KEY, loadStoredSession } from '../../apps/mobile/services/session-vault'
import {
	revokeStoredSession,
	verifyStoredSessionInVault
} from '../../apps/mobile/services/session-service'
import {
	TEST_NOW_MS,
	TEST_TOKEN,
	createConnectionInfo,
	createMemoryVault,
	createStoredSession,
	createStubApi
} from './mobile-test-helpers'

function storedVault(overrides: Parameters<typeof createStoredSession>[0] = {}) {
	const session = createStoredSession(overrides)
	return {
		session,
		memory: createMemoryVault({ [SESSION_VAULT_KEY]: JSON.stringify(session) })
	}
}

describe('M1-07 重连认证与会话元数据刷新', () => {
	it('重新认证 /connection 与 /device 后才更新最后同步时间和权限', async () => {
		const { memory } = storedVault()
		const stub = createStubApi()
		const now = Date.parse('2026-12-28T11:30:00.000Z')
		const result = await verifyStoredSessionInVault({
			api: stub.api,
			vault: memory.vault,
			now: () => now
		})
		expect(result.status).toBe('connected')
		expect(result.failure).toBeNull()
		expect(result.summary?.lastSyncAt).toBe('2026-12-28T11:30:00.000Z')
		expect(result.summary?.server.serverName).toBe('开发工作站')
		expect(stub.calls.map((call) => call.method)).toEqual(['getConnection', 'getDevice'])
		expect(JSON.stringify(result.summary)).not.toContain(TEST_TOKEN)
		const loaded = loadStoredSession(memory.vault)
		expect(loaded.session?.lastSyncAt).toBe('2026-12-28T11:30:00.000Z')
		expect(loaded.session?.permissions).toContain('tasks:read')
	})

	it('临时网络失败保留加密凭证并标记离线，不更新最后同步时间', async () => {
		const { memory } = storedVault({ lastSyncAt: '2026-12-28T09:00:00.000Z' })
		const stub = createStubApi({
			async getConnection() {
				return { ok: false, failure: describeFailure('NETWORK_ERROR') }
			}
		})
		const result = await verifyStoredSessionInVault({
			api: stub.api,
			vault: memory.vault,
			now: () => TEST_NOW_MS
		})
		expect(result.status).toBe('offline')
		expect(result.failure?.code).toBe('NETWORK_ERROR')
		expect(result.failure?.recommendedAction).toBe('retry_verify')
		expect(result.summary?.lastSyncAt).toBe('2026-12-28T09:00:00.000Z')
		expect(stub.calls.map((call) => call.method)).toEqual(['getConnection'])
		expect(memory.entries.has(SESSION_VAULT_KEY)).toBe(true)
		expect(memory.controls.clearCount).toBe(0)
	})

	it('服务暂不可用、版本不兼容和响应异常时保留凭证供后续重试', async () => {
		for (const code of ['HOST_UNAVAILABLE', 'VERSION_UNSUPPORTED', 'INVALID_RESPONSE']) {
			const { memory } = storedVault()
			const stub = createStubApi({
				async getConnection() {
					return { ok: false, failure: describeFailure(code) }
				}
			})
			const result = await verifyStoredSessionInVault({
				api: stub.api,
				vault: memory.vault,
				now: () => TEST_NOW_MS
			})
			expect(result.status, code).toBe('offline')
			expect(result.failure?.code, code).toBe(code)
			expect(memory.entries.has(SESSION_VAULT_KEY), code).toBe(true)
		}
	})

	it('桌面端低于 2.7.0 时拒绝连接并保留凭证，提示先升级桌面端', async () => {
		const { memory } = storedVault()
		const stub = createStubApi({
			async getConnection() {
				return { ok: true, value: createConnectionInfo({ desktopVersion: '2.6.6' }) }
			}
		})
		const result = await verifyStoredSessionInVault({
			api: stub.api,
			vault: memory.vault,
			now: () => TEST_NOW_MS
		})
		expect(result.status).toBe('offline')
		expect(result.failure?.code).toBe('VERSION_UNSUPPORTED')
		expect(result.failure?.title).toBe('桌面端版本过低')
		expect(result.failure?.message).toContain('2.7.0')
		expect(result.failure?.recommendedAction).toBe('retry_verify')
		expect(stub.calls.map((call) => call.method)).toEqual(['getConnection'])
		expect(memory.entries.has(SESSION_VAULT_KEY)).toBe(true)
		expect(memory.controls.clearCount).toBe(0)
	})

	it('桌面端兼容版本比较正确处理预发布版与非法输入', () => {
		expect(isDesktopVersionSupported('2.7.0')).toBe(true)
		expect(isDesktopVersionSupported('2.7.1')).toBe(true)
		expect(isDesktopVersionSupported('2.7.2')).toBe(true)
		expect(isDesktopVersionSupported('2.8.0-rc.1')).toBe(true)
		expect(isDesktopVersionSupported('3.0.0')).toBe(true)
		expect(isDesktopVersionSupported('2.7.0-rc.1')).toBe(false)
		expect(isDesktopVersionSupported('2.6.9')).toBe(false)
		expect(isDesktopVersionSupported('')).toBe(false)
		expect(isDesktopVersionSupported('2.7')).toBe(false)
		expect(isDesktopVersionSupported('v2.7.0')).toBe(false)
	})

	it('设备撤销或凭证失效后 fail closed 清除凭证并回到未配对', async () => {
		for (const code of ['DEVICE_REVOKED', 'UNAUTHENTICATED']) {
			const { memory } = storedVault()
			const stub = createStubApi({
				async getConnection() {
					return { ok: false, failure: describeFailure(code) }
				}
			})
			const result = await verifyStoredSessionInVault({
				api: stub.api,
				vault: memory.vault,
				now: () => TEST_NOW_MS
			})
			expect(result.status, code).toBe('unpaired')
			expect(result.summary, code).toBeNull()
			expect(result.failure?.code, code).toBe(code)
			expect(result.failure?.recommendedAction, code).toBe('rescan')
			expect(memory.entries.size, code).toBe(0)
		expect(memory.controls.deleteCount, code).toBeGreaterThan(0)
		expect(memory.controls.clearCount, code).toBe(0)
		}
	})

	it('服务器身份不一致或 TLS 固定失败时清除本地凭证', async () => {
		const wrongId = '66666666-6666-4666-8666-666666666666'
		const mismatchVault = storedVault()
		const mismatchStub = createStubApi({
			async getConnection() {
				return { ok: true, value: createConnectionInfo({ serverId: wrongId }) }
			}
		})
		const mismatch = await verifyStoredSessionInVault({
			api: mismatchStub.api,
			vault: mismatchVault.memory.vault,
			now: () => TEST_NOW_MS
		})
		expect(mismatch.status).toBe('unpaired')
		expect(mismatch.failure?.code).toBe('IDENTITY_MISMATCH')
		expect(mismatchVault.memory.entries.size).toBe(0)

		const tlsVault = storedVault()
		const tlsStub = createStubApi({
			async getDevice() {
				return { ok: false, failure: describeFailure('TLS_PIN_MISMATCH') }
			}
		})
		const tls = await verifyStoredSessionInVault({
			api: tlsStub.api,
			vault: tlsVault.memory.vault,
			now: () => TEST_NOW_MS
		})
		expect(tls.status).toBe('unpaired')
		expect(tls.failure?.code).toBe('TLS_PIN_MISMATCH')
		expect(tlsVault.memory.entries.size).toBe(0)
		expect(tlsStub.calls.map((call) => call.method)).toEqual(['getConnection', 'getDevice'])
	})

	it('保险库密文损坏或无法读取时 fail closed 并给出重新配对反馈', async () => {
		const memory = createMemoryVault({ [SESSION_VAULT_KEY]: '{broken' })
		const stub = createStubApi()
		const result = await verifyStoredSessionInVault({
			api: stub.api,
			vault: memory.vault,
			now: () => TEST_NOW_MS
		})
		expect(result.status).toBe('unpaired')
		expect(result.failure?.code).toBe('VAULT_CORRUPTED')
		expect(result.failure?.recommendedAction).toBe('rescan')
		expect(memory.entries.size).toBe(0)
		expect(stub.calls).toHaveLength(0)
	})

	it('验证成功但更新最后同步时间写入失败时不清除既有凭证，返回不可用', async () => {
		const { memory } = storedVault()
		memory.controls.failPut = true
		const stub = createStubApi()
		const result = await verifyStoredSessionInVault({
			api: stub.api,
			vault: memory.vault,
			now: () => TEST_NOW_MS
		})
		expect(result.status).toBe('offline')
		expect(result.failure?.code).toBe('VAULT_UNAVAILABLE')
		expect(result.summary).not.toBeNull()
		expect(memory.entries.has(SESSION_VAULT_KEY)).toBe(true)
		expect(memory.controls.clearCount).toBe(0)
	})
})

describe('M1-07 撤销当前设备与未确认语义', () => {
	it('桌面端确认撤销后返回确认结果并清除本机凭证', async () => {
		const { session, memory } = storedVault()
		const stub = createStubApi()
		const outcome = await revokeStoredSession({ api: stub.api, vault: memory.vault }, session)
		expect(outcome).toEqual({ revokedConfirmed: true, sessionCleared: true, failure: null })
		expect(stub.calls).toHaveLength(1)
		expect(stub.calls[0].method).toBe('revokeSelf')
		expect(memory.entries.size).toBe(0)
		expect(memory.controls.deleteCount).toBeGreaterThan(0)
		expect(memory.controls.clearCount).toBe(0)
	})

	it('桌面端已经撤销或凭证失效：不把网络失败报告成已撤销成功', async () => {
		const revoked = storedVault()
		const revokedStub = createStubApi({
			async revokeSelf() {
				return { ok: false, failure: describeFailure('DEVICE_REVOKED') }
			}
		})
		const revokedOutcome = await revokeStoredSession(
			{ api: revokedStub.api, vault: revoked.memory.vault },
			revoked.session
		)
		expect(revokedOutcome.revokedConfirmed).toBe(true)
		expect(revokedOutcome.sessionCleared).toBe(true)
		expect(revokedOutcome.failure).toBeNull()

		for (const code of ['NETWORK_ERROR', 'UNAUTHENTICATED', 'HOST_UNAVAILABLE']) {
			const { session, memory } = storedVault()
			const stub = createStubApi({
				async revokeSelf() {
					return { ok: false, failure: describeFailure(code) }
				}
			})
			const outcome = await revokeStoredSession({ api: stub.api, vault: memory.vault }, session)
			expect(outcome.revokedConfirmed, code).toBe(false)
			expect(outcome.sessionCleared, code).toBe(true)
			expect(outcome.failure?.title, code).toBe('无法确认桌面端撤销')
			expect(outcome.failure?.message, code).toContain('桌面端')
			expect(outcome.failure?.message, code).toContain('核验')
			expect(memory.entries.size, code).toBe(0)
		}
	})

	it('撤销已确认但本机清理失败时不声称已清除，返回本地清理失败', async () => {
		const { session, memory } = storedVault()
		memory.controls.failDelete = true
		const stub = createStubApi()
		const outcome = await revokeStoredSession({ api: stub.api, vault: memory.vault }, session)
		expect(outcome.revokedConfirmed).toBe(true)
		expect(outcome.sessionCleared).toBe(false)
		expect(outcome.failure?.code).toBe('VAULT_CLEAR_FAILED')
		expect(memory.entries.size).toBe(1)
		expect(memory.controls.clearCount).toBe(0)
	})
})
