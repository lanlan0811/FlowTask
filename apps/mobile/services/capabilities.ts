import {
	MOBILE_CAPABILITY_CATALOG as SHARED_CAPABILITY_CATALOG,
	findMobileCapabilityDefinition,
	isMobileCapability as sharedIsMobileCapability,
	parseMobileCapabilityList
} from '../contracts/mobile-contracts'

/** 能力目录来自共享契约镜像；页面使用的标签与说明也随唯一来源冻结。 */
export const MOBILE_CAPABILITY_CATALOG = SHARED_CAPABILITY_CATALOG

export type MobileCapability = (typeof MOBILE_CAPABILITY_CATALOG)[number]['id']
export type MobileCapabilityInfo = (typeof MOBILE_CAPABILITY_CATALOG)[number]

export function isMobileCapability(value: unknown): value is MobileCapability {
	return sharedIsMobileCapability(value)
}

export function getMobileCapabilityInfo(value: string): MobileCapabilityInfo | null {
	return findMobileCapabilityDefinition(value)
}

export function parseCapabilityList(value: unknown, requireInherent: boolean): MobileCapability[] | null {
	return parseMobileCapabilityList(value, requireInherent)
}
