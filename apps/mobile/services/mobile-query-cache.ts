export interface MobileQueryEntry {
	key: string
	data: unknown
	syncedAt: number
	lastSuccessfulSyncAt: string
}

export interface MobileQueryCacheSnapshot {
	schemaVersion: 1
	savedAt: string
	lastSuccessfulSyncAt: string
	entries: MobileQueryEntry[]
}

export interface MobileQueryRead<T> {
	value: T
	lastSuccessfulSyncAt: string
	stale: boolean
}

export const MOBILE_QUERY_CACHE_VERSION = 1

/**
 * 只读查询缓存：只允许缓存已成功 GET 的只读结果，不保存任何写请求/离线写队列。
 * 事件到达时只做失效（返回被失效的查询族），由页面重新通过 REST 取权威数据。
 */
export class MobileQueryCache {
	private entries: Map<string, MobileQueryEntry> = new Map()

	set(key: string, data: unknown, nowMs: number): void {
		const iso = new Date(nowMs).toISOString()
		this.entries.set(key, { key, data, syncedAt: nowMs, lastSuccessfulSyncAt: iso })
	}

	read<T>(key: string, nowMs: number, maxAgeMs: number): MobileQueryRead<T> | null {
		const entry = this.entries.get(key)
		if (entry === undefined) return null
		return {
			value: entry.data as T,
			lastSuccessfulSyncAt: entry.lastSuccessfulSyncAt,
			stale: nowMs - entry.syncedAt > maxAgeMs
		}
	}

	invalidate(prefix: string): string[] {
		const removed: string[] = []
		this.entries.forEach((_value, key) => {
			if (key === prefix || key.startsWith(prefix + ':')) removed.push(key)
		})
		for (const key of removed) this.entries.delete(key)
		return removed
	}

	/** 把 WSS 最小失效通知映射成需重新获取的查询族。未知事件保守全部失效。 */
	invalidateByEvent(eventType: string): string[] {
		const map: Record<string, string[]> = {
			'task.changed': ['tasks'],
			'issue.changed': ['issues'],
			'evidence.changed': ['evidence'],
			'git.changed': ['git'],
			'cognitive.changed': ['cognitive'],
			'delivery_gate.changed': ['delivery-gates'],
			'dashboard.changed': ['dashboard'],
			'activity.changed': ['activity']
		}
		const scopes = map[eventType]
		if (scopes === undefined) {
			this.clear()
			return ['*']
		}
		const removed: string[] = []
		for (const scope of scopes) removed.push(...this.invalidate(scope))
		return removed
	}

	clear(): void {
		this.entries.clear()
	}

	size(): number {
		return this.entries.size
	}

	snapshot(nowMs: number): MobileQueryCacheSnapshot {
		const entries: MobileQueryEntry[] = []
		let latest = ''
		this.entries.forEach((entry) => {
			entries.push({ ...entry })
			if (entry.lastSuccessfulSyncAt > latest) latest = entry.lastSuccessfulSyncAt
		})
		return {
			schemaVersion: 1,
			savedAt: new Date(nowMs).toISOString(),
			lastSuccessfulSyncAt: latest,
			entries
		}
	}

	restore(snapshot: unknown): boolean {
		if (snapshot === null || typeof snapshot !== 'object') return false
		const candidate = snapshot as Record<string, unknown>
		if (candidate['schemaVersion'] !== MOBILE_QUERY_CACHE_VERSION) return false
		const entries = candidate['entries']
		if (!Array.isArray(entries)) return false
		const next: MobileQueryEntry[] = []
		for (const raw of entries) {
			if (raw === null || typeof raw !== 'object') return false
			const item = raw as Record<string, unknown>
			if (typeof item['key'] !== 'string' || typeof item['syncedAt'] !== 'number' ||
				typeof item['lastSuccessfulSyncAt'] !== 'string') return false
			next.push({
				key: item['key'] as string,
				data: item['data'],
				syncedAt: item['syncedAt'] as number,
				lastSuccessfulSyncAt: item['lastSuccessfulSyncAt'] as string
			})
		}
		this.entries = new Map(next.map((entry) => [entry.key, entry]))
		return true
	}
}
