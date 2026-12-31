import { afterEach, describe, expect, it } from 'vitest'
import {
	SESSION_VAULT_KEY,
	clearStoredSession,
	loadStoredSession,
	saveStoredSession,
	utf8ByteLength
} from '../../apps/mobile/services/session-vault'
import {
	MOBILE_CACHE_MAX_BYTES,
	clearMobileCache,
	loadMobileCache,
	saveMobileCache
} from '../../apps/mobile/services/mobile-cache-store'
import {
	APP_PREFERENCES_VAULT_KEY,
	APP_SECURITY_VAULT_KEY,
	LEGACY_MOBILE_CACHE_VAULT_KEY,
	MOBILE_CACHE_VAULT_KEY,
	NOTIFICATIONS_STATE_VAULT_KEY
} from '../../apps/mobile/services/mobile-vault-keys'
import {
	DEFAULT_APP_PREFERENCES,
	DEFAULT_APP_SECURITY_SETTINGS,
	DEFAULT_NOTIFICATION_STATE,
	loadAppPreferences,
	loadAppSecuritySettings,
	loadNotificationState,
	saveAppPreferences,
	saveAppSecuritySettings,
	saveNotificationState
} from '../../apps/mobile/services/mobile-settings-store'
import {
	getMobileConnectionGate,
	isMobileWriteAllowed,
	setMobileConnectionGate
} from '../../apps/mobile/services/mobile-connection-gate'
import { createTask, reportTaskProgress, updateTask } from '../../apps/mobile/services/task-service'
import { createEvidence, createIssue } from '../../apps/mobile/services/issue-service'
import type { MobileDataClient } from '../../apps/mobile/services/mobile-data-client'
import {
	createMemoryVault,
	createStoredSession
} from './mobile-test-helpers'

const SESSION = createStoredSession()
const OTHER_RECORDS = {
	[APP_SECURITY_VAULT_KEY]: JSON.stringify({ schemaVersion: 1, enabled: true, timeoutSeconds: 60 }),
	[APP_PREFERENCES_VAULT_KEY]: JSON.stringify({
		schemaVersion: 1,
		notificationsEnabled: true,
		autoCheckUpdates: false,
		updateSource: 'github',
		lastUpdateCheckAt: ''
	})
}

afterEach(() => {
	setMobileConnectionGate('unauthenticated')
})

