import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import path from 'node:path'
import type {
  UpdaterProbe,
  UpdaterReleaseInfo,
  UpdateSourceId,
  UpdateSourcePreference
} from '@flowtask/contracts'

const PROBE_TIMEOUT_MS = 8_000
const CHECKSUM_TIMEOUT_MS = 10_000
const DEFAULT_DOWNLOAD_IDLE_TIMEOUT_MS = 60_000
const DEFAULT_DOWNLOAD_MAX_BYTES = 512 * 1024 * 1024
const MAX_JSON_BYTES = 2 * 1024 * 1024
const MAX_CHECKSUM_BYTES = 8 * 1024
const USER_AGENT = 'FlowTask-Updater'
const ASSET_HEADERS: Record<string, string> = {
  'User-Agent': USER_AGENT,
  Accept: 'application/octet-stream, text/plain, */*'
}

const STABLE_VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const TAG_PATTERN = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const INSTALLER_PATTERN = /^FlowTask-(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-x64\.exe$/

export type UpdaterFetch = (input: string, init?: RequestInit) => Promise<Response>

export class UpdaterCoreError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message)
    this.name = 'UpdaterCoreError'
  }
}

export interface UpdateSourceConfig {
  id: UpdateSourceId
  label: string
  apiUrl: string
  apiHeaders: Record<string, string>
  downloadPathPrefix: string
  allowedProtocols: readonly string[]
  allowedHosts: readonly string[]
  allowedPorts: readonly string[]
}

export type UpdateSources = Record<UpdateSourceId, UpdateSourceConfig>

export interface ParsedAsset {
  name: string
  url: string
  size: number | null
  sha256: string | null
}

export interface ParsedRelease {
  source: UpdateSourceId
  version: string
  tag: string
  title: string
  notes: string
  publishedAt: string | null
  assets: ParsedAsset[]
}

export interface SourceProbe extends UpdaterProbe {
  releases: ParsedRelease[]
  error: string | null
}

export interface UpdateCandidate {
  source: UpdateSourceId
  label: string
  release: ParsedRelease
  installerUrl: string
  installerSize: number | null
  installerDigest: string | null
  checksumUrl: string
  expectedSha256: string
  latencyMs: number
  config: UpdateSourceConfig
}

export interface UpdatePlan {
  version: string
  release: UpdaterReleaseInfo
  sha256: string
  candidates: UpdateCandidate[]
}

export interface UpdateCheckResult {
  probes: UpdaterProbe[]
  plan: UpdatePlan | null
  error: { code: string; message: string } | null
}

export interface UpdateCheckOptions {
  currentVersion: string
  preference: UpdateSourcePreference
  fetchImpl: UpdaterFetch
  sources?: UpdateSources
  timeoutMs?: number
}

export interface DownloadProgress {
  source: UpdateSourceId
  receivedBytes: number
  totalBytes: number | null
}

export interface UpdateDownloadOptions {
  directory: string
  fetchImpl: UpdaterFetch
  onProgress?: (progress: DownloadProgress) => void
  idleTimeoutMs?: number
  maxBytes?: number
}

export interface DownloadedInstaller {
  filePath: string
  fileName: string
  sha256: string
  sizeBytes: number
  source: UpdateSourceId
}

export function installerFileName(version: string): string {
  return `FlowTask-${version}-x64.exe`
}

export function checksumFileName(version: string): string {
  return `${installerFileName(version)}.sha256`
}

const GITHUB_SOURCE: UpdateSourceConfig = {
  id: 'github',
  label: 'GitHub',
  apiUrl: 'https://api.github.com/repos/lanlan0811/FlowTask/releases?per_page=100',
  apiHeaders: {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': USER_AGENT
  },
  downloadPathPrefix: '/lanlan0811/FlowTask/releases/download/',
  allowedProtocols: ['https:'],
  allowedHosts: [
    'api.github.com',
    'github.com',
    'objects.githubusercontent.com',
    'release-assets.githubusercontent.com',
    'github-releases.githubusercontent.com'
  ],
  allowedPorts: ['']
}

