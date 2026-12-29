import { MOBILE_API_PREFIX } from '../config/mobile'
import { describeFailure, withFailureAction } from './mobile-errors'
import type { MobileFailure } from './mobile-errors'
import type { SecureConnection } from './models'
import type { Result } from './result'
import { isFingerprint, isOpaqueSecret, isPlainObject, isPrivateIPv4 } from './validation'

export interface SecureHttpsTransport {
	request(requestJson: string): Promise<string>
}

export type SecureHttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE'

export interface SecureRequestInput {
	connection: SecureConnection
	method: SecureHttpMethod
	path: string
	token?: string
	body?: unknown
	idempotencyKey?: string
}

export interface HttpResponse {
	status: number
	body: string
	requestId: string
	retryAfterSeconds: number
}

export interface JsonHttpResponse {
	status: number
	value: unknown
	requestId: string
}

export interface SecureHttpClient {
	send(input: SecureRequestInput): Promise<Result<HttpResponse>>
	requestJson(input: SecureRequestInput): Promise<Result<JsonHttpResponse>>
}

type NativeEnvelope =
	| { ok: true; status: number; body: string; requestId: string; retryAfterSeconds: number }
	| { ok: false; error: string }

interface ErrorEnvelope {
	code: string
	requestId: string
	retryAfterSeconds: number
}

const REQUEST_TIMEOUT_MS = 12000
const MAX_REQUEST_PATH_LENGTH = 512

function validRequestPath(path: string): boolean {
	if (path.length < MOBILE_API_PREFIX.length + 2 || path.length > MAX_REQUEST_PATH_LENGTH) return false
	if (!path.startsWith(MOBILE_API_PREFIX + '/')) return false
	const queryIndex = path.indexOf('?')
	if (queryIndex === path.length - 1) return false
	for (let index = 0; index < path.length; index++) {
		const code = path.charCodeAt(index)
		if (code <= 32 || code === 35 || code === 127) return false
		// 只允许一个查询字符串分隔符；查询值由 toQuery 经 encodeURIComponent 生成。
		if (code === 63 && index !== queryIndex) return false
	}
	return true
}

function validRequestId(value: unknown): value is string {
	return typeof value === 'string' && /^[A-Za-z0-9_-]{0,100}$/.test(value) && value.length <= 100
}

function isNativeEnvelope(value: unknown): value is NativeEnvelope {
	if (!isPlainObject(value) || typeof value['ok'] !== 'boolean') return false
	if (value['ok'] === false) {
		return typeof value['error'] === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(value['error'])
	}
	const status = value['status']
	const body = value['body']
	const requestId = value['requestId']
	const retryAfter = value['retryAfterSeconds']
	if (typeof status !== 'number' || !Number.isInteger(status) || status < 100 || status > 599) return false
	if (typeof body !== 'string') return false
	if (!validRequestId(requestId)) return false
	if (retryAfter !== undefined &&
		(typeof retryAfter !== 'number' || !Number.isInteger(retryAfter) ||
			retryAfter < 0 || retryAfter > 86400)) {
		return false
	}
	return true
}

export function parseNativeEnvelope(raw: string): NativeEnvelope {
	let parsed: unknown
	try {
		parsed = JSON.parse(raw)
	} catch (_error) {
		return { ok: false, error: 'INVALID_RESPONSE' }
	}
	if (!isNativeEnvelope(parsed)) return { ok: false, error: 'INVALID_RESPONSE' }
	if (parsed.ok) {
		return {
			ok: true,
			status: parsed.status,
			body: parsed.body,
			requestId: parsed.requestId,
			retryAfterSeconds: parsed.retryAfterSeconds ?? 0
		}
	}
	return parsed
}

function parseErrorEnvelope(body: string): ErrorEnvelope | null {
	let parsed: unknown
	try {
		parsed = JSON.parse(body)
	} catch (_error) {
		return null
	}
	if (!isPlainObject(parsed) || !isPlainObject(parsed['error'])) return null
	const error = parsed['error']
	const code = error['code']
	if (typeof code !== 'string' || !/^[A-Z][A-Z0-9_]{1,63}$/.test(code)) return null
	const requestId = typeof error['requestId'] === 'string' ? error['requestId'] : ''
	let retryAfterSeconds = 0
	if (isPlainObject(error['details'])) {
		const retry = error['details']['retryAfterSeconds']
		if (typeof retry === 'number' && Number.isFinite(retry) && retry > 0 && retry <= 86400) {
			retryAfterSeconds = Math.ceil(retry)
		}
	}
	return {
		code,
		requestId: validRequestId(requestId) ? requestId : '',
		retryAfterSeconds
	}
}

function fallbackErrorCode(status: number): string {
	if (status === 401) return 'UNAUTHENTICATED'
	if (status === 403) return 'INSUFFICIENT_PERMISSION'
	if (status === 404) return 'NOT_FOUND'
	if (status === 410) return 'PAIRING_EXPIRED'
	if (status === 426) return 'VERSION_UNSUPPORTED'
	if (status === 429) return 'RATE_LIMITED'
	if (status === 503) return 'HOST_UNAVAILABLE'
	if (status === 504) return 'RESULT_UNCERTAIN'
	return 'CORE_OPERATION_FAILED'
}

