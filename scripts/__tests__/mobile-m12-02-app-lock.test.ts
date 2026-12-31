import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
	appLockReasonText,
	appLockTimeoutLabel,
	disableAppLockWithAuth,
	enableAppLockWithAuth,
	ensureAppUnlocked,
	lockAppNow,
	parseAppLockAuthResult,
	parseAppLockCapability,
	parseAppLockState,
	setAppLockTimeout,
	type AppLockBridge
} from '../../apps/mobile/services/app-lock-service'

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

function bridge(overrides: Partial<AppLockBridge> = {}): AppLockBridge & { calls: string[] } {
	const calls: string[] = []
	return {
		calls,
		capability: () => JSON.stringify({ available: true, secureLock: true, biometricStrong: true, deviceCredential: true, reason: 'ready' }),
		getState: () => JSON.stringify({ enabled: true, locked: true, timeoutSeconds: 60, secure: true, flagSecure: true, authInProgress: false }),
		enable: async () => { calls.push('enable'); return '{"ok":true,"status":"authenticated"}' },
		disable: async () => { calls.push('disable'); return '{"ok":true,"status":"authenticated"}' },
		lockNow: () => { calls.push('lockNow'); return true },
		ensureUnlocked: async () => { calls.push('ensureUnlocked'); return '{"ok":true,"status":"authenticated"}' },
		setTimeout: () => { calls.push('setTimeout'); return true },
		...overrides
	}
}

describe('M12-02 应用锁服务解析与认证约束', () => {
	it('解析能力、状态与认证结果，异常输入一律保守失败', () => {
		expect(parseAppLockCapability('{"available":true,"secureLock":true,"biometricStrong":true,"deviceCredential":true,"reason":"ready"}')).toEqual({
			available: true,
			secureLock: true,
			biometricStrong: true,
			deviceCredential: true,
			reason: 'ready'
		})
		expect(parseAppLockCapability('{bad').available).toBe(false)
		expect(parseAppLockState('{"enabled":true,"locked":true,"timeoutSeconds":300,"secure":true,"flagSecure":true,"authInProgress":false}')).toEqual({
			enabled: true,
			locked: true,
			timeoutSeconds: 300,
			secure: true,
			flagSecure: true,
			authInProgress: false
		})
		expect(parseAppLockState('{bad').locked).toBe(true)
		expect(parseAppLockAuthResult('{"ok":true,"status":"authenticated"}')).toEqual({ ok: true, status: 'authenticated' })
		expect(parseAppLockAuthResult('{bad')).toEqual({ ok: false, status: 'failed' })
		expect(appLockTimeoutLabel(0)).toBe('立即')
		expect(appLockTimeoutLabel(60)).toBe('1 分钟')
		expect(appLockTimeoutLabel(300)).toBe('5 分钟')
		expect(appLockReasonText('no_secure_lock')).toContain('锁屏')
		expect(appLockReasonText('cancelled')).toContain('未改变')
	})

	it('启用/停用/确保解锁/立即锁定/超时均通过统一桥接调用原生认证', async () => {
		const stub = bridge()
		expect(await enableAppLockWithAuth(stub, 300)).toEqual({ ok: true, status: 'authenticated' })
		expect(await disableAppLockWithAuth(stub)).toEqual({ ok: true, status: 'authenticated' })
		expect(await ensureAppUnlocked(stub)).toEqual({ ok: true, status: 'authenticated' })
		expect(lockAppNow(stub)).toBe(true)
		expect(setAppLockTimeout(stub, 0)).toBe(true)
		expect(stub.calls).toEqual(['enable', 'disable', 'ensureUnlocked', 'lockNow', 'setTimeout'])
	})

	it('无安全锁屏、非法超时或原生异常时禁止启用并保持关闭', async () => {
		const unavailable = bridge({
			capability: () => JSON.stringify({ available: false, secureLock: false, biometricStrong: false, deviceCredential: false, reason: 'no_secure_lock' })
		})
		expect(await enableAppLockWithAuth(unavailable, 60)).toEqual({ ok: false, status: 'no_secure_lock' })
		expect(unavailable.calls).toEqual([])
		const stub = bridge()
		expect(await enableAppLockWithAuth(stub, 30)).toEqual({ ok: false, status: 'invalid_timeout' })
		expect(setAppLockTimeout(stub, 120)).toBe(false)
		expect(stub.calls).toEqual([])
		const failing = bridge({ enable: async () => { throw new Error('native failed') } })
		expect(await enableAppLockWithAuth(failing, 60)).toEqual({ ok: false, status: 'failed' })
	})
})