const GITCODE_SOURCE: UpdateSourceConfig = {
  id: 'gitcode',
  label: 'GitCode',
  apiUrl:
    'https://api.gitcode.com/api/v5/repos/lan0811/flowtask/releases?per_page=100&direction=desc',
  apiHeaders: {
    Accept: 'application/json',
    'User-Agent': USER_AGENT
  },
  downloadPathPrefix: '/lan0811/flowtask/releases/download/',
  allowedProtocols: ['https:'],
  allowedHosts: ['api.gitcode.com', 'gitcode.com', 'file-cdn.gitcode.com'],
  allowedPorts: ['']
}

/**
 * 生产环境固定使用官方 GitHub / GitCode 源。
 * 仅开发态与 E2E 可通过 overrides 注入本地模拟源（协议、主机、端口白名单随覆盖地址收敛）。
 */
export function createUpdateSources(
  overrides?: Partial<Record<UpdateSourceId, { apiUrl: string }>>
): UpdateSources {
  const sources: UpdateSources = { github: { ...GITHUB_SOURCE }, gitcode: { ...GITCODE_SOURCE } }
  if (!overrides) return sources
  for (const id of ['github', 'gitcode'] as const) {
    const override = overrides[id]
    if (!override) continue
    let parsed: URL
    try {
      parsed = new URL(override.apiUrl)
    } catch {
      throw new UpdaterCoreError('INVALID_SOURCE', `更新源 ${id} 的接口地址无效`)
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new UpdaterCoreError('INVALID_SOURCE', `更新源 ${id} 仅支持 http/https 地址`)
    }
    if (parsed.username || parsed.password) {
      throw new UpdaterCoreError('INVALID_SOURCE', `更新源 ${id} 的接口地址不能包含凭据`)
    }
    sources[id] = {
      ...sources[id],
      apiUrl: override.apiUrl,
      allowedProtocols: [parsed.protocol],
      allowedHosts: [parsed.hostname.toLowerCase()],
      allowedPorts: [parsed.port]
    }
  }
  return sources
}

export function parseStableVersion(raw: string): string | null {
  const value = raw.trim()
  const match = STABLE_VERSION_PATTERN.exec(value.startsWith('v') ? value.slice(1) : value)
  return match ? `${match[1]}.${match[2]}.${match[3]}` : null
}

