import type { MobileConnectionGate } from './mobile-view-state'
import { canStartMobileWrite } from './mobile-view-state'

export interface MobileSessionRecoveryDeps {
	/** 重新认证并读取 /connection、/device 的既有实现（verifyStoredSessionInVault）。 */
	verify(): Promise<{ status: 'connected' | 'offline' | 'unpaired' }>
	/** 认证通过后刷新关键查询；只有刷新成功才允许恢复写。 */
	refresh(): Promise<boolean>
	onGateChange(gate: MobileConnectionGate): void
}

export interface MobileSessionRecoveryResult {
	gate: MobileConnectionGate
	canWrite: boolean
}

/**
 * 恢复连接/回前台顺序：先 verify（重新认证）→ 再 refresh（刷新关键数据）→ 才是 ready。
 * 任一步失败都保持不可写，绝不进入离线写队列，也不在未认证时自动提交。
 */
export async function recoverMobileSession(
	deps: MobileSessionRecoveryDeps
): Promise<MobileSessionRecoveryResult> {
	deps.onGateChange('refreshing')
	const verified = await deps.verify()
	if (verified.status !== 'connected') {
		const gate: MobileConnectionGate = verified.status === 'offline' ? 'offline' : 'unauthenticated'
		deps.onGateChange(gate)
		return { gate, canWrite: canStartMobileWrite(gate) }
	}
	const refreshed = await deps.refresh()
	if (!refreshed) {
		deps.onGateChange('offline')
		return { gate: 'offline', canWrite: false }
	}
	deps.onGateChange('ready')
	return { gate: 'ready', canWrite: true }
}

export function enterOfflineGate(deps: { onGateChange(gate: MobileConnectionGate): void }): void {
	deps.onGateChange('offline')
}

export function enterUnauthenticatedGate(deps: { onGateChange(gate: MobileConnectionGate): void }): void {
	deps.onGateChange('unauthenticated')
}
