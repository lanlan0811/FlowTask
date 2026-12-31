import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MOBILE_TAB_ITEMS } from '../../apps/mobile/theme/navigation'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobileDir = path.join(root, 'apps', 'mobile')
const read = (relative: string): string => fs.readFileSync(path.join(mobileDir, relative), 'utf8')
const settingsTab = read('components/settings/SettingsTab.uvue')
const tabs = read('pages/tabs/index.uvue')
const rootManifest = read('AndroidManifest.xml')
const pluginManifest = read('uni_modules/flowtask-native/utssdk/app-android/AndroidManifest.xml')
const nativeConfig = JSON.parse(read('uni_modules/flowtask-native/utssdk/app-android/config.json')) as {
	dependencies?: unknown
	minSdkVersion?: string
}
const releaseWorkflow = fs.readFileSync(path.join(root, '.github', 'workflows', 'release-app.yml'), 'utf8')

describe('M12-06 UI 集成与生命周期串联', () => {
	it('设置 Tab 集成应用锁、通知、离线缓存、软件更新四组且不新增主 Tab', () => {
		for (const group of ['应用锁', '通知', '离线缓存', '软件更新']) {
			expect(settingsTab).toContain('title="' + group + '"')
		}
		for (const token of [
			'appLockStatusText',
			'toggleAppLock',
			'cycleAppLockTimeout',
			'handleLockNow',
			'禁止截屏、录屏和最近任务预览',
			'enableSavedAppLock',
			'disableSavedAppLock',
			'updateAppLockTimeout',
			'lockAppNow',
			'notificationStatusText',
			'toggleNotification',
			'handleSyncNow',
			'cacheStatusText',
			'handleClearCache',
			'updatePlan',
			'handleCheckUpdates',
			'handleDownloadUpdate',
			'handleInstallUpdate'
		]) expect(settingsTab, token).toContain(token)
		expect(MOBILE_TAB_ITEMS.map((item) => item.id)).toEqual(['home', 'tasks', 'runs', 'activity', 'settings'])
		expect(settingsTab).toContain("import SettingRow from '../ui/SettingRow.uvue'")
		expect(settingsTab).toContain("import SolidSurface from '../glass/SolidSurface.uvue'")
		expect(read('components/glass/GlassButton.uvue')).toContain('min-height: 48px')
	})

	it('首页/任务/问题/动态统一离线提示，并在回前台刷新后重新读取', () => {
		const notice = read('components/state/OfflineCacheNotice.uvue')
		expect(notice).toContain('离线缓存，可能已过期')
		expect(notice).toContain('最后同步')
		for (const relative of [
			'components/home/HomeDashboard.uvue',
			'components/tasks/TasksTab.uvue',
			'components/tasks/IssuesEvidenceTab.uvue',
			'components/activity/ActivityTab.uvue'
		]) {
			const source = read(relative)
			expect(source, relative).toContain('OfflineCacheNotice')
			expect(source, relative).toContain('mobileForegroundState.revision')
			expect(source, relative).toContain('watch(')
		}
		expect(read('components/settings/SettingsTab.uvue')).toContain('mobileForegroundState.revision')
		expect(read('state/mobile-foreground.ts')).toContain('mobileForegroundState.revision += 1')
	})

	it('Tabs 回前台按解锁→会话验证→通知/更新→通知路由→页面刷新顺序执行', () => {
		for (const token of [
			'ensureAppUnlocked()',
			'verifySavedSession()',
			'coordinateNotificationJob()',
			'consumeNotificationRoute()',
			'autoCheckUpdatesOnForeground()',
			'requestMobileForegroundRefresh()'
		]) expect(tabs, token).toContain(token)
		expect(tabs.indexOf('ensureAppUnlocked()')).toBeLessThan(tabs.indexOf('verifySavedSession()'))
		expect(tabs.indexOf('verifySavedSession()')).toBeLessThan(tabs.indexOf('coordinateNotificationJob()'))
		expect(tabs.indexOf('coordinateNotificationJob()')).toBeLessThan(tabs.indexOf('requestMobileForegroundRefresh()'))
		const connect = read('pages/connect/index.uvue')
		expect(connect).toContain("result.status === 'offline' && result.readOnly === true")
		expect(connect).toContain("uni.reLaunch({ url: '/pages/tabs/index' })")
	})
})

describe('M12-06 权限、组件、依赖与发布门禁冻结', () => {
	it('新增四项权限且不新增存储/媒体/录音/电话/前台服务/精确闹钟/唤醒锁权限', () => {
		for (const permission of [
			'android.permission.POST_NOTIFICATIONS',
			'android.permission.USE_BIOMETRIC',
			'android.permission.REQUEST_INSTALL_PACKAGES',
			'android.permission.RECEIVE_BOOT_COMPLETED'
		]) expect(rootManifest).toContain(permission)
		for (const forbidden of [
			'FOREGROUND_SERVICE',
			'SCHEDULE_EXACT_ALARM',
			'WAKE_LOCK',
			'RECORD_AUDIO',
			'READ_PHONE_STATE',
			'READ_MEDIA_IMAGES',
			'READ_MEDIA_VIDEO',
			'WRITE_EXTERNAL_STORAGE',
			'READ_EXTERNAL_STORAGE'
		]) expect(rootManifest).not.toContain('android.permission.' + forbidden)
		expect(nativeConfig.minSdkVersion).toBe('31')
		expect(nativeConfig.dependencies).toBeUndefined()
		expect(rootManifest).toContain('android:usesCleartextTraffic="false"')
		expect(read('nativeResources/android/res/xml/network_security_config.xml')).toContain('cleartextTrafficPermitted="false"')
	})

	it('原生组件均为非导出或显式 PendingIntent 使用，发布工作流检查权限与组件', () => {
		for (const component of [
			'FlowTaskRouteActivity',
			'FlowTaskNotificationJobService',
			'FlowTaskBootReceiver',
			'FlowTaskAppUpdateReceiver',
			'FlowTaskInstallResultReceiver'
		]) expect(pluginManifest).toContain(component)
		expect((pluginManifest.match(/android:exported="false"/g) ?? []).length).toBe(5)
		expect(pluginManifest).toContain('android.permission.BIND_JOB_SERVICE')
		for (const token of [
			'合并清单缺少必需权限',
			'合并清单包含禁止权限',
			'合并清单缺少原生组件',
			'android.permission.POST_NOTIFICATIONS',
			'android.permission.REQUEST_INSTALL_PACKAGES',
			'FlowTaskNotificationJobService',
			'FlowTaskInstallResultReceiver'
		]) expect(releaseWorkflow, token).toContain(token)
	})
})