export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map((part) => Number(part))
  const right = b.split('.').map((part) => Number(part))
  for (let index = 0; index < 3; index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

function parseAssetDigest(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const match = /^sha256:([0-9a-f]{64})$/i.exec(raw.trim())
  return match ? match[1]!.toLowerCase() : null
}

function parsePublishedAt(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const timestamp = Date.parse(value)
  return Number.isNaN(timestamp) ? null : new Date(timestamp).toISOString()
}

function parseAssets(raw: unknown, filterAttach: boolean): ParsedAsset[] {
  if (!Array.isArray(raw)) return []
  const assets: ParsedAsset[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Record<string, unknown>
    if (filterAttach && typeof item.type === 'string' && item.type !== 'attach') continue
    if (typeof item.name !== 'string' || !item.name) continue
    if (typeof item.browser_download_url !== 'string' || !item.browser_download_url) continue
    const size =
      typeof item.size === 'number' && Number.isFinite(item.size) && item.size > 0
        ? Math.floor(item.size)
        : null
    assets.push({
      name: item.name,
      url: item.browser_download_url,
      size,
      sha256: parseAssetDigest(item.digest)
    })
  }
  return assets
}

function parseReleaseEntries(
  payload: unknown,
  source: UpdateSourceId,
  options: { filterAttachAssets: boolean }
): ParsedRelease[] {
  if (!Array.isArray(payload)) return []
  const releases: ParsedRelease[] = []
  for (const entry of payload) {
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Record<string, unknown>
    if (source === 'github' && (item.draft === true || item.prerelease === true)) continue
    if (source === 'gitcode' && (item.prerelease === true || item.release_status === 'pre')) continue
    if (typeof item.tag_name !== 'string' || !TAG_PATTERN.test(item.tag_name.trim())) continue
    const tag = item.tag_name.trim()
    const version = parseStableVersion(tag)
    if (!version) continue
    const title =
      typeof item.name === 'string' && item.name.trim() ? item.name.trim() : `v${version}`
    const notes = typeof item.body === 'string' ? item.body : ''
    const publishedAt =
      source === 'github'
        ? parsePublishedAt(item.published_at) ?? parsePublishedAt(item.created_at)
        : parsePublishedAt(item.created_at)
    releases.push({
      source,
      version,
      tag,
      title,
      notes,
      publishedAt,
      assets: parseAssets(item.assets, options.filterAttachAssets)
    })
  }
  return releases
}

export function parseGithubReleases(payload: unknown): ParsedRelease[] {
  return parseReleaseEntries(payload, 'github', { filterAttachAssets: false })
}

export function parseGitcodeReleases(payload: unknown): ParsedRelease[] {
  return parseReleaseEntries(payload, 'gitcode', { filterAttachAssets: true })
}

export function parseSha256File(content: string, expectedFileName: string): string | null {
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
  if (lines.length !== 1) return null
  const match = /^([0-9a-fA-F]{64})(?:[ \t]+\*?(.+))?$/.exec(lines[0]!)
  if (!match) return null
  const fileName = match[2]
  if (fileName !== undefined && fileName.trim() !== expectedFileName) return null
  return match[1]!.toLowerCase()
}

function parseUrl(raw: string): URL | null {
  try {
    const url = new URL(raw)
    if (url.username || url.password) return null
    return url
  } catch {
    return null
  }
}

function isAllowedUrlBase(url: URL, source: UpdateSourceConfig): boolean {
  if (!source.allowedProtocols.includes(url.protocol)) return false
  if (!source.allowedHosts.includes(url.hostname.toLowerCase())) return false
  return source.allowedPorts.includes(url.port)
}

export function isAllowedAssetUrl(
  rawUrl: string,
  source: UpdateSourceConfig,
  tag: string,
  assetName: string
): boolean {
  const url = parseUrl(rawUrl)
  if (!url) return false
  if (!isAllowedUrlBase(url, source)) return false
  return url.pathname === `${source.downloadPathPrefix}${tag}/${assetName}`
}

export function isAllowedFinalUrl(rawUrl: string, source: UpdateSourceConfig): boolean {
  const url = parseUrl(rawUrl)
  if (!url) return false
  return isAllowedUrlBase(url, source)
}

async function readTextLimited(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    const text = await response.text()
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new UpdaterCoreError('INVALID_RESPONSE', '响应内容超过大小限制')
    }
    return text
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > maxBytes) {
        throw new UpdaterCoreError('INVALID_RESPONSE', '响应内容超过大小限制')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8')
}

async function fetchTextLimited(
  fetchImpl: UpdaterFetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  maxBytes: number
): Promise<{ ok: boolean; status: number; finalUrl: string; text: string }> {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  try {
    let response: Response
    try {
      response = await fetchImpl(url, { ...init, signal: controller.signal })
    } catch (error) {
      if (timedOut) throw new UpdaterCoreError('TIMEOUT', '请求超时')
      throw new UpdaterCoreError('NETWORK', networkErrorMessage(error))
    }
    let text: string
    try {
      text = await readTextLimited(response, maxBytes)
    } catch (error) {
      if (timedOut) throw new UpdaterCoreError('TIMEOUT', '请求超时')
      if (error instanceof UpdaterCoreError) throw error
      throw new UpdaterCoreError('NETWORK', networkErrorMessage(error))
    }
    return {
      ok: response.ok,
      status: response.status,
      finalUrl: response.url || url,
      text
    }
  } finally {
    clearTimeout(timer)
  }
}

function networkErrorMessage(error: unknown): string {
  if (error instanceof Error && error.name === 'AbortError') return '请求被取消'
  return '网络连接失败'
}

