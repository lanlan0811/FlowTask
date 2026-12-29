import { validateMobileEventNotification } from '../contracts/mobile-contracts'
import type { MobileEventNotification } from '../contracts/mobile-contracts'
import { MobileQueryCache } from './mobile-query-cache'

export interface MobileReconnectPolicy {
	baseDelayMs: number
	maxDelayMs: number
	maxAttempts: number
}

export const DEFAULT_MOBILE_RECONNECT_POLICY: MobileReconnectPolicy = {
	baseDelayMs: 1000,
	maxDelayMs: 30000,
	maxAttempts: 6
}

export type MobileEventClientState = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'stopped' | 'revoked'

/** 计算带封顶的指数退避；attempt 从 0 开始（第一次重连 = baseDelay）。达到 maxAttempts 返回 -1（停止）。 */
export function nextMobileReconnectDelay(attempt: number, policy: MobileReconnectPolicy = DEFAULT_MOBILE_RECONNECT_POLICY): number {
	if (attempt < 0) return -1
	if (attempt >= policy.maxAttempts) return -1
	const raw = policy.baseDelayMs * Math.pow(2, attempt)
	return Math.min(policy.maxDelayMs, raw)
}

export interface MobileEventClientHooks {
	/** 仅使相关查询失效；页面保留现有数据和滚动位置，再由 REST 重取。 */
	onInvalidate(eventName: string, resourceId: string | null): void
	/** 连接重开或回前台后先重新认证+刷新关键数据，成功才恢复写。 */
	onResync(): Promise<boolean>
	onState(state: MobileEventClientState): void
}

/**
 * 前台 WSS 事件状态机（传输由调用方注入的、与 REST 共用固定 CA 的安全 socket 提供）。
 * - 只接受 validateMobileEventNotification 严格校验的最小失效通知（五字段）。
 * - 重复 eventId 去重；乱序不假设顺序、仍只做失效；漏收/断线后由 onResync 全量刷新。
 * - 4401/4403（撤销/权限变化）清退不重连；其它断开指数退避，达到上限停止，回前台重新认证刷新。
 * - 1.0.0 不做持久事件回放/不补发。
 */
export class MobileEventClient {
	private state: MobileEventClientState = 'idle'
	private attempt = 0
	private seen: string[] = []
	private readonly maxSeen = 200
	private readonly cache: MobileQueryCache
	private readonly hooks: MobileEventClientHooks
	constructor(cache: MobileQueryCache, hooks: MobileEventClientHooks) {
		this.cache = cache
		this.hooks = hooks
	}

	getState(): MobileEventClientState { return this.state }
	private setState(state: MobileEventClientState): void { this.state = state; this.hooks.onState(state) }
	onOpen(): void { this.attempt = 0; this.setState('open') }
	/**
	 * 处理一条入站消息。无效 JSON/未通过共享校验器的消息返回 null 且不失效任何查询。
	 * 重复 eventId 安全忽略。乱序不依赖顺序（仍失效并标记需要 REST 重取）。
	 */
	onMessage(raw: string): MobileEventNotification | null {
		let parsed: unknown
		try { parsed = JSON.parse(raw) } catch (_e) { return null }
		const validated = validateMobileEventNotification(parsed)
		if (!validated.ok) return null
		const notification = validated.value
		if (this.seen.indexOf(notification.eventId) >= 0) return null
		this.seen.push(notification.eventId)
		if (this.seen.length > this.maxSeen) this.seen.splice(0, this.seen.length - this.maxSeen)
		this.cache.invalidateByEvent(notification.type)
		this.hooks.onInvalidate(notification.type, notification.resourceId)
		return notification
	}
	onClosed(code: number): number {
		if (code === 4401 || code === 4403) {
			this.setState('revoked')
			return -1
		}
		const delay = nextMobileReconnectDelay(this.attempt)
		if (delay < 0) { this.setState('stopped'); return -1 }
		this.attempt += 1
		this.setState('reconnecting')
		return delay
	}
	/** 回到前台：先重认证+刷新（onResync），成功后才允许重新连接并恢复写。 */
	async onForeground(): Promise<boolean> {
		const ok = await this.hooks.onResync()
		if (!ok) { this.setState('reconnecting'); return false }
		this.attempt = 0
		this.setState('connecting')
		return true
	}
	stop(): void { this.setState('stopped') }
}
