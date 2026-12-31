export const SESSION_VAULT_KEY = 'session.v1'
export const APP_SECURITY_VAULT_KEY = 'app.security.v1'
export const APP_PREFERENCES_VAULT_KEY = 'app.preferences.v1'
export const MOBILE_CACHE_VAULT_KEY = 'mobile.cache.v2'
export const LEGACY_MOBILE_CACHE_VAULT_KEY = 'mobile.cache.v1'
export const NOTIFICATIONS_STATE_VAULT_KEY = 'notifications.state.v1'

/** 解除配对或撤销设备时必须清除的记录；应用锁与用户偏好不在其中。 */
export const SESSION_OWNED_VAULT_KEYS = [
	SESSION_VAULT_KEY,
	MOBILE_CACHE_VAULT_KEY,
	LEGACY_MOBILE_CACHE_VAULT_KEY,
	NOTIFICATIONS_STATE_VAULT_KEY
] as const

/** 用户显式“清除全部凭证”时使用；普通清缓存与断开配对不得调用。 */
export const ALL_MOBILE_VAULT_KEYS = [
	...SESSION_OWNED_VAULT_KEYS,
	APP_SECURITY_VAULT_KEY,
	APP_PREFERENCES_VAULT_KEY
] as const
