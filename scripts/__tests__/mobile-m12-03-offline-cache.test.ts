import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { describeFailure } from '../../apps/mobile/services/mobile-errors'
import { loadHomeDashboard } from '../../apps/mobile/services/home-dashboard-service'
import { loadTaskDetail, loadTaskList, loadTaskTree } from '../../apps/mobile/services/task-service'
import { loadIssueDetail, loadIssueList } from '../../apps/mobile/services/issue-service'
import { loadActivityList } from '../../apps/mobile/services/activity-service'
import { verifyStoredSessionInVault } from '../../apps/mobile/services/session-service'
import type { MobileDataClient } from '../../apps/mobile/services/mobile-data-client'
import {
	activityListCacheKey,
	canEnterOfflineReadOnly,
	hasReadableOfflineCache,
	homeCacheKey,
	issueDetailCacheKey,
	issueListCacheKey,
	loadOfflineCacheEntries,
	pruneOfflineCacheForPermissions,
	readOfflineCacheEntry,
	taskDetailCacheKey,
	taskListCacheKey,
	taskTreeCacheKey,
	validOfflineCachePayload,
	writeOfflineCacheEntry
} from '../../apps/mobile/services/mobile-offline-cache'
import {
	loadMobileCache,
	MOBILE_CACHE_VAULT_KEY
} from '../../apps/mobile/services/mobile-cache-store'
import {
	LEGACY_MOBILE_CACHE_VAULT_KEY
} from '../../apps/mobile/services/mobile-vault-keys'
import { SESSION_VAULT_KEY, utf8ByteLength } from '../../apps/mobile/services/session-vault'
import {
	createMemoryVault,
	createDeviceSnapshot,
	createStoredSession,
	createStubApi
} from './mobile-test-helpers'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')
const NOW_MS = 1_700_000_000_000
const NOW_ISO = new Date(NOW_MS).toISOString()
const TASK_ID = '00000000-0000-4000-8000-000000000010'
const ISSUE_ID = '00000000-0000-4000-8000-000000000020'
const ACTIVITY_ID = '00000000-0000-4000-8000-000000000030'
const ALL_PERMISSIONS = [
	'device:read',
	'device:revoke-self',
	'dashboard:read',
	'tasks:read',
	'issues:read',
	'activity:read'
] as const

const SESSION = createStoredSession({
	permissions: [...ALL_PERMISSIONS],
	device: { ...createStoredSession().device, expiresAt: '2027-03-28T10:00:00.000Z' }
})

function taskSummary(index = 1, description = '任务描述') {
	return {
		id: index === 1 ? TASK_ID : '00000000-0000-4000-8000-' + (100 + index).toString(16).padStart(12, '0'),
		parentId: null,
		title: '任务 A',
		description,
		status: 'pending' as const,
		priority: 'high' as const,
		dueAt: null,
		blockDeep: false,
		position: 0,
		tags: [],
		startedAt: null,
		completedAt: null,
		progressPercent: null,
		progressNote: null,
		progressUpdatedAt: null,
		createdAt: NOW_ISO,
		updatedAt: NOW_ISO,
		revision: 3
	}
}