describe('M12-02 应用锁原生静态安全不变量', () => {
	it('注册 Activity 生命周期，冷启动/后台超时/立即锁定，返回键只退出应用', () => {
		for (const required of [
			'UTSAndroid.onAppActivityPause',
			'UTSAndroid.onAppActivityResume',
			'UTSAndroid.onAppActivityDestroy',
			'UTSAndroid.onAppActivityBack',
			'if (appLockEnabled && appLockLocked) UTSAndroid.exit()',
			'if (appLockTimeoutSeconds == 0) appLockLocked = true',
			'System.currentTimeMillis() - appLockPausedAt >= appLockTimeoutSeconds * 1000',
			'let appLockTimeoutSeconds = 60',
		 'timeout == 0 || timeout == 60 || timeout == 300',
			'appLockLoadSettings()'
		]) expect(nativeSource, required).toContain(required)
	})

	it('使用平台 BiometricPrompt 强生物识别或设备凭据，无安全锁屏禁止启用并阻塞', () => {
		for (const required of [
			'const APP_LOCK_ALLOWED_AUTHENTICATORS: Int = 32783',
			'new BiometricPrompt.Builder(activity)',
			'builder.setAllowedAuthenticators(APP_LOCK_ALLOWED_AUTHENTICATORS)',
			'manager.isDeviceSecure()',
			'manager.canAuthenticate(APP_LOCK_ALLOWED_AUTHENTICATORS)',
			"'no_secure_lock'",
			"'prompt_unavailable'",
			'应用锁已启用',
			'系统安全锁屏凭据已移除',
			'Settings.ACTION_SECURITY_SETTINGS',
			'override onAuthenticationFailed(): void',
			'errorCode == 5 || errorCode == 10 || errorCode == 13',
			'errorCode == 7 || errorCode == 9'
		]) expect(nativeSource, required).toContain(required)
		expect(nativeSource).not.toContain('androidx.biometric')
		expect(nativeSource).not.toContain('custom PIN')
	})

	it('不透明原生遮罩先覆盖，启用即 FLAG_SECURE，控件满足 48dp 与 TalkBack 语义', () => {
		for (const required of [
			"Color.parseColor('#0B0F17')",
			'overlay.setClickable(true)',
			'overlay.setFocusable(true)',
			'WindowManager.LayoutParams.FLAG_SECURE',
			'window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)',
			'window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)',
			'action.setMinHeight(appLockDp(activity, 48))',
			'action.setMinWidth(appLockDp(activity, 48))',
			'setContentDescription',
			'appLockShowOverlay(activity, false, \'\')',
			'appLockRemoveOverlay()',
			'overlay.bringToFront()'
		]) expect(nativeSource, required).toContain(required)
		expect(rootManifest).toContain('android.permission.USE_BIOMETRIC')
	})

	it('原生遮罩浮点参数显式转换，不使用运行期会抛 ClassCastException 的 as Float', () => {
		expect(nativeSource).not.toMatch(/\bas Float\b/)
		for (const required of [
			'title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 24.0.toFloat())',
			'message.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15.0.toFloat())',
			'message.setLineSpacing(0.0.toFloat(), 1.25.toFloat())'
		]) expect(nativeSource, required).toContain(required)
	})

	it('通知代理 Activity 非导出、只记录首页路由并消费一次，不携带业务标题或 ID', () => {
		for (const required of [
			'export class FlowTaskRouteActivity extends Activity',
			'class FlowTaskRouteActivity extends Activity',
			'appLockRoutePendingHome = true',
			"launch.putExtra('flowtask.route', 'home')",
			'notificationConsumeRoute',
			'appLockRoutePendingHome = false'
		]) expect(nativeSource, required).toContain(required)
		expect(nativeSource).not.toContain('taskTitle')
		expect(nativeSource).not.toContain('issueTitle')
		expect(pluginManifest).toContain('android:name="uts.sdk.modules.flowtaskNative.FlowTaskRouteActivity"')
		expect(pluginManifest).toContain('android:exported="false"')
		expect(pluginManifest).toContain('@android:style/Theme.NoDisplay')
		for (const exported of ['AppLockCapability', 'AppLockEnable', 'AppLockDisable', 'AppLockLockNow', 'AppLockEnsureUnlocked', 'AppLockGetState', 'NotificationConsumeRoute']) {
			expect(nativeInterface).toContain(`export type ${exported}`)
		}
	})
})
