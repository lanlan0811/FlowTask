import type { MobileFailure } from './mobile-errors'

export type Result<T> =
	| { ok: true; value: T }
	| { ok: false; failure: MobileFailure }
