import { describeFailure } from './mobile-errors'
import type { MobileFailure } from './mobile-errors'
import { canStartMobileWrite } from './mobile-view-state'
import type { MobileConnectionGate } from './mobile-view-state'

type GateListener = (gate: MobileConnectionGate) => void

let currentGate: MobileConnectionGate = 'unauthenticated'
const listeners: GateListener[] = []

export function getMobileConnectionGate(): MobileConnectionGate {
	return currentGate
}

export function isMobileWriteAllowed(): boolean {
	return canStartMobileWrite(currentGate)
}

export function setMobileConnectionGate(gate: MobileConnectionGate): void {
	if (currentGate === gate) return
	currentGate = gate
	for (const listener of listeners.slice()) {
		try {
			listener(gate)
		} catch (_error) {
			// 观察者异常不得影响连接状态本身。
		}
	}
}

export function subscribeMobileConnectionGate(listener: GateListener): () => void {
	listeners.push(listener)
	return () => {
		const index = listeners.indexOf(listener)
		if (index >= 0) listeners.splice(index, 1)
	}
}

/**
 * 写入前的统一闸门：只有认证并刷新成功后的 ready 才允许发出写请求。
 * 返回值只使用稳定错误码，不暴露连接细节或令牌。
 */
export function mobileWriteBlockedFailure(): MobileFailure | null {
	if (currentGate === 'ready') return null
	if (currentGate === 'offline') return describeFailure('NETWORK_ERROR')
	if (currentGate === 'refreshing') return describeFailure('CONNECTION_REFRESHING')
	return describeFailure('UNAUTHENTICATED')
}
