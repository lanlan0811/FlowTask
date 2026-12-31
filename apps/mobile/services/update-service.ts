import type { UpdateSource } from './mobile-settings-store'

export type UpdateChannel = 'github' | 'gitcode'

export interface ReleaseAssetInfo {
	name: string
	url: string
	size: number
	digest: string | null
}

export interface ReleaseCandidate {
	source: UpdateChannel
	version: string
	tag: string
	releaseNotes: string
	apkUrl: string
	checksumUrl: string
	apkSize: number
	apkDigest: string
	checksumSize: number
	checksumDigest: string | null
	latencyMs: number
}

export interface ReleaseProbe {
	source: UpdateChannel
	ok: boolean
	candidates: ReleaseCandidate[]
	latencyMs: number
	error: string
}

export interface UpdateSelection {
	version: string
	candidates: ReleaseCandidate[]
}

export interface VerifiedUpdateCandidate extends ReleaseCandidate {
	sha256: string
}

export interface UpdatePlan {
	version: string
	candidates: VerifiedUpdateCandidate[]
}

export interface UpdateCheckOutcome {
	status: 'skipped' | 'up_to_date' | 'update_available' | 'error'
	plan: UpdatePlan | null
	reason: string
	checkedAt: string
	probes: ReleaseProbe[]
}

export interface UpdateDownloadOutcome {
	ok: boolean
	status: string
	candidate: VerifiedUpdateCandidate | null
	bytes: number
	error: string
}

export interface UpdateInstallOutcome {
	ok: boolean
	status: string
}

export interface UpdateProgressSnapshot {
	version: string
	downloaded: number
	total: number
	active: boolean
}

export interface UpdateFetchEnvelope {
	ok: boolean
	status: number
	body: string
	error: string
}

export const UPDATE_GITHUB_REPO = 'lanlan0811/FlowTask'
export const UPDATE_GITCODE_REPO = 'lan0811/flowtask'
export const UPDATE_MAX_APK_BYTES = 150 * 1024 * 1024
export const UPDATE_AUTO_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000

export function mobileTagForVersion(version: string): string {
	return 'mobile-v' + version
}

export function mobileAssetName(version: string, checksum: boolean): string {
	return 'FlowTask-Mobile-' + version + (checksum ? '.apk.sha256' : '.apk')
}

export function mobileAssetUrl(source: UpdateChannel, version: string, checksum: boolean): string {
	const tag = mobileTagForVersion(version)
	const name = mobileAssetName(version, checksum)
	if (source === 'github') return 'https://github.com/' + UPDATE_GITHUB_REPO + '/releases/download/' + tag + '/' + name
	return 'https://gitcode.com/' + UPDATE_GITCODE_REPO + '/releases/download/' + tag + '/' + name
}

export function parseStableMobileVersion(tag: string): string | null {
	const match = /^mobile-v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/.exec(tag)
	return match === null ? null : match[1]
}

export function compareUpdateVersions(left: string, right: string): number {
	const a = left.split('.').map((part) => parseInt(part, 10))
	const b = right.split('.').map((part) => parseInt(part, 10))
	for (let index = 0; index < 3; index++) {
		if (a[index] > b[index]) return 1
		if (a[index] < b[index]) return -1
	}
	return 0
}

export function parseChecksumFile(text: string, assetName: string): string | null {
	const match = /^([0-9a-fA-F]{64}) {2}([^\r\n]+)\r?\n?$/.exec(text)
	if (match === null || match[2] !== assetName) return null
	return match[1].toLowerCase()
}

