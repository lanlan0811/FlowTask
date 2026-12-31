import type { StoredSession } from './models'

export interface NotificationPermissionState {
	granted: boolean
	appNotificationsEnabled: boolean
	channelAvailable: boolean
	runtimePermissionRequired: boolean
	permission: 'granted' | 'denied' | 'not_required'
}

export interface NotificationEnableCheck {
	ok: boolean
	reason: string
}

export interface NotificationSyncResult {
	ok: boolean
	status: string
	attentionCount: number | null
}

export interface AttentionTransition {
	action: 'notify' | 'silent_update' | 'cancel' | 'none'
	shouldAlert: boolean
}

export interface NotificationStatusSnapshot {
	enabled: boolean
	permission: NotificationPermissionState
	canEnable: boolean
	reason: string
	lastSuccessAt: string
	lastNotifiedAt: string
	lastAttentionCount: number | null
}

function parseObject(raw: string): Record<string, unknown> | null {
	try {
		const parsed: unknown = JSON.parse(raw)
		if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
		return parsed as Record<string, unknown>
	} catch (_error) {
		return null
	}
}

export function parseNotificationPermissionState(raw: string): NotificationPermissionState {
	const value = parseObject(raw)
	if (value === null) {
		return {
			granted: false,
			appNotificationsEnabled: false,
			channelAvailable: false,
			runtimePermissionRequired: true,
			permission: 'denied'
		}
	}
	const permission = value['permission']
	return {
		granted: value['granted'] === true,
		appNotificationsEnabled: value['appNotificationsEnabled'] === true,
		channelAvailable: value['channelAvailable'] === true,
		runtimePermissionRequired: value['runtimePermissionRequired'] === true,
		permission: permission === 'granted' || permission === 'not_required' ? permission : 'denied'
	}
}

export function parseNotificationSyncResult(raw: string): NotificationSyncResult {
	const value = parseObject(raw)
	if (value === null) return { ok: false, status: 'failed', attentionCount: null }
	const count = value['attentionCount']
	return {
		ok: value['ok'] === true,
		status: typeof value['status'] === 'string' ? value['status'] : 'failed',
		attentionCount: typeof count === 'number' && Number.isInteger(count) && count >= 0 ? count : null
	}
}

export function checkNotificationEnableEligibility(
	session: StoredSession | null,
	permission: NotificationPermissionState
): NotificationEnableCheck {
	if (session === null) return { ok: false, reason: 'unpaired' }
	if (session.permissions.indexOf('dashboard:read') < 0) return { ok: false, reason: 'permission_denied' }
	if (!permission.appNotificationsEnabled || !permission.granted) {
		return { ok: false, reason: 'system_permission' }
	}
	if (!permission.channelAvailable) return { ok: false, reason: 'channel_unavailable' }
	return { ok: true, reason: 'ready' }
}

export function evaluateAttentionTransition(
	previous: number | null,
	next: number
): AttentionTransition {
	if (!Number.isInteger(next) || next < 0) return { action: 'none', shouldAlert: false }
	if (next === 0) return { action: 'cancel', shouldAlert: false }
	if (previous === null) return { action: 'notify', shouldAlert: true }
	if (next === previous) return { action: 'none', shouldAlert: false }
	if (next > previous) return { action: 'notify', shouldAlert: true }
	return { action: 'silent_update', shouldAlert: false }
}

export function notificationMessage(count: number): string {
	return 'FlowTask 有 ' + count.toString() + ' 项待处理事项，点击查看'
}

export function notificationReasonText(reason: string): string {
	if (reason === 'unpaired') return '请先完成设备配对。'
	if (reason === 'permission_denied') return '当前设备没有首页读取权限（dashboard:read）。'
	if (reason === 'system_permission') return '系统通知权限未开启，请在系统通知设置中允许 FlowTask 通知。'
	if (reason === 'channel_unavailable') return '系统通知渠道不可用，请在系统设置中开启。'
	if (reason === 'auth_error') return '设备认证或权限已失效，已取消通知并停止同步。'
	if (reason === 'disabled') return '通知已关闭。'
	return '通知同步暂时未完成，将按系统调度重试。'
}

export function notificationPermissionSummary(permission: NotificationPermissionState): string {
	if (!permission.appNotificationsEnabled) return '系统通知已关闭'
	if (!permission.granted) return '系统通知权限未授予'
	if (!permission.channelAvailable) return '通知渠道不可用'
	return '系统通知可用'
}
