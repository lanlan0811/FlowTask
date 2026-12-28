import {
	validateMobilePairingQrString,
	type MobilePairingQrPayload
} from '../contracts/mobile-contracts'
import { describeFailure } from './mobile-errors'
import type { Result } from './result'

export type PairingPayload = MobilePairingQrPayload

function invalidQr(versionUnsupported: boolean): Result<PairingPayload> {
	return {
		ok: false,
		failure: describeFailure(versionUnsupported ? 'VERSION_UNSUPPORTED' : 'INVALID_QR')
	}
}

/**
 * 严格解析桌面端本地二维码。额外字段、公网/回环地址、伪造端口和旧版本均在联网前拒绝。
 * 规则来自共享契约，失败结果不包含原始载荷或 challengeSecret。
 */
export function parsePairingQr(raw: string): Result<PairingPayload> {
	const parsed = validateMobilePairingQrString(raw)
	if (parsed.ok) return { ok: true, value: parsed.value }
	let versionUnsupported = false
	for (let index = 0; index < parsed.issues.length; index++) {
		if (parsed.issues[index].code === 'UNSUPPORTED_VERSION') {
			versionUnsupported = true
			break
		}
	}
	return invalidQr(versionUnsupported)
}
