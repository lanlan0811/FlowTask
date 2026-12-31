import type { MobileActivityItem } from '../contracts/mobile-contracts'
import type { MobileDataClient, MobileDataContext } from './mobile-data-client'
import type { SecureVault } from './session-vault'
import { loadStoredSession } from './session-vault'
import { describeFailure, type MobileFailure } from './mobile-errors'
import { presentMobileFailure } from './mobile-view-state'
import type { MobileViewState } from './mobile-view-state'
import type { StoredSession } from './models'
import {
	activityListCacheKey,
	offlineCacheFailureAllowed,
	readOfflineCacheEntry,
	writeOfflineCacheEntry
} from './mobile-offline-cache'
import type { MobileActivityPage } from '../contracts/mobile-contracts'

export interface ActivityServiceDeps { dataClient: MobileDataClient; vault: SecureVault; now?: () => number }
export interface ActivityListResult { state: MobileViewState; items: MobileActivityItem[]; nextCursor: string | null; failure: MobileFailure | null; source: 'network' | 'cache'; lastSuccessfulSyncAt: string }

function sessionOf(vault: SecureVault): StoredSession | null {
	return loadStoredSession(vault).session
}
function contextOf(session: StoredSession): MobileDataContext {
	return { connection: session.connection, token: session.token, permissions: session.permissions }
}
function nowMs(deps: ActivityServiceDeps): number {
	return deps.now !== undefined ? deps.now() : Date.now()
}
export async function loadActivityList(deps: ActivityServiceDeps, cursor?: string): Promise<ActivityListResult> {
	const session = sessionOf(deps.vault)
	if (session === null) {
		return { state: 'error', items: [], nextCursor: null, failure: describeFailure('UNAUTHENTICATED'), source: 'network', lastSuccessfulSyncAt: '' }
	}
	const now = nowMs(deps)
	const firstPage = cursor === undefined
	const key = activityListCacheKey()
	const r = await deps.dataClient.getActivity(contextOf(session), { limit: 30, cursor: cursor === undefined ? undefined : cursor })
	if (!r.ok) {
		if (firstPage && offlineCacheFailureAllowed(r.failure.code)) {
			const hit = readOfflineCacheEntry<MobileActivityPage>(deps.vault, session, key, now)
			if (hit !== null) {
				return {
					state: 'stale',
					items: hit.value.items,
					nextCursor: hit.value.nextCursor,
					failure: r.failure,
					source: 'cache',
					lastSuccessfulSyncAt: hit.lastSuccessfulSyncAt
				}
			}
		}
		return {
			state: presentMobileFailure(r.failure).viewState,
			items: [],
			nextCursor: null,
			failure: r.failure,
			source: 'network',
			lastSuccessfulSyncAt: ''
		}
	}
	if (firstPage) writeOfflineCacheEntry(deps.vault, session, key, 'activity', r.value, now)
	return {
		state: r.value.items.length === 0 ? 'empty' : 'success',
		items: r.value.items,
		nextCursor: r.value.nextCursor,
		failure: null,
		source: 'network',
		lastSuccessfulSyncAt: firstPage ? new Date(now).toISOString() : ''
	}
}
export function mergeActivityPages(existing: MobileActivityItem[], incoming: MobileActivityItem[]): MobileActivityItem[] {
	const ids = new Set(existing.map((item) => item.id))
	const merged = existing.slice()
	for (const item of incoming) { if (!ids.has(item.id)) { ids.add(item.id); merged.push(item) } }
	return merged
}
/** 实时事件到达时仅显示“有新动态”提示，不重排/不回滚当前列表（滚动位置不变）。 */
export function countNewActivity(items: MobileActivityItem[], knownIds: string[]): number {
	const known = new Set(knownIds)
	let n = 0
	for (const item of items) if (!known.has(item.id)) n += 1
	return n
}
export function activityCategoryLabel(category: string): string {
	if (category === 'task') return '任务'
	if (category === 'issue') return '问题'
	if (category === 'evidence') return '证据'
	if (category === 'cognitive_session') return '认知会话'
	if (category === 'delivery_gate') return 'Delivery Gate'
	return category
}
