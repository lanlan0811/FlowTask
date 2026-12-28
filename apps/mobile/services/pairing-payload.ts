import { MOBILE_API_VERSION } from '../config/mobile'
import { describeFailure } from './mobile-errors'
import type { Result } from './result'
import {
	isFingerprint,
	isOpaqueSecret,
	isPlainObject,
	isPrivateIPv4,
	isUuid
} from './validation'

export interface PairingPayload {
	host: string
	port: number
	apiVersion: number
	serverId: string
	challengeId: string
	challengeSecret: string
	caFingerprint: string
}

const PAIRING_QR_MAX_LENGTH = 4096
const EXACT_KEYS = 'apiVersion,caFingerprint,challengeId,challengeSecret,host,port,serverId'

function invalidQr(): Result<PairingPayload> {
	return { ok: false, failure: describeFailure('INVALID_QR') }
}

/**
 * 严格解析桌面端本地二维码。额外字段、公网/回环地址、伪造端口和旧版本均在联网前拒绝。
 * 解析失败时错误里不包含原始载荷或 challengeSecret。
 */
export function parsePairingQr(raw: string): Result<PairingPayload> {
	if (typeof raw !== 'string' || raw.length === 0 || raw.length > PAIRING_QR_MAX_LENGTH) {
		return invalidQr()
	}
	let parsed: unknown
	try {
		parsed = JSON.parse(raw)
	} catch (_error) {
		return invalidQr()
	}
	if (!isPlainObject(parsed)) return invalidQr()

	const version = parsed['apiVersion']
	if (typeof version === 'number' && Number.isInteger(version) && version !== MOBILE_API_VERSION) {
		return { ok: false, failure: describeFailure('VERSION_UNSUPPORTED') }
	}
	if (version !== MOBILE_API_VERSION) return invalidQr()

	const actualKeys = Object.keys(parsed).sort().join(',')
	if (actualKeys !== EXACT_KEYS) return invalidQr()

	const host = parsed['host']
	const port = parsed['port']
	const serverId = parsed['serverId']
	const challengeId = parsed['challengeId']
	const challengeSecret = parsed['challengeSecret']
	const caFingerprint = parsed['caFingerprint']
	if (!isPrivateIPv4(host) ||
		typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535 ||
		!isUuid(serverId) ||
		!isUuid(challengeId) ||
		!isOpaqueSecret(challengeSecret) ||
		!isFingerprint(caFingerprint)) {
		return invalidQr()
	}
	return {
		ok: true,
		value: {
			host,
			port,
			apiVersion: MOBILE_API_VERSION,
			serverId,
			challengeId,
			challengeSecret,
			caFingerprint
		}
	}
}
