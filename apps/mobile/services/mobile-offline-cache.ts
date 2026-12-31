import {
	validateMobileActivityPage,
	validateMobileAttentionPage,
	validateMobileDashboardResponse,
	validateMobileIssueDetail,
	validateMobileIssuePage,
	validateMobileTaskDetail,
	validateMobileTaskPage,
	validateMobileTaskTreeResponse
} from '../contracts/mobile-contracts'
import type { StoredSession } from './models'
import type { MobileCapability } from './capabilities'
import {
	clearMobileCache,
	loadMobileCache,
	MOBILE_CACHE_MAX_BYTES,
	saveMobileCache
} from './mobile-cache-store'
import {
	deleteVaultRecord,
	readVaultRecord,
	utf8ByteLength
} from './session-vault'
import type { SecureVault } from './session-vault'
import { LEGACY_MOBILE_CACHE_VAULT_KEY } from './mobile-vault-keys'
import { isIsoDate, isPlainObject } from './validation'

export type OfflineCacheScope = 'home' | 'tasks' | 'issues' | 'activity'
export type OfflineCacheStatus = 'ok' | 'empty' | 'corrupted' | 'unavailable' | 'session_mismatch'

export interface OfflineCacheEntry {
	key: string
	scope: OfflineCacheScope
	data: unknown
	syncedAt: number
	lastSuccessfulSyncAt: string
}

export interface OfflineCacheSnapshot {
	schemaVersion: 2
	savedAt: string
	lastSuccessfulSyncAt: string
	sessionFingerprint: string
	entries: OfflineCacheEntry[]
}

export interface OfflineCacheRead<T> {
	value: T
	lastSuccessfulSyncAt: string
	syncedAt: number
	stale: boolean
	source: 'cache'
}

export interface OfflineCacheStats {
	bytes: number
	entries: number
	lastSyncAt: string
	scopes: OfflineCacheScope[]
}

export interface OfflineCacheLoadResult {
	status: OfflineCacheStatus
	entries: OfflineCacheEntry[]
	cleared: boolean
}

export interface TaskListCacheFilters {
	status?: string
	priority?: string
	search?: string
	tag?: string
	rootOnly?: boolean
}

export interface IssueListCacheFilters {
	status?: string
	severity?: string
	taskId?: string
}

const FALLBACK_FAILURE_CODES = [
	'NETWORK_ERROR',
	'HOST_UNAVAILABLE',
	'CORE_OPERATION_FAILED',
	'RATE_LIMITED'
] as const

const SCOPE_PERMISSION: Record<OfflineCacheScope, string> = {
	home: 'dashboard:read',
	tasks: 'tasks:read',
	issues: 'issues:read',
	activity: 'activity:read'
}

function isScope(value: unknown): value is OfflineCacheScope {
	return value === 'home' || value === 'tasks' || value === 'issues' || value === 'activity'
}

export function offlineCacheFailureAllowed(code: string): boolean {
	return FALLBACK_FAILURE_CODES.indexOf(code as (typeof FALLBACK_FAILURE_CODES)[number]) >= 0
}

export function offlineCacheSessionFingerprint(session: StoredSession): string {
	return session.connection.serverId + '|' + session.device.id + '|' + session.connection.caFingerprint
}

export function isSessionValidForOfflineCache(session: StoredSession, nowMs: number): boolean {
	const expiresAt = Date.parse(session.device.expiresAt)
	return Number.isFinite(expiresAt) && expiresAt > nowMs
}

export function canEnterOfflineReadOnly(
	session: StoredSession,
	failureCode: string,
	hasCache: boolean,
	nowMs: number
): boolean {
	return hasCache &&
		offlineCacheFailureAllowed(failureCode) &&
		isSessionValidForOfflineCache(session, nowMs)
}

export function homeCacheKey(): string {
	return 'home'
}

export function taskListCacheKey(filters: TaskListCacheFilters = {}): string {
	return 'tasks:list:' + JSON.stringify({
		status: filters.status ?? null,
		priority: filters.priority ?? null,
		search: filters.search ?? null,
		tag: filters.tag ?? null,
		rootOnly: filters.rootOnly === true
	})
}

