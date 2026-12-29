import type { MobileFailure } from './mobile-errors'

/** 统一业务状态：页面只依赖这 7 种受控状态，不自行猜测错误原因。 */
export type MobileViewState =
	| 'loading'
	| 'success'
	| 'empty'
	| 'error'
	| 'offline'
	| 'permission_denied'
	| 'stale'
	| 'partial_failure'

export type MobileFailureCategory =
	| 'host'
	| 'tls'
	| 'revoked'
	| 'permission'
	| 'version'
	| 'other'

export interface MobileFailurePresentation {
	category: MobileFailureCategory
	viewState: MobileViewState
	title: string
	message: string
	actionLabel: string
}

/** 把稳定错误码映射成用户可执行反馈（主机/TLS/撤销/权限/版本分别区分）。 */
export function presentMobileFailure(failure: MobileFailure): MobileFailurePresentation {
	const code = failure.code
	if (code === 'NETWORK_ERROR' || code === 'HOST_UNAVAILABLE') {
		return {
			category: 'host',
			viewState: 'offline',
			title: failure.title,
			message: failure.message,
			actionLabel: '重新验证连接'
		}
	}
	if (code.startsWith('TLS_')) {
		return {
			category: 'tls',
			viewState: 'error',
			title: failure.title,
			message: failure.message,
			actionLabel: '重新扫码配对'
		}
	}
	if (code === 'DEVICE_REVOKED' || code === 'UNAUTHENTICATED' || code === 'IDENTITY_MISMATCH') {
		return {
			category: 'revoked',
			viewState: 'error',
			title: failure.title,
			message: failure.message,
			actionLabel: '重新扫码配对'
		}
	}
	if (code === 'INSUFFICIENT_PERMISSION') {
		return {
			category: 'permission',
			viewState: 'permission_denied',
			title: failure.title,
			message: failure.message,
			actionLabel: '在桌面端核对权限'
		}
	}
	if (code === 'VERSION_UNSUPPORTED') {
		return {
			category: 'version',
			viewState: 'error',
			title: failure.title,
			message: failure.message,
			actionLabel: '升级后重试'
		}
	}
	return {
		category: 'other',
		viewState: 'error',
		title: failure.title,
		message: failure.message,
		actionLabel: '重试'
	}
}

export const MOBILE_CACHE_MAX_AGE_MS = 5 * 60 * 1000

export function isMobileCacheStale(lastSuccessfulSyncAt: string, nowMs: number,
	maxAgeMs: number = MOBILE_CACHE_MAX_AGE_MS): boolean {
	if (lastSuccessfulSyncAt.length === 0) return true
	const parsed = Date.parse(lastSuccessfulSyncAt)
	if (!Number.isFinite(parsed)) return true
	return nowMs - parsed > maxAgeMs
}

/** 只有已认证且刷新成功后的 ready 状态才允许发起写操作；其余一律禁用。 */
export type MobileConnectionGate = 'ready' | 'offline' | 'unauthenticated' | 'refreshing'

export function canStartMobileWrite(gate: MobileConnectionGate): boolean {
	return gate === 'ready'
}

export function viewStateAfterFailure(failure: MobileFailure, hasCachedData: boolean): MobileViewState {
	const presentation = presentMobileFailure(failure)
	if (presentation.viewState === 'offline' && hasCachedData) return 'stale'
	return presentation.viewState
}