const TASK = taskSummary()
const TASK_PAGE = { items: [TASK], nextCursor: null }
const TASK_TREE = { items: [{ ...TASK, children: [] }], truncated: false, maxDepth: 8, maxNodes: 500 }
const TASK_DETAIL = { task: TASK, parent: null, criteria: [], childSummaries: [], childCount: 0, issueSummaries: [], issueCount: 0 }
const ISSUE_SUMMARY = {
	id: ISSUE_ID,
	taskId: TASK_ID,
	title: '问题 A',
	description: '问题描述',
	severity: 'normal' as const,
	status: 'open' as const,
	acceptanceMode: 'ai_self' as const,
	revision: 1,
	createdAt: NOW_ISO,
	updatedAt: NOW_ISO,
	resolvedAt: null
}
const ISSUE_PAGE = { items: [ISSUE_SUMMARY], nextCursor: null }
const ISSUE_DETAIL = { ...ISSUE_SUMMARY, criteria: [], verifications: [] }
const ACTIVITY_ITEM = {
	id: ACTIVITY_ID,
	category: 'task' as const,
	action: 'updated' as const,
	summary: '任务已更新',
	entityId: TASK_ID,
	taskId: TASK_ID,
	occurredAt: NOW_ISO,
	source: 'ui' as const
}
const ACTIVITY_PAGE = { items: [ACTIVITY_ITEM], nextCursor: 'cursor-next' }
const DASHBOARD = {
	generatedAt: NOW_ISO,
	taskCounts: { total: 1, pending: 1, inProgress: 0, completed: 0, cancelled: 0, blockedByDependencies: 0 },
	issueCounts: { open: 1, inProgress: 0, severeOpen: 0 },
	attentionCount: 1,
	recentActivity: []
}
const ATTENTION = {
	items: [{
		kind: 'issue' as const,
		id: ISSUE_ID,
		title: '问题 A',
		reason: 'issue_open' as const,
		severity: 'normal' as const,
		status: 'open' as const,
		updatedAt: NOW_ISO
	}],
	nextCursor: null
}
const HOME_DATA = {
	generatedAt: NOW_ISO,
	taskCounts: DASHBOARD.taskCounts,
	issueCounts: DASHBOARD.issueCounts,
	attentionCount: 1,
	attention: ATTENTION.items,
	recentActivity: [ACTIVITY_ITEM],
	lastSuccessfulSyncAt: NOW_ISO
}

function vaultWithSession() {
	return createMemoryVault({ [SESSION_VAULT_KEY]: JSON.stringify(SESSION) })
}

function successClient(overrides: Record<string, unknown> = {}): MobileDataClient {
	return {
		getDashboard: async () => ({ ok: true, value: DASHBOARD }),
		getAttention: async () => ({ ok: true, value: ATTENTION }),
		getActivity: async () => ({ ok: true, value: ACTIVITY_PAGE }),
		listTasks: async () => ({ ok: true, value: TASK_PAGE }),
		getTaskTree: async () => ({ ok: true, value: TASK_TREE }),
		getTaskDetail: async () => ({ ok: true, value: TASK_DETAIL }),
		listIssues: async () => ({ ok: true, value: ISSUE_PAGE }),
		getIssueDetail: async () => ({ ok: true, value: ISSUE_DETAIL }),
		...overrides
	} as unknown as MobileDataClient
}