export async function probeSource(
  source: UpdateSourceConfig,
  fetchImpl: UpdaterFetch,
  timeoutMs = PROBE_TIMEOUT_MS
): Promise<SourceProbe> {
  const started = performance.now()
  try {
    const response = await fetchTextLimited(
      fetchImpl,
      source.apiUrl,
      { headers: source.apiHeaders },
      timeoutMs,
      MAX_JSON_BYTES
    )
    if (!response.ok) {
      throw new UpdaterCoreError('HTTP_ERROR', `HTTP ${response.status}`)
    }
    let payload: unknown
    try {
      payload = JSON.parse(response.text)
    } catch {
      throw new UpdaterCoreError('INVALID_RESPONSE', '更新源返回了无法解析的内容')
    }
    const releases =
      source.id === 'github' ? parseGithubReleases(payload) : parseGitcodeReleases(payload)
    let latestVersion: string | null = null
    for (const release of releases) {
      if (!latestVersion || compareVersions(release.version, latestVersion) > 0) {
        latestVersion = release.version
      }
    }
    return {
      source: source.id,
      available: true,
      latencyMs: Math.max(0, Math.round(performance.now() - started)),
      latestVersion,
      releases,
      error: null
    }
  } catch (error) {
    return {
      source: source.id,
      available: false,
      latencyMs: null,
      latestVersion: null,
      releases: [],
      error: error instanceof UpdaterCoreError ? error.message : '网络连接失败'
    }
  }
}

function toPublicProbe(probe: SourceProbe): UpdaterProbe {
  return {
    source: probe.source,
    available: probe.available,
    latencyMs: probe.latencyMs,
    latestVersion: probe.latestVersion
  }
}

function findAsset(
  release: ParsedRelease,
  source: UpdateSourceConfig,
  assetName: string
): ParsedAsset | null {
  for (const asset of release.assets) {
    if (asset.name !== assetName) continue
    if (isAllowedAssetUrl(asset.url, source, release.tag, assetName)) return asset
  }
  return null
}

interface CandidateSeed {
  source: UpdateSourceId
  label: string
  release: ParsedRelease
  installer: ParsedAsset
  checksum: ParsedAsset
  latencyMs: number
  config: UpdateSourceConfig
}

async function resolveChecksum(
  fetchImpl: UpdaterFetch,
  seed: CandidateSeed,
  installerName: string
): Promise<{ hash: string; seed: CandidateSeed } | { error: string }> {
  try {
    const response = await fetchTextLimited(
      fetchImpl,
      seed.checksum.url,
      { headers: ASSET_HEADERS },
      CHECKSUM_TIMEOUT_MS,
      MAX_CHECKSUM_BYTES
    )
    if (!response.ok) {
      throw new UpdaterCoreError('HTTP_ERROR', `校验文件下载失败（HTTP ${response.status}）`)
    }
    if (!isAllowedFinalUrl(response.finalUrl, seed.config)) {
      throw new UpdaterCoreError('UNSAFE_URL', '校验文件地址不在白名单内')
    }
    const hash = parseSha256File(response.text, installerName)
    if (!hash) {
      throw new UpdaterCoreError('CHECKSUM_INVALID', 'SHA-256 校验文件格式无效')
    }
    if (seed.installer.sha256 && seed.installer.sha256 !== hash) {
      throw new UpdaterCoreError('CHECKSUM_MISMATCH', 'Release 附件摘要与 SHA-256 文件不一致')
    }
    return { hash, seed }
  } catch (error) {
    return {
      error: error instanceof UpdaterCoreError ? error.message : '校验文件获取失败'
    }
  }
}

