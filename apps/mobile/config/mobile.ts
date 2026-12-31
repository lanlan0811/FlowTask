import {
	MOBILE_API_PREFIX as CONTRACT_API_PREFIX,
	MOBILE_API_VERSION as CONTRACT_API_VERSION
} from '../contracts/mobile-contracts'

export const MOBILE_APP_VERSION = '1.2.2'
/** 移动端 1.2.2 继续依赖桌面端 2.7.0 起的移动访问兼容实现。 */
export const MINIMUM_DESKTOP_VERSION = '2.7.0'
/** API 版本与基础路径的唯一来源是共享契约；这里只保留应用自身版本。 */
export const MOBILE_API_VERSION = CONTRACT_API_VERSION
export const MOBILE_API_PREFIX = CONTRACT_API_PREFIX
