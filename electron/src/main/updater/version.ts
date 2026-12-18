/**
 * 语义化版本（semver）比对逻辑
 * 实现 https://semver.org/ 2.0.0 规范的核心比较功能
 */

/** 解析后的版本号对象 */
export interface ParsedVersion {
  major: number
  minor: number
  patch: number
  /** 预发布标签数组（如 ['beta', 1]），无则为 null */
  prerelease: (string | number)[] | null
  /** 构建元数据数组（如 ['build', '123']），无则为 null */
  buildmetadata: string[] | null
}

/**
 * 解析语义化版本字符串
 * 支持 semver 2.0.0 规范：
 * - 标准格式：x.y.z（如 1.0.0）
 * - 预发布标签：1.0.0-beta.1
 * - 构建元数据：1.0.0+build.123
 * - 组合：1.0.0-beta.1+build.123
 *
 * @param versionString 版本字符串
 * @returns ParsedVersion 对象
 * @throws {Error} 当版本字符串不符合 semver 规范时抛出
 */
export function parseVersion(versionString: string): ParsedVersion {
  if (typeof versionString !== 'string') {
    throw new Error(`Invalid version: not a string (${typeof versionString})`)
  }
  const trimmed = versionString.trim()
  if (!trimmed) {
    throw new Error('Invalid version: empty string')
  }

  // semver 2.0.0 正则（来自官方 https://semver.org/）
  const semverRegex =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/

  const match = trimmed.match(semverRegex)
  if (!match) {
    throw new Error(`Invalid semver: "${versionString}"`)
  }

  const major = parseInt(match[1], 10)
  const minor = parseInt(match[2], 10)
  const patch = parseInt(match[3], 10)

  // 预发布标签：拆分为标识符数组，纯数字部分转为 number
  let prerelease: (string | number)[] | null = null
  if (match[4]) {
    prerelease = match[4].split('.').map((part) => {
      // 纯数字部分（不含前导 0）转为 number
      if (/^(0|[1-9]\d*)$/.test(part)) {
        return parseInt(part, 10)
      }
      return part
    })
  }

  // 构建元数据：拆分为标识符数组（保留字符串形式，不参与比较）
  let buildmetadata: string[] | null = null
  if (match[5]) {
    buildmetadata = match[5].split('.')
  }

  return { major, minor, patch, prerelease, buildmetadata }
}

/**
 * 比较两个预发布标识符
 * semver 规范：
 * - 数字标识符优先级低于字母标识符（数字 < 字母）
 * - 数字按数值比较
 * - 字母按 ASCII 比较
 */
function comparePrereleaseIdentifiers(a: string | number, b: string | number): number {
  const aIsNum = typeof a === 'number'
  const bIsNum = typeof b === 'number'

  // 数字 < 字母（预发布中数字标识符优先级低于字母）
  if (aIsNum && !bIsNum) return -1
  if (!aIsNum && bIsNum) return 1

  if (aIsNum && bIsNum) {
    // 都是数字，按数值比较
    const aNum = a as number
    const bNum = b as number
    if (aNum < bNum) return -1
    if (aNum > bNum) return 1
    return 0
  }

  // 都是字符串，按 ASCII 比较
  const aStr = a as string
  const bStr = b as string
  if (aStr < bStr) return -1
  if (aStr > bStr) return 1
  return 0
}

/**
 * 比较两个预发布标签数组
 * semver 规范：
 * - 无预发布 > 有预发布（正式版本 > 预发布版本）
 * - 按标识符逐个比较
 * - 短的数组优先级低（当所有共同位都相同时）
 */
function comparePrerelease(
  a: (string | number)[] | null,
  b: (string | number)[] | null
): number {
  // 都无预发布：相等
  if (!a && !b) return 0
  // 无预发布（正式版）> 有预发布（预发布版）
  if (!a && b) return 1
  if (a && !b) return -1

  // 都有预发布，逐个比较标识符
  const aArr = a as (string | number)[]
  const bArr = b as (string | number)[]
  const maxLen = Math.max(aArr.length, bArr.length)
  for (let i = 0; i < maxLen; i++) {
    // 较短的预发布数组优先级低（所有共同位都相同时）
    if (i >= aArr.length) return -1
    if (i >= bArr.length) return 1
    const cmp = comparePrereleaseIdentifiers(aArr[i], bArr[i])
    if (cmp !== 0) return cmp
  }
  return 0
}

/**
 * 比较两个语义化版本
 *
 * 规则：
 * - 比较 major > minor > patch > prerelease
 * - 构建元数据不参与比较（+build.123 不影响版本大小）
 * - 预发布版本低于正式版本（1.0.0-beta.1 < 1.0.0）
 *
 * @param v1 版本字符串 1
 * @param v2 版本字符串 2
 * @returns -1 (v1 < v2) / 0 (v1 = v2) / 1 (v1 > v2)
 */
export function compareVersions(v1: string, v2: string): number {
  const p1 = parseVersion(v1)
  const p2 = parseVersion(v2)

  // 比较 major
  if (p1.major < p2.major) return -1
  if (p1.major > p2.major) return 1
  // 比较 minor
  if (p1.minor < p2.minor) return -1
  if (p1.minor > p2.minor) return 1
  // 比较 patch
  if (p1.patch < p2.patch) return -1
  if (p1.patch > p2.patch) return 1
  // 比较 prerelease（构建元数据不参与比较）
  return comparePrerelease(p1.prerelease, p2.prerelease)
}

/**
 * 检查当前版本是否满足最低兼容版本要求
 *
 * @param currentVersion 当前版本
 * @param minRequiredVersion 最低兼容版本（为空时默认兼容）
 * @returns true=兼容 / false=不兼容（需要强制更新）
 */
export function isCompatible(
  currentVersion: string,
  minRequiredVersion?: string | null
): boolean {
  // minRequiredVersion 为空时默认兼容
  if (!minRequiredVersion || minRequiredVersion.trim() === '') {
    return true
  }
  // currentVersion >= minRequiredVersion 返回 true
  return compareVersions(currentVersion, minRequiredVersion) >= 0
}

/**
 * 检查版本是否在跳过列表中
 * 用于实现「跳过此版本」功能，用户已跳过的版本不再自动提示
 *
 * @param latestVersion 最新版本
 * @param skippedVersions 用户已跳过的版本列表
 * @returns true=应跳过 / false=不应跳过
 */
export function shouldSkipVersion(
  latestVersion: string,
  skippedVersions: string[] | null | undefined
): boolean {
  if (!Array.isArray(skippedVersions) || skippedVersions.length === 0) {
    return false
  }
  return skippedVersions.includes(latestVersion)
}