export function taskTreeCacheKey(maxDepth: number): string {
	return 'tasks:tree:' + maxDepth.toString()
}

export function taskDetailCacheKey(taskId: string): string {
	return 'tasks:detail:' + taskId
}

export function issueListCacheKey(filters: IssueListCacheFilters = {}): string {
	return 'issues:list:' + JSON.stringify({
		status: filters.status ?? null,
		severity: filters.severity ?? null,
		taskId: filters.taskId ?? null
	})
}

export function issueDetailCacheKey(issueId: string): string {
	return 'issues:detail:' + issueId
}

export function activityListCacheKey(): string {
	return 'activity:list:first'
}

function scopeForKey(key: string): OfflineCacheScope | null {
	if (key === 'home') return 'home'
	if (key.startsWith('tasks:')) return 'tasks'
	if (key.startsWith('issues:')) return 'issues'
	if (key.startsWith('activity:')) return 'activity'
	return null
}

function validHomeData(value: unknown): boolean {
	if (!isPlainObject(value)) return false
	const dashboard = validateMobileDashboardResponse({
		generatedAt: value['generatedAt'],
		taskCounts: value['taskCounts'],
		issueCounts: value['issueCounts'],
		attentionCount: value['attentionCount'],
		recentActivity: []
	})
	if (!dashboard.ok) return false
	const attention = validateMobileAttentionPage({
		items: value['attention'],
		nextCursor: null
	})
	const activity = validateMobileActivityPage({
		items: value['recentActivity'],
		nextCursor: null
	})
	return attention.ok && activity.ok && isIsoDate(value['lastSuccessfulSyncAt'])
}

export function validOfflineCachePayload(scope: OfflineCacheScope, key: string, value: unknown): boolean {
	if (scope === 'home') return validHomeData(value)
	if (scope === 'tasks') {
		if (key.startsWith('tasks:tree:')) return validateMobileTaskTreeResponse(value).ok
		if (key.startsWith('tasks:detail:')) return validateMobileTaskDetail(value).ok
		return validateMobileTaskPage(value).ok
	}
	if (scope === 'issues') {
		if (key.startsWith('issues:detail:')) return validateMobileIssueDetail(value).ok
		return validateMobileIssuePage(value).ok
	}
	return validateMobileActivityPage(value).ok
}

function parseV2Snapshot(raw: string): OfflineCacheSnapshot | null {
	let parsed: unknown
	try {
		parsed = JSON.parse(raw)
	} catch (_error) {
		return null
	}
	if (!isPlainObject(parsed) || parsed['schemaVersion'] !== 2 ||
		typeof parsed['sessionFingerprint'] !== 'string' ||
		!isIsoDate(parsed['lastSuccessfulSyncAt']) ||
		!Array.isArray(parsed['entries'])) return null
	const entries: OfflineCacheEntry[] = []
	for (const rawEntry of parsed['entries']) {
		if (!isPlainObject(rawEntry)) return null
		const key = rawEntry['key']
		const scope = rawEntry['scope']
		const syncedAt = rawEntry['syncedAt']
		const lastSuccessfulSyncAt = rawEntry['lastSuccessfulSyncAt']
		if (typeof key !== 'string' || !isScope(scope) || scopeForKey(key) !== scope ||
			typeof syncedAt !== 'number' || !Number.isFinite(syncedAt) || syncedAt < 0 ||
			!isIsoDate(lastSuccessfulSyncAt)) return null
		entries.push({
			key,
			scope,
			data: rawEntry['data'],
			syncedAt,
			lastSuccessfulSyncAt
		})
	}
	return {
		schemaVersion: 2,
		savedAt: typeof parsed['savedAt'] === 'string' ? parsed['savedAt'] : new Date(0).toISOString(),
		lastSuccessfulSyncAt: parsed['lastSuccessfulSyncAt'],
		sessionFingerprint: parsed['sessionFingerprint'],
		entries
	}
}

