import { describeFailure, isTransientPollingFailure, withFailureMessage } from './mobile-errors'
import type { MobileFailure } from './mobile-errors'
import type { MobileApi } from './mobile-api'
import type { DeviceIdentity, MobileDevice, SessionSummary, StoredSession } from './models'
import { summarizeSession } from './models'
import { parsePairingQr, type PairingPayload } from './pairing-payload'
import { saveStoredSession, type SecureVault } from './session-vault'
import { verifyStoredSession } from './session-service'
import { isSafeText } from './validation'

export type PairingStage =
	| 'verifying'
	| 'waiting_approval'
	| 'saving'
	| 'checking'
	| 'success'
	| 'error'

export interface PairingTarget {
	host: string
	port: number
	serverId: string
}

export interface PairingProgress {
	stage: PairingStage
	target: PairingTarget | null
	expiresAt: string
	notice: string
	failure: MobileFailure | null
	sessionSaved: boolean
	summary: SessionSummary | null
}

export type PairingOutcome =
	| { status: 'success'; summary: SessionSummary }
	| { status: 'cancelled' }
	| {
			status: 'error'
			failure: MobileFailure
			sessionSaved: boolean
			summary: SessionSummary | null
	  }

export interface PairingFlow {
	begin(
		rawQr: string,
		device: DeviceIdentity,
		onChange: (progress: PairingProgress) => void
	): Promise<PairingOutcome>
	cancelCurrent(): void
}

export interface PairingFlowDeps {
	api: MobileApi
	vault: SecureVault
	now?: () => number
	sleep?: (milliseconds: number) => Promise<void>
}

const INITIAL_POLL_DELAY_MS = 1500
const MAX_POLL_DELAY_MS = 4000

function defaultSleep(milliseconds: number): Promise<void> {
	const bounded = milliseconds < 0 ? 0 : milliseconds
	return new Promise<void>((resolve) => {
		setTimeout(() => resolve(), bounded)
	})
}

function toTarget(payload: PairingPayload): PairingTarget {
	return { host: payload.host, port: payload.port, serverId: payload.serverId }
}

function approvedDeviceSummary(
	payload: PairingPayload,
	approvedDevice: MobileDevice,
	approvedPermissions: SessionSummary['permissions']
): SessionSummary {
	return {
		connection: {
			host: payload.host,
			port: payload.port,
			apiVersion: payload.apiVersion,
			serverId: payload.serverId,
			caFingerprint: payload.caFingerprint
		},
		device: { ...approvedDevice },
		permissions: [...approvedPermissions],
		server: {
			serverId: payload.serverId,
			serverName: '',
			apiVersion: payload.apiVersion,
			desktopVersion: ''
		},
		pairedAt: '',
		lastSyncAt: ''
	}
}

