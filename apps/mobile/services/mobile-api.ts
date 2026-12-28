import { MOBILE_API_PREFIX, MOBILE_API_VERSION } from '../config/mobile'
import {
	parseCapabilityList,
	type MobileCapability
} from './capabilities'
import type { SecureHttpClient } from './http-client'
import { describeFailure } from './mobile-errors'
import type {
	ClaimOutcome,
	ConnectionInfo,
	DeviceIdentity,
	DeviceSnapshot,
	MobileDevice,
	PairingCreated,
	SecureConnection,
	ServerInfo
} from './models'
import type { Result } from './result'
import {
	isIsoDate,
	isOpaqueSecret,
	isPlainObject,
	isSafeText,
	isUuid
} from './validation'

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

function versionUnsupported<T>(): Result<T> {
	return { ok: false, failure: describeFailure('VERSION_UNSUPPORTED') }
}

function parseDevice(value: unknown): MobileDevice | null {
	if (!isPlainObject(value)) return null
	const id = value['id']
	const name = value['name']
	const platform = value['platform']
	const createdAt = value['createdAt']
	const expiresAt = value['expiresAt']
	if (!isUuid(id) ||
		!isSafeText(name, 1, 80) ||
		platform !== 'android' ||
		!isIsoDate(createdAt) ||
		!isIsoDate(expiresAt)) {
		return null
	}
	return { id, name, platform, createdAt, expiresAt }
}

function parseServer(value: unknown): ServerInfo | null {
	if (!isPlainObject(value)) return null
	const serverId = value['serverId']
	const serverName = value['serverName']
	const apiVersion = value['apiVersion']
	const desktopVersion = value['desktopVersion']
	if (!isUuid(serverId) ||
		!isSafeText(serverName, 1, 120) ||
		apiVersion !== MOBILE_API_VERSION ||
		!isSafeText(desktopVersion, 1, 64)) {
		return null
	}
	return { serverId, serverName, apiVersion: MOBILE_API_VERSION, desktopVersion }
}

function isWrongVersion(value: unknown): boolean {
	return isPlainObject(value) &&
		typeof value['apiVersion'] === 'number' &&
		Number.isInteger(value['apiVersion']) &&
		value['apiVersion'] !== MOBILE_API_VERSION
}

export function createMobileApi(client: SecureHttpClient): MobileApi {
	async function submitPairing(
		connection: SecureConnection,
		challengeId: string,
		challengeSecret: string,
		device: DeviceIdentity
	): Promise<Result<PairingCreated>> {
		if (!isUuid(challengeId) || !isOpaqueSecret(challengeSecret) ||
			!isSafeText(device.name, 1, 80) || device.platform !== 'android' ||
			!isSafeText(device.appVersion, 1, 32)) {
			return { ok: false, failure: describeFailure('VALIDATION_ERROR') }
		}
		const response = await client.requestJson({
			connection,
			method: 'POST',
			path: MOBILE_API_PREFIX + '/pairing/requests',
			body: {
				challengeId,
				challengeSecret,
				device: {
					name: device.name,
					platform: 'android',
					appVersion: device.appVersion
				}
			}
		})
		if (!response.ok) return response
		if (response.value.status !== 202 || !isPlainObject(response.value.value)) {
			return invalidResponse()
		}
		const value = response.value.value
		const status = value['status']
		const requestId = value['requestId']
		const pollSecret = value['pollSecret']
		const expiresAt = value['expiresAt']
		if (status !== 'pending_approval' ||
			!isUuid(requestId) ||
			!isOpaqueSecret(pollSecret) ||
			!isIsoDate(expiresAt)) {
			return invalidResponse()
		}
		return { ok: true, value: { status, requestId, pollSecret, expiresAt } }
	}

	async function claimPairing(
		connection: SecureConnection,
		requestId: string,
		pollSecret: string
	): Promise<Result<ClaimOutcome>> {
		if (!isUuid(requestId) || !isOpaqueSecret(pollSecret)) {
			return { ok: false, failure: describeFailure('VALIDATION_ERROR') }
		}
		const response = await client.requestJson({
			connection,
			method: 'POST',
			path: MOBILE_API_PREFIX + '/pairing/requests/' + encodeURIComponent(requestId) + '/claim',
			body: { pollSecret }
		})
		if (!response.ok) return response
		if (!isPlainObject(response.value.value)) return invalidResponse()
		const value = response.value.value
		if (response.value.status === 202) {
			const status = value['status']
			const expiresAt = value['expiresAt']
			if (status !== 'pending_approval' || !isIsoDate(expiresAt)) return invalidResponse()
			return { ok: true, value: { status, expiresAt } }
		}
		if (response.value.status !== 200) return invalidResponse()
		const status = value['status']
		const deviceId = value['deviceId']
		const token = value['token']
		const device = parseDevice(value['device'])
		const permissions = parseCapabilityList(value['permissions'], true)
		const expiresAt = value['expiresAt']
		if (status !== 'approved' ||
			!isUuid(deviceId) ||
			!isOpaqueSecret(token) ||
			device === null ||
			permissions === null ||
			!isIsoDate(expiresAt) ||
			device.id !== deviceId ||
			device.expiresAt !== expiresAt) {
			return invalidResponse()
		}
		return {
			ok: true,
			value: { status, deviceId, token, device, permissions, expiresAt }
		}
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
		if (response.value.status !== 200 || !isPlainObject(response.value.value)) {
			return invalidResponse()
		}
		const value = response.value.value
		if (isWrongVersion(value)) return versionUnsupported()
		const status = value['status']
		const serverId = value['serverId']
		const serverName = value['serverName']
		const apiVersion = value['apiVersion']
		const desktopVersion = value['desktopVersion']
		const serverTime = value['serverTime']
		const capabilities = parseCapabilityList(value['capabilities'], true)
		if (status !== 'connected' ||
			!isUuid(serverId) ||
			!isSafeText(serverName, 1, 120) ||
			apiVersion !== MOBILE_API_VERSION ||
			!isSafeText(desktopVersion, 1, 64) ||
			!isIsoDate(serverTime) ||
			capabilities === null) {
			return invalidResponse()
		}
		return {
			ok: true,
			value: {
				status,
				serverId,
				serverName,
				apiVersion: MOBILE_API_VERSION,
				desktopVersion,
				serverTime,
				capabilities
			}
		}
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
		if (response.value.status !== 200 || !isPlainObject(response.value.value)) {
			return invalidResponse()
		}
		const value = response.value.value
		if (isWrongVersion(value['server'])) return versionUnsupported()
		const device = parseDevice(value['device'])
		const permissions = parseCapabilityList(value['permissions'], true)
		const server = parseServer(value['server'])
		const serverTime = value['serverTime']
		if (device === null ||
			permissions === null ||
			server === null ||
			!isIsoDate(serverTime)) {
			return invalidResponse()
		}
		return { ok: true, value: { device, permissions, server, serverTime } }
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