function snapshotOf(
	entries: OfflineCacheEntry[],
	session: StoredSession,
	nowMs: number
): OfflineCacheSnapshot {
	let latest = ''
	for (const entry of entries) {
		if (entry.lastSuccessfulSyncAt > latest) latest = entry.lastSuccessfulSyncAt
	}
	return {
		schemaVersion: 2,
		savedAt: new Date(nowMs).toISOString(),
		lastSuccessfulSyncAt: latest,
		sessionFingerprint: offlineCacheSessionFingerprint(session),
		entries
	}
}

function saveSnapshot(vault: SecureVault, snapshot: OfflineCacheSnapshot): boolean {
	return saveMobileCache(vault, JSON.stringify(snapshot))
}

function migrateLegacyHomeCache(
	vault: SecureVault,
	session: StoredSession,
	nowMs: number
): OfflineCacheLoadResult {
	const legacy = readVaultRecord(vault, LEGACY_MOBILE_CACHE_VAULT_KEY)
	if (legacy.status === 'missing') return { status: 'empty', entries: [], cleared: false }
	if (legacy.status === 'io_error') return { status: 'unavailable', entries: [], cleared: false }
	const dropLegacy = (): OfflineCacheLoadResult => {
		const cleared = deleteVaultRecord(vault, LEGACY_MOBILE_CACHE_VAULT_KEY)
		return { status: 'corrupted', entries: [], cleared }
	}
	if (legacy.status === 'corrupted' || legacy.status === 'key_unavailable') return dropLegacy()
	let parsed: unknown
	try {
		parsed = JSON.parse(legacy.value)
	} catch (_error) {
		return dropLegacy()
	}
	if (!isPlainObject(parsed) || parsed['schemaVersion'] !== 1 || !Array.isArray(parsed['entries'])) {
		return dropLegacy()
	}
	const entries: OfflineCacheEntry[] = []
	for (const rawEntry of parsed['entries']) {
		if (!isPlainObject(rawEntry) || rawEntry['key'] !== 'home') continue
		const syncedAt = rawEntry['syncedAt']
		const lastSync = rawEntry['lastSuccessfulSyncAt']
		if (typeof syncedAt !== 'number' || !Number.isFinite(syncedAt) || syncedAt < 0 ||
			!isIsoDate(lastSync) || !validHomeData(rawEntry['data'])) continue
		entries.push({
			key: 'home',
			scope: 'home',
			data: rawEntry['data'],
			syncedAt,
			lastSuccessfulSyncAt: lastSync
		})
		break
	}
	if (entries.length === 0) return dropLegacy()
	const saved = saveSnapshot(vault, snapshotOf(entries, session, nowMs))
	deleteVaultRecord(vault, LEGACY_MOBILE_CACHE_VAULT_KEY)
	if (!saved) return { status: 'corrupted', entries: [], cleared: true }
	return { status: 'ok', entries, cleared: false }
}

export function loadOfflineCacheEntries(
	vault: SecureVault,
	session: StoredSession,
	nowMs: number
): OfflineCacheLoadResult {
	const loaded = loadMobileCache(vault)
	if (loaded.status === 'unavailable') return { status: 'unavailable', entries: [], cleared: false }
	if (loaded.status === 'empty') return migrateLegacyHomeCache(vault, session, nowMs)
	if (loaded.status === 'corrupted') return { status: 'corrupted', entries: [], cleared: loaded.cleared }
	const snapshot = parseV2Snapshot(loaded.raw)
	if (snapshot === null) {
		const cleared = clearMobileCache(vault)
		return { status: 'corrupted', entries: [], cleared }
	}
	if (snapshot.sessionFingerprint !== offlineCacheSessionFingerprint(session)) {
		const cleared = clearMobileCache(vault)
		return { status: 'session_mismatch', entries: [], cleared }
	}
	return { status: 'ok', entries: snapshot.entries, cleared: false }
}

function saveEntries(
	vault: SecureVault,
	session: StoredSession,
	entries: OfflineCacheEntry[],
	nowMs: number
): boolean {
	return saveSnapshot(vault, snapshotOf(entries, session, nowMs))
}