export async function checkForUpdate(options: UpdateCheckOptions): Promise<UpdateCheckResult> {
  const sources = options.sources ?? createUpdateSources()
  const preference = options.preference
  const currentVersion = parseStableVersion(options.currentVersion)
  if (!currentVersion) {
    return {
      probes: [],
      plan: null,
      error: {
        code: 'INVALID_VERSION',
        message: `当前应用版本号无法识别：${options.currentVersion}`
      }
    }
  }
  const sourceIds: UpdateSourceId[] =
    preference === 'auto' ? ['github', 'gitcode'] : [preference]
  const timeoutMs = options.timeoutMs ?? PROBE_TIMEOUT_MS
  let probeResults: SourceProbe[]
  try {
    probeResults = await Promise.all(
      sourceIds.map((sourceId) => probeSource(sources[sourceId], options.fetchImpl, timeoutMs))
    )
  } catch {
    probeResults = sourceIds.map((sourceId) => ({
      source: sourceId,
      available: false,
      latencyMs: null,
      latestVersion: null,
      releases: [],
      error: '网络连接失败'
    }))
  }
  const probes = probeResults.map(toPublicProbe)
  const reachable = probeResults.filter((probe) => probe.available)
  if (reachable.length === 0) {
    const details = probeResults
      .map((probe) => `${sources[probe.source].label}（${probe.error ?? '不可用'}）`)
      .join('、')
    return {
      probes,
      plan: null,
      error: {
        code: 'NO_SOURCE',
        message: `无法连接更新源：${details}。请检查网络，或在设置中切换更新源后重试。`
      }
    }
  }

  let targetVersion: string | null = null
  for (const probe of reachable) {
    for (const release of probe.releases) {
      if (!targetVersion || compareVersions(release.version, targetVersion) > 0) {
        targetVersion = release.version
      }
    }
  }
  if (!targetVersion || compareVersions(targetVersion, currentVersion) <= 0) {
    return { probes, plan: null, error: null }
  }

  const installerName = installerFileName(targetVersion)
  const checksumName = checksumFileName(targetVersion)
  const orderedProbes = [...reachable].sort(
    (left, right) => (left.latencyMs ?? Number.MAX_SAFE_INTEGER) - (right.latencyMs ?? Number.MAX_SAFE_INTEGER)
  )
  const seeds: CandidateSeed[] = []
  for (const probe of orderedProbes) {
    const config = sources[probe.source]
    const release = probe.releases.find((item) => item.version === targetVersion)
    if (!release) continue
    const installer = findAsset(release, config, installerName)
    const checksum = findAsset(release, config, checksumName)
    if (!installer || !checksum) continue
    seeds.push({
      source: probe.source,
      label: config.label,
      release,
      installer,
      checksum,
      latencyMs: probe.latencyMs ?? 0,
      config
    })
  }
  if (seeds.length === 0) {
    return {
      probes,
      plan: null,
      error: {
        code: 'UPDATE_ASSET_UNAVAILABLE',
        message: `v${targetVersion} 缺少可用的安装包或 SHA-256 校验文件，已拒绝更新。`
      }
    }
  }

  const resolved = await Promise.all(
    seeds.map((seed) => resolveChecksum(options.fetchImpl, seed, installerName))
  )
  const usable = resolved.filter(
    (item): item is { hash: string; seed: CandidateSeed } => 'hash' in item
  )
  if (usable.length === 0) {
    const reasons = resolved
      .map((item) => ('error' in item ? item.error : ''))
      .filter((item) => item.length > 0)
    return {
      probes,
      plan: null,
      error: {
        code: 'CHECKSUM_MISSING',
        message: `无法获取 v${targetVersion} 的有效 SHA-256 校验文件：${reasons.join('；')}`
      }
    }
  }
  const hashes = new Set(usable.map((item) => item.hash))
  if (hashes.size > 1) {
    return {
      probes,
      plan: null,
      error: {
        code: 'CHECKSUM_SOURCES_DIFFER',
        message: `GitHub 与 GitCode 提供的 v${targetVersion} SHA-256 不一致，已拒绝更新。`
      }
    }
  }
  const expectedSha256 = usable[0]!.hash
  const candidates: UpdateCandidate[] = usable.map(({ seed }) => ({
    source: seed.source,
    label: seed.label,
    release: seed.release,
    installerUrl: seed.installer.url,
    installerSize: seed.installer.size,
    installerDigest: seed.installer.sha256,
    checksumUrl: seed.checksum.url,
    expectedSha256,
    latencyMs: seed.latencyMs,
    config: seed.config
  }))
  const primary = candidates[0]!
  const release: UpdaterReleaseInfo = {
    version: targetVersion,
    title: primary.release.title,
    notes: primary.release.notes,
    source: primary.source,
    publishedAt: primary.release.publishedAt,
    sizeBytes: primary.installerSize
  }
  return {
    probes,
    plan: { version: targetVersion, release, sha256: expectedSha256, candidates },
    error: null
  }
}

