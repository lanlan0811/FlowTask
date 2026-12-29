import type {
	MobileActivityItem,
	MobileAttentionItem,
	MobileDashboardResponse
} from '../contracts/mobile-contracts'
import { describeFailure } from './mobile-errors'
import type { MobileFailure } from './mobile-errors'
import type { MobileDataClient, MobileDataContext } from './mobile-data-client'
import { loadMobileCache, saveMobileCache } from './mobile-cache-store'
import { MobileQueryCache } from './mobile-query-cache'
import { loadStoredSession } from './session-vault'
import type { SecureVault } from './session-vault'
import { isMobileCacheStale, MOBILE_CACHE_MAX_AGE_MS, presentMobileFailure } from './mobile-view-state'
import type { MobileViewState } from './mobile-view-state'

export interface HomeDashboardData {
	generatedAt: string
	taskCounts: MobileDashboardResponse['taskCounts']
	issueCounts: MobileDashboardResponse['issueCounts']
	attentionCount: number
	attention: MobileAttentionItem[]
	recentActivity: MobileActivityItem[]
	lastSuccessfulSyncAt: string
}

export interface HomeDashboardResult {
	state: MobileViewState
	data: HomeDashboardData | null
	failure: MobileFailure | null
	failedSections: string[]
	lastSuccessfulSyncAt: string
	stale: boolean
}

export interface HomeDashboardDeps {
	dataClient: MobileDataClient
	vault: SecureVault
	now?: () => number
}

function result(state: MobileViewState, data: HomeDashboardData | null, failure: MobileFailure | null,
	failedSections: string[], lastSuccessfulSyncAt: string, stale: boolean): HomeDashboardResult {
	return { state, data, failure, failedSections, lastSuccessfulSyncAt, stale }
}

function readCachedHome(vault: SecureVault, nowMs: number): HomeDashboardData | null {
	const loaded = loadMobileCache(vault)
	if (loaded.status !== 'ok') return null
	try {
		const cache = new MobileQueryCache()
		if (!cache.restore(JSON.parse(loaded.raw) as unknown)) return null
		const hit = cache.read<HomeDashboardData>('home', nowMs, MOBILE_CACHE_MAX_AGE_MS)
		return hit === null ? null : hit.value
	} catch (_error) {
		return null
	}
}

/** 首页首屏缓存：只读；返回 null 表示无缓存。用于离线/过期展示。 */
export function readHomeDashboardCache(vault: SecureVault, nowMs: number): HomeDashboardData | null {
	return readCachedHome(vault, nowMs)
}

/**
 * 首页 Dashboard 的受限查询：仅经 /mobile/v1 dashboard + attention + activity。
 * 三块可独立失败（partial_failure）并保留成功块；不在手机端下载全量任务自算统计。
 */
export async function loadHomeDashboard(deps: HomeDashboardDeps): Promise<HomeDashboardResult> {
	const nowMs = deps.now !== undefined ? deps.now() : Date.now()
	const loaded = loadStoredSession(deps.vault)
	if (loaded.session === null) {
		const failure = describeFailure(loaded.corrupted ? 'VAULT_CORRUPTED' : 'UNAUTHENTICATED')
		return result(presentMobileFailure(failure).viewState, null, failure, [], '', false)
	}
	const session = loaded.session
	const ctx: MobileDataContext = {
		connection: session.connection,
		token: session.token,
		permissions: session.permissions
	}
	const [dashboardResult, attentionResult, activityResult] = await Promise.all([
		deps.dataClient.getDashboard(ctx),
		deps.dataClient.getAttention(ctx, { limit: 20 }),
		deps.dataClient.getActivity(ctx, { limit: 20 })
	])
	if (!dashboardResult.ok) {
		const cached = readCachedHome(deps.vault, nowMs)
		if (cached !== null) {
			return result('stale', cached, dashboardResult.failure, [], cached.lastSuccessfulSyncAt, true)
		}
		return result(presentMobileFailure(dashboardResult.failure).viewState, null, dashboardResult.failure, [], '', false)
	}
	const dashboard = dashboardResult.value
	const failedSections: string[] = []
	if (!attentionResult.ok) failedSections.push('待处理事项')
	if (!activityResult.ok) failedSections.push('最近动态')
	const firstFailure = !attentionResult.ok ? attentionResult.failure : (!activityResult.ok ? activityResult.failure : null)
	const data: HomeDashboardData = {
		generatedAt: dashboard.generatedAt,
		taskCounts: dashboard.taskCounts,
		issueCounts: dashboard.issueCounts,
		attentionCount: dashboard.attentionCount,
		attention: attentionResult.ok ? attentionResult.value.items : [],
		recentActivity: activityResult.ok ? activityResult.value.items : dashboard.recentActivity.slice(0, 5),
		lastSuccessfulSyncAt: new Date(nowMs).toISOString()
	}
	if (failedSections.length > 0) {
		return result('partial_failure', data, firstFailure, failedSections, data.lastSuccessfulSyncAt, false)
	}
	const cache = new MobileQueryCache()
	cache.set('home', data, nowMs)
	saveMobileCache(deps.vault, JSON.stringify(cache.snapshot(nowMs)))
	const empty = dashboard.taskCounts.total === 0 && dashboard.issueCounts.open === 0 &&
		dashboard.attentionCount === 0 && data.recentActivity.length === 0
	return result(empty ? 'empty' : 'success', data, null, [], data.lastSuccessfulSyncAt, false)
}

export function isHomeCacheStale(lastSuccessfulSyncAt: string, nowMs: number): boolean {
	return isMobileCacheStale(lastSuccessfulSyncAt, nowMs)
}