export function writeOfflineCacheEntry(
	vault: SecureVault,
	session: StoredSession,
	key: string,
	scope: OfflineCacheScope,
	data: unknown,
	nowMs: number
): boolean {
	if (scopeForKey(key) !== scope || !validOfflineCachePayload(scope, key, data)) return false
	const loaded = loadOfflineCacheEntries(vault, session, nowMs)
	if (loaded.status === 'unavailable') return false
	const existing = loaded.status === 'ok' ? loaded.entries.slice() : []
	const entry: OfflineCacheEntry = {
		key,
		scope,
		data,
		syncedAt: nowMs,
		lastSuccessfulSyncAt: new Date(nowMs).toISOString()
	}
	const singleBytes = utf8ByteLength(JSON.stringify(snapshotOf([entry], session, nowMs)))
	if (singleBytes > MOBILE_CACHE_MAX_BYTES) return false
	const merged = existing.filter((item) => item.key !== key)
	merged.push(entry)
	merged.sort((left, right) => left.syncedAt - right.syncedAt)
	const snapshot = snapshotOf(merged, session, nowMs)
	while (utf8ByteLength(JSON.stringify(snapshot)) > MOBILE_CACHE_MAX_BYTES && snapshot.entries.length > 0) {
		const index = snapshot.entries.findIndex((item) => item.key !== key)
		if (index < 0) return false
		snapshot.entries.splice(index, 1)
	}
	return saveSnapshot(vault, snapshot)
}

export function readOfflineCacheEntry<T>(
	vault: SecureVault,
	session: StoredSession,
	key: string,
	nowMs: number
): OfflineCacheRead<T> | null {
	if (!isSessionValidForOfflineCache(session, nowMs)) return null
	const loaded = loadOfflineCacheEntries(vault, session, nowMs)
	if (loaded.status !== 'ok') return null
	const index = loaded.entries.findIndex((entry) => entry.key === key)
	if (index < 0) return null
	const entry = loaded.entries[index]
	if (!validOfflineCachePayload(entry.scope, entry.key, entry.data)) {
		const remaining = loaded.entries.slice()
		remaining.splice(index, 1)
		saveEntries(vault, session, remaining, nowMs)
		return null
	}
	return {
		value: entry.data as T,
		lastSuccessfulSyncAt: entry.lastSuccessfulSyncAt,
		syncedAt: entry.syncedAt,
		stale: true,
		source: 'cache'
	}
}

export function pruneOfflineCacheForPermissions(
	vault: SecureVault,
	session: StoredSession,
	nowMs: number
): boolean {
	const loaded = loadOfflineCacheEntries(vault, session, nowMs)
	if (loaded.status !== 'ok' && loaded.status !== 'empty') return false
	const kept: OfflineCacheEntry[] = []
	for (const entry of loaded.entries) {
		const permission = SCOPE_PERMISSION[entry.scope]
		if (session.permissions.indexOf(permission as MobileCapability) < 0) continue
		if (!validOfflineCachePayload(entry.scope, entry.key, entry.data)) continue
		kept.push(entry)
	}
	if (kept.length === loaded.entries.length) return true
	return saveEntries(vault, session, kept, nowMs)
}

export function hasReadableOfflineCache(
	vault: SecureVault,
	session: StoredSession,
	nowMs: number
): boolean {
	if (!isSessionValidForOfflineCache(session, nowMs)) return false
	const loaded = loadOfflineCacheEntries(vault, session, nowMs)
	if (loaded.status !== 'ok') return false
	for (const entry of loaded.entries) {
		if (validOfflineCachePayload(entry.scope, entry.key, entry.data)) return true
	}
	return false
}

export function readOfflineCacheStats(
	vault: SecureVault,
	session: StoredSession,
	nowMs: number
): OfflineCacheStats {
	const loaded = loadOfflineCacheEntries(vault, session, nowMs)
	if (loaded.status !== 'ok') {
		return { bytes: 0, entries: 0, lastSyncAt: '', scopes: [] }
	}
	const snapshot = snapshotOf(loaded.entries, session, nowMs)
	const scopes: OfflineCacheScope[] = []
	for (const entry of loaded.entries) {
		if (scopes.indexOf(entry.scope) < 0) scopes.push(entry.scope)
	}
	return {
		bytes: utf8ByteLength(JSON.stringify(snapshot)),
		entries: loaded.entries.length,
		lastSyncAt: snapshot.lastSuccessfulSyncAt,
		scopes
	}
}
