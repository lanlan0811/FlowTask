import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
	checkNotificationEnableEligibility,
	evaluateAttentionTransition,
	notificationMessage,
	notificationPermissionSummary,
	notificationReasonText,
	parseNotificationPermissionState,
	parseNotificationSyncResult
} from '../../apps/mobile/services/notification-service'
import { createStoredSession } from './mobile-test-helpers'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')
const nativeSource = fs.readFileSync(
	path.join(mobileDir, 'uni_modules', 'flowtask-native', 'utssdk', 'app-android', 'index.uts'),
	'utf8'
)
const nativeInterface = fs.readFileSync(
	path.join(mobileDir, 'uni_modules', 'flowtask-native', 'utssdk', 'interface.uts'),
	'utf8'
)
const pluginManifest = fs.readFileSync(
	path.join(mobileDir, 'uni_modules', 'flowtask-native', 'utssdk', 'app-android', 'AndroidManifest.xml'),
	'utf8'
)
const rootManifest = fs.readFileSync(path.join(mobileDir, 'AndroidManifest.xml'), 'utf8')
const settingsTab = fs.readFileSync(path.join(mobileDir, 'components', 'settings', 'SettingsTab.uvue'), 'utf8')

const READY_PERMISSION = {
	granted: true,
	appNotificationsEnabled: true,
	channelAvailable: true,
	runtimePermissionRequired: true,
	permission: 'granted' as const
}
const SESSION = createStoredSession({
	permissions: ['device:read', 'device:revoke-self', 'dashboard:read']
})

describe('M12-04 通知权限与数量状态机', () => {
	it('默认关闭；开启前逐项检查配对、dashboard:read、系统权限与渠道', () => {
		expect(checkNotificationEnableEligibility(null, READY_PERMISSION)).toEqual({ ok: false, reason: 'unpaired' })
		expect(checkNotificationEnableEligibility(createStoredSession(), READY_PERMISSION).reason).toBe('permission_denied')
		expect(checkNotificationEnableEligibility(SESSION, { ...READY_PERMISSION, granted: false }).reason).toBe('system_permission')
		expect(checkNotificationEnableEligibility(SESSION, { ...READY_PERMISSION, appNotificationsEnabled: false }).reason).toBe('system_permission')
		expect(checkNotificationEnableEligibility(SESSION, { ...READY_PERMISSION, channelAvailable: false }).reason).toBe('channel_unavailable')
		expect(checkNotificationEnableEligibility(SESSION, READY_PERMISSION)).toEqual({ ok: true, reason: 'ready' })
		expect(parseNotificationPermissionState('{bad').granted).toBe(false)
		expect(parseNotificationPermissionState(JSON.stringify(READY_PERMISSION)).granted).toBe(true)
		expect(notificationPermissionSummary(READY_PERMISSION)).toContain('可用')
		expect(notificationReasonText('system_permission')).toContain('系统通知权限')
	})

	it('首次大于 0 或增加才提醒；相同不重复；减少静默更新；归零取消', () => {
		expect(evaluateAttentionTransition(null, 3)).toEqual({ action: 'notify', shouldAlert: true })
		expect(evaluateAttentionTransition(null, 0)).toEqual({ action: 'cancel', shouldAlert: false })
		expect(evaluateAttentionTransition(3, 3)).toEqual({ action: 'none', shouldAlert: false })
		expect(evaluateAttentionTransition(3, 5)).toEqual({ action: 'notify', shouldAlert: true })
		expect(evaluateAttentionTransition(5, 2)).toEqual({ action: 'silent_update', shouldAlert: false })
		expect(evaluateAttentionTransition(2, 0)).toEqual({ action: 'cancel', shouldAlert: false })
		expect(evaluateAttentionTransition(2, -1)).toEqual({ action: 'none', shouldAlert: false })
		expect(parseNotificationSyncResult('{"ok":true,"status":"ok","attentionCount":4}')).toEqual({
			ok: true,
			status: 'ok',
			attentionCount: 4
		})
		expect(parseNotificationSyncResult('{bad')).toEqual({ ok: false, status: 'failed', attentionCount: null })
	})

	it('通知文案固定为通用汇总，不包含任务/问题标题、主机、设备或严重度', () => {
		const text = notificationMessage(7)
		expect(text).toBe('FlowTask 有 7 项待处理事项，点击查看')
		for (const forbidden of ['标题', '主机', '设备', '严重度', 'taskId', 'issueId']) {
			expect(text).not.toContain(forbidden)
		}
	})
})

