import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { describeFailure } from '../../apps/mobile/services/mobile-errors'
import {
	canStartMobileWrite,
	isMobileCacheStale,
	presentMobileFailure,
	viewStateAfterFailure
} from '../../apps/mobile/services/mobile-view-state'
import { MobileQueryCache } from '../../apps/mobile/services/mobile-query-cache'
import {
	clearMobileCache,
	loadMobileCache,
	MOBILE_CACHE_VAULT_KEY,
	saveMobileCache
} from '../../apps/mobile/services/mobile-cache-store'
import { recoverMobileSession } from '../../apps/mobile/services/mobile-session-gate'
import { createMobileDataClient, mobileWebSocketUrl } from '../../apps/mobile/services/mobile-data-client'
import type { SecureVault } from '../../apps/mobile/services/session-vault'
import type { MobileConnectionGate } from '../../apps/mobile/services/mobile-view-state'
import type { SecureHttpClient } from '../../apps/mobile/services/http-client'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')

function memoryVault(): SecureVault & { keys(): string[] } {
	const data = new Map<string, string>()
	return {
		put(name, plaintext) { data.set(name, plaintext); return true },
		get(name) { return data.get(name) ?? '' },
		has(name) { return data.has(name) },
		read(name) { return data.has(name) ? { status: 'ok', value: data.get(name) ?? '' } : { status: 'missing', value: '' } },
		delete(name) { data.delete(name); return true },
		clear() { data.clear(); return true },
		keys() { return [...data.keys()] }
	}
}

