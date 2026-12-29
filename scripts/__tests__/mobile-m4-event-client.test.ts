import { describe, expect, it, vi } from 'vitest'
import { MobileEventClient, nextMobileReconnectDelay } from '../../apps/mobile/services/mobile-event-client'
import { MobileQueryCache } from '../../apps/mobile/services/mobile-query-cache'
import type { MobileEventClientState, MobileEventClientHooks } from '../../apps/mobile/services/mobile-event-client'

function hooks(): MobileEventClientHooks & { states: MobileEventClientState[]; invalidated: string[]; resync: ReturnType<typeof vi.fn> } {
	return {
		states: [],
		invalidated: [],
		resync: vi.fn(async () => true),
		onInvalidate(eventName: string) { this.invalidated.push(eventName) },
		onResync() { return this.resync() },
		onState(state: MobileEventClientState) { this.states.push(state) }
	}
}
const EVENT_ID = '11111111-1111-4111-8111-111111111111'
const RESOURCE_ID = '22222222-2222-4222-8222-222222222222'
const valid = (eventId: string, type: string = 'task.changed'): string => JSON.stringify({ eventId, type, resourceType: 'task', resourceId: RESOURCE_ID, occurredAt: '2026-12-29T12:00:00.000Z' })

describe('M4-01 前台 WSS 客户端状态机与重连', () => {
	it('指数退避有封顶与上限；撤销/权限关闭不重连', () => {
		expect(nextMobileReconnectDelay(0)).toBe(1000)
		expect(nextMobileReconnectDelay(1)).toBe(2000)
		expect(nextMobileReconnectDelay(5)).toBe(30000)
		expect(nextMobileReconnectDelay(6)).toBe(-1)
		const h = hooks()
		const c = new MobileEventClient(new MobileQueryCache(), h)
		expect(c.onClosed(4401)).toBe(-1)
		expect(c.getState()).toBe('revoked')
		expect(c.onClosed(4403)).toBe(-1)
		expect(c.onClosed(1006)).toBe(1000)
		expect(c.getState()).toBe('reconnecting')
		c.onOpen()
		expect(c.getState()).toBe('open')
	})
	it('通知只做失效；重复 eventId 去重；无效 JSON/校验失败丢弃；不影响已有缓存滚动位置', () => {
		const cache = new MobileQueryCache()
		cache.set('tasks:list', { items: [1] }, 1000)
		const h = hooks()
		const c = new MobileEventClient(cache, h)
		const first = c.onMessage(valid(EVENT_ID))
		expect(first).not.toBeNull()
		expect(h.invalidated).toEqual(['task.changed'])
		expect(cache.read('tasks:list', 1000, 999999)).toBeNull()
		expect(c.onMessage(valid(EVENT_ID))).toBeNull()
		expect(h.invalidated.length).toBe(1)
		expect(c.onMessage('{bad')).toBeNull()
		expect(c.onMessage(JSON.stringify({ eventId: 'x' }))).toBeNull()
	})
	it('回前台先 onResync 成功才恢复连接；失败保持重连态；达到上限 stop', async () => {
		const h = hooks()
		const c = new MobileEventClient(new MobileQueryCache(), h)
		const ok = await c.onForeground()
		expect(ok).toBe(true)
		expect(h.resync).toHaveBeenCalledTimes(1)
		expect(c.getState()).toBe('connecting')
		h.resync.mockResolvedValue(false)
		expect(await c.onForeground()).toBe(false)
		expect(c.getState()).toBe('reconnecting')
		c.stop()
		expect(c.getState()).toBe('stopped')
		for (let i = 0; i < 6; i++) expect(c.onClosed(1006)).toBeGreaterThan(0)
		expect(c.onClosed(1006)).toBe(-1)
		expect(c.getState()).toBe('stopped')
	})
})