async function downloadFromCandidate(
  candidate: UpdateCandidate,
  plan: UpdatePlan,
  options: UpdateDownloadOptions,
  finalPath: string,
  fileName: string
): Promise<DownloadedInstaller> {
  if (!isAllowedAssetUrl(candidate.installerUrl, candidate.config, candidate.release.tag, fileName)) {
    throw new UpdaterCoreError('UNSAFE_URL', '安装包地址不在白名单内')
  }
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_DOWNLOAD_IDLE_TIMEOUT_MS
  const maxBytes = options.maxBytes ?? DEFAULT_DOWNLOAD_MAX_BYTES
  const controller = new AbortController()
  let timedOut = false
  let timer: NodeJS.Timeout | null = null
  const armTimer = (): void => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, idleTimeoutMs)
  }
  const partPath = `${finalPath}.part`
  let handle: FileHandle | null = null
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null
  try {
    armTimer()
    const response = await options.fetchImpl(candidate.installerUrl, {
      headers: ASSET_HEADERS,
      signal: controller.signal
    })
    if (!response.ok) {
      throw new UpdaterCoreError('DOWNLOAD_FAILED', `下载失败（HTTP ${response.status}）`)
    }
    const finalUrl = response.url || candidate.installerUrl
    if (!isAllowedFinalUrl(finalUrl, candidate.config)) {
      throw new UpdaterCoreError('UNSAFE_URL', '下载被重定向到非白名单地址')
    }
    if (!response.body) {
      throw new UpdaterCoreError('DOWNLOAD_FAILED', '更新源未返回可下载内容')
    }
    const contentLengthHeader = response.headers.get('content-length')
    const contentLength =
      contentLengthHeader && /^\d+$/.test(contentLengthHeader.trim())
        ? Number(contentLengthHeader.trim())
        : null
    if (contentLength !== null && contentLength > maxBytes) {
      throw new UpdaterCoreError('DOWNLOAD_FAILED', '安装包超过允许的大小上限')
    }
    if (candidate.installerSize !== null && contentLength !== null) {
      if (candidate.installerSize !== contentLength) {
        throw new UpdaterCoreError('DOWNLOAD_FAILED', '安装包大小与 Release 描述不一致')
      }
    }
    const expectedTotal = candidate.installerSize ?? contentLength ?? null
    await fs.mkdir(options.directory, { recursive: true })
    await fs.rm(partPath, { force: true })
    handle = await fs.open(partPath, 'w')
    const hash = createHash('sha256')
    reader = response.body.getReader()
    let receivedBytes = 0
    for (;;) {
      armTimer()
      const { value, done } = await reader.read()
      if (done) break
      if (!value || value.byteLength === 0) continue
      receivedBytes += value.byteLength
      if (receivedBytes > maxBytes) {
        throw new UpdaterCoreError('DOWNLOAD_FAILED', '安装包超过允许的大小上限')
      }
      hash.update(value)
      let offset = 0
      while (offset < value.byteLength) {
        const { bytesWritten } = await handle.write(value, offset, value.byteLength - offset)
        if (bytesWritten <= 0) {
          throw new UpdaterCoreError('DOWNLOAD_FAILED', '写入安装包失败')
        }
        offset += bytesWritten
      }
      try {
        options.onProgress?.({
          source: candidate.source,
          receivedBytes,
          totalBytes: expectedTotal
        })
      } catch {
        // 进度回调失败不影响下载
      }
    }
    await handle.close()
    handle = null
    if (expectedTotal !== null && receivedBytes !== expectedTotal) {
      throw new UpdaterCoreError('DOWNLOAD_FAILED', '安装包下载不完整')
    }
    const digest = hash.digest('hex')
    if (digest !== plan.sha256) {
      throw new UpdaterCoreError('CHECKSUM_MISMATCH', '安装包 SHA-256 校验失败')
    }
    await fs.rm(finalPath, { force: true })
    await fs.rename(partPath, finalPath)
    return {
      filePath: finalPath,
      fileName,
      sha256: digest,
      sizeBytes: receivedBytes,
      source: candidate.source
    }
  } catch (error) {
    if (handle) {
      try {
        await handle.close()
      } catch {
        // 忽略关闭失败
      }
    }
    try {
      await fs.rm(partPath, { force: true })
    } catch {
      // 忽略清理失败
    }
    if (timedOut) {
      throw new UpdaterCoreError('TIMEOUT', '下载超时')
    }
    if (error instanceof UpdaterCoreError) throw error
    if (error instanceof Error && error.name === 'AbortError') {
      throw new UpdaterCoreError('DOWNLOAD_FAILED', '下载被取消')
    }
    throw new UpdaterCoreError('DOWNLOAD_FAILED', '下载过程中发生网络错误')
  } finally {
    if (timer) clearTimeout(timer)
    try {
      reader?.releaseLock()
    } catch {
      // 忽略释放失败
    }
  }
}

