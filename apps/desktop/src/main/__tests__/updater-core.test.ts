import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import {
  compareVersions,
  createUpdateSources,
  checkForUpdate,
  downloadUpdate,
  installerFileName,
  isAllowedAssetUrl,
  parseGitcodeReleases,
  parseGithubReleases,
  parseSha256File,
  parseStableVersion,
  pruneUpdateDirectory,
  verifyInstallerFile,
  type UpdatePlan,
  type UpdaterFetch
} from '../updater-core'

const GITHUB_API = 'https://api.github.com/repos/lanlan0811/FlowTask/releases?per_page=100'
const GITCODE_API =
  'https://api.gitcode.com/api/v5/repos/lan0811/flowtask/releases?per_page=100&direction=desc'

const tempDirs: string[] = []
const realSetTimeout = setTimeout

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 }).catch(() => undefined)
  }
})

function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex')
}

function withUrl(response: Response, url: string): Response {
  Object.defineProperty(response, 'url', { value: url, configurable: true })
  return response
}

function jsonResponse(body: unknown, url: string, status = 200): Response {
  return withUrl(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' }
    }),
    url
  )
}

function bytesResponse(
  body: Buffer | string,
  url: string,
  options: { status?: number; headers?: Record<string, string> } = {}
): Response {
  return withUrl(
    new Response(body, { status: options.status ?? 200, headers: options.headers }),
    url
  )
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => realSetTimeout(resolve, ms))
}

function ghInstallerUrl(version: string): string {
  return `https://github.com/lanlan0811/FlowTask/releases/download/v${version}/FlowTask-${version}-x64.exe`
}

function ghChecksumUrl(version: string): string {
  return `${ghInstallerUrl(version)}.sha256`
}

function gcInstallerUrl(version: string): string {
  return `https://gitcode.com/lan0811/flowtask/releases/download/v${version}/FlowTask-${version}-x64.exe`
}

function gcChecksumUrl(version: string): string {
  return `${gcInstallerUrl(version)}.sha256`
}

interface ReleaseOptions {
  version: string
  notes?: string
  title?: string
  installer?: {
    bytes?: Buffer
    hash: string
    size?: number
    digest?: string | null
    url?: string
  } | null
  checksum?: { content: string; url?: string } | null
  prerelease?: boolean
  draft?: boolean
  publishedAt?: string
}

function githubRelease(options: ReleaseOptions): Record<string, unknown> {
  const name = installerFileName(options.version)
  const assets: Record<string, unknown>[] = []
  if (options.installer) {
    assets.push({
      name,
      browser_download_url: options.installer.url ?? ghInstallerUrl(options.version),
      size: options.installer.size ?? options.installer.bytes?.length ?? 123,
      digest:
        options.installer.digest === undefined
          ? `sha256:${options.installer.hash}`
          : options.installer.digest
    })
  }
  if (options.checksum) {
    assets.push({
      name: `${name}.sha256`,
      browser_download_url: options.checksum.url ?? ghChecksumUrl(options.version),
      size: Buffer.byteLength(options.checksum.content),
      digest: null
    })
  }
  return {
    tag_name: `v${options.version}`,
    name: options.title ?? `简程 FlowTask v${options.version}`,
    body: options.notes ?? `# v${options.version}\n\n完整更新日志`,
    draft: options.draft ?? false,
    prerelease: options.prerelease ?? false,
    published_at: options.publishedAt ?? '2026-12-20T00:00:00Z',
    assets
  }
}

function gitcodeRelease(options: ReleaseOptions): Record<string, unknown> {
  const name = installerFileName(options.version)
  const assets: Record<string, unknown>[] = [
    {
      name: `v${options.version}.zip`,
      browser_download_url: `https://raw.gitcode.com/lan0811/flowtask/archive/refs/heads/v${options.version}.zip`,
      type: 'source'
    }
  ]
  if (options.installer) {
    assets.push({
      name,
      browser_download_url: options.installer.url ?? gcInstallerUrl(options.version),
      type: 'attach',
      size: options.installer.size ?? options.installer.bytes?.length ?? 123,
      digest:
        options.installer.digest === undefined
          ? `sha256:${options.installer.hash}`
          : options.installer.digest
    })
  }
  if (options.checksum) {
    assets.push({
      name: `${name}.sha256`,
      browser_download_url: options.checksum.url ?? gcChecksumUrl(options.version),
      type: 'attach',
      size: Buffer.byteLength(options.checksum.content)
    })
  }
  return {
    tag_name: `v${options.version}`,
    name: options.title ?? `简程 FlowTask v${options.version}`,
    body: options.notes ?? `# v${options.version}\n\n完整更新日志`,
    prerelease: options.prerelease ?? false,
    draft: options.draft ?? false,
    release_status: options.prerelease ? 'pre' : 'latest',
    created_at: options.publishedAt ?? '2026-12-20T00:00:00Z',
    assets
  }
}