describe('M12-01 保险库容量、原子写与记录级语义', () => {
	it('按 UTF-8 字节计算 1 MiB 上限，不按 JS 字符长度计算', () => {
		expect(utf8ByteLength('a')).toBe(1)
		expect(utf8ByteLength('中')).toBe(3)
		expect(utf8ByteLength('é')).toBe(2)
		expect(utf8ByteLength('😀')).toBe(4)
		expect(MOBILE_CACHE_MAX_BYTES).toBe(1024 * 1024)
		const vault = createMemoryVault()
		expect(saveMobileCache(vault.vault, 'a'.repeat(MOBILE_CACHE_MAX_BYTES))).toBe(true)
		expect(saveMobileCache(vault.vault, 'a'.repeat(MOBILE_CACHE_MAX_BYTES + 1))).toBe(false)
		expect(saveMobileCache(vault.vault, '中'.repeat(349526))).toBe(false)
	})

	it('损坏缓存只删除缓存，不清会话、应用锁、偏好和通知状态', () => {
		const memory = createMemoryVault({
			[SESSION_VAULT_KEY]: JSON.stringify(SESSION),
			...OTHER_RECORDS,
			[NOTIFICATIONS_STATE_VAULT_KEY]: JSON.stringify({ schemaVersion: 1, lastAttentionCount: 2, lastSuccessAt: '', lastNotifiedAt: '' }),
			[MOBILE_CACHE_VAULT_KEY]: '{broken'
		})
		const loaded = loadMobileCache(memory.vault)
		expect(loaded.status).toBe('corrupted')
		expect(loaded.cleared).toBe(true)
		expect(memory.entries.has(MOBILE_CACHE_VAULT_KEY)).toBe(false)
		for (const key of [SESSION_VAULT_KEY, APP_SECURITY_VAULT_KEY, APP_PREFERENCES_VAULT_KEY, NOTIFICATIONS_STATE_VAULT_KEY]) {
			expect(memory.entries.has(key), key).toBe(true)
		}
		expect(memory.controls.clearCount).toBe(0)
	})

	it('清缓存只删缓存记录，保留配对、设置与通知状态', () => {
		const memory = createMemoryVault({
			[SESSION_VAULT_KEY]: JSON.stringify(SESSION),
			...OTHER_RECORDS,
			[LEGACY_MOBILE_CACHE_VAULT_KEY]: '{}',
			[NOTIFICATIONS_STATE_VAULT_KEY]: '{}',
			[MOBILE_CACHE_VAULT_KEY]: '{}'
		})
		expect(clearMobileCache(memory.vault)).toBe(true)
		expect(memory.entries.has(MOBILE_CACHE_VAULT_KEY)).toBe(false)
		expect(memory.entries.has(LEGACY_MOBILE_CACHE_VAULT_KEY)).toBe(false)
		expect(memory.entries.has(SESSION_VAULT_KEY)).toBe(true)
		expect(memory.entries.has(APP_SECURITY_VAULT_KEY)).toBe(true)
		expect(memory.entries.has(APP_PREFERENCES_VAULT_KEY)).toBe(true)
		expect(memory.entries.has(NOTIFICATIONS_STATE_VAULT_KEY)).toBe(true)
		expect(memory.controls.clearCount).toBe(0)
	})

	it('解除配对清除会话、缓存与通知状态，保留应用锁和用户偏好', () => {
		const memory = createMemoryVault({
			[SESSION_VAULT_KEY]: JSON.stringify(SESSION),
			...OTHER_RECORDS,
			[NOTIFICATIONS_STATE_VAULT_KEY]: '{}',
			[LEGACY_MOBILE_CACHE_VAULT_KEY]: '{}',
			[MOBILE_CACHE_VAULT_KEY]: '{}'
		})
		expect(clearStoredSession(memory.vault)).toBe(true)
		expect(memory.entries.has(SESSION_VAULT_KEY)).toBe(false)
		expect(memory.entries.has(MOBILE_CACHE_VAULT_KEY)).toBe(false)
		expect(memory.entries.has(LEGACY_MOBILE_CACHE_VAULT_KEY)).toBe(false)
		expect(memory.entries.has(NOTIFICATIONS_STATE_VAULT_KEY)).toBe(false)
		expect(memory.entries.has(APP_SECURITY_VAULT_KEY)).toBe(true)
		expect(memory.entries.has(APP_PREFERENCES_VAULT_KEY)).toBe(true)
		expect(memory.controls.clearCount).toBe(0)
	})

	it('普通 I/O 失败不清凭证、不删偏好，保存失败也不清既有会话', () => {
		const memory = createMemoryVault({
			[SESSION_VAULT_KEY]: JSON.stringify(SESSION),
			...OTHER_RECORDS
		})
		memory.controls.failGet = true
		const session = loadStoredSession(memory.vault)
		expect(session.session).toBeNull()
		expect(session.corrupted).toBe(false)
		expect(session.unavailable).toBe(true)
		expect(memory.entries.has(SESSION_VAULT_KEY)).toBe(true)
		expect(memory.controls.clearCount).toBe(0)
		expect(loadAppPreferences(memory.vault).status).toBe('unavailable')
		expect(loadNotificationState(memory.vault).status).toBe('unavailable')
		expect(loadAppSecuritySettings(memory.vault).status).toBe('unavailable')
		expect(memory.entries.has(APP_SECURITY_VAULT_KEY)).toBe(true)
		expect(memory.entries.has(APP_PREFERENCES_VAULT_KEY)).toBe(true)

		memory.controls.failGet = false
		memory.controls.failPut = true
		expect(saveStoredSession(memory.vault, SESSION)).toBe(false)
		expect(memory.entries.has(SESSION_VAULT_KEY)).toBe(true)
		expect(memory.controls.clearCount).toBe(0)
	})

	it('会话损坏时整库 fail closed，安全记录损坏也不保留会话', () => {
		const sessionCorrupt = createMemoryVault({
			[SESSION_VAULT_KEY]: '{broken',
			[APP_PREFERENCES_VAULT_KEY]: '{}'
		})
		const loaded = loadStoredSession(sessionCorrupt.vault)
		expect(loaded.corrupted).toBe(true)
		expect(sessionCorrupt.entries.size).toBe(0)
		expect(sessionCorrupt.controls.clearCount).toBeGreaterThan(0)

		const securityCorrupt = createMemoryVault({
			[SESSION_VAULT_KEY]: JSON.stringify(SESSION),
			[APP_SECURITY_VAULT_KEY]: '{broken',
			[APP_PREFERENCES_VAULT_KEY]: '{}'
		})
		const security = loadAppSecuritySettings(securityCorrupt.vault)
		expect(security.status).toBe('reset')
		expect(security.requiresRepair).toBe(true)
		expect(security.value).toEqual(DEFAULT_APP_SECURITY_SETTINGS)
		expect(securityCorrupt.entries.size).toBe(0)
	})

	it('偏好与通知状态损坏只重置各自记录，保留会话与安全设置', () => {
		const pref = createMemoryVault({
			[SESSION_VAULT_KEY]: JSON.stringify(SESSION),
			[APP_SECURITY_VAULT_KEY]: OTHER_RECORDS[APP_SECURITY_VAULT_KEY],
			[APP_PREFERENCES_VAULT_KEY]: '{broken'
		})
		const preferences = loadAppPreferences(pref.vault)
		expect(preferences.status).toBe('reset')
		expect(preferences.value).toEqual(DEFAULT_APP_PREFERENCES)
		expect(pref.entries.has(APP_PREFERENCES_VAULT_KEY)).toBe(false)
		expect(pref.entries.has(SESSION_VAULT_KEY)).toBe(true)
		expect(pref.entries.has(APP_SECURITY_VAULT_KEY)).toBe(true)

		const notification = createMemoryVault({
			[SESSION_VAULT_KEY]: JSON.stringify(SESSION),
			[APP_SECURITY_VAULT_KEY]: OTHER_RECORDS[APP_SECURITY_VAULT_KEY],
			[NOTIFICATIONS_STATE_VAULT_KEY]: '{broken'
		})
		const state = loadNotificationState(notification.vault)
		expect(state.status).toBe('reset')
		expect(state.value).toEqual(DEFAULT_NOTIFICATION_STATE)
		expect(notification.entries.has(NOTIFICATIONS_STATE_VAULT_KEY)).toBe(false)
		expect(notification.entries.has(SESSION_VAULT_KEY)).toBe(true)
		expect(notification.entries.has(APP_SECURITY_VAULT_KEY)).toBe(true)
	})

	it('设置默认值可保存并回读，非法设置被拒绝', () => {
		const memory = createMemoryVault()
		expect(loadAppSecuritySettings(memory.vault).value).toEqual(DEFAULT_APP_SECURITY_SETTINGS)
		expect(loadAppPreferences(memory.vault).value).toEqual(DEFAULT_APP_PREFERENCES)
		expect(loadNotificationState(memory.vault).value).toEqual(DEFAULT_NOTIFICATION_STATE)
		expect(saveAppSecuritySettings(memory.vault, { schemaVersion: 1, enabled: true, timeoutSeconds: 300 })).toBe(true)
		expect(saveAppPreferences(memory.vault, {
			schemaVersion: 1,
			notificationsEnabled: true,
			autoCheckUpdates: false,
			updateSource: 'gitcode',
			lastUpdateCheckAt: ''
		})).toBe(true)
		expect(saveNotificationState(memory.vault, {
			schemaVersion: 1,
			lastAttentionCount: 3,
			lastSuccessAt: '2026-12-31T12:00:00.000Z',
			lastNotifiedAt: '2026-12-31T12:00:01.000Z'
		})).toBe(true)
		expect(loadAppSecuritySettings(memory.vault).value.timeoutSeconds).toBe(300)
		expect(loadAppPreferences(memory.vault).value.updateSource).toBe('gitcode')
		expect(loadNotificationState(memory.vault).value.lastAttentionCount).toBe(3)
		expect(saveAppSecuritySettings(memory.vault, {
			schemaVersion: 1,
			enabled: true,
			timeoutSeconds: 30 as 0
		})).toBe(false)
	})
})