function invalidResponseFailure(): MobileFailure {
	return describeFailure('INVALID_RESPONSE')
}

/**
 * 唯一业务网络出口：仅调用固定 CA 的 UTS HTTPS 接口，严格限制目标、路径与方法，
 * Token 只放在 Authorization 头中，绝不进入 URL、日志或存储。
 */
export function createSecureHttpClient(transport: SecureHttpsTransport): SecureHttpClient {
	async function send(input: SecureRequestInput): Promise<Result<HttpResponse>> {
		const connection = input.connection
		if (!isPrivateIPv4(connection.host) ||
			!Number.isInteger(connection.port) || connection.port < 1 || connection.port > 65535 ||
			connection.apiVersion !== 1 ||
			!isFingerprint(connection.caFingerprint) ||
			!validRequestPath(input.path)) {
			return { ok: false, failure: describeFailure('SECURITY_BLOCKED') }
		}
		if (input.token !== undefined && !isOpaqueSecret(input.token)) {
			return { ok: false, failure: describeFailure('UNAUTHENTICATED') }
		}
		if (input.body !== undefined && input.method !== 'POST' && input.method !== 'PATCH' && input.method !== 'DELETE') {
			return { ok: false, failure: describeFailure('SECURITY_BLOCKED') }
		}

		const headers: Array<{ name: string; value: string }> = [
			{ name: 'Accept', value: 'application/json' }
		]
		if (input.token !== undefined) {
			headers.push({ name: 'Authorization', value: 'Bearer ' + input.token })
		}
		if (input.idempotencyKey !== undefined) {
			if (!/^[A-Za-z0-9_-]{16,128}$/.test(input.idempotencyKey)) {
				return { ok: false, failure: describeFailure('VALIDATION_ERROR') }
			}
			headers.push({ name: 'Idempotency-Key', value: input.idempotencyKey })
		}
		let bodyText = ''
		if (input.body !== undefined) {
			try {
				bodyText = JSON.stringify(input.body)
			} catch (_error) {
				return { ok: false, failure: describeFailure('VALIDATION_ERROR') }
			}
			if (typeof bodyText !== 'string' || bodyText.length === 0) {
				return { ok: false, failure: describeFailure('VALIDATION_ERROR') }
			}
			headers.push({ name: 'Content-Type', value: 'application/json' })
		}

		const requestJson = JSON.stringify({
			host: connection.host,
			port: connection.port,
			caFingerprint: connection.caFingerprint,
			method: input.method,
			path: input.path,
			headers,
			body: bodyText,
			timeoutMs: REQUEST_TIMEOUT_MS
		})
		let raw: string
		try {
			raw = await transport.request(requestJson)
		} catch (_error) {
			return { ok: false, failure: describeFailure('NETWORK_ERROR') }
		}
		const envelope = parseNativeEnvelope(raw)
		if (!envelope.ok) {
			const failure = describeFailure(
				envelope.error === 'NATIVE_FAILURE' ? 'INVALID_RESPONSE' : envelope.error
			)
			return { ok: false, failure }
		}
		return {
			ok: true,
			value: {
				status: envelope.status,
				body: envelope.body,
				requestId: envelope.requestId,
				retryAfterSeconds: envelope.retryAfterSeconds
			}
		}
	}

	async function requestJson(input: SecureRequestInput): Promise<Result<JsonHttpResponse>> {
		const sent = await send(input)
		if (!sent.ok) return sent
		const response = sent.value
		if (response.status >= 300 && response.status < 400) {
			return { ok: false, failure: describeFailure('UNEXPECTED_REDIRECT', { requestId: response.requestId }) }
		}
		if (response.status < 200 || response.status >= 300) {
			const envelope = parseErrorEnvelope(response.body)
			const code = envelope !== null ? envelope.code : fallbackErrorCode(response.status)
			const requestId = envelope !== null && envelope.requestId.length > 0
				? envelope.requestId
				: response.requestId
			const retryAfterSeconds = response.retryAfterSeconds > 0
				? response.retryAfterSeconds
				: envelope !== null ? envelope.retryAfterSeconds : 0
			return {
				ok: false,
				failure: describeFailure(code, { requestId, retryAfterSeconds })
			}
		}
		if (response.status === 204 || response.body.length === 0) {
			return {
				ok: true,
				value: { status: response.status, value: null, requestId: response.requestId }
			}
		}
		let value: unknown
		try {
			value = JSON.parse(response.body)
		} catch (_error) {
			return {
				ok: false,
				failure: withFailureAction(invalidResponseFailure(), 'rescan')
			}
		}
		return {
			ok: true,
			value: { status: response.status, value, requestId: response.requestId }
		}
	}

	return { send, requestJson }
}