describe('M3-02 应用服务层、统一状态与加密只读缓存', () => {
	it('失败分类区分主机/TLS/撤销/权限/版本并给出可执行动作', () => {
		const host = presentMobileFailure(describeFailure('NETWORK_ERROR'))
		expect(host.category).toBe('host')
		expect(host.viewState).toBe('offline')
		expect(host.actionLabel).toContain('重新验证')
		const tls = presentMobileFailure(describeFailure('TLS_PIN_MISMATCH'))
		expect(tls.category).toBe('tls')
		expect(tls.actionLabel).toContain('重新扫码')
		expect(presentMobileFailure(describeFailure('DEVICE_REVOKED')).category).toBe('revoked')
		const permission = presentMobileFailure(describeFailure('INSUFFICIENT_PERMISSION'))
		expect(permission.category).toBe('permission')
		expect(permission.viewState).toBe('permission_denied')
		expect(presentMobileFailure(describeFailure('VERSION_UNSUPPORTED')).category).toBe('version')
		expect(viewStateAfterFailure(describeFailure('NETWORK_ERROR'), true)).toBe('stale')
		expect(viewStateAfterFailure(describeFailure('INSUFFICIENT_PERMISSION'), true)).toBe('permission_denied')
		expect(isMobileCacheStale('', 100)).toBe(true)
		expect(isMobileCacheStale(new Date(1000).toISOString(), 2000, 5000)).toBe(false)
		expect(isMobileCacheStale(new Date(0).toISOString(), 60000, 5000)).toBe(true)
	})

	it('写入闸门：仅 ready 可写；恢复必须先 verify 再 refresh', async () => {
		expect(canStartMobileWrite('ready')).toBe(true)
		for (const gate of ['offline', 'unauthenticated', 'refreshing'] as MobileConnectionGate[]) {
			expect(canStartMobileWrite(gate)).toBe(false)
		}
		const gates: MobileConnectionGate[] = []
		const refresh = vi.fn(async () => true)
		const verified = await recoverMobileSession({
			verify: async () => ({ status: 'connected' }),
			refresh,
			onGateChange: (gate) => gates.push(gate)
		})
		expect(verified.gate).toBe('ready')
		expect(refresh).toHaveBeenCalledTimes(1)
		expect(gates).toEqual(['refreshing', 'ready'])

		const deniedGates: MobileConnectionGate[] = []
		const denied = await recoverMobileSession({
			verify: async () => ({ status: 'offline' }),
			refresh: vi.fn(async () => true),
			onGateChange: (gate) => deniedGates.push(gate)
		})
		expect(denied.gate).toBe('offline')
		expect(denied.canWrite).toBe(false)
		expect(deniedGates).toEqual(['refreshing', 'offline'])

		const staleRefresh = await recoverMobileSession({
			verify: async () => ({ status: 'connected' }),
			refresh: async () => false,
			onGateChange: () => {}
		})
		expect(staleRefresh.gate).toBe('offline')
	})

	it('查询缓存只缓存只读数据，事件到达只做失效；快照携带最后成功同步时间与 stale 标记', () => {
		const cache = new MobileQueryCache()
		cache.set('tasks:list', { items: [] }, 1000)
		cache.set('tasks:tree', { tree: [] }, 1000)
		cache.set('dashboard:home', { n: 1 }, 1000)
		expect(cache.read<{ items: unknown[] }>('tasks:list', 2000, 5000)?.stale).toBe(false)
		expect(cache.read('tasks:list', 8000, 5000)?.stale).toBe(true)
		expect(cache.read('tasks:list', 2000, 5000)?.lastSuccessfulSyncAt).toBe(new Date(1000).toISOString())
		expect(cache.invalidateByEvent('task.changed')).toEqual(['tasks:list', 'tasks:tree'])
		expect(cache.size()).toBe(1)
		expect(cache.invalidateByEvent('unknown.event')).toEqual(['*'])
		expect(cache.size()).toBe(0)
		cache.set('dashboard:home', { n: 1 }, 1000)
		const snap = cache.snapshot(1000)
		expect(snap.lastSuccessfulSyncAt).toBe(new Date(1000).toISOString())
		const restored = new MobileQueryCache()
		expect(restored.restore(snap)).toBe(true)
		expect(restored.read<{ n: number }>('dashboard:home', 1000, 5000)?.value.n).toBe(1)
		expect(restored.restore({ schemaVersion: 2 })).toBe(false)
	})

	it('Keystore 加密缓存存储：损坏只删缓存，普通读取异常不清保险库，无明文存储', () => {
		const vault = memoryVault()
		const snapshot = JSON.stringify({ schemaVersion: 1, lastSuccessfulSyncAt: new Date(0).toISOString(), entries: [] })
		expect(saveMobileCache(vault, snapshot)).toBe(true)
		expect(vault.keys()).toEqual([MOBILE_CACHE_VAULT_KEY])
		expect(loadMobileCache(vault).status).toBe('ok')
		vault.put('session.v1', '{"schemaVersion":1}')
		vault.put(MOBILE_CACHE_VAULT_KEY, '{broken')
		expect(loadMobileCache(vault).status).toBe('corrupted')
		expect(vault.keys()).toEqual(['session.v1'])
		expect(loadMobileCache(vault).status).toBe('empty')
		const throwing: SecureVault = {
			put: () => { throw new Error('keystore lost') },
			get: () => { throw new Error('keystore lost') },
			has: () => { throw new Error('keystore lost') },
			read: () => { throw new Error('keystore lost') },
			delete: () => true,
			clear: () => true
		}
		expect(loadMobileCache(throwing).status).toBe('unavailable')
		expect(clearMobileCache(vault)).toBe(true)
		for (const file of ['mobile-cache-store.ts', 'mobile-query-cache.ts', 'mobile-data-client.ts']) {
			const source = fs.readFileSync(path.join(mobileDir, 'services', file), 'utf8')
			expect(source, file).not.toContain('setStorage')
			expect(source, file).not.toContain('localStorage')
			expect(source, file).not.toContain('flowtask-native')
		}
	})

	it('类型化 REST 客户端使用共享校验器、能力预检与共享路径；WSS 地址只用 wss', async () => {
		let capturedPath = ''
		let capturedToken = ''
		const http: SecureHttpClient = {
			send: async () => ({ ok: false, failure: describeFailure('SECURITY_BLOCKED') }),
			requestJson: async (input) => {
				capturedPath = input.path
				capturedToken = input.token ?? ''
				return {
					ok: true,
					value: {
						status: 200,
						requestId: 'req-1',
						value: {
							generatedAt: new Date(0).toISOString(),
							taskCounts: { total: 0, pending: 0, inProgress: 0, completed: 0, cancelled: 0, blockedByDependencies: 0 },
							issueCounts: { open: 0, inProgress: 0, severeOpen: 0 },
							attentionCount: 0,
							recentActivity: []
						}
					}
				}
			}
		}
		const client = createMobileDataClient(http)
		const connection = { host: '192.168.1.10', port: 47443, apiVersion: 1, serverId: '00000000-0000-4000-8000-000000000003', caFingerprint: 'a'.repeat(64) }
		const denied = await client.getDashboard({ connection, token: 't', permissions: [] })
		expect(denied.ok).toBe(false)
		if (!denied.ok) expect(denied.failure.code).toBe('INSUFFICIENT_PERMISSION')
		expect(capturedPath).toBe('')
		await client.getDashboard({ connection, token: 'opaque-token-value', permissions: ['dashboard:read'] })
		expect(capturedPath).toBe('/mobile/v1/dashboard')
		expect(capturedToken).toBe('opaque-token-value')
		expect(mobileWebSocketUrl(connection)).toBe('wss://192.168.1.10:47443/mobile/v1/events')
		const source = fs.readFileSync(path.join(mobileDir, 'services', 'mobile-data-client.ts'), 'utf8')
		for (const pathMarker of ['/dashboard', '/tasks', '/issues', '/evidence', '/git-commits', '/cognitive/sessions', '/delivery-gate', '/audit']) {
			expect(source, pathMarker).toContain(pathMarker)
		}
	})

	it('统一状态组件覆盖 Loading/Empty/Error/Offline/PermissionDenied/Stale/PartialFailure', () => {
		const view = fs.readFileSync(path.join(mobileDir, 'components', 'state', 'AppStateView.uvue'), 'utf8')
		for (const kind of ['loading', 'empty', 'error', 'offline', 'permission_denied', 'stale', 'partial_failure']) {
			expect(view, kind).toContain(kind)
		}
		expect(view).toContain('GlassButton')
		expect(view).toContain("emit('action')")
		expect(fs.readFileSync(path.join(mobileDir, 'components', 'state', 'StateBanner.uvue'), 'utf8')).toContain('state-banner')
		expect(fs.readFileSync(path.join(mobileDir, 'services', 'mobile-view-state.ts'), 'utf8')).toContain("| 'partial_failure'")
	})
})