type RouteHandler = (url: string, init?: RequestInit) => Response | Promise<Response>

function routeFetch(routes: Record<string, RouteHandler>): {
  fetchImpl: UpdaterFetch
  calls: string[]
} {
  const calls: string[] = []
  const fetchImpl: UpdaterFetch = async (url, init) => {
    calls.push(url)
    const handler = routes[url]
    if (!handler) throw new TypeError(`unexpected fetch: ${url}`)
    return handler(url, init)
  }
  return { fetchImpl, calls }
}

interface FixtureRelease {
  bytes: Buffer
  hash: string
  notes: string
  checksumContent: string
}

function makeFixtureRelease(version = '2.3.0'): FixtureRelease {
  const bytes = Buffer.from(`MZ-flowtask-${version}-installer-`.repeat(64))
  const hash = sha256(bytes)
  const notes = `# 简程 FlowTask v${version}\n\n## 本次更新\n\n- 自动更新首次发布\n\n### 下载\n\n> 完整内容保持原样 <script>alert(1)</script>`
  return {
    bytes,
    hash,
    notes,
    checksumContent: `${hash}  FlowTask-${version}-x64.exe\n`
  }
}

describe('版本与 Release 解析', () => {
  it('只接受稳定的三段版本号并正确比较', () => {
    expect(parseStableVersion('v2.2.2')).toBe('2.2.2')
    expect(parseStableVersion('2.3.0')).toBe('2.3.0')
    expect(parseStableVersion('v2.3.0-beta.1')).toBeNull()
    expect(parseStableVersion('v2.3')).toBeNull()
    expect(parseStableVersion('v02.3.0')).toBeNull()
    expect(parseStableVersion('not-a-version')).toBeNull()

    expect(compareVersions('2.10.0', '2.9.9')).toBeGreaterThan(0)
    expect(compareVersions('2.2.2', '2.2.2')).toBe(0)
    expect(compareVersions('2.2.1', '2.2.2')).toBeLessThan(0)
  })

  it('解析 GitHub Release：保留完整更新日志、过滤 draft/prerelease 与非法版本', () => {
    const payload = [
      githubRelease({ version: '2.3.0', notes: '# 完整内容\n\n第一段\n\n第二段' }),
      githubRelease({ version: '2.4.0', prerelease: true }),
      githubRelease({ version: '2.5.0', draft: true }),
      { tag_name: 'v2.6.0-beta.1', name: 'pre', body: '', assets: [] },
      { tag_name: 'v9.9.9', name: 'missing body', assets: [] },
      'garbage',
      null
    ]
    const releases = parseGithubReleases(payload)
    expect(releases.map((release) => release.version)).toEqual(['2.3.0', '9.9.9'])
    expect(releases[0]!.notes).toBe('# 完整内容\n\n第一段\n\n第二段')
    expect(releases[0]!.title).toBe('简程 FlowTask v2.3.0')
    expect(releases[0]!.publishedAt).toBe('2026-12-20T00:00:00.000Z')
    expect(parseGithubReleases({ message: 'not array' })).toEqual([])
  })

  it('解析 GitCode Release：只保留 attach 附件并过滤预发布', () => {
    const hash = 'a'.repeat(64)
    const payload = [
      gitcodeRelease({
        version: '2.2.1',
        installer: { hash, size: 456 },
        checksum: { content: `${hash}  FlowTask-2.2.1-x64.exe\n` }
      }),
      gitcodeRelease({ version: '2.3.0', prerelease: true }),
      { tag_name: 'v2.4.0', name: 'x', body: '', release_status: 'latest', assets: 'bad' }
    ]
    const releases = parseGitcodeReleases(payload)
    expect(releases.map((release) => release.version)).toEqual(['2.2.1', '2.4.0'])
    const assets = releases[0]!.assets
    expect(assets.map((asset) => asset.name)).toEqual([
      'FlowTask-2.2.1-x64.exe',
      'FlowTask-2.2.1-x64.exe.sha256'
    ])
    expect(assets[0]!.size).toBe(456)
    expect(assets[0]!.sha256).toBe(hash)
    expect(assets[1]!.sha256).toBeNull()
  })

  it('解析 SHA-256 校验文件并拒绝格式异常', () => {
    const hash = 'b'.repeat(64)
    expect(parseSha256File(`${hash}  FlowTask-2.3.0-x64.exe\n`, 'FlowTask-2.3.0-x64.exe')).toBe(hash)
    expect(parseSha256File(`${hash} *FlowTask-2.3.0-x64.exe`, 'FlowTask-2.3.0-x64.exe')).toBe(hash)
    expect(parseSha256File(`${hash.toUpperCase()}\n`, 'FlowTask-2.3.0-x64.exe')).toBe(hash)
    expect(parseSha256File(`${hash}  other.exe\n`, 'FlowTask-2.3.0-x64.exe')).toBeNull()
    expect(parseSha256File(`${hash}  FlowTask-2.3.0-x64.exe\n${hash}  FlowTask-2.3.0-x64.exe\n`, 'FlowTask-2.3.0-x64.exe')).toBeNull()
    expect(parseSha256File('', 'FlowTask-2.3.0-x64.exe')).toBeNull()
    expect(parseSha256File(`${'z'.repeat(64)}\n`, 'FlowTask-2.3.0-x64.exe')).toBeNull()
  })

  it('资产 URL 白名单校验源、协议、端口与路径', () => {
    const sources = createUpdateSources()
    const github = sources.github
    expect(isAllowedAssetUrl(ghInstallerUrl('2.3.0'), github, 'v2.3.0', 'FlowTask-2.3.0-x64.exe')).toBe(true)
    expect(isAllowedAssetUrl(`http://github.com/lanlan0811/FlowTask/releases/download/v2.3.0/FlowTask-2.3.0-x64.exe`, github, 'v2.3.0', 'FlowTask-2.3.0-x64.exe')).toBe(false)
    expect(isAllowedAssetUrl('https://evil.example/lanlan0811/FlowTask/releases/download/v2.3.0/FlowTask-2.3.0-x64.exe', github, 'v2.3.0', 'FlowTask-2.3.0-x64.exe')).toBe(false)
    expect(isAllowedAssetUrl('https://github.com/lanlan0811/FlowTask/releases/download/v2.3.0/other.exe', github, 'v2.3.0', 'FlowTask-2.3.0-x64.exe')).toBe(false)
    expect(isAllowedAssetUrl('https://user:pass@github.com/lanlan0811/FlowTask/releases/download/v2.3.0/FlowTask-2.3.0-x64.exe', github, 'v2.3.0', 'FlowTask-2.3.0-x64.exe')).toBe(false)
    expect(isAllowedAssetUrl('https://gitcode.com/lan0811/flowtask/releases/download/v2.3.0/FlowTask-2.3.0-x64.exe', sources.gitcode, 'v2.3.0', 'FlowTask-2.3.0-x64.exe')).toBe(true)
  })

  it('开发态源覆盖只允许 http/https 且不允许凭据', () => {
    const sources = createUpdateSources({ github: { apiUrl: 'http://127.0.0.1:4567/api' } })
    expect(sources.github.allowedHosts).toEqual(['127.0.0.1'])
    expect(sources.github.allowedPorts).toEqual(['4567'])
    expect(sources.github.allowedProtocols).toEqual(['http:'])
    expect(() => createUpdateSources({ github: { apiUrl: 'file:///etc/passwd' } })).toThrow()
    expect(() => createUpdateSources({ github: { apiUrl: 'http://user:pass@127.0.0.1/api' } })).toThrow()
  })
})

