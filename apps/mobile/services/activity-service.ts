import type { MobileActivityItem } from '../contracts/mobile-contracts'
import type { MobileDataClient, MobileDataContext } from './mobile-data-client'
import type { SecureVault } from './session-vault'
import { loadStoredSession } from './session-vault'
import { describeFailure, type MobileFailure } from './mobile-errors'
import { presentMobileFailure } from './mobile-view-state'
import type { MobileViewState } from './mobile-view-state'

export interface ActivityServiceDeps { dataClient: MobileDataClient; vault: SecureVault }
export interface ActivityListResult { state: MobileViewState; items: MobileActivityItem[]; nextCursor: string | null; failure: MobileFailure | null }

function contextOf(vault: SecureVault): MobileDataContext | null {
	const loaded = loadStoredSession(vault)
	if (loaded.session === null) return null
	return { connection: loaded.session.connection, token: loaded.session.token, permissions: loaded.session.permissions }
}
export async function loadActivityList(deps: ActivityServiceDeps, cursor?: string): Promise<ActivityListResult> {
	const ctx = contextOf(deps.vault)
	if (ctx === null) return { state: 'error', items: [], nextCursor: null, failure: describeFailure('UNAUTHENTICATED') }
	const r = await deps.dataClient.getActivity(ctx, { limit: 30, cursor: cursor === undefined ? undefined : cursor })
	if (!r.ok) return { state: presentMobileFailure(r.failure).viewState, items: [], nextCursor: null, failure: r.failure }
	return { state: r.value.items.length === 0 ? 'empty' : 'success', items: r.value.items, nextCursor: r.value.nextCursor, failure: null }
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