describe('M12-04 原生 JobScheduler 与安全边界', () => {
	it('使用 15 分钟周期 JobScheduler、持久化与任意网络约束，不引入后台框架或常驻服务', () => {
		for (const required of [
			'const NOTIFICATION_PERIOD_MS: Long = 900000',
			'new JobInfo.Builder(NOTIFICATION_JOB_ID, component)',
			'builder.setPeriodic(NOTIFICATION_PERIOD_MS)',
			'builder.setPersisted(true)',
			'builder.setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)',
			'export class FlowTaskNotificationJobService extends JobService',
			'override onStartJob(params: JobParameters): boolean',
			'override onStopJob(params: JobParameters): boolean'
		]) expect(nativeSource, required).toContain(required)
		for (const banned of ['androidx.work', 'WorkManager', 'FirebaseMessaging', 'FCM', 'startForeground', 'setExact', 'AlarmManager', 'WakeLock']) {
			expect(nativeSource, banned).not.toContain(banned)
		}
		expect(pluginManifest).toContain('android:name="uts.sdk.modules.flowtaskNative.FlowTaskNotificationJobService"')
		expect(pluginManifest).toContain('android:permission="android.permission.BIND_JOB_SERVICE"')
		expect(pluginManifest).toContain('android:exported="false"')
	})

	it('后台只访问 /mobile/v1/dashboard 并只解析 attentionCount/generatedAt，不读取标题等字段', () => {
		for (const required of [
			"request.put('path', '/mobile/v1/dashboard')",
			"body.optInt('attentionCount', -1)",
			"body.optString('generatedAt', '')",
			'notificationSessionHasDashboard(session)',
			"notificationVaultObject('session.v1')",
			'NOTIFICATION_APP_PREFERENCES_KEY',
			'NOTIFICATION_STATE_KEY'
		]) expect(nativeSource, required).toContain(required)
		for (const banned of [
			"body.optString('title'",
			"body.optString('description'",
			"body.optString('severity'",
			"body.optString('host'",
			"body.optString('deviceId'",
			"body.getJSONArray('recentActivity'",
			"body.optJSONArray('attention'"
		]) expect(nativeSource, banned).not.toContain(banned)
		expect(nativeSource).not.toContain('console.log')
	})

	it('通知固定通用文案、默认渠道、私有锁屏、显式首页 PendingIntent 且经应用锁代理', () => {
		for (const required of [
			"const text = 'FlowTask 有 ' + count.toString() + ' 项待处理事项，点击查看'",
			"const NOTIFICATION_CHANNEL_ID = 'flowtask_attention'",
			'NotificationManager.IMPORTANCE_DEFAULT',
			'channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE)',
			'builder.setVisibility(Notification.VISIBILITY_PRIVATE)',
			'builder.setContentIntent(pendingIntent)',
			'new Intent(context, (new FlowTaskRouteActivity()).javaClass)',
			'PendingIntent.getActivity(',
			'PendingIntent.FLAG_IMMUTABLE',
			'builder.setOnlyAlertOnce(silent)'
		]) expect(nativeSource, required).toContain(required)
		for (const banned of ['setContentTitle(item.title)', 'taskTitle', 'issueTitle', 'severity', 'hostName']) {
			expect(nativeSource, banned).not.toContain(banned)
		}
		expect(pluginManifest).toContain('android:name="uts.sdk.modules.flowtaskNative.FlowTaskRouteActivity"')
	})

	it('通知小图标使用平台单色资源，不复用自适应启动图标', () => {
		expect(nativeSource).not.toContain('setSmallIcon(context.getApplicationInfo().icon)')
		for (const required of [
			"const smallIcon = context.getResources().getIdentifier('ic_dialog_info', 'drawable', 'android')",
			'if (smallIcon <= 0) return false',
			'builder.setSmallIcon(smallIcon)'
		]) expect(nativeSource, required).toContain(required)
	})

	it('401/403/撤销/权限不足取消通知与任务；临时失败保留原通知且不写成功状态', () => {
		for (const required of [
			"code == 'UNAUTHENTICATED' || code == 'DEVICE_REVOKED' || code == 'INSUFFICIENT_PERMISSION'",
			'if (status == 401 || status == 403)',
			"return notificationSyncJson(false, 'auth_error')",
			'notificationCancelAll(context)',
			"return notificationSyncJson(false, 'transient_failure')",
			'nextState.put(\'lastAttentionCount\', attentionCount)',
			'nextState.put(\'lastSuccessAt\', nowIso)',
			'action == \'silent_update\'',
			"if (action == 'cancel')"
		]) expect(nativeSource, required).toContain(required)
		const transient = nativeSource.indexOf("return notificationSyncJson(false, 'transient_failure')")
		const saveState = nativeSource.indexOf("nextState.put('lastAttentionCount', attentionCount)")
		expect(transient).toBeGreaterThan(-1)
		expect(saveState).toBeGreaterThan(transient)
	})

	it('Android 13+ 仅在用户开启时请求权限；重启、覆盖更新与解配/撤销正确协调', () => {
		for (const required of [
			"Build.VERSION.SDK_INT < 33",
			"['android.permission.POST_NOTIFICATIONS']",
			'UTSAndroid.requestSystemPermission(',
			'export const notificationRequestPermission',
			'export const notificationSchedule',
			'export const notificationCancel',
			'export const notificationSyncNow',
			'export class FlowTaskBootReceiver extends BroadcastReceiver',
			'Intent.ACTION_BOOT_COMPLETED',
			'export class FlowTaskAppUpdateReceiver extends BroadcastReceiver',
			'Intent.ACTION_MY_PACKAGE_REPLACED',
			'notificationRescheduleFromBackground()'
		]) expect(nativeSource, required).toContain(required)
		for (const exported of [
			'NotificationPermissionProbe',
			'NotificationRequestPermission',
			'NotificationSchedule',
			'NotificationCancel',
			'NotificationSyncNow',
			'NotificationOpenSettings'
		]) expect(nativeInterface).toContain(`export type ${exported}`)
		for (const permission of ['POST_NOTIFICATIONS', 'RECEIVE_BOOT_COMPLETED']) {
			expect(rootManifest).toContain(`android.permission.${permission}`)
		}
		expect(pluginManifest).toContain('FlowTaskBootReceiver')
		expect(pluginManifest).toContain('FlowTaskAppUpdateReceiver')
		expect(pluginManifest.match(/android:exported="false"/g)?.length ?? 0).toBeGreaterThanOrEqual(4)
		const runtime = fs.readFileSync(path.join(mobileDir, 'services', 'native-runtime.ts'), 'utf8')
		for (const token of ['cancelNotificationSync()', 'coordinateNotificationJob()', 'setNotificationsEnabled', 'syncNotificationsNow']) {
			expect(runtime, token).toContain(token)
		}
	})
})

describe('M12-04 设置页通知入口', () => {
	it('提供开关、权限/配对/能力状态、最近成功、立即同步与系统通知设置，并声明不实时不准点', () => {
		for (const token of [
			'待处理事项通知',
			'notificationStatusText',
			'notificationToggleLabel',
			'toggleNotification',
			'通知同步',
			'notificationLastSuccessText',
			'立即同步',
			'handleSyncNow',
			'系统通知设置',
			'handleOpenNotificationSettings',
			'不承诺实时或准点',
			'不显示任务或问题标题'
		]) expect(settingsTab, token).toContain(token)
		expect(settingsTab).toContain('setNotificationsEnabled(enable)')
		expect(settingsTab).toContain('syncNotificationsNow()')
		expect(settingsTab).toContain('openSystemNotificationSettings()')
		expect(settingsTab).not.toContain('setContentTitle')
	})
})