export function parseReleaseDigest(value: unknown): { present: boolean; valid: boolean; hash: string } {
	if (value === null || value === undefined || value === '') return { present: false, valid: true, hash: '' }
	if (typeof value !== 'string') return { present: true, valid: false, hash: '' }
	const match = /^sha256:([0-9a-fA-F]{64})$/.exec(value)
	if (match === null) return { present: true, valid: false, hash: '' }
	return { present: true, valid: true, hash: match[1].toLowerCase() }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function assetOf(value: unknown, expectedName: string, expectedUrl: string): ReleaseAssetInfo | null {
	if (!isPlainObject(value)) return null
	if (value['name'] !== expectedName) return null
	const type = value['type']
	if (type !== undefined && type !== 'attach') return null
	if (value['browser_download_url'] !== expectedUrl) return null
	const size = value['size']
	if (typeof size !== 'number' || !Number.isInteger(size) || size <= 0) return null
	const digest = parseReleaseDigest(value['digest'])
	if (!digest.valid) return null
	return {
		name: expectedName,
		url: expectedUrl,
		size,
		digest: digest.present ? digest.hash : null
	}
}

export function plainReleaseNotes(body: string): string {
	return body
		.replace(/\r\n/g, '\n')
		.replace(/^#{1,6}\s*/gm, '')
		.replace(/\*\*/g, '')
		.replace(/`/g, '')
		.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
		.slice(0, 4000)
		.trim()
}

export function parseReleaseList(source: UpdateChannel, rawBody: string, latencyMs: number = 0): ReleaseProbe {
	let parsed: unknown
	try {
		parsed = JSON.parse(rawBody)
	} catch (_error) {
		return { source, ok: false, candidates: [], latencyMs, error: 'INVALID_RELEASE_LIST' }
	}
	if (!Array.isArray(parsed)) {
		return { source, ok: false, candidates: [], latencyMs, error: 'INVALID_RELEASE_LIST' }
	}
	const candidates: ReleaseCandidate[] = []
	for (const rawRelease of parsed) {
		if (!isPlainObject(rawRelease)) continue
		if (rawRelease['draft'] === true || rawRelease['prerelease'] === true) continue
		const tag = rawRelease['tag_name']
		if (typeof tag !== 'string') continue
		const version = parseStableMobileVersion(tag)
		if (version === null) continue
		const assets = rawRelease['assets']
		if (!Array.isArray(assets)) continue
		const expectedApkUrl = mobileAssetUrl(source, version, false)
		const expectedChecksumUrl = mobileAssetUrl(source, version, true)
		let apk: ReleaseAssetInfo | null = null
		let checksum: ReleaseAssetInfo | null = null
		for (const rawAsset of assets) {
			if (apk === null) apk = assetOf(rawAsset, mobileAssetName(version, false), expectedApkUrl)
			if (checksum === null) checksum = assetOf(rawAsset, mobileAssetName(version, true), expectedChecksumUrl)
		}
		if (apk === null || checksum === null) continue
		if (apk.size > UPDATE_MAX_APK_BYTES || checksum.size > 8192) continue
		if (apk.digest === null) continue
		const releaseNotes = typeof rawRelease['body'] === 'string' ? plainReleaseNotes(rawRelease['body']) : ''
		candidates.push({
			source,
			version,
			tag,
			releaseNotes,
			apkUrl: apk.url,
			checksumUrl: checksum.url,
			apkSize: apk.size,
			apkDigest: apk.digest,
			checksumSize: checksum.size,
			checksumDigest: checksum.digest,
			latencyMs
		})
	}
	candidates.sort((left, right) => compareUpdateVersions(right.version, left.version))
	return { source, ok: true, candidates, latencyMs, error: '' }
}

export function selectUpdateCandidates(
	probes: ReleaseProbe[],
	currentVersion: string,
	preference: UpdateSource
): UpdateSelection | null {
	const usable = probes.filter((probe) => probe.ok &&
		(preference === 'auto' || probe.source === preference))
	if (usable.length === 0) return null
	let highest = ''
	for (const probe of usable) {
		for (const candidate of probe.candidates) {
			if (compareUpdateVersions(candidate.version, currentVersion) <= 0) continue
			if (highest.length === 0 || compareUpdateVersions(candidate.version, highest) > 0) {
				highest = candidate.version
			}
		}
	}
	if (highest.length === 0) return null
	const candidates: ReleaseCandidate[] = []
	for (const probe of usable) {
		for (const candidate of probe.candidates) {
			if (candidate.version === highest) candidates.push(candidate)
		}
	}
	candidates.sort((left, right) => left.latencyMs - right.latencyMs)
	return { version: highest, candidates }
}

export async function resolveUpdatePlan(
	selection: UpdateSelection,
	fetchChecksum: (source: UpdateChannel, version: string) => Promise<string | null>
): Promise<{ plan: UpdatePlan | null; error: string }> {
	const verified: VerifiedUpdateCandidate[] = []
	for (const candidate of selection.candidates) {
		let text: string | null
		try {
			text = await fetchChecksum(candidate.source, candidate.version)
		} catch (_error) {
			text = null
		}
		if (text === null) continue
		const hash = parseChecksumFile(text, mobileAssetName(candidate.version, false))
		if (hash === null || hash !== candidate.apkDigest) continue
		verified.push({ ...candidate, sha256: hash })
	}
	if (verified.length === 0) return { plan: null, error: 'CHECKSUM_VERIFICATION_FAILED' }
	const firstHash = verified[0].sha256
	for (const candidate of verified) {
		if (candidate.sha256 !== firstHash) {
			return { plan: null, error: 'CROSS_SOURCE_HASH_MISMATCH' }
		}
	}
	verified.sort((left, right) => left.latencyMs - right.latencyMs)
	return { plan: { version: selection.version, candidates: verified }, error: '' }
}

export function parseUpdateFetchEnvelope(raw: string): UpdateFetchEnvelope {
	try {
		const parsed: unknown = JSON.parse(raw)
		if (!isPlainObject(parsed)) return { ok: false, status: 0, body: '', error: 'INVALID_RESPONSE' }
		if (parsed['ok'] === true) {
			const status = parsed['status']
			const body = parsed['body']
			if (typeof status !== 'number' || typeof body !== 'string') {
				return { ok: false, status: 0, body: '', error: 'INVALID_RESPONSE' }
			}
			return { ok: true, status, body, error: '' }
		}
		return {
			ok: false,
			status: 0,
			body: '',
			error: typeof parsed['error'] === 'string' ? parsed['error'] : 'FAILED'
		}
	} catch (_error) {
		return { ok: false, status: 0, body: '', error: 'INVALID_RESPONSE' }
	}
}

export function shouldAutoCheckUpdates(lastCheckAt: string, nowMs: number): boolean {
	if (lastCheckAt.length === 0) return true
	const parsed = Date.parse(lastCheckAt)
	if (!Number.isFinite(parsed)) return true
	if (parsed > nowMs) return true
	return nowMs - parsed >= UPDATE_AUTO_CHECK_INTERVAL_MS
}

export function updateSourceLabel(source: UpdateSource): string {
	if (source === 'github') return 'GitHub'
	if (source === 'gitcode') return 'GitCode'
	return '自动（GitHub / GitCode）'
}

export function formatUpdateSize(bytes: number): string {
	if (bytes < 1024) return bytes.toString() + ' B'
	if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KiB'
	return (bytes / (1024 * 1024)).toFixed(2) + ' MiB'
}
