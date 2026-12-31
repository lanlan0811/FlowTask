import { describe, expect, it } from 'vitest'
import { describeFailure } from '../../apps/mobile/services/mobile-errors'
import type { PairingProgress } from '../../apps/mobile/services/pairing-flow'
import { createPairingFlow } from '../../apps/mobile/services/pairing-flow'
import { loadStoredSession, SESSION_VAULT_KEY, type SecureVault } from '../../apps/mobile/services/session-vault'
import {
	TEST_DEVICE_IDENTITY,
	TEST_NOW_ISO,
	TEST_NOW_MS,
	TEST_TOKEN,
	TEST_CHALLENGE_SECRET,
	createClaimApproved,
	createConnectionInfo,
	createDeviceSnapshot,
	createMemoryVault,
	createPairingCreated,
	pairingQr
} from './mobile-test-helpers'
import type { Result } from '../../apps/mobile/services/result'
import type { ClaimOutcome } from '../../apps/mobile/services/models'

function pendingClaim(): Result<ClaimOutcome> {
	return {
		ok: true,
		value: {
			status: 'pending_approval',
			expiresAt: createPairingCreated().expiresAt
		}
	}
}

describe('M1-07 配对状态机', () => {
	it('等待批准 → 一次性领取 → Keystore 保存 → 重新认证连接成功', async () => {
		const memory = createMemoryVault()
		const order: string[] = []
		const waits: number[] = []
		const vault: SecureVault = {
			put(name, plaintext) {
				order.push('vault.put')
				return memory.vault.put(name, plaintext)
			},
			get(name) {
				order.push('vault.get')
				return memory.vault.get(name)
			},
			has(name) {
				return memory.vault.has(name)
			},
			clear() {
				order.push('vault.clear')
				return memory.vault.clear()
			}
		}
		let claimCount = 0
		const stub = {
			api: {
				async submitPairing() {
					order.push('submitPairing')
					return { ok: true as const, value: createPairingCreated() }
				},
				async claimPairing() {
					order.push('claimPairing')
					claimCount += 1
					return claimCount === 1
						? pendingClaim()
						: { ok: true as const, value: createClaimApproved() }
				},
				async getConnection() {
					order.push('getConnection')
					return { ok: true as const, value: createConnectionInfo() }
				},
				async getDevice() {
					order.push('getDevice')
					return { ok: true as const, value: createDeviceSnapshot() }
				},
				async revokeSelf() {
					return { ok: true as const, value: null }
				}
			},
			calls: []
		}
		const flow = createPairingFlow({
			api: stub.api,
			vault,
			now: () => TEST_NOW_MS,
			sleep: async (milliseconds: number) => {
				waits.push(milliseconds)
			}
		})
		const progress: PairingProgress[] = []
		const outcome = await flow.begin(pairingQr(), TEST_DEVICE_IDENTITY, (next) => {
			progress.push(next)
		})

		expect(outcome.status).toBe('success')
		expect(waits).toEqual([1500])
		expect(progress.map((item) => item.stage)).toEqual([
			'verifying',
			'waiting_approval',
			'waiting_approval',
			'saving',
			'checking',
			'success'
		])
		expect(order.indexOf('vault.put')).toBeGreaterThan(order.indexOf('submitPairing'))
		expect(order.indexOf('vault.put')).toBeLessThan(order.indexOf('getConnection'))
		expect(order.indexOf('getConnection')).toBeLessThan(order.indexOf('getDevice'))
		expect(JSON.stringify(progress)).not.toContain(TEST_TOKEN)
		expect(JSON.stringify(progress)).not.toContain(TEST_CHALLENGE_SECRET)
		expect(JSON.stringify(progress)).not.toContain('pollSecret')
		expect(progress[progress.length - 1].summary).not.toBeNull()
		if (outcome.status === 'success') {
			expect(outcome.summary.server.serverName).toBe('开发工作站')
			expect(outcome.summary.lastSyncAt).toBe(TEST_NOW_ISO)
			expect(outcome.summary.permissions).toEqual([
				'device:read',
				'device:revoke-self',
				'tasks:read',
				'tasks:create'
			])
			expect(JSON.stringify(outcome.summary)).not.toContain(TEST_TOKEN)
		}
		const loaded = loadStoredSession(memory.vault)
		expect(loaded.corrupted).toBe(false)
		expect(loaded.session?.lastSyncAt).toBe(TEST_NOW_ISO)
		expect(loaded.session?.server.desktopVersion).toBe('2.7.0')
		expect(loaded.session?.token).toBe(TEST_TOKEN)
	})

	it('用户取消等待后立即收敛，不再发送领取请求，也不留下凭证', async () => {
		const memory = createMemoryVault()
		let claimed = 0
		const flow = createPairingFlow({
			api: {
				async submitPairing() {
					return { ok: true, value: createPairingCreated() }
				},
				async claimPairing() {
					claimed += 1
					return pendingClaim()
				},
				async getConnection() {
					return { ok: true, value: createConnectionInfo() }
				},
				async getDevice() {
					return { ok: true, value: createDeviceSnapshot() }
				},
				async revokeSelf() {
					return { ok: true, value: null }
				}
			},
			vault: memory.vault,
			now: () => TEST_NOW_MS,
			sleep: async () => {}
		})
		const outcome = await flow.begin(pairingQr(), TEST_DEVICE_IDENTITY, (progress) => {
			if (progress.stage === 'waiting_approval') flow.cancelCurrent()
		})
		expect(outcome.status).toBe('cancelled')
		expect(claimed).toBe(0)
		expect(memory.entries.size).toBe(0)
	})

	it('非法二维码和非法设备名在联网前终止，反馈不含挑战秘密', async () => {
		const memory = createMemoryVault()
		let submitCalls = 0
		const flow = createPairingFlow({
			api: {
				async submitPairing() {
					submitCalls += 1
					return { ok: true, value: createPairingCreated() }
				},
				async claimPairing() {
					return pendingClaim()
				},
				async getConnection() {
					return { ok: true, value: createConnectionInfo() }
				},
				async getDevice() {
					return { ok: true, value: createDeviceSnapshot() }
				},
				async revokeSelf() {
					return { ok: true, value: null }
				}
			},
			vault: memory.vault,
			now: () => TEST_NOW_MS,
			sleep: async () => {}
		})
		const badQrProgress: PairingProgress[] = []
		const badQr = await flow.begin('{bad', TEST_DEVICE_IDENTITY, (progress) => badQrProgress.push(progress))
		expect(badQr.status).toBe('error')
		if (badQr.status === 'error') expect(badQr.failure.code).toBe('INVALID_QR')
		expect(badQrProgress[0].stage).toBe('error')
		expect(JSON.stringify(badQrProgress)).not.toContain(TEST_CHALLENGE_SECRET)

		const badNameProgress: PairingProgress[] = []
		const badName = await flow.begin(
			pairingQr(),
			{ ...TEST_DEVICE_IDENTITY, name: '' },
			(progress) => badNameProgress.push(progress)
		)
		expect(badName.status).toBe('error')
		if (badName.status === 'error') {
			expect(badName.failure.code).toBe('VALIDATION_ERROR')
			expect(badName.failure.title).toBe('设备名称无效')
			expect(badName.failure.recommendedAction).toBe('edit_device')
		}
		expect(submitCalls).toBe(0)
		expect(badNameProgress.map((item) => item.stage)).toEqual(['error'])
	})

	it('桌面拒绝后终止且不进入保存/连接', async () => {
		const memory = createMemoryVault()
		let connected = 0
		const flow = createPairingFlow({
			api: {
				async submitPairing() {
					return { ok: true, value: createPairingCreated() }
				},
				async claimPairing() {
					return { ok: false, failure: describeFailure('PAIRING_REJECTED') }
				},
				async getConnection() {
					connected += 1
					return { ok: true, value: createConnectionInfo() }
				},
				async getDevice() {
					return { ok: true, value: createDeviceSnapshot() }
				},
				async revokeSelf() {
					return { ok: true, value: null }
				}
			},
			vault: memory.vault,
			now: () => TEST_NOW_MS,
			sleep: async () => {}
		})
		const progress: PairingProgress[] = []
		const outcome = await flow.begin(pairingQr(), TEST_DEVICE_IDENTITY, (next) => progress.push(next))
		expect(outcome.status).toBe('error')
		if (outcome.status === 'error') {
			expect(outcome.failure.code).toBe('PAIRING_REJECTED')
			expect(outcome.sessionSaved).toBe(false)
		}
		expect(connected).toBe(0)
		expect(memory.entries.size).toBe(0)
		expect(progress.map((item) => item.stage)).toEqual(['verifying', 'waiting_approval', 'error'])
	})

	it('请求到期后停止轮询，不尝试领取', async () => {
		const memory = createMemoryVault()
		let claims = 0
		const flow = createPairingFlow({
			api: {
				async submitPairing() {
					return { ok: true, value: createPairingCreated({ expiresAt: TEST_NOW_ISO }) }
				},
				async claimPairing() {
					claims += 1
					return pendingClaim()
				},
				async getConnection() {
					return { ok: true, value: createConnectionInfo() }
				},
				async getDevice() {
					return { ok: true, value: createDeviceSnapshot() }
				},
				async revokeSelf() {
					return { ok: true, value: null }
				}
			},
			vault: memory.vault,
			now: () => TEST_NOW_MS,
			sleep: async () => {}
		})
		const progress: PairingProgress[] = []
		const outcome = await flow.begin(pairingQr(), TEST_DEVICE_IDENTITY, (next) => progress.push(next))
		expect(outcome.status).toBe('error')
		if (outcome.status === 'error') expect(outcome.failure.code).toBe('PAIRING_EXPIRED')
		expect(claims).toBe(0)
		expect(progress[progress.length - 1].stage).toBe('error')
		expect(memory.entries.size).toBe(0)
	})

	it('限速与临时网络错误按退避继续轮询，并遵守 Retry-After', async () => {
		const memory = createMemoryVault()
		const waits: number[] = []
		let claimCount = 0
		const flow = createPairingFlow({
			api: {
				async submitPairing() {
					return { ok: true, value: createPairingCreated() }
				},
				async claimPairing() {
					claimCount += 1
					if (claimCount === 1) {
						return { ok: false, failure: describeFailure('RATE_LIMITED', { retryAfterSeconds: 2 }) }
					}
					if (claimCount === 2) {
						return { ok: false, failure: describeFailure('NETWORK_ERROR') }
					}
					if (claimCount === 3) return pendingClaim()
					return { ok: true, value: createClaimApproved() }
				},
				async getConnection() {
					return { ok: true, value: createConnectionInfo() }
				},
				async getDevice() {
					return { ok: true, value: createDeviceSnapshot() }
				},
				async revokeSelf() {
					return { ok: true, value: null }
				}
			},
			vault: memory.vault,
			now: () => TEST_NOW_MS,
			sleep: async (milliseconds: number) => {
				waits.push(milliseconds)
			}
		})
		const progress: PairingProgress[] = []
		const outcome = await flow.begin(pairingQr(), TEST_DEVICE_IDENTITY, (next) => progress.push(next))
		expect(outcome.status).toBe('success')
		expect(claimCount).toBe(4)
		expect(waits).toEqual([2000, 4000, 1500])
		expect(progress.some((item) => item.notice.includes('2 秒'))).toBe(true)
		expect(progress.some((item) => item.notice.includes('无法连接桌面端'))).toBe(true)
	})

	it('Keystore 保存失败时返回失败且不清凭证，不继续认证也不返回已连接', async () => {
		const memory = createMemoryVault()
		memory.controls.failPut = true
		let connected = 0
		const flow = createPairingFlow({
			api: {
				async submitPairing() {
					return { ok: true, value: createPairingCreated() }
				},
				async claimPairing() {
					return { ok: true, value: createClaimApproved() }
				},
				async getConnection() {
					connected += 1
					return { ok: true, value: createConnectionInfo() }
				},
				async getDevice() {
					return { ok: true, value: createDeviceSnapshot() }
				},
				async revokeSelf() {
					return { ok: true, value: null }
				}
			},
			vault: memory.vault,
			now: () => TEST_NOW_MS,
			sleep: async () => {}
		})
		const progress: PairingProgress[] = []
		const outcome = await flow.begin(pairingQr(), TEST_DEVICE_IDENTITY, (next) => progress.push(next))
		expect(outcome.status).toBe('error')
		if (outcome.status === 'error') {
			expect(outcome.failure.code).toBe('VAULT_UNAVAILABLE')
			expect(outcome.sessionSaved).toBe(false)
		}
		expect(connected).toBe(0)
		expect(memory.controls.clearCount).toBe(0)
		expect(memory.entries.size).toBe(0)
		expect(progress.some((item) => item.stage === 'success')).toBe(false)
	})

	it('保存后连接验证临时失败时保留加密凭证供重试，不把状态写成已连接', async () => {
		const memory = createMemoryVault()
		let connected = 0
		const flow = createPairingFlow({
			api: {
				async submitPairing() {
					return { ok: true, value: createPairingCreated() }
				},
				async claimPairing() {
					return { ok: true, value: createClaimApproved() }
				},
				async getConnection() {
					connected += 1
					return { ok: false, failure: describeFailure('NETWORK_ERROR') }
				},
				async getDevice() {
					return { ok: true, value: createDeviceSnapshot() }
				},
				async revokeSelf() {
					return { ok: true, value: null }
				}
			},
			vault: memory.vault,
			now: () => TEST_NOW_MS,
			sleep: async () => {}
		})
		const progress: PairingProgress[] = []
		const outcome = await flow.begin(pairingQr(), TEST_DEVICE_IDENTITY, (next) => progress.push(next))
		expect(outcome.status).toBe('error')
		if (outcome.status === 'error') {
			expect(outcome.failure.code).toBe('NETWORK_ERROR')
			expect(outcome.failure.recommendedAction).toBe('retry_verify')
			expect(outcome.sessionSaved).toBe(true)
			expect(outcome.summary).not.toBeNull()
		}
		expect(connected).toBe(1)
		expect(progress.some((item) => item.stage === 'success')).toBe(false)
		expect(progress[progress.length - 1].stage).toBe('error')
		expect(memory.entries.has(SESSION_VAULT_KEY)).toBe(true)
		expect(memory.controls.clearCount).toBe(0)
		expect(JSON.stringify(progress)).not.toContain(TEST_TOKEN)
	})

	it('认证连接返回不同 serverId 时 fail closed 清除刚保存的凭证', async () => {
		const memory = createMemoryVault()
		const wrongServerId = '55555555-5555-4555-8555-555555555555'
		const flow = createPairingFlow({
			api: {
				async submitPairing() {
					return { ok: true, value: createPairingCreated() }
				},
				async claimPairing() {
					return { ok: true, value: createClaimApproved() }
				},
				async getConnection() {
					return {
						ok: true,
						value: createConnectionInfo({ serverId: wrongServerId })
					}
				},
				async getDevice() {
					return { ok: true, value: createDeviceSnapshot() }
				},
				async revokeSelf() {
					return { ok: true, value: null }
				}
			},
			vault: memory.vault,
			now: () => TEST_NOW_MS,
			sleep: async () => {}
		})
		const outcome = await flow.begin(pairingQr(), TEST_DEVICE_IDENTITY, () => {})
		expect(outcome.status).toBe('error')
		if (outcome.status === 'error') {
			expect(outcome.failure.code).toBe('IDENTITY_MISMATCH')
			expect(outcome.sessionSaved).toBe(false)
		}
		expect(memory.entries.size).toBe(0)
		expect(memory.controls.deleteCount).toBeGreaterThan(0)
		expect(memory.controls.clearCount).toBe(0)
	})

	it('原生 TLS 固定失败直接进入错误态，不保存任何凭证', async () => {
		const memory = createMemoryVault()
		let claims = 0
		const flow = createPairingFlow({
			api: {
				async submitPairing() {
					return { ok: false, failure: describeFailure('TLS_PIN_MISMATCH') }
				},
				async claimPairing() {
					claims += 1
					return pendingClaim()
				},
				async getConnection() {
					return { ok: true, value: createConnectionInfo() }
				},
				async getDevice() {
					return { ok: true, value: createDeviceSnapshot() }
				},
				async revokeSelf() {
					return { ok: true, value: null }
				}
			},
			vault: memory.vault,
			now: () => TEST_NOW_MS,
			sleep: async () => {}
		})
		const progress: PairingProgress[] = []
		const outcome = await flow.begin(pairingQr(), TEST_DEVICE_IDENTITY, (next) => progress.push(next))
		expect(outcome.status).toBe('error')
		if (outcome.status === 'error') expect(outcome.failure.code).toBe('TLS_PIN_MISMATCH')
		expect(claims).toBe(0)
		expect(memory.entries.size).toBe(0)
		expect(progress.map((item) => item.stage)).toEqual(['verifying', 'error'])
	})
})
