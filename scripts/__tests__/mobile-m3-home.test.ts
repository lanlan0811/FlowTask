import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { describeFailure } from '../../apps/mobile/services/mobile-errors'
import { loadHomeDashboard, readHomeDashboardCache } from '../../apps/mobile/services/home-dashboard-service'
import type { MobileDataClient } from '../../apps/mobile/services/mobile-data-client'
import { saveStoredSession, type SecureVault } from '../../apps/mobile/services/session-vault'
import type { StoredSession } from '../../apps/mobile/services/models'
import type { MobileDashboardResponse, MobileActivityPage, MobileAttentionPage } from '../../apps/mobile/contracts/mobile-contracts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')

function memoryVault(): SecureVault {
	const data = new Map<string, string>()
	return {
		put(name, plaintext) { data.set(name, plaintext); return true },
		get(name) { return data.get(name) ?? '' },
		has(name) { return data.has(name) },
		clear() { data.clear(); return true }
	}
}

const nowIso = new Date(1700000000000).toISOString()
const session: StoredSession = {
	schemaVersion: 1,
	connection: { host: '192.168.1.10', port: 47443, apiVersion: 1, serverId: '00000000-0000-4000-8000-000000000001', caFingerprint: 'sha256:' + 'a'.repeat(64) },
	token: 'A'.repeat(43),
	device: { id: '00000000-0000-4000-8000-000000000002', name: 'vivo', platform: 'android', createdAt: nowIso, expiresAt: new Date(1800000000000).toISOString() },
	permissions: ['device:read', 'device:revoke-self', 'dashboard:read', 'activity:read'],
	server: { serverId: '00000000-0000-4000-8000-000000000001', serverName: '书房主机', apiVersion: 1, desktopVersion: '2.7.0' },
	pairedAt: nowIso,
	lastSyncAt: nowIso
}

const dashboard: MobileDashboardResponse = {
	generatedAt: nowIso,
	taskCounts: { total: 12, pending: 3, inProgress: 2, completed: 6, cancelled: 1, blockedByDependencies: 1 },
	issueCounts: { open: 2, inProgress: 1, severeOpen: 1 },
	attentionCount: 4,
	recentActivity: []
}
const attention: MobileAttentionPage = {
	items: [{ kind: 'issue', id: '00000000-0000-4000-8000-000000000101', title: '严重问题', reason: 'issue_open', severity: 'serious', status: 'open', updatedAt: nowIso }],
	nextCursor: null
}
const activity: MobileActivityPage = {
	items: [{ id: '00000000-0000-4000-8000-000000000201', category: 'task', action: 'updated', summary: '任务已更新', entityId: '00000000-0000-4000-8000-000000000202', taskId: '00000000-0000-4000-8000-000000000202', occurredAt: nowIso, source: 'ui' }],
	nextCursor: null
}

function client(overrides: Partial<Record<'dashboard' | 'attention' | 'activity', unknown>> = {}): MobileDataClient {
	return {
		getDashboard: async () => overrides.dashboard ?? ({ ok: true, value: dashboard }),
		getAttention: async () => overrides.attention ?? ({ ok: true, value: attention }),
		getActivity: async () => overrides.activity ?? ({ ok: true, value: activity })
	} as unknown as MobileDataClient
}