export async function downloadUpdate(
  plan: UpdatePlan,
  options: UpdateDownloadOptions
): Promise<DownloadedInstaller> {
  const fileName = installerFileName(plan.version)
  await fs.mkdir(options.directory, { recursive: true })
  const finalPath = path.join(options.directory, fileName)
  const failures: string[] = []
  for (const candidate of plan.candidates) {
    try {
      return await downloadFromCandidate(candidate, plan, options, finalPath, fileName)
    } catch (error) {
      failures.push(
        `${candidate.label}：${error instanceof UpdaterCoreError ? error.message : '下载失败'}`
      )
      try {
        await fs.rm(`${finalPath}.part`, { force: true })
      } catch {
        // 忽略清理失败
      }
    }
  }
  throw new UpdaterCoreError('DOWNLOAD_FAILED', `所有更新源下载均失败：${failures.join('；')}`)
}

export async function verifyFileSha256(filePath: string, expectedSha256: string): Promise<boolean> {
  try {
    const handle = await fs.open(filePath, 'r')
    try {
      const hash = createHash('sha256')
      const buffer = Buffer.allocUnsafe(1024 * 1024)
      for (;;) {
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, null)
        if (bytesRead === 0) break
        hash.update(buffer.subarray(0, bytesRead))
      }
      return hash.digest('hex') === expectedSha256.toLowerCase()
    } finally {
      await handle.close()
    }
  } catch {
    return false
  }
}

export async function verifyInstallerFile(
  directory: string,
  fileName: string,
  expectedSha256: string
): Promise<boolean> {
  if (!INSTALLER_PATTERN.test(fileName)) return false
  const target = path.join(directory, fileName)
  try {
    const info = await fs.lstat(target)
    if (!info.isFile() || info.isSymbolicLink()) return false
  } catch {
    return false
  }
  return verifyFileSha256(target, expectedSha256)
}

/**
 * 启动安装向导前清理本次更新目录中不属于目标安装包的残留文件。
 */
export async function pruneUpdateDirectory(directory: string, keepFileName?: string): Promise<void> {
  let entries: string[]
  try {
    entries = await fs.readdir(directory)
  } catch {
    return
  }
  for (const entry of entries) {
    if (entry === keepFileName) continue
    if (
      entry.endsWith('.part') ||
      INSTALLER_PATTERN.test(entry) ||
      entry.endsWith('.sha256')
    ) {
      try {
        await fs.rm(path.join(directory, entry), { force: true, recursive: true })
      } catch {
        // 忽略清理失败
      }
    }
  }
}