describe('M12-03 离线缓存 v2 存储与迁移', () => {
	it('单一加密记录 schemaVersion 2、会话指纹隔离，读命中返回 stale 与来源', () => {
		const memory = createMemoryVault()
		const key = taskListCacheKey({ status: 'pending' })
		expect(writeOfflineCacheEntry(memory.vault, SESSION, key, 'tasks', TASK_PAGE, NOW_MS)).toBe(true)
		expect([...memory.entries.keys()]).toEqual([MOBILE_CACHE_VAULT_KEY])
		const raw = memory.entries.get(MOBILE_CACHE_VAULT_KEY) ?? ''
		const snapshot = JSON.parse(raw) as Record<string, unknown>
		expect(snapshot['schemaVersion']).toBe(2)
		expect(snapshot['sessionFingerprint']).toContain(SESSION.connection.serverId)
		expect(snapshot['sessionFingerprint']).toContain(SESSION.device.id)
		expect(snapshot['sessionFingerprint']).toContain(SESSION.connection.caFingerprint)
		expect(raw).not.toContain(SESSION.token)
		const hit = readOfflineCacheEntry<typeof TASK_PAGE>(memory.vault, SESSION, key, NOW_MS)
		expect(hit?.value.items[0]?.id).toBe(TASK_ID)
		expect(hit?.stale).toBe(true)
		expect(hit?.source).toBe('cache')
		expect(hit?.lastSuccessfulSyncAt).toBe(NOW_ISO)

		const otherSession = createStoredSession({
			permissions: [...ALL_PERMISSIONS],
			device: { ...SESSION.device, id: '00000000-0000-4000-8000-000000000099' }
		})
		expect(readOfflineCacheEntry(memory.vault, otherSession, key, NOW_MS)).toBeNull()
		expect(memory.entries.has(MOBILE_CACHE_VAULT_KEY)).toBe(false)
	})

	it('总上限 1 MiB 按 UTF-8 计算并按最早同步时间淘汰；单条过大跳过', () => {
		const memory = createMemoryVault()
		const bigPage = {
			items: Array.from({ length: 50 }, (_, index) => taskSummary(index + 2, 'x'.repeat(2000))),
			nextCursor: null
		}
		for (let index = 0; index < 16; index++) {
			const key = taskListCacheKey({ search: 'q' + index.toString() })
			expect(writeOfflineCacheEntry(memory.vault, SESSION, key, 'tasks', bigPage, NOW_MS + index)).toBe(true)
		}
		const loaded = loadMobileCache(memory.vault)
		expect(loaded.status).toBe('ok')
		expect(utf8ByteLength(loaded.raw)).toBeLessThanOrEqual(1024 * 1024)
		const entries = loadOfflineCacheEntries(memory.vault, SESSION, NOW_MS + 20).entries
		expect(entries.length).toBeLessThan(16)
		expect(entries.some((entry) => entry.key === taskListCacheKey({ search: 'q0' }))).toBe(false)
		expect(entries.some((entry) => entry.key === taskListCacheKey({ search: 'q15' }))).toBe(true)

		const hugeMemory = createMemoryVault()
		const hugeTree = {
			items: Array.from({ length: 500 }, (_, index) => ({
				...taskSummary(index + 1, 'y'.repeat(2000)),
				children: []
			})),
			truncated: false,
			maxDepth: 8,
			maxNodes: 500
		}
		expect(validOfflineCachePayload('tasks', taskTreeCacheKey(8), hugeTree)).toBe(true)
		expect(writeOfflineCacheEntry(hugeMemory.vault, SESSION, taskTreeCacheKey(8), 'tasks', hugeTree, NOW_MS)).toBe(false)
		expect(hugeMemory.entries.has(MOBILE_CACHE_VAULT_KEY)).toBe(false)
	})

	it('v1 首页缓存迁移为 v2 并删除旧记录；无法迁移时只丢缓存不影响会话', () => {
		const legacyV1 = {
			schemaVersion: 1,
			savedAt: NOW_ISO,
			lastSuccessfulSyncAt: NOW_ISO,
			entries: [{ key: 'home', data: HOME_DATA, syncedAt: NOW_MS, lastSuccessfulSyncAt: NOW_ISO }]
		}
		const memory = createMemoryVault({
			[SESSION_VAULT_KEY]: JSON.stringify(SESSION),
			[LEGACY_MOBILE_CACHE_VAULT_KEY]: JSON.stringify(legacyV1)
		})
		const migrated = loadOfflineCacheEntries(memory.vault, SESSION, NOW_MS)
		expect(migrated.status).toBe('ok')
		expect(migrated.entries[0]?.key).toBe('home')
		expect(memory.entries.has(MOBILE_CACHE_VAULT_KEY)).toBe(true)
		expect(memory.entries.has(LEGACY_MOBILE_CACHE_VAULT_KEY)).toBe(false)
		expect(memory.entries.has(SESSION_VAULT_KEY)).toBe(true)

		const broken = createMemoryVault({
			[SESSION_VAULT_KEY]: JSON.stringify(SESSION),
			[LEGACY_MOBILE_CACHE_VAULT_KEY]: '{broken'
		})
		expect(loadOfflineCacheEntries(broken.vault, SESSION, NOW_MS).status).toBe('corrupted')
		expect(broken.entries.has(LEGACY_MOBILE_CACHE_VAULT_KEY)).toBe(false)
		expect(broken.entries.has(SESSION_VAULT_KEY)).toBe(true)
	})

	it('按权限清理缓存范围；离线冷启动仅允许临时网络错误且会话未过期', () => {
		const memory = createMemoryVault()
		writeOfflineCacheEntry(memory.vault, SESSION, homeCacheKey(), 'home', HOME_DATA, NOW_MS)
		writeOfflineCacheEntry(memory.vault, SESSION, taskListCacheKey(), 'tasks', TASK_PAGE, NOW_MS)
		writeOfflineCacheEntry(memory.vault, SESSION, issueListCacheKey(), 'issues', ISSUE_PAGE, NOW_MS)
		writeOfflineCacheEntry(memory.vault, SESSION, activityListCacheKey(), 'activity', ACTIVITY_PAGE, NOW_MS)
		const limited = createStoredSession({
			permissions: ['device:read', 'device:revoke-self', 'dashboard:read'],
			device: SESSION.device
		})
		expect(pruneOfflineCacheForPermissions(memory.vault, limited, NOW_MS)).toBe(true)
		const entries = loadOfflineCacheEntries(memory.vault, SESSION, NOW_MS).entries
		expect(entries.map((entry) => entry.scope)).toEqual(['home'])
		expect(hasReadableOfflineCache(memory.vault, SESSION, NOW_MS)).toBe(true)
		expect(canEnterOfflineReadOnly(SESSION, 'NETWORK_ERROR', true, NOW_MS)).toBe(true)
		expect(canEnterOfflineReadOnly(SESSION, 'INSUFFICIENT_PERMISSION', true, NOW_MS)).toBe(false)
		expect(canEnterOfflineReadOnly(SESSION, 'NETWORK_ERROR', false, NOW_MS)).toBe(false)
		expect(canEnterOfflineReadOnly(SESSION, 'NETWORK_ERROR', true, Date.parse('2028-01-01T00:00:00.000Z'))).toBe(false)
	})

	it('会话验证成功后按服务端最新权限清理对应缓存范围', async () => {
		const memory = vaultWithSession()
		writeOfflineCacheEntry(memory.vault, SESSION, homeCacheKey(), 'home', HOME_DATA, NOW_MS)
		writeOfflineCacheEntry(memory.vault, SESSION, taskListCacheKey(), 'tasks', TASK_PAGE, NOW_MS)
		writeOfflineCacheEntry(memory.vault, SESSION, issueListCacheKey(), 'issues', ISSUE_PAGE, NOW_MS)
		writeOfflineCacheEntry(memory.vault, SESSION, activityListCacheKey(), 'activity', ACTIVITY_PAGE, NOW_MS)
		const stub = createStubApi({
			async getDevice() {
				return {
					ok: true,
					value: createDeviceSnapshot({
						permissions: ['device:read', 'device:revoke-self', 'dashboard:read']
					})
				}
			}
		})
		const result = await verifyStoredSessionInVault({ api: stub.api, vault: memory.vault, now: () => NOW_MS })
		expect(result.status).toBe('connected')
		const entries = loadOfflineCacheEntries(memory.vault, SESSION, NOW_MS).entries
		expect(entries.map((entry) => entry.scope)).toEqual(['home'])
	})
})