describe('M12-01 统一连接闸门接入实际写入', () => {
	function writeStub() {
		const calls: string[] = []
		const ok = async (name: string) => {
			calls.push(name)
			return { ok: true as const, value: {} as never }
		}
		const client = {
			createTask: () => ok('createTask'),
			updateTask: () => ok('updateTask'),
			reportTaskProgress: () => ok('reportTaskProgress'),
			createIssue: () => ok('createIssue'),
			createEvidence: () => ok('createEvidence')
		} as unknown as MobileDataClient
		return { client, calls }
	}

	async function attemptAllWrites(client: MobileDataClient) {
		const deps = { dataClient: client, vault: createMemoryVault({ [SESSION_VAULT_KEY]: JSON.stringify(SESSION) }).vault }
		return await Promise.all([
			createTask(deps, {} as never, 'a'.repeat(24)),
			updateTask(deps, 'task', {} as never),
			reportTaskProgress(deps, 'task', {} as never, 'b'.repeat(24)),
			createIssue(deps, {} as never, 'c'.repeat(24)),
			createEvidence(deps, 'task', {} as never, 'd'.repeat(24))
		])
	}

	it('offline、unauthenticated、refreshing 全部拒绝且不调用网络客户端', async () => {
		const gates: Array<'offline' | 'unauthenticated' | 'refreshing'> = ['offline', 'unauthenticated', 'refreshing']
		for (const gate of gates) {
			setMobileConnectionGate(gate)
			expect(isMobileWriteAllowed()).toBe(false)
			const stub = writeStub()
			const results = await attemptAllWrites(stub.client)
			expect(stub.calls).toEqual([])
			expect(results).toHaveLength(5)
			for (const result of results) {
				expect(result.ok).toBe(false)
				expect(result.failure?.code).toBe(gate === 'offline' ? 'NETWORK_ERROR' : gate === 'refreshing' ? 'CONNECTION_REFRESHING' : 'UNAUTHENTICATED')
			}
		}
	})

	it('只有 ready 才放行全部 5 个写入', async () => {
		setMobileConnectionGate('ready')
		expect(getMobileConnectionGate()).toBe('ready')
		expect(isMobileWriteAllowed()).toBe(true)
		const stub = writeStub()
		const results = await attemptAllWrites(stub.client)
		expect(stub.calls).toEqual(['createTask', 'updateTask', 'reportTaskProgress', 'createIssue', 'createEvidence'])
		expect(results.every((result) => result.ok)).toBe(true)
	})
})