export function createPairingFlow(deps: PairingFlowDeps): PairingFlow {
	const now = deps.now ?? (() => Date.now())
	const sleep = deps.sleep ?? defaultSleep
	let activeRun = 0

	async function begin(
		rawQr: string,
		device: DeviceIdentity,
		onChange: (progress: PairingProgress) => void
	): Promise<PairingOutcome> {
		const runId = activeRun + 1
		activeRun = runId
		const isCancelled = (): boolean => runId !== activeRun
		const emit = (progress: PairingProgress): void => {
			if (isCancelled()) return
			try {
				onChange(progress)
			} catch (_error) {
				// UI 回调异常不得中止已经开始的配对；配对结果仍通过返回值与安全存储状态确认。
			}
		}
		const emitFinal = (progress: PairingProgress): void => {
			try {
				onChange(progress)
			} catch (_error) {
				// 同上，不向调用方暴露 UI 回调异常。
			}
		}

		if (device.platform !== 'android' ||
			!isSafeText(device.name, 1, 80) ||
			!isSafeText(device.appVersion, 1, 32)) {
			const failure = withFailureMessage(
				describeFailure('VALIDATION_ERROR'),
				'设备名称无效',
				'请输入 1–80 个可见字符的设备名称，它将显示在桌面端的配对审批中。',
				'edit_device'
			)
			emitFinal({
				stage: 'error',
				target: null,
				expiresAt: '',
				notice: '',
				failure,
				sessionSaved: false,
				summary: null
			})
			return { status: 'error', failure, sessionSaved: false, summary: null }
		}

		const parsed = parsePairingQr(rawQr)
		if (!parsed.ok) {
			emit({
				stage: 'error',
				target: null,
				expiresAt: '',
				notice: '',
				failure: parsed.failure,
				sessionSaved: false,
				summary: null
			})
			return { status: 'error', failure: parsed.failure, sessionSaved: false, summary: null }
		}
		const payload = parsed.value
		const connection = {
			host: payload.host,
			port: payload.port,
			apiVersion: payload.apiVersion,
			serverId: payload.serverId,
			caFingerprint: payload.caFingerprint
		}
		const target = toTarget(payload)

		emit({
			stage: 'verifying',
			target,
			expiresAt: '',
			notice: '',
			failure: null,
			sessionSaved: false,
			summary: null
		})
		const created = await deps.api.submitPairing(
			connection,
			payload.challengeId,
			payload.challengeSecret,
			device
		)
		if (isCancelled()) return { status: 'cancelled' }
		if (!created.ok) {
			emit({
				stage: 'error',
				target,
				expiresAt: '',
				notice: '',
				failure: created.failure,
				sessionSaved: false,
				summary: null
			})
			return { status: 'error', failure: created.failure, sessionSaved: false, summary: null }
		}

		let expiresAt = created.value.expiresAt
		let notice = ''
		let pollDelayMs = INITIAL_POLL_DELAY_MS
		while (true) {
			if (isCancelled()) return { status: 'cancelled' }
			let remainingMs = Date.parse(expiresAt) - now()
			if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
				const failure = describeFailure('PAIRING_EXPIRED')
				emit({
					stage: 'error',
					target,
					expiresAt,
					notice: '',
					failure,
					sessionSaved: false,
					summary: null
				})
				return { status: 'error', failure, sessionSaved: false, summary: null }
			}

			emit({
				stage: 'waiting_approval',
				target,
				expiresAt,
				notice,
				failure: null,
				sessionSaved: false,
				summary: null
			})
			if (isCancelled()) return { status: 'cancelled' }
			const claimed = await deps.api.claimPairing(
				connection,
				created.value.requestId,
				created.value.pollSecret
			)
			if (isCancelled()) return { status: 'cancelled' }
			if (claimed.ok) {
				if (claimed.value.status === 'pending_approval') {
					expiresAt = claimed.value.expiresAt
					notice = ''
					remainingMs = Date.parse(expiresAt) - now()
					if (!Number.isFinite(remainingMs) || remainingMs <= 0) continue
					await sleep(Math.min(pollDelayMs, remainingMs))
					pollDelayMs = Math.min(pollDelayMs + 750, MAX_POLL_DELAY_MS)
					continue
				}
				return await commitApproved(payload, target, claimed.value, emitFinal)
			}

			const failure = claimed.failure
			remainingMs = Date.parse(expiresAt) - now()
			if (!Number.isFinite(remainingMs) || remainingMs <= 0) continue
			if (failure.code === 'RATE_LIMITED') {
				notice = failure.title + '：' + failure.message
				await sleep(Math.min(remainingMs, failure.retryAfterSeconds * 1000))
				continue
			}
			if (isTransientPollingFailure(failure.code)) {
				notice = failure.title + '：' + failure.message
				await sleep(Math.min(remainingMs, MAX_POLL_DELAY_MS))
				continue
			}
			emit({
				stage: 'error',
				target,
				expiresAt,
				notice: '',
				failure,
				sessionSaved: false,
				summary: null
			})
			return { status: 'error', failure, sessionSaved: false, summary: null }
		}
	}

	async function commitApproved(
		payload: PairingPayload,
		target: PairingTarget,
		approved: {
			status: 'approved'
			deviceId: string
			token: string
			device: MobileDevice
			permissions: SessionSummary['permissions']
			expiresAt: string
		},
		emitFinal: (progress: PairingProgress) => void
	): Promise<PairingOutcome> {
		emitFinal({
			stage: 'saving',
			target,
			expiresAt: approved.expiresAt,
			notice: '',
			failure: null,
			sessionSaved: false,
			summary: null
		})
		const pairedAt = new Date(now()).toISOString()
		const initial: StoredSession = {
			schemaVersion: 1,
			connection: {
				host: payload.host,
				port: payload.port,
				apiVersion: payload.apiVersion,
				serverId: payload.serverId,
				caFingerprint: payload.caFingerprint
			},
			token: approved.token,
			device: { ...approved.device },
			permissions: [...approved.permissions],
			server: {
				serverId: payload.serverId,
				serverName: '',
				apiVersion: payload.apiVersion,
				desktopVersion: ''
			},
			pairedAt,
			lastSyncAt: ''
		}
		if (!saveStoredSession(deps.vault, initial)) {
			const failure = describeFailure('VAULT_UNAVAILABLE')
			emitFinal({
				stage: 'error',
				target,
				expiresAt: approved.expiresAt,
				notice: '',
				failure,
				sessionSaved: false,
				summary: null
			})
			return { status: 'error', failure, sessionSaved: false, summary: null }
		}
		emitFinal({
			stage: 'checking',
			target,
			expiresAt: approved.expiresAt,
			notice: '',
			failure: null,
			sessionSaved: true,
			summary: approvedDeviceSummary(payload, approved.device, approved.permissions)
		})
		const verified = await verifyStoredSession(
			{ api: deps.api, vault: deps.vault, now },
			initial
		)
		if (verified.status === 'verified') {
			const summary = summarizeSession(verified.session)
			emitFinal({
				stage: 'success',
				target,
				expiresAt: verified.session.device.expiresAt,
				notice: '',
				failure: null,
				sessionSaved: true,
				summary
			})
			return { status: 'success', summary }
		}
		const summary = verified.session === null ? null : summarizeSession(verified.session)
		emitFinal({
			stage: 'error',
			target,
			expiresAt: approved.expiresAt,
			notice: '',
			failure: verified.failure,
			sessionSaved: verified.session !== null,
			summary
		})
		return {
			status: 'error',
			failure: verified.failure,
			sessionSaved: verified.session !== null,
			summary
		}
	}

	return {
		begin,
		cancelCurrent(): void {
			activeRun += 1
		}
	}
}
