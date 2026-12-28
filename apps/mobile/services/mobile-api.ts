import { MOBILE_API_PREFIX } from '../config/mobile'
import {
	isUnsupportedMobileApiVersion,
	validateMobileClaimApprovedResponse,
	validateMobileClaimPendingResponse,
	validateMobileClaimRequest,
	validateMobileConnectionResponse,
	validateMobileDeviceResponse,
	validateMobilePairingCreatedResponse,
	validateMobilePairingRequest
} from '../contracts/mobile-contracts'
import type { MobileCapability } from './capabilities'
import type { SecureHttpClient } from './http-client'
import { describeFailure } from './mobile-errors'
import type {
	ClaimOutcome,
	ConnectionInfo,
	DeviceIdentity,
	DeviceSnapshot,
	PairingCreated,
	SecureConnection
} from './models'
import type { Result } from './result'
import { isPlainObject, isUuid } from './validation'

export interface MobileApi {
	submitPairing(
		connection: SecureConnection,
		challengeId: string,
		challengeSecret: string,
		device: DeviceIdentity
	): Promise<Result<PairingCreated>>
	claimPairing(
		connection: SecureConnection,
		requestId: string,
		pollSecret: string
	): Promise<Result<ClaimOutcome>>
	getConnection(connection: SecureConnection, token: string): Promise<Result<ConnectionInfo>>
	getDevice(connection: SecureConnection, token: string): Promise<Result<DeviceSnapshot>>
	revokeSelf(connection: SecureConnection, token: string): Promise<Result<null>>
}

function invalidResponse<T>(): Result<T> {
	return { ok: false, failure: describeFailure('INVALID_RESPONSE') }
}

function invalidRequest<T>(): Result<T> {
	return { ok: false, failure: describeFailure('VALIDATION_ERROR') }
}

function versionUnsupported<T>(): Result<T> {
	return { ok: false, failure: describeFailure('VERSION_UNSUPPORTED') }
}

export function createMobileApi(client: SecureHttpClient): MobileApi {
	async function submitPairing(
		connection: SecureConnection,
		challengeId: string,
		challengeSecret: string,
		device: DeviceIdentity
	): Promise<Result<PairingCreated>> {
		const request = validateMobilePairingRequest({ challengeId, challengeSecret, device })
		if (!request.ok) return invalidRequest()
		const response = await client.requestJson({
			connection,
			method: 'POST',
			path: MOBILE_API_PREFIX + '/pairing/requests',
			body: {
				challengeId: request.value.challengeId,
				challengeSecret: request.value.challengeSecret,
				device: {
					name: request.value.device.name,
					platform: 'android',
					appVersion: request.value.device.appVersion
				}
			}
		})
		if (!response.ok) return response
		if (response.value.status !== 202) return invalidResponse()
		const parsed = validateMobilePairingCreatedResponse(response.value.value)
		if (!parsed.ok) return invalidResponse()
		return { ok: true, value: parsed.value }
	}

	async function claimPairing(
		connection: SecureConnection,
		requestId: string,
		pollSecret: string
	): Promise<Result<ClaimOutcome>> {
		const request = validateMobileClaimRequest({ pollSecret })
		if (!isUuid(requestId) || !request.ok) return invalidRequest()
		const response = await client.requestJson({
			connection,
			method: 'POST',
			path: MOBILE_API_PREFIX + '/pairing/requests/' + encodeURIComponent(requestId) + '/claim',
			body: { pollSecret: request.value.pollSecret }
		})
		if (!response.ok) return response
		if (response.value.status === 202) {
			const pending = validateMobileClaimPendingResponse(response.value.value)
			if (!pending.ok) return invalidResponse()
			return { ok: true, value: pending.value }
		}
		if (response.value.status !== 200) return invalidResponse()
		const approved = validateMobileClaimApprovedResponse(response.value.value)
		if (!approved.ok) return invalidResponse()
		return { ok: true, value: approved.value }
	}

	async function getConnection(
		connection: SecureConnection,
		token: string
	): Promise<Result<ConnectionInfo>> {
		const response = await client.requestJson({
			connection,
			method: 'GET',
			path: MOBILE_API_PREFIX + '/connection',
			token
		})
		if (!response.ok) return response
		if (response.value.status !== 200) return invalidResponse()
		if (isUnsupportedMobileApiVersion(response.value.value)) return versionUnsupported()
		const parsed = validateMobileConnectionResponse(response.value.value)
		if (!parsed.ok) return invalidResponse()
		return { ok: true, value: parsed.value }
	}

	async function getDevice(
		connection: SecureConnection,
		token: string
	): Promise<Result<DeviceSnapshot>> {
		const response = await client.requestJson({
			connection,
			method: 'GET',
			path: MOBILE_API_PREFIX + '/device',
			token
		})
		if (!response.ok) return response
		if (response.value.status !== 200) return invalidResponse()
		const value = response.value.value
		if (isPlainObject(value) && isUnsupportedMobileApiVersion(value['server'])) {
			return versionUnsupported()
		}
		const parsed = validateMobileDeviceResponse(value)
		if (!parsed.ok) return invalidResponse()
		return { ok: true, value: parsed.value }
	}

	async function revokeSelf(
		connection: SecureConnection,
		token: string
	): Promise<Result<null>> {
		const response = await client.requestJson({
			connection,
			method: 'DELETE',
			path: MOBILE_API_PREFIX + '/device',
			token,
			body: {}
		})
		if (!response.ok) return response
		if (response.value.status !== 204) return invalidResponse()
		return { ok: true, value: null }
	}

	return {
		submitPairing,
		claimPairing,
		getConnection,
		getDevice,
		revokeSelf
	}
}

export type { MobileCapability }