describe('M12-03 服务回退白名单、DTO 校验与分页边界', () => {
	it('任务/问题/动态成功写入缓存，临时失败回退 stale；认证权限等失败绝不显示缓存', async () => {
		const memory = vaultWithSession()
		const deps = { dataClient: successClient(), vault: memory.vault, now: () => NOW_MS }
		expect((await loadTaskList(deps)).state).toBe('success')
		expect((await loadTaskTree(deps)).state).toBe('success')
		expect((await loadTaskDetail(deps, TASK_ID)).state).toBe('success')
		expect((await loadIssueList(deps)).state).toBe('success')
		expect((await loadIssueDetail(deps, ISSUE_ID)).state).toBe('success')
		expect((await loadActivityList(deps)).state).toBe('success')

		const allowed = ['NETWORK_ERROR', 'HOST_UNAVAILABLE', 'CORE_OPERATION_FAILED', 'RATE_LIMITED']
		const denied = ['UNAUTHENTICATED', 'DEVICE_REVOKED', 'INSUFFICIENT_PERMISSION', 'TLS_PIN_MISMATCH', 'VERSION_UNSUPPORTED', 'INVALID_RESPONSE', 'NOT_FOUND']
		for (const code of allowed) {
			const failed = await loadTaskList({
				dataClient: successClient({ listTasks: async () => ({ ok: false, failure: describeFailure(code) }) }),
				vault: memory.vault,
				now: () => NOW_MS
			})
			expect(failed.state, code).toBe('stale')
			expect(failed.source, code).toBe('cache')
			expect(failed.page?.items[0]?.id, code).toBe(TASK_ID)
		}
		for (const code of denied) {
			const failed = await loadTaskList({
				dataClient: successClient({ listTasks: async () => ({ ok: false, failure: describeFailure(code) }) }),
				vault: memory.vault,
				now: () => NOW_MS
			})
			expect(failed.state, code).not.toBe('stale')
			expect(failed.page, code).toBeNull()
			expect(failed.source, code).toBe('network')
		}

		const issueOffline = await loadIssueDetail({
			dataClient: successClient({ getIssueDetail: async () => ({ ok: false, failure: describeFailure('NETWORK_ERROR') }) }),
			vault: memory.vault,
			now: () => NOW_MS
		}, ISSUE_ID)
		expect(issueOffline.state).toBe('stale')
		expect(issueOffline.detail?.id).toBe(ISSUE_ID)
		const activityOffline = await loadActivityList({
			dataClient: successClient({ getActivity: async () => ({ ok: false, failure: describeFailure('HOST_UNAVAILABLE') }) }),
			vault: memory.vault,
			now: () => NOW_MS
		})
		expect(activityOffline.state).toBe('stale')
		expect(activityOffline.items[0]?.id).toBe(ACTIVITY_ID)
	})

	it('动态分页只缓存首屏；带 cursor 的失败不回退，成功也不覆盖首屏缓存', async () => {
		const memory = vaultWithSession()
		const deps = { dataClient: successClient(), vault: memory.vault, now: () => NOW_MS }
		await loadActivityList(deps)
		const pageTwo = { items: [{ ...ACTIVITY_ITEM, id: '00000000-0000-4000-8000-000000000031', summary: '第二页' }], nextCursor: null }
		const second = await loadActivityList({
			dataClient: successClient({ getActivity: async () => ({ ok: true, value: pageTwo }) }),
			vault: memory.vault,
			now: () => NOW_MS + 1000
		}, 'cursor-next')
		expect(second.state).toBe('success')
		expect(second.source).toBe('network')
		const failedSecond = await loadActivityList({
			dataClient: successClient({ getActivity: async () => ({ ok: false, failure: describeFailure('NETWORK_ERROR') }) }),
			vault: memory.vault,
			now: () => NOW_MS + 2000
		}, 'cursor-next')
		expect(failedSecond.state).toBe('offline')
		expect(failedSecond.items).toEqual([])
		const cached = readOfflineCacheEntry<typeof ACTIVITY_PAGE>(memory.vault, SESSION, activityListCacheKey(), NOW_MS + 2000)
		expect(cached?.value.items[0]?.id).toBe(ACTIVITY_ID)
		expect(cached?.value.nextCursor).toBe('cursor-next')
	})

	it('首页部分失败不覆盖完整缓存；只有白名单失败可回退', async () => {
		const memory = vaultWithSession()
		const deps = { dataClient: successClient(), vault: memory.vault, now: () => NOW_MS }
		const ok = await loadHomeDashboard(deps)
		expect(ok.state).toBe('success')
		const partial = await loadHomeDashboard({
			dataClient: successClient({ getAttention: async () => ({ ok: false, failure: describeFailure('INSUFFICIENT_PERMISSION') }) }),
			vault: memory.vault,
			now: () => NOW_MS
		})
		expect(partial.state).toBe('partial_failure')
		const cached = readOfflineCacheEntry<typeof HOME_DATA>(memory.vault, SESSION, homeCacheKey(), NOW_MS)
		expect(cached?.value.attention.length).toBe(1)
		const offline = await loadHomeDashboard({
			dataClient: successClient({ getDashboard: async () => ({ ok: false, failure: describeFailure('NETWORK_ERROR') }) }),
			vault: memory.vault,
			now: () => NOW_MS
		})
		expect(offline.state).toBe('stale')
		expect(offline.source).toBe('cache')
		const denied = await loadHomeDashboard({
			dataClient: successClient({ getDashboard: async () => ({ ok: false, failure: describeFailure('UNAUTHENTICATED') }) }),
			vault: memory.vault,
			now: () => NOW_MS
		})
		expect(denied.state).not.toBe('stale')
		expect(denied.data).toBeNull()
	})

	it('非法 DTO 不进入缓存；证据、Git、运行、Gate、审计没有缓存范围', () => {
		const memory = createMemoryVault()
		expect(writeOfflineCacheEntry(memory.vault, SESSION, taskDetailCacheKey(TASK_ID), 'tasks', { invalid: true }, NOW_MS)).toBe(false)
		expect(writeOfflineCacheEntry(memory.vault, SESSION, issueDetailCacheKey(ISSUE_ID), 'issues', { invalid: true }, NOW_MS)).toBe(false)
		expect(memory.entries.has(MOBILE_CACHE_VAULT_KEY)).toBe(false)
		const cacheSource = fs.readFileSync(path.join(mobileDir, 'services', 'mobile-offline-cache.ts'), 'utf8')
		for (const banned of ['evidence:list', 'git-commits', 'cognitive/sessions', 'delivery-gate', 'audit:list']) {
			expect(cacheSource, banned).not.toContain(banned)
		}
		const issueSource = fs.readFileSync(path.join(mobileDir, 'services', 'issue-service.ts'), 'utf8')
		const evidenceStart = issueSource.indexOf('export async function loadEvidenceList')
		const gitStart = issueSource.indexOf('export async function loadGitEvidenceList')
		expect(issueSource.slice(evidenceStart, gitStart)).not.toContain('OfflineCache')
		expect(issueSource.slice(gitStart, issueSource.indexOf('export async function createIssue'))).not.toContain('OfflineCache')
	})
})