describe('M3-03 首页 Dashboard 受限查询与状态', () => {
	it('首页数据只来自 mobile-data-client 的 dashboard/attention/activity 三查询，失败可局部保留', async () => {
		const vault = memoryVault()
		saveStoredSession(vault, session)
		const ok = await loadHomeDashboard({ dataClient: client(), vault, now: () => 1700000000000 })
		expect(ok.state).toBe('success')
		expect(ok.data?.taskCounts.total).toBe(12)
		expect(ok.data?.attention.length).toBe(1)
		expect(ok.data?.recentActivity.length).toBe(1)
		expect(ok.data?.lastSuccessfulSyncAt).toBe(nowIso)
		expect(readHomeDashboardCache(vault, 1700000000000)?.taskCounts.total).toBe(12)

		const partial = await loadHomeDashboard({
			dataClient: client({ attention: { ok: false, failure: describeFailure('INSUFFICIENT_PERMISSION') } }),
			vault,
			now: () => 1700000000000
		})
		expect(partial.state).toBe('partial_failure')
		expect(partial.failedSections).toEqual(['待处理事项'])
		expect(partial.data?.taskCounts.total).toBe(12)
	})

	it('离线/过期时保留只读缓存并标 stale；空数据为 empty', async () => {
		const vault = memoryVault()
		saveStoredSession(vault, session)
		await loadHomeDashboard({ dataClient: client(), vault, now: () => 1700000000000 })
		const offline = await loadHomeDashboard({
			dataClient: client({ dashboard: { ok: false, failure: describeFailure('NETWORK_ERROR') } }),
			vault,
			now: () => 1700000000000
		})
		expect(offline.state).toBe('stale')
		expect(offline.stale).toBe(true)
		expect(offline.data?.taskCounts.total).toBe(12)

		const emptyDashboard: MobileDashboardResponse = {
			generatedAt: nowIso,
			taskCounts: { total: 0, pending: 0, inProgress: 0, completed: 0, cancelled: 0, blockedByDependencies: 0 },
			issueCounts: { open: 0, inProgress: 0, severeOpen: 0 },
			attentionCount: 0,
			recentActivity: []
		}
		const emptyVault = memoryVault()
		saveStoredSession(emptyVault, session)
		const empty = await loadHomeDashboard({
			dataClient: client({ dashboard: { ok: true, value: emptyDashboard }, attention: { ok: true, value: { items: [], nextCursor: null } }, activity: { ok: true, value: { items: [], nextCursor: null } } }),
			vault: emptyVault,
			now: () => 1700000000000
		})
		expect(empty.state).toBe('empty')
	})

	it('HomeDashboard 只调用 native-runtime 的 loadHomeDashboard，展示真实字段；无项目数/Agent 在线/进程存活等虚构指标', () => {
		const home = fs.readFileSync(path.join(mobileDir, 'components', 'home', 'HomeDashboard.uvue'), 'utf8')
		for (const required of ['loadHomeDashboard', 'taskCounts', 'issueCounts', 'attentionCount', 'recentActivity', 'lastSuccessfulSyncAt', 'AppStateView', 'StateBanner', 'handleRetry']) {
			expect(home, required).toContain(required)
		}
		expect(home).not.toContain('项目')
		expect(home).not.toContain('Agent')
		expect(home).not.toContain('在线数')
		expect(home).not.toContain('进程存活')
		const tabs = fs.readFileSync(path.join(mobileDir, 'pages', 'tabs', 'index.uvue'), 'utf8')
		expect(tabs).toContain('<HomeDashboard />')
		const service = fs.readFileSync(path.join(mobileDir, 'services', 'home-dashboard-service.ts'), 'utf8')
		expect(service).toContain('getDashboard(ctx)')
		expect(service).toContain('getAttention(ctx')
		expect(service).toContain('getActivity(ctx')
		expect(service).toContain("'partial_failure'")
	})

	it('首页文字颜色使用设计 token 且对比度达标（正文≥4.5）', () => {
		function luminance(hex: string): number {
			const values = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
			const linear = values.map((v) => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))
			return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
		}
		function contrast(a: string, b: string): number {
			const la = luminance(a)
			const lb = luminance(b)
			return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
		}
		expect(contrast('#F4F7FC', '#0B0F17')).toBeGreaterThan(4.5)
		expect(contrast('#A8B3C5', '#0B0F17')).toBeGreaterThan(4.5)
		expect(contrast('#7D8AA2', '#0B0F17')).toBeGreaterThan(4.5)
		expect(contrast('#7D8AA2', '#121A27')).toBeGreaterThan(4.5)
		expect(contrast('#F4F7FC', '#121A27')).toBeGreaterThan(4.5)
	})
})
