import {
	hasMobileControlCharacters,
	isMobileFingerprint,
	isMobileIsoDateTime,
	isMobileOpaqueSecret,
	isMobilePlainObject,
	isMobilePrivateIPv4,
	isMobileSafeText,
	isMobileUuid,
	normalizeMobileDeviceName
} from '../contracts/mobile-contracts'

/**
 * M1 业务层使用的校验入口；实现全部委托给共享契约镜像，避免双端规则漂移。
 * 业务页面与网络层继续通过本文件引用，不直接接触契约细节。
 */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
	return isMobilePlainObject(value)
}

export function isUuid(value: unknown): value is string {
	return isMobileUuid(value)
}

export function isOpaqueSecret(value: unknown): value is string {
	return isMobileOpaqueSecret(value)
}

export function isFingerprint(value: unknown): value is string {
	return isMobileFingerprint(value)
}

export function isPrivateIPv4(value: unknown): value is string {
	return isMobilePrivateIPv4(value)
}

export function isIsoDate(value: unknown): value is string {
	return isMobileIsoDateTime(value)
}

export function isSafeText(value: unknown, minLength: number, maxLength: number): value is string {
	return isMobileSafeText(value, minLength, maxLength)
}

/** 去除设备名中的控制字符并限制长度；与管理端校验保持一致，不改动普通可见字符。 */
export function normalizeDeviceName(value: string): string {
	return normalizeMobileDeviceName(value)
}

export function hasControlCharacters(value: string): boolean {
	return hasMobileControlCharacters(value)
}