describe('M12-03 UI 缓存提示与清理入口', () => {
	it('共享组件固定文案，首页/任务/问题/动态均接入；设置页提供占用与清理', () => {
		const notice = fs.readFileSync(path.join(mobileDir, 'components', 'state', 'OfflineCacheNotice.uvue'), 'utf8')
		expect(notice).toContain('离线缓存，可能已过期')
		expect(notice).toContain('最后同步')
		expect(notice).toContain('<StateBanner')
		for (const relative of [
			'components/home/HomeDashboard.uvue',
			'components/tasks/TasksTab.uvue',
			'components/tasks/IssuesEvidenceTab.uvue',
			'components/activity/ActivityTab.uvue'
		]) {
			expect(fs.readFileSync(path.join(mobileDir, relative), 'utf8'), relative).toContain('OfflineCacheNotice')
		}
		const settings = fs.readFileSync(path.join(mobileDir, 'components', 'settings', 'SettingsTab.uvue'), 'utf8')
		for (const token of ['只读缓存', 'cacheStatusText', '最后同步', '清理缓存', 'readOfflineCacheStats()', 'clearOfflineCache()']) {
			expect(settings, token).toContain(token)
		}
		const connect = fs.readFileSync(path.join(mobileDir, 'pages', 'connect', 'index.uvue'), 'utf8')
		expect(connect).toContain("result.status === 'offline' && result.readOnly === true")
		expect(connect).toContain("uni.reLaunch({ url: '/pages/tabs/index' })")
	})
})
