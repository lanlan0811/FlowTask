import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import {
	loadTaskDetail,
	loadTaskList,
	loadTaskTree,
	makeIdempotencyKey,
	taskWriteFailureMessage,
	updateTask
} from '../../apps/mobile/services/task-service'
import { describeFailure } from '../../apps/mobile/services/mobile-errors'
import { saveStoredSession, type SecureVault } from '../../apps/mobile/services/session-vault'
import type { StoredSession } from '../../apps/mobile/services/models'
import type { MobileDataClient } from '../../apps/mobile/services/mobile-data-client'
import { setMobileConnectionGate } from '../../apps/mobile/services/mobile-connection-gate'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')
const now = new Date(1700000000000).toISOString()
const session: StoredSession = {
	schemaVersion: 1,
	connection: { host: '192.168.1.10', port: 47443, apiVersion: 1, serverId: '00000000-0000-4000-8000-000000000001', caFingerprint: 'sha256:' + 'a'.repeat(64) },
	token: 'A'.repeat(43),
	device: { id: '00000000-0000-4000-8000-000000000002', name: 'vivo', platform: 'android', createdAt: now, expiresAt: new Date(1800000000000).toISOString() },
	permissions: ['device:read', 'device:revoke-self', 'tasks:read', 'tasks:create', 'tasks:update', 'tasks:progress'],
	server: { serverId: '00000000-0000-4000-8000-000000000001', serverName: 'host', apiVersion: 1, desktopVersion: '2.7.0' },
	pairedAt: now,
	lastSyncAt: now
}
function vault(): SecureVault {
	const data = new Map<string, string>()
	return { put(n, v) { data.set(n, v); return true }, get(n) { return data.get(n) ?? '' }, has(n) { return data.has(n) }, clear() { data.clear(); return true } }
}
const summary = { id: '00000000-0000-4000-8000-000000000010', parentId: null, title: '任务 A', description: '', status: 'pending' as const, priority: 'high' as const, dueAt: null, blockDeep: false, position: 0, tags: [], startedAt: null, completedAt: null, progressPercent: null, progressNote: null, progressUpdatedAt: null, createdAt: now, updatedAt: now, revision: 3 }
const detail = { task: summary, parent: null, criteria: [], childSummaries: [], childCount: 0, issueSummaries: [], issueCount: 0 }
function client(updateResult: unknown = { ok: false, failure: describeFailure('REVISION_CONFLICT') }): MobileDataClient {
	return {
		listTasks: async () => ({ ok: true, value: { items: [summary], nextCursor: null } }),
		getTaskTree: async () => ({ ok: true, value: { items: [{ ...summary, children: [] }], truncated: false, maxDepth: 8, maxNodes: 500 } }),
		getTaskDetail: async () => ({ ok: true, value: detail }),
		updateTask: async () => updateResult
	} as unknown as MobileDataClient
}

describe('M3-04 任务模块完整流程（服务逻辑与静态约束）', () => {
	beforeEach(() => setMobileConnectionGate('ready'))

	it('任务列表/树/详情读取来自共享客户端并保留 state', async () => {
		const v = vault()
		saveStoredSession(v, session)
		const dep = { dataClient: client(), vault: v }
		expect((await loadTaskList(dep)).page?.items.length).toBe(1)
		expect((await loadTaskTree(dep)).tree?.items[0]?.children.length).toBe(0)
		expect((await loadTaskDetail(dep, summary.id)).detail?.task.revision).toBe(3)
	})

	it('写入带 expectedRevision；REVISION_CONFLICT 标 conflict 且给出重载提示；幂等键合法', async () => {
		const v = vault()
		saveStoredSession(v, session)
		const res = await updateTask({ dataClient: client(), vault: v }, summary.id, { expectedRevision: 3, title: '新' })
		expect(res.ok).toBe(false)
		expect(res.conflict).toBe(true)
		expect(taskWriteFailureMessage(res.failure!)).toContain('数据已被其他端更新')
		expect(taskWriteFailureMessage(res.failure!)).toContain('重新加载')
		const key = makeIdempotencyKey()
		expect(/^[A-Za-z0-9_-]{16,128}$/.test(key)).toBe(true)
	})

	it('任务 UI 覆盖筛选搜索/树/详情/新建/编辑/进度/冲突，且无项目/负责人/我的任务', () => {
		const ui = fs.readFileSync(path.join(mobileDir, 'components', 'tasks', 'TasksTab.uvue'), 'utf8')
		for (const token of ['搜索', '任务树', '展开子任务', 'SolidSurface', 'ProgressStepper', 'FormField', '新建任务', '编辑任务', '更新进度', 'expectedRevision', 'makeIdempotencyKey', '重新加载最新详情', 'readSavedSessionSummary', '任务详情', '技术详情']) {
			expect(ui, token).toContain(token)
		}
		for (const banned of ['项目', '负责人', '我的任务', 'Agent']) expect(ui).not.toContain(banned)
		expect(fs.readFileSync(path.join(mobileDir, 'pages', 'tabs', 'index.uvue'), 'utf8')).toContain('<TasksTab v-if="taskSection === \'tasks\'" />')
		expect(fs.readFileSync(path.join(mobileDir, 'services', 'task-service.ts'), 'utf8')).toContain('REVISION_CONFLICT')
		expect(fs.readFileSync(path.join(mobileDir, 'services', 'task-service.ts'), 'utf8')).toContain('数据已被其他端更新')
	})
})