describe('checkForUpdate 双源探测与版本选择', () => {
  it('自动模式取可达源中的最高稳定版本，没有更高版本时返回已是最新', async () => {
    const fixture = makeFixtureRelease('2.3.0')
    const payloadGithub = [githubRelease({ version: '2.3.0', notes: fixture.notes, installer: { bytes: fixture.bytes, hash: fixture.hash }, checksum: { content: fixture.checksumContent } })]
    const payloadGitcode = [gitcodeRelease({ version: '2.2.1', installer: { hash: 'c'.repeat(64) } })]
    const { fetchImpl } = routeFetch({
      [GITHUB_API]: () => jsonResponse(payloadGithub, GITHUB_API),
      [GITCODE_API]: () => jsonResponse(payloadGitcode, GITCODE_API),
      [ghChecksumUrl('2.3.0')]: () => bytesResponse(fixture.checksumContent, ghChecksumUrl('2.3.0'))
    })

    const result = await checkForUpdate({ currentVersion: '2.2.2', preference: 'auto', fetchImpl })
    expect(result.error).toBeNull()
    expect(result.plan?.version).toBe('2.3.0')
    expect(result.plan?.release.notes).toBe(fixture.notes)
    expect(result.plan?.release.source).toBe('github')
    expect(result.plan?.sha256).toBe(fixture.hash)
    expect(result.plan?.candidates.map((candidate) => candidate.source)).toEqual(['github'])
    expect(result.probes.map((probe) => probe.source)).toEqual(['github', 'gitcode'])
    expect(result.probes.every((probe) => probe.available)).toBe(true)
    expect(result.probes.find((probe) => probe.source === 'gitcode')?.latestVersion).toBe('2.2.1')

    const upToDateFixture = [githubRelease({ version: '2.2.2' })]
    const { fetchImpl: upToDateFetch } = routeFetch({
      [GITHUB_API]: () => jsonResponse(upToDateFixture, GITHUB_API),
      [GITCODE_API]: () => jsonResponse(payloadGitcode, GITCODE_API)
    })
    const upToDate = await checkForUpdate({ currentVersion: '2.2.2', preference: 'auto', fetchImpl: upToDateFetch })
    expect(upToDate.error).toBeNull()
    expect(upToDate.plan).toBeNull()
  })

  it('自动模式按探测延迟排序下载候选，两个源都有同版本时都作为候选', async () => {
    const fixture = makeFixtureRelease('2.3.0')
    const gh = [githubRelease({ version: '2.3.0', notes: fixture.notes, installer: { bytes: fixture.bytes, hash: fixture.hash }, checksum: { content: fixture.checksumContent } })]
    const gc = [gitcodeRelease({ version: '2.3.0', notes: fixture.notes, installer: { bytes: fixture.bytes, hash: fixture.hash }, checksum: { content: fixture.checksumContent } })]
    const { fetchImpl, calls } = routeFetch({
      [GITHUB_API]: async () => {
        await sleep(25)
        return jsonResponse(gh, GITHUB_API)
      },
      [GITCODE_API]: () => jsonResponse(gc, GITCODE_API),
      [ghChecksumUrl('2.3.0')]: () => bytesResponse(fixture.checksumContent, ghChecksumUrl('2.3.0')),
      [gcChecksumUrl('2.3.0')]: () => bytesResponse(fixture.checksumContent, gcChecksumUrl('2.3.0'))
    })
    const result = await checkForUpdate({ currentVersion: '2.2.2', preference: 'auto', fetchImpl })
    expect(result.error).toBeNull()
    expect(result.plan?.candidates.map((candidate) => candidate.source)).toEqual(['gitcode', 'github'])
    expect(calls).toContain(ghChecksumUrl('2.3.0'))
    expect(calls).toContain(gcChecksumUrl('2.3.0'))
  })

  it('手动指定源时只探测该源，不使用另一源', async () => {
    const fixture = makeFixtureRelease('2.3.0')
    const gh = [githubRelease({ version: '2.3.0', installer: { bytes: fixture.bytes, hash: fixture.hash }, checksum: { content: fixture.checksumContent } })]
    const { fetchImpl, calls } = routeFetch({
      [GITHUB_API]: () => jsonResponse(gh, GITHUB_API),
      [ghChecksumUrl('2.3.0')]: () => bytesResponse(fixture.checksumContent, ghChecksumUrl('2.3.0'))
    })
    const result = await checkForUpdate({ currentVersion: '2.2.2', preference: 'github', fetchImpl })
    expect(result.error).toBeNull()
    expect(result.probes).toHaveLength(1)
    expect(result.probes[0]!.source).toBe('github')
    expect(calls.some((url) => url.includes('gitcode'))).toBe(false)

    const { fetchImpl: downFetch } = routeFetch({
      [GITHUB_API]: () => jsonResponse({ message: 'rate limit' }, GITHUB_API, 403)
    })
    const failed = await checkForUpdate({ currentVersion: '2.2.2', preference: 'github', fetchImpl: downFetch })
    expect(failed.plan).toBeNull()
    expect(failed.error?.code).toBe('NO_SOURCE')
    expect(failed.error?.message).toContain('GitHub')
  })

  it('两源都不可达时给出明确错误', async () => {
    const { fetchImpl } = routeFetch({
      [GITHUB_API]: () => {
        throw new TypeError('fetch failed')
      },
      [GITCODE_API]: () => {
        throw new TypeError('fetch failed')
      }
    })
    const result = await checkForUpdate({ currentVersion: '2.2.2', preference: 'auto', fetchImpl })
    expect(result.plan).toBeNull()
    expect(result.error?.code).toBe('NO_SOURCE')
    expect(result.probes.every((probe) => !probe.available)).toBe(true)
    expect(result.error?.message).toContain('GitHub')
    expect(result.error?.message).toContain('GitCode')
  })

  it('最新版本缺少安装包或校验文件时拒绝更新，且不会静默降级', async () => {
    const fixture = makeFixtureRelease('2.3.0')
    const missingChecksum = [githubRelease({ version: '2.3.0', installer: { bytes: fixture.bytes, hash: fixture.hash } })]
    const { fetchImpl } = routeFetch({
      [GITHUB_API]: () => jsonResponse(missingChecksum, GITHUB_API),
      [GITCODE_API]: () => jsonResponse([], GITCODE_API)
    })
    const result = await checkForUpdate({ currentVersion: '2.2.2', preference: 'auto', fetchImpl })
    expect(result.plan).toBeNull()
    expect(result.error?.code).toBe('UPDATE_ASSET_UNAVAILABLE')
  })

  it('校验文件下载失败或格式错误时拒绝更新', async () => {
    const fixture = makeFixtureRelease('2.3.0')
    const gh = [githubRelease({ version: '2.3.0', installer: { bytes: fixture.bytes, hash: fixture.hash }, checksum: { content: fixture.checksumContent } })]
    const routes = {
      [GITHUB_API]: () => jsonResponse(gh, GITHUB_API),
      [GITCODE_API]: () => jsonResponse([], GITCODE_API),
      [ghChecksumUrl('2.3.0')]: () => bytesResponse('not a sha256 file', ghChecksumUrl('2.3.0'))
    }
    const { fetchImpl } = routeFetch(routes)
    const result = await checkForUpdate({ currentVersion: '2.2.2', preference: 'auto', fetchImpl })
    expect(result.plan).toBeNull()
    expect(result.error?.code).toBe('CHECKSUM_MISSING')

    const { fetchImpl: missingFetch } = routeFetch({
      [GITHUB_API]: () => jsonResponse(gh, GITHUB_API),
      [GITCODE_API]: () => jsonResponse([], GITCODE_API),
      [ghChecksumUrl('2.3.0')]: () => bytesResponse('missing', ghChecksumUrl('2.3.0'), { status: 404 })
    })
    const missing = await checkForUpdate({ currentVersion: '2.2.2', preference: 'auto', fetchImpl: missingFetch })
    expect(missing.plan).toBeNull()
    expect(missing.error?.code).toBe('CHECKSUM_MISSING')
  })

  it('Release 附件摘要与 SHA-256 文件不一致时拒绝该源', async () => {
    const fixture = makeFixtureRelease('2.3.0')
    const gh = [githubRelease({ version: '2.3.0', installer: { bytes: fixture.bytes, hash: 'd'.repeat(64) }, checksum: { content: fixture.checksumContent } })]
    const { fetchImpl } = routeFetch({
      [GITHUB_API]: () => jsonResponse(gh, GITHUB_API),
      [GITCODE_API]: () => jsonResponse([], GITCODE_API),
      [ghChecksumUrl('2.3.0')]: () => bytesResponse(fixture.checksumContent, ghChecksumUrl('2.3.0'))
    })
    const result = await checkForUpdate({ currentVersion: '2.2.2', preference: 'auto', fetchImpl })
    expect(result.plan).toBeNull()
    expect(result.error?.code).toBe('CHECKSUM_MISSING')
  })

  it('两个源提供不同 SHA-256 时整体拒绝更新', async () => {
    const fixture = makeFixtureRelease('2.3.0')
    const otherHash = 'e'.repeat(64)
    const gh = [githubRelease({ version: '2.3.0', installer: { bytes: fixture.bytes, hash: fixture.hash }, checksum: { content: fixture.checksumContent } })]
    const gc = [gitcodeRelease({ version: '2.3.0', installer: { bytes: fixture.bytes, hash: otherHash }, checksum: { content: `${otherHash}  FlowTask-2.3.0-x64.exe\n` } })]
    const { fetchImpl } = routeFetch({
      [GITHUB_API]: () => jsonResponse(gh, GITHUB_API),
      [GITCODE_API]: () => jsonResponse(gc, GITCODE_API),
      [ghChecksumUrl('2.3.0')]: () => bytesResponse(fixture.checksumContent, ghChecksumUrl('2.3.0')),
      [gcChecksumUrl('2.3.0')]: () => bytesResponse(`${otherHash}  FlowTask-2.3.0-x64.exe\n`, gcChecksumUrl('2.3.0'))
    })
    const result = await checkForUpdate({ currentVersion: '2.2.2', preference: 'auto', fetchImpl })
    expect(result.plan).toBeNull()
    expect(result.error?.code).toBe('CHECKSUM_SOURCES_DIFFER')
  })

  it('拒绝非白名单域名、错误路径与重定向到非白名单地址的校验文件', async () => {
    const fixture = makeFixtureRelease('2.3.0')
    const ghEvilInstaller = [githubRelease({ version: '2.3.0', installer: { bytes: fixture.bytes, hash: fixture.hash, url: `https://evil.example/FlowTask-2.3.0-x64.exe` }, checksum: { content: fixture.checksumContent } })]
    const { fetchImpl } = routeFetch({
      [GITHUB_API]: () => jsonResponse(ghEvilInstaller, GITHUB_API),
      [GITCODE_API]: () => jsonResponse([], GITCODE_API),
      [ghChecksumUrl('2.3.0')]: () => bytesResponse(fixture.checksumContent, ghChecksumUrl('2.3.0'))
    })
    const result = await checkForUpdate({ currentVersion: '2.2.2', preference: 'auto', fetchImpl })
    expect(result.error?.code).toBe('UPDATE_ASSET_UNAVAILABLE')

    const gh = [githubRelease({ version: '2.3.0', installer: { bytes: fixture.bytes, hash: fixture.hash }, checksum: { content: fixture.checksumContent } })]
    const { fetchImpl: redirectFetch } = routeFetch({
      [GITHUB_API]: () => jsonResponse(gh, GITHUB_API),
      [GITCODE_API]: () => jsonResponse([], GITCODE_API),
      [ghChecksumUrl('2.3.0')]: () => bytesResponse(fixture.checksumContent, 'https://evil.example/checksum.sha256')
    })
    const redirected = await checkForUpdate({ currentVersion: '2.2.2', preference: 'auto', fetchImpl: redirectFetch })
    expect(redirected.plan).toBeNull()
    expect(redirected.error?.code).toBe('CHECKSUM_MISSING')
  })

  it('主版本较高但当前版本非法时返回 INVALID_VERSION', async () => {
    const result = await checkForUpdate({
      currentVersion: 'dev',
      preference: 'auto',
      fetchImpl: async () => {
        throw new Error('should not fetch')
      }
    })
    expect(result.error?.code).toBe('INVALID_VERSION')
    expect(result.error?.message).toContain('dev')
  })
})

