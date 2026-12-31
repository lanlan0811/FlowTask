import { describeFailure, shouldClearCredentials, withFailureAction, withFailureMessage } from './mobile-errors'
import type { MobileFailure } from './mobile-errors'
import type { MobileApi } from './mobile-api'
import { MINIMUM_DESKTOP_VERSION } from '../config/mobile'
import { isDesktopVersionSupported } from './desktop-compatibility'
import type { SessionSummary, StoredSession } from './models'
import { summarizeSession } from './models'
import {
	clearStoredSession,
	loadStoredSession,
	saveStoredSession,
	type SecureVault
} from './session-vault'
import { clearMobileCache } from './mobile-cache-store'
import { pruneOfflineCacheForPermissions } from './mobile-offline-cache'

export interface SessionServiceDeps {
	api: MobileApi
	vault: SecureVault
	now?: () => number
}

export type SessionVerificationOutcome =
	| { status: 'verified'; session: StoredSession }
	| {
			status: 'unverified'
			failure: MobileFailure
			session: StoredSession | null
			sessionCleared: boolean
	  }

export interface SessionViewState {
	status: 'connected' | 'offline' | 'unpaired'
	summary: SessionSummary | null
	failure: MobileFailure | null
	/** 离线冷启动时，仅临时网络失败、凭证未过期且存在可读缓存才为 true。 */
	readOnly?: boolean
}

export interface RevocationOutcome {
	revokedConfirmed: boolean
	sessionCleared: boolean
	failure: MobileFailure | null
}

function nowMs(deps: SessionServiceDeps): number {
	return deps.now !== undefined ? deps.now() : Date.now()
}

function failVerification(
	deps: SessionServiceDeps,
	session: StoredSession,
	failure: MobileFailure
): SessionVerificationOutcome {
	if (!shouldClearCredentials(failure.code)) {
		return {
			status: 'unverified',
			failure: withFailureAction(failure, 'retry_verify'),
			session,
			sessionCleared: false
		}
	}
	const cleared = clearStoredSession(deps.vault)
	if (!cleared) {
		return {
			status: 'unverified',
			failure: describeFailure('VAULT_CLEAR_FAILED'),
			session,
			sessionCleared: false
		}
	}
	return {
		status: 'unverified',
		failure: withFailureAction(failure, 'rescan'),
		session: null,
		sessionCleared: true
	}
}

/**
 * 重连/配对后验证：先重新认证并读取 /connection 与 /device，通过后才更新最后同步时间。
 * 网络/服务暂不可用保留已加密凭证；撤销、凭证失效、固定身份/TLS 失败则 fail closed 清除。
 */
export async function verifyStoredSession(
	deps: SessionServiceDeps,
	session: StoredSession
): Promise<SessionVerificationOutcome> {
	const connectionResult = await deps.api.getConnection(session.connection, session.token)
	if (!connectionResult.ok) {
		return failVerification(deps, session, connectionResult.failure)
	}
	const connection = connectionResult.value
	if (connection.serverId !== session.connection.serverId) {
		return failVerification(deps, session, describeFailure('IDENTITY_MISMATCH'))
	}
	if (!isDesktopVersionSupported(connection.desktopVersion)) {
		const incompatible = withFailureMessage(
			describeFailure('VERSION_UNSUPPORTED'),
			'桌面端版本过低',
			`FlowTask 移动端 1.0.0 需要桌面端 ${MINIMUM_DESKTOP_VERSION} 或更高版本。请先升级桌面端，再返回本页重新验证连接。`,
			'retry_verify'
		)
		return failVerification(deps, session, incompatible)
	}

	const deviceResult = await deps.api.getDevice(session.connection, session.token)
	if (!deviceResult.ok) {
		return failVerification(deps, session, deviceResult.failure)
	}
	const snapshot = deviceResult.value
	if (snapshot.server.serverId !== connection.serverId ||
		snapshot.device.id !== session.device.id) {
		return failVerification(deps, session, describeFailure('IDENTITY_MISMATCH'))
	}

	const updated: StoredSession = {
		schemaVersion: 1,
		connection: { ...session.connection },
		token: session.token,
		device: { ...snapshot.device },
		permissions: [...snapshot.permissions],
		server: { ...snapshot.server },
		pairedAt: session.pairedAt,
		lastSyncAt: new Date(nowMs(deps)).toISOString()
	}
	if (!saveStoredSession(deps.vault, updated)) {
		return {
			status: 'unverified',
			failure: describeFailure('VAULT_UNAVAILABLE'),
			session: updated,
			sessionCleared: false
		}
	}
	if (!pruneOfflineCacheForPermissions(deps.vault, updated, nowMs(deps))) {
		clearMobileCache(deps.vault)
	}
	return { status: 'verified', session: updated }
}

export async function verifyStoredSessionInVault(deps: SessionServiceDeps): Promise<SessionViewState> {
	const loaded = loadStoredSession(deps.vault)
	if (loaded.corrupted) {
		return {
			status: 'unpaired',
			summary: null,
			failure: describeFailure('VAULT_CORRUPTED')
		}
	}
	if (loaded.session === null) {
		if (loaded.unavailable === true) {
			return { status: 'offline', summary: null, failure: describeFailure('VAULT_UNAVAILABLE') }
		}
		return { status: 'unpaired', summary: null, failure: null }
	}
	const result = await verifyStoredSession(deps, loaded.session)
	if (result.status === 'verified') {
		return {
			status: 'connected',
			summary: summarizeSession(result.session),
			failure: null
		}
	}
	if (result.session === null) {
		return { status: 'unpaired', summary: null, failure: result.failure }
	}
	return {
		status: 'offline',
		summary: summarizeSession(result.session),
		failure: result.failure
	}
}

/**
 * 撤销当前设备：无论桌面端是否确认，都清除本机凭证；未确认时明确提示用户到桌面端核验，
 * 绝不把网络失败报告为“已撤销成功”。
 */
export async function revokeStoredSession(
	deps: SessionServiceDeps,
	session: StoredSession
): Promise<RevocationOutcome> {
	const result = await deps.api.revokeSelf(session.connection, session.token)
	const cleared = clearStoredSession(deps.vault)
	if (result.ok) {
		if (!cleared) {
			return {
				revokedConfirmed: true,
				sessionCleared: false,
				failure: describeFailure('VAULT_CLEAR_FAILED')
			}
		}
		return { revokedConfirmed: true, sessionCleared: true, failure: null }
	}
	if (result.failure.code === 'DEVICE_REVOKED') {
		if (!cleared) {
			return {
				revokedConfirmed: true,
				sessionCleared: false,
				failure: describeFailure('VAULT_CLEAR_FAILED')
			}
		}
		return { revokedConfirmed: true, sessionCleared: true, failure: null }
	}
	if (!cleared) {
		return {
			revokedConfirmed: false,
			sessionCleared: false,
			failure: describeFailure('VAULT_CLEAR_FAILED')
		}
	}
	const failure = result.failure.code === 'UNAUTHENTICATED'
		? withFailureMessage(
				result.failure,
				'无法确认桌面端撤销',
				'设备凭证已失效或未被桌面端接受；本机凭证已清除。请在桌面端“设置 → 移动端访问”核验并移除该设备。',
				'rescan'
			)
		: withFailureMessage(
				result.failure,
				'无法确认桌面端撤销',
				'本机凭证已清除，但未收到桌面端撤销确认。请在桌面端“设置 → 移动端访问”核验并移除该设备。',
				'rescan'
			)
	return { revokedConfirmed: false, sessionCleared: true, failure }
}
