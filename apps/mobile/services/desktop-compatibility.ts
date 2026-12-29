import { MINIMUM_DESKTOP_VERSION } from '../config/mobile'

interface ParsedVersion {
	major: number
	minor: number
	patch: number
	prerelease: string
}

function parseVersion(value: string): ParsedVersion | null {
	const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(value.trim())
	if (match === null) return null
	const major = Number(match[1])
	const minor = Number(match[2])
	const patch = Number(match[3])
	if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
		return null
	}
	return { major, minor, patch, prerelease: match[4] ?? '' }
}

function compareCore(left: ParsedVersion, right: ParsedVersion): number {
	if (left.major !== right.major) return left.major > right.major ? 1 : -1
	if (left.minor !== right.minor) return left.minor > right.minor ? 1 : -1
	if (left.patch !== right.patch) return left.patch > right.patch ? 1 : -1
	return 0
}

/**
 * 仅按桌面端公开的语义版本判断兼容性；预发布版本低于同版本正式版。
 * 不依赖 Node 或第三方 semver 包，保证 UTS/Vapor 构建可直接使用。
 */
export function isDesktopVersionSupported(value: string): boolean {
	const actual = parseVersion(value)
	const minimum = parseVersion(MINIMUM_DESKTOP_VERSION)
	if (actual === null || minimum === null) return false
	const core = compareCore(actual, minimum)
	if (core !== 0) return core > 0
	if (actual.prerelease.length > 0 && minimum.prerelease.length === 0) return false
	if (actual.prerelease.length === 0 && minimum.prerelease.length > 0) return true
	return actual.prerelease >= minimum.prerelease
}