describe('downloadUpdate 下载、校验与回退', () => {
  async function prepareScenario(
    options: { githubDelayMs?: number; gitcodeDelayMs?: number } = {}
  ) {
    const fixture = makeFixtureRelease('2.3.0')
    const gh = [githubRelease({ version: '2.3.0', notes: fixture.notes, installer: { bytes: fixture.bytes, hash: fixture.hash }, checksum: { content: fixture.checksumContent } })]
    const gc = [gitcodeRelease({ version: '2.3.0', notes: fixture.notes, installer: { bytes: fixture.bytes, hash: fixture.hash }, checksum: { content: fixture.checksumContent } })]
    const routes: Record<string, RouteHandler> = {
      [GITHUB_API]: async () => {
        if (options.githubDelayMs) await sleep(options.githubDelayMs)
        return jsonResponse(gh, GITHUB_API)
      },
      [GITCODE_API]: async () => {
        if (options.gitcodeDelayMs) await sleep(options.gitcodeDelayMs)
        return jsonResponse(gc, GITCODE_API)
      },
      [ghChecksumUrl('2.3.0')]: () => bytesResponse(fixture.checksumContent, ghChecksumUrl('2.3.0')),
      [gcChecksumUrl('2.3.0')]: () => bytesResponse(fixture.checksumContent, gcChecksumUrl('2.3.0')),
      [ghInstallerUrl('2.3.0')]: () => bytesResponse(fixture.bytes, ghInstallerUrl('2.3.0')),
      [gcInstallerUrl('2.3.0')]: () => bytesResponse(fixture.bytes, gcInstallerUrl('2.3.0'))
    }
    return { fixture, routes }
  }

  async function planFor(routes: Record<string, RouteHandler>): Promise<{ plan: UpdatePlan; fetchImpl: UpdaterFetch; calls: string[] }> {
    const { fetchImpl, calls } = routeFetch(routes)
    const result = await checkForUpdate({ currentVersion: '2.2.2', preference: 'auto', fetchImpl })
    if (!result.plan) throw new Error(`plan missing: ${result.error?.message}`)
    return { plan: result.plan, fetchImpl, calls }
  }

  async function makeTempDir(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flowtask-updater-test-'))
    tempDirs.push(dir)
    return dir
  }

  it('下载成功写入文件、校验哈希并上报进度', async () => {
    const { fixture, routes } = await prepareScenario({ gitcodeDelayMs: 20 })
    const { plan, fetchImpl } = await planFor(routes)
    const dir = await makeTempDir()
    const progress: Array<{ receivedBytes: number; totalBytes: number | null }> = []
    const downloaded = await downloadUpdate(plan, {
      directory: dir,
      fetchImpl,
      onProgress: (item) => progress.push({ receivedBytes: item.receivedBytes, totalBytes: item.totalBytes })
    })
    expect(downloaded.source).toBe('github')
    expect(downloaded.sha256).toBe(fixture.hash)
    expect(downloaded.sizeBytes).toBe(fixture.bytes.length)
    expect(await fs.readFile(downloaded.filePath)).toEqual(fixture.bytes)
    expect(progress.length).toBeGreaterThan(0)
    expect(progress.at(-1)?.receivedBytes).toBe(fixture.bytes.length)
    expect(progress.at(-1)?.totalBytes).toBe(fixture.bytes.length)
    expect(await verifyInstallerFile(dir, installerFileName('2.3.0'), fixture.hash)).toBe(true)
    expect(await fs.readdir(dir)).toEqual([installerFileName('2.3.0')])
  })

  it('首选源 HTTP 失败时自动回退到另一源并清理残留', async () => {
    const { fixture, routes } = await prepareScenario({ githubDelayMs: 20 })
    routes[ghInstallerUrl('2.3.0')] = () => bytesResponse('failure', ghInstallerUrl('2.3.0'), { status: 503 })
    const { plan, fetchImpl } = await planFor(routes)
    expect(plan.candidates.map((candidate) => candidate.source)).toEqual(['gitcode', 'github'])
    const dir = await makeTempDir()
    const downloaded = await downloadUpdate(plan, { directory: dir, fetchImpl })
    expect(downloaded.source).toBe('gitcode')
    expect(downloaded.sha256).toBe(fixture.hash)
    expect(await fs.readdir(dir)).toEqual([installerFileName('2.3.0')])
  })

  it('首选源内容哈希不匹配时回退；两源都失败时抛错且不留下安装包', async () => {
    const { fixture, routes } = await prepareScenario({ githubDelayMs: 20 })
    routes[gcInstallerUrl('2.3.0')] = () => bytesResponse(Buffer.from('tampered'), gcInstallerUrl('2.3.0'))
    const { plan, fetchImpl } = await planFor(routes)
    const dir = await makeTempDir()
    const downloaded = await downloadUpdate(plan, { directory: dir, fetchImpl })
    expect(downloaded.source).toBe('github')
    expect(downloaded.sha256).toBe(fixture.hash)

    routes[ghInstallerUrl('2.3.0')] = () => bytesResponse(Buffer.from('tampered'), ghInstallerUrl('2.3.0'))
    const dir2 = await makeTempDir()
    await expect(downloadUpdate(plan, { directory: dir2, fetchImpl })).rejects.toMatchObject({
      code: 'DOWNLOAD_FAILED'
    })
    expect(await fs.readdir(dir2)).toEqual([])
  })

  it('下载被重定向到非白名单地址时拒绝并回退', async () => {
    const { fixture, routes } = await prepareScenario({ githubDelayMs: 20 })
    routes[gcInstallerUrl('2.3.0')] = () =>
      bytesResponse(fixture.bytes, 'https://evil.example/FlowTask-2.3.0-x64.exe')
    const { plan, fetchImpl } = await planFor(routes)
    const dir = await makeTempDir()
    const downloaded = await downloadUpdate(plan, { directory: dir, fetchImpl })
    expect(downloaded.source).toBe('github')
  })

  it('下载超时后失败并清理', async () => {
    const { routes } = await prepareScenario({ githubDelayMs: 20 })
    routes[gcInstallerUrl('2.3.0')] = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'))
        })
      })
    routes[ghInstallerUrl('2.3.0')] = () =>
      bytesResponse('failure', ghInstallerUrl('2.3.0'), { status: 503 })
    const { plan, fetchImpl } = await planFor(routes)
    const dir = await makeTempDir()
    await expect(
      downloadUpdate(plan, { directory: dir, fetchImpl, idleTimeoutMs: 30 })
    ).rejects.toMatchObject({ code: 'DOWNLOAD_FAILED' })
    expect(await fs.readdir(dir)).toEqual([])
  })

  it('下载流中断或超过大小上限时清理', async () => {
    const { fixture, routes } = await prepareScenario({ githubDelayMs: 20 })
    routes[gcInstallerUrl('2.3.0')] = () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(fixture.bytes.subarray(0, 10)))
          controller.error(new Error('socket hang up'))
        }
      })
      return withUrl(new Response(stream, { status: 200 }), gcInstallerUrl('2.3.0'))
    }
    const { plan, fetchImpl } = await planFor(routes)
    const dir = await makeTempDir()
    const downloaded = await downloadUpdate(plan, { directory: dir, fetchImpl })
    expect(downloaded.source).toBe('github')

    routes[ghInstallerUrl('2.3.0')] = () => bytesResponse(fixture.bytes, ghInstallerUrl('2.3.0'))
    const dir2 = await makeTempDir()
    await expect(
      downloadUpdate(plan, { directory: dir2, fetchImpl, maxBytes: 16 })
    ).rejects.toMatchObject({ code: 'DOWNLOAD_FAILED' })
    expect(await fs.readdir(dir2)).toEqual([])
  })

  it('安装包被篡改后 verifyInstallerFile 返回 false，且拒绝非法文件名', async () => {
    const fixture = makeFixtureRelease('2.3.0')
    const dir = await makeTempDir()
    const fileName = installerFileName('2.3.0')
    await fs.writeFile(path.join(dir, fileName), fixture.bytes)
    expect(await verifyInstallerFile(dir, fileName, fixture.hash)).toBe(true)
    await fs.writeFile(path.join(dir, fileName), Buffer.concat([fixture.bytes, Buffer.from('x')]))
    expect(await verifyInstallerFile(dir, fileName, fixture.hash)).toBe(false)
    await fs.writeFile(path.join(dir, 'evil.exe'), fixture.bytes)
    expect(await verifyInstallerFile(dir, 'evil.exe', fixture.hash)).toBe(false)
    expect(await verifyInstallerFile(dir, fileName, fixture.hash)).toBe(false)
  })

  it('pruneUpdateDirectory 清理残留安装包、校验文件与 .part', async () => {
    const dir = await makeTempDir()
    await fs.writeFile(path.join(dir, 'FlowTask-2.2.0-x64.exe'), 'old')
    await fs.writeFile(path.join(dir, 'FlowTask-2.3.0-x64.exe.part'), 'partial')
    await fs.writeFile(path.join(dir, 'FlowTask-2.3.0-x64.exe.sha256'), 'hash')
    await fs.writeFile(path.join(dir, 'keep.txt'), 'keep')
    await fs.writeFile(path.join(dir, 'FlowTask-2.3.0-x64.exe'), 'current')
    await pruneUpdateDirectory(dir, 'FlowTask-2.3.0-x64.exe')
    expect((await fs.readdir(dir)).sort()).toEqual(['FlowTask-2.3.0-x64.exe', 'keep.txt'])
    await pruneUpdateDirectory(dir)
    expect(await fs.readdir(dir)).toEqual(['keep.txt'])
  })
})
