import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { writeChecksumFile } from '../release-checksum.mjs'
import {
  parseChecksumFile,
  parseSyncArgs,
  syncGitCodeRelease
} from '../sync-gitcode-release.mjs'
import { publishGitCodeRelease } from '../publish-gitcode-release.mjs'
import { publishGitCodeMobileRelease } from '../publish-gitcode-mobile-release.mjs'

const TOKEN = 'gitcode-test-token-secret'
const VERSION = '1.2.3'
const FILE_NAME = `FlowTask-${VERSION}-x64.exe`
const FULL_NOTES = `# 简程 FlowTask v${VERSION}\n\n## 本次更新\n\n- 自动更新发布流程\n\n> 完整发布说明内容\n`

const tempDirs: string[] = []
const servers: MockGitCodeServer[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await server.close()
  }
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 }).catch(() => undefined)
  }
})

interface MockAsset {
  name: string
  type: string
  size?: number
  digest?: string
  browser_download_url?: string
}

interface MockRelease {
  tag_name: string
  name: string
  body: string
  target_commitish?: string
  prerelease?: boolean
  release_status?: string
  created_at?: string
  assets: MockAsset[]
}

interface MockRequest {
  method: string
  path: string
  authorization: string | null
}

interface MockGitCodeOptions {
  releases?: MockRelease[]
  failCreate?: { status: number; body: string }
  failUpload?: boolean
  dropUploadedAssets?: boolean
}

class MockGitCodeServer {
  readonly releases: MockRelease[] = []
  readonly uploads = new Map<string, Buffer>()
  readonly requests: MockRequest[] = []
  readonly uploadHeaders: Array<Record<string, string | string[] | undefined>> = []
  readonly uploadUrlQueries: string[] = []
  apiBase = ''
  private readonly server: http.Server
  private readonly prefix = '/api/v5/repos/lan0811/flowtask'

  constructor(private readonly options: MockGitCodeOptions = {}) {
    this.releases.push(...(options.releases ?? []))
    this.server = http.createServer((request, response) => {
      void this.handle(request, response)
    })
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve))
    const address = this.server.address()
    if (!address || typeof address === 'string') throw new Error('mock 服务启动失败')
    this.apiBase = `http://127.0.0.1:${address.port}/api/v5`
    servers.push(this)
  }

  async close(): Promise<void> {
    await new Promise<void>((resolve) => this.server.close(() => resolve()))
  }

  private sendJson(response: http.ServerResponse, status: number, body: unknown): void {
    response.statusCode = status
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify(body))
  }

  private async readBody(request: http.IncomingMessage): Promise<Buffer> {
    const chunks: Buffer[] = []
    for await (const chunk of request) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    return Buffer.concat(chunks)
  }

  private releaseView(release: MockRelease): Record<string, unknown> {
    return {
      tag_name: release.tag_name,
      target_commitish: release.target_commitish ?? 'main',
      prerelease: release.prerelease ?? false,
      name: release.name,
      body: release.body,
      author: { id: 'mock', login: 'mock' },
      created_at: release.created_at ?? '2026-12-20T00:00:00Z',
      assets: release.assets.map((asset) => ({ ...asset })),
      release_status: release.release_status ?? 'latest'
    }
  }

  private async handle(
    request: http.IncomingMessage,
    response: http.ServerResponse
  ): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    const method = request.method ?? 'GET'
    const authorization =
      typeof request.headers.authorization === 'string' ? request.headers.authorization : null
    this.requests.push({ method, path: url.pathname, authorization })

    if (url.pathname.startsWith('/obs/')) {
      const body = await this.readBody(request)
      const name = decodeURIComponent(url.pathname.split('/').pop() ?? '')
      this.uploadHeaders.push({ ...request.headers })
      if (this.options.failUpload) {
        this.sendJson(response, 500, { message: 'upload failed' })
        return
      }
      this.uploads.set(name, body)
      if (!this.options.dropUploadedAssets) {
        const tag = url.pathname.split('/')[4] ?? ''
        const release = this.releases.find((item) => item.tag_name === tag)
        if (release) {
          release.assets.push({
            name,
            type: 'attach',
            size: body.length,
            digest: `sha256:${createHash('sha256').update(body).digest('hex')}`,
            browser_download_url: `https://gitcode.com/lan0811/flowtask/releases/download/${tag}/${encodeURIComponent(name)}`
          })
        }
      }
      this.sendJson(response, 200, { ok: true })
      return
    }

    if (url.pathname.startsWith('/api/')) {
      if (authorization !== `Bearer ${TOKEN}`) {
        this.sendJson(response, 401, { message: 'unauthorized' })
        return
      }
    }

    if (!url.pathname.startsWith(this.prefix)) {
      this.sendJson(response, 404, { message: 'not found' })
      return
    }
    const rest = url.pathname.slice(this.prefix.length)

    if (rest === '/releases' && method === 'GET') {
      this.sendJson(response, 200, this.releases.map((release) => this.releaseView(release)))
      return
    }
    if (rest === '/releases' && method === 'POST') {
      if (this.options.failCreate) {
        response.statusCode = this.options.failCreate.status
        response.setHeader('content-type', 'application/json')
        response.end(this.options.failCreate.body)
        return
      }
      const body = JSON.parse((await this.readBody(request)).toString('utf8')) as {
        tag_name: string
        name: string
        body: string
        target_commitish?: string
      }
      if (this.releases.some((release) => release.tag_name === body.tag_name)) {
        this.sendJson(response, 400, { message: 'release already exists' })
        return
      }
      const release: MockRelease = {
        tag_name: body.tag_name,
        name: body.name,
        body: body.body,
        target_commitish: body.target_commitish,
        assets: [],
        release_status: 'latest',
        prerelease: false,
        created_at: '2026-12-20T00:00:00Z'
      }
      this.releases.push(release)
      this.sendJson(response, 200, this.releaseView(release))
      return
    }
    if (rest.startsWith('/releases/tags/') && method === 'GET') {
      const tag = decodeURIComponent(rest.slice('/releases/tags/'.length))
      const release = this.releases.find((item) => item.tag_name === tag)
      if (!release) {
        this.sendJson(response, 404, { message: 'release not found' })
        return
      }
      this.sendJson(response, 200, this.releaseView(release))
      return
    }
    if (rest.endsWith('/upload_url') && method === 'GET') {
      const match = /^\/releases\/(.+)\/upload_url$/.exec(rest)
      const tag = decodeURIComponent(match?.[1] ?? '')
      const fileName = url.searchParams.get('file_name') ?? ''
      this.uploadUrlQueries.push(fileName)
      const release = this.releases.find((item) => item.tag_name === tag)
      if (!release) {
        this.sendJson(response, 404, { message: 'release not found' })
        return
      }
      const origin = new URL(this.apiBase).origin
      this.sendJson(response, 200, {
        url: `${origin}/obs/lan0811/flowtask/${tag}/${encodeURIComponent(fileName)}?signature=abc`,
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-obs-acl': 'private',
          'x-obs-meta-project-id': '42'
        }
      })
      return
    }
    if (/^\/releases\/[^/]+$/.test(rest)) {
      const tag = decodeURIComponent(rest.slice('/releases/'.length))
      const release = this.releases.find((item) => item.tag_name === tag)
      if (!release) {
        this.sendJson(response, 404, { message: 'release not found' })
        return
      }
      if (method === 'GET') {
        this.sendJson(response, 200, this.releaseView(release))
        return
      }
      if (method === 'PATCH') {
        const body = JSON.parse((await this.readBody(request)).toString('utf8')) as {
          name: string
          body: string
        }
        release.name = body.name
        release.body = body.body
        this.sendJson(response, 200, this.releaseView(release))
        return
      }
    }
    this.sendJson(response, 404, { message: 'not found' })
  }
}

async function prepareFiles(version = VERSION) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flowtask-release-script-'))
  tempDirs.push(dir)
  const exePath = path.join(dir, `FlowTask-${version}-x64.exe`)
  const bytes = Buffer.from(`flowtask-installer-${version}-`.repeat(1024))
  await fs.writeFile(exePath, bytes)
  const checksum = await writeChecksumFile(exePath)
  const notesFile = path.join(dir, 'release-notes.md')
  await fs.writeFile(notesFile, FULL_NOTES, 'utf8')
  return {
    dir,
    exePath,
    checksumPath: checksum.checksumPath as string,
    notesFile,
    bytes,
    hash: checksum.hash as string
  }
}

async function startServer(options: MockGitCodeOptions = {}): Promise<MockGitCodeServer> {
  const server = new MockGitCodeServer(options)
  await server.start()
  return server
}

function baseOptions(
  files: Awaited<ReturnType<typeof prepareFiles>>,
  server: MockGitCodeServer
): Record<string, unknown> {
  return {
    version: VERSION,
    notesFile: files.notesFile,
    exePath: files.exePath,
    checksumPath: files.checksumPath,
    apiBase: server.apiBase,
    token: TOKEN,
    log: () => undefined
  }
}

describe('sync-gitcode-release 脚本', () => {
  it('创建 GitCode Release，上传安装包与 SHA-256 并写入完整发布说明', async () => {
    const files = await prepareFiles()
    const server = await startServer()
    const result = await syncGitCodeRelease({
      ...baseOptions(files, server),
      target: 'abc123commit'
    })
    expect(result.action).toBe('created')
    expect(result.uploaded.sort()).toEqual([FILE_NAME, `${FILE_NAME}.sha256`].sort())
    expect(server.releases).toHaveLength(1)
    expect(server.releases[0]).toMatchObject({
      tag_name: `v${VERSION}`,
      name: `简程 FlowTask v${VERSION}`,
      body: FULL_NOTES,
      target_commitish: 'abc123commit'
    })
    expect(server.releases[0]!.assets.map((asset) => asset.name).sort()).toEqual(
      [FILE_NAME, `${FILE_NAME}.sha256`].sort()
    )
    expect(server.uploads.get(FILE_NAME)).toEqual(files.bytes)
    expect(server.uploads.get(`${FILE_NAME}.sha256`)?.toString('utf8')).toBe(
      `${files.hash}  ${FILE_NAME}\n`
    )
    expect(server.uploadUrlQueries).toEqual([FILE_NAME, `${FILE_NAME}.sha256`])
    expect(server.requests.every((item) => item.authorization === `Bearer ${TOKEN}` || item.path.startsWith('/obs/'))).toBe(true)
    expect(server.requests.filter((item) => item.path.startsWith('/obs/')).every((item) => item.authorization === null)).toBe(true)
    expect(server.requests.every((item) => !item.path.includes(TOKEN) && !item.path.includes('access_token'))).toBe(true)
    expect(server.uploadHeaders).toHaveLength(2)
    for (const headers of server.uploadHeaders) {
      expect(headers['x-obs-acl']).toBe('private')
      expect(headers['content-type']).toBe('application/octet-stream')
      expect(headers['x-obs-meta-project-id']).toBe('42')
      expect(headers.authorization).toBeUndefined()
    }
    const methods = server.requests.map((item) => `${item.method} ${item.path.replace(/^\/obs\/.*$/, '/obs')}`)
    expect(methods).toContain('POST /api/v5/repos/lan0811/flowtask/releases')
  })

  it('已存在 Release 时更新说明，已存在且摘要一致的附件跳过，重复执行幂等', async () => {
    const files = await prepareFiles()
    const checksumContent = `${files.hash}  ${FILE_NAME}\n`
    const server = await startServer({
      releases: [
        {
          tag_name: `v${VERSION}`,
          name: '旧名称',
          body: '旧发布说明',
          assets: [
            {
              name: FILE_NAME,
              type: 'attach',
              digest: `sha256:${files.hash}`
            },
            {
              name: `${FILE_NAME}.sha256`,
              type: 'attach',
              digest: `sha256:${createHash('sha256').update(checksumContent).digest('hex')}`
            }
          ]
        }
      ]
    })
    const first = await syncGitCodeRelease(baseOptions(files, server))
    expect(first.action).toBe('updated')
    expect(first.uploaded).toEqual([])
    expect(first.skipped.sort()).toEqual([FILE_NAME, `${FILE_NAME}.sha256`].sort())
    expect(server.releases[0]!.name).toBe(`简程 FlowTask v${VERSION}`)
    expect(server.releases[0]!.body).toBe(FULL_NOTES)
    expect(server.uploads.size).toBe(0)
    expect(
      server.requests.some(
        (item) => item.method === 'POST' && item.path.endsWith('/releases')
      )
    ).toBe(false)

    const second = await syncGitCodeRelease(baseOptions(files, server))
    expect(second.action).toBe('updated')
    expect(second.uploaded).toEqual([])
    expect(server.uploads.size).toBe(0)
  })

  it('缺少 GITCODE_TOKEN 时明确失败且不发起请求', async () => {
    const files = await prepareFiles()
    const server = await startServer()
    await expect(
      syncGitCodeRelease({ ...baseOptions(files, server), token: '' })
    ).rejects.toThrow(/GITCODE_TOKEN/)
    await expect(
      syncGitCodeRelease({ ...baseOptions(files, server), token: '   ' })
    ).rejects.toThrow(/Secrets/)
    expect(server.requests).toHaveLength(0)
  })

  it('本地 SHA-256 与安装包不一致时中止同步', async () => {
    const files = await prepareFiles()
    const server = await startServer()
    await fs.writeFile(files.checksumPath, `${'0'.repeat(64)}  ${FILE_NAME}\n`, 'utf8')
    await expect(syncGitCodeRelease(baseOptions(files, server))).rejects.toThrow(
      /本地安装包 SHA-256 与校验文件不一致/
    )
    expect(server.requests).toHaveLength(0)
  })

  it('同名附件摘要不一致时失败且不覆盖', async () => {
    const files = await prepareFiles()
    const server = await startServer({
      releases: [
        {
          tag_name: `v${VERSION}`,
          name: '旧名称',
          body: '旧说明',
          assets: [
            {
              name: FILE_NAME,
              type: 'attach',
              digest: `sha256:${'a'.repeat(64)}`
            }
          ]
        }
      ]
    })
    await expect(syncGitCodeRelease(baseOptions(files, server))).rejects.toThrow(
      /摘要与本地不一致/
    )
    expect(server.uploads.size).toBe(0)
  })

  it('API 失败时抛出含状态码的错误，且不回显令牌', async () => {
    const files = await prepareFiles()
    const server = await startServer({
      failCreate: {
        status: 403,
        body: JSON.stringify({ message: `forbidden token=${TOKEN}` })
      }
    })
    let message = ''
    try {
      await syncGitCodeRelease(baseOptions(files, server))
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    expect(message).toContain('HTTP 403')
    expect(message).toContain('创建 GitCode Release')
    expect(message).not.toContain(TOKEN)
    expect(message).toContain('***')
  })

  it('附件上传失败时抛出错误', async () => {
    const files = await prepareFiles()
    const server = await startServer({ failUpload: true })
    await expect(syncGitCodeRelease(baseOptions(files, server))).rejects.toThrow(
      /上传附件 FlowTask-1\.2\.3-x64\.exe 到 GitCode失败（HTTP 500）/
    )
  })

  it('发布后核对发现缺少附件时报错', async () => {
    const files = await prepareFiles()
    const server = await startServer({ dropUploadedAssets: true })
    await expect(syncGitCodeRelease(baseOptions(files, server))).rejects.toThrow(
      /发布后核对失败/
    )
  })

  it('参数解析校验必填项与版本号', () => {
    const valid = parseSyncArgs([
      '--version',
      VERSION,
      '--notes-file',
      'notes.md',
      '--exe',
      FILE_NAME,
      '--checksum',
      `${FILE_NAME}.sha256`
    ])
    expect(valid).toMatchObject({ version: VERSION, owner: 'lan0811', repo: 'flowtask' })
    expect(() => parseSyncArgs(['--version', VERSION])).toThrow(/缺少 --notes-file/)
    expect(() => parseSyncArgs(['--version', 'v1.2.3', '--notes-file', 'n', '--exe', 'e', '--checksum', 'c'])).toThrow(
      /版本号格式无效/
    )
    expect(() => parseSyncArgs(['--unknown', 'x'])).toThrow(/未知参数/)
    expect(() => parseSyncArgs(['--version'])).toThrow(/缺少取值/)
  })

  it('解析校验文件格式', () => {
    const hash = 'a'.repeat(64)
    expect(parseChecksumFile(`${hash}  ${FILE_NAME}\n`, FILE_NAME)).toBe(hash)
    expect(parseChecksumFile(`${hash} *${FILE_NAME}`, FILE_NAME)).toBe(hash)
    expect(parseChecksumFile(`${hash}  other.exe\n`, FILE_NAME)).toBeNull()
    expect(parseChecksumFile(`${hash}\n${hash}\n`, FILE_NAME)).toBeNull()
    expect(parseChecksumFile(`${hash.toUpperCase()}  ${FILE_NAME}\n`, FILE_NAME)).toBe(hash)
  })
})

function githubFetch(files: Awaited<ReturnType<typeof prepareFiles>>, options: {
  checksumText?: string
  checksumFailures?: number
  installerHashText?: string
  githubRequests?: string[]
}) {
  let checksumAttempts = 0
  const githubBase = `https://github.com/lanlan0811/FlowTask/releases/download/v${VERSION}`
  const fetchImpl = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const target = String(url)
    if (target.startsWith('https://github.com/')) options.githubRequests?.push(target)
    if (target === `${githubBase}/${FILE_NAME}.sha256`) {
      if (checksumAttempts < (options.checksumFailures ?? 0)) {
        checksumAttempts += 1
        return new Response('not found', { status: 404 })
      }
      return new Response(
        options.checksumText ?? `${options.installerHashText ?? files.hash}  ${FILE_NAME}\n`,
        { status: 200 }
      )
    }
    if (target === `${githubBase}/${FILE_NAME}`) {
      return new Response(files.bytes, { status: 200 })
    }
    return fetch(target, init)
  }
  return fetchImpl
}

describe('publish-gitcode-release 脚本', () => {
  it('下载 GitHub Release 安装包与 SHA-256，校验后同步到 GitCode 并上传两个附件', async () => {
    const files = await prepareFiles()
    const server = await startServer()
    const githubRequests: string[] = []
    const result = await publishGitCodeRelease(
      {
        token: TOKEN,
        version: VERSION,
        notesFile: files.notesFile,
        apiBase: server.apiBase,
        log: () => undefined
      },
      {
        fetchImpl: githubFetch(files, { githubRequests }),
        retries: 0,
        retryDelaysMs: [0],
        log: () => undefined
      }
    )
    expect(result.action).toBe('created')
    expect(result.sha256).toBe(files.hash)
    expect(result.uploaded.sort()).toEqual([FILE_NAME, `${FILE_NAME}.sha256`].sort())
    expect(server.releases[0]!.body).toBe(FULL_NOTES)
    expect(server.uploads.get(FILE_NAME)).toEqual(files.bytes)
    expect(server.uploads.get(`${FILE_NAME}.sha256`)?.toString('utf8')).toBe(
      `${files.hash}  ${FILE_NAME}\n`
    )
    expect(githubRequests).toEqual([
      `https://github.com/lanlan0811/FlowTask/releases/download/v${VERSION}/${FILE_NAME}.sha256`,
      `https://github.com/lanlan0811/FlowTask/releases/download/v${VERSION}/${FILE_NAME}`
    ])
  })

  it('GitHub 资产短暂 404 时重试后成功', async () => {
    const files = await prepareFiles()
    const server = await startServer()
    const result = await publishGitCodeRelease(
      {
        token: TOKEN,
        version: VERSION,
        notesFile: files.notesFile,
        apiBase: server.apiBase,
        log: () => undefined
      },
      {
        fetchImpl: githubFetch(files, { checksumFailures: 2 }),
        retries: 2,
        retryDelaysMs: [0],
        log: () => undefined
      }
    )
    expect(result.uploaded).toHaveLength(2)
  })

  it('GitHub 安装包与 SHA-256 文件不一致时中止，不访问 GitCode', async () => {
    const files = await prepareFiles()
    const server = await startServer()
    await expect(
      publishGitCodeRelease(
        {
          token: TOKEN,
          version: VERSION,
          notesFile: files.notesFile,
          apiBase: server.apiBase,
          log: () => undefined
        },
        {
          fetchImpl: githubFetch(files, { installerHashText: 'f'.repeat(64) }),
          retries: 0,
          retryDelaysMs: [0],
          log: () => undefined
        }
      )
    ).rejects.toThrow(/安装包与 SHA-256 文件不一致/)
    expect(server.requests).toHaveLength(0)
  })

  it('GitHub Release 缺少 SHA-256 资产时从安装包计算并补传到 GitCode', async () => {
    const files = await prepareFiles()
    const server = await startServer()
    const result = await publishGitCodeRelease(
      {
        token: TOKEN,
        version: VERSION,
        notesFile: files.notesFile,
        apiBase: server.apiBase,
        log: () => undefined
      },
      {
        fetchImpl: githubFetch(files, { checksumFailures: 1 }),
        retries: 0,
        retryDelaysMs: [0],
        log: () => undefined
      }
    )
    expect(result.sha256).toBe(files.hash)
    expect(result.uploaded.sort()).toEqual([FILE_NAME, `${FILE_NAME}.sha256`].sort())
    expect(server.uploads.get(`${FILE_NAME}.sha256`)?.toString('utf8')).toBe(
      `${files.hash}  ${FILE_NAME}\n`
    )
  })

  it('GitHub Release 的 SHA-256 文件内容非法时中止，不回退到计算哈希', async () => {
    const files = await prepareFiles()
    const server = await startServer()
    await expect(
      publishGitCodeRelease(
        {
          token: TOKEN,
          version: VERSION,
          notesFile: files.notesFile,
          apiBase: server.apiBase,
          log: () => undefined
        },
        {
          fetchImpl: githubFetch(files, { checksumText: 'invalid checksum file' }),
          retries: 0,
          retryDelaysMs: [0],
          log: () => undefined
        }
      )
    ).rejects.toThrow(/SHA-256 文件格式无效/)
    expect(server.requests).toHaveLength(0)
  })

  it('GitCode 已有旧版 Release（仅安装包）时补齐 SHA-256 并更新完整发布说明', async () => {
    const files = await prepareFiles()
    const server = await startServer({
      releases: [
        {
          tag_name: `v${VERSION}`,
          name: '旧名称',
          body: '旧说明',
          assets: [
            {
              name: FILE_NAME,
              type: 'attach',
              digest: `sha256:${files.hash}`
            }
          ]
        }
      ]
    })
    const result = await publishGitCodeRelease(
      {
        token: TOKEN,
        version: VERSION,
        notesFile: files.notesFile,
        apiBase: server.apiBase,
        log: () => undefined
      },
      {
        fetchImpl: githubFetch(files, {}),
        retries: 0,
        retryDelaysMs: [0],
        log: () => undefined
      }
    )
    expect(result.action).toBe('updated')
    expect(result.uploaded).toEqual([`${FILE_NAME}.sha256`])
    expect(result.skipped).toEqual([FILE_NAME])
    expect(server.releases[0]!.body).toBe(FULL_NOTES)
    expect(server.uploads.has(FILE_NAME)).toBe(false)
    expect(server.uploads.has(`${FILE_NAME}.sha256`)).toBe(true)
  })

  it('缺少令牌时不下载 GitHub 资产', async () => {
    const files = await prepareFiles()
    const server = await startServer()
    const githubRequests: string[] = []
    await expect(
      publishGitCodeRelease(
        {
          token: '',
          version: VERSION,
          notesFile: files.notesFile,
          apiBase: server.apiBase,
          log: () => undefined
        },
        { fetchImpl: githubFetch(files, { githubRequests }), retries: 0, retryDelaysMs: [0] }
      )
    ).rejects.toThrow(/GITCODE_TOKEN/)
    expect(githubRequests).toEqual([])
    expect(server.requests).toEqual([])
  })

  it('拒绝非法仓库格式', async () => {
    await expect(
      publishGitCodeRelease(
        {
          token: TOKEN,
          version: VERSION,
          githubRepo: 'bad repo/../../x',
          notesFile: 'notes.md'
        },
        { retries: 0, retryDelaysMs: [0], log: () => undefined }
      )
    ).rejects.toThrow(/仓库格式无效/)
  })
})

describe('移动端 GitCode Release 同步', () => {
  it('使用 mobile-v 标签和 APK 文件名创建独立 Release 并上传两个附件', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flowtask-mobile-release-script-'))
    tempDirs.push(dir)
    const apkName = `FlowTask-Mobile-${VERSION}.apk`
    const apkPath = path.join(dir, apkName)
    const bytes = Buffer.from(`flowtask-mobile-${VERSION}-`.repeat(1024))
    await fs.writeFile(apkPath, bytes)
    const checksum = await writeChecksumFile(apkPath)
    const notesFile = path.join(dir, 'release-notes.md')
    await fs.writeFile(notesFile, FULL_NOTES, 'utf8')
    const server = await startServer()
    const baseUrl = `https://github.com/lanlan0811/FlowTask/releases/download/mobile-v${VERSION}`
    const result = await publishGitCodeMobileRelease(
      {
        token: TOKEN,
        version: VERSION,
        notesFile,
        apiBase: server.apiBase,
        target: 'abc123commit',
        log: () => undefined
      },
      {
        fetchImpl: async (url, init) => {
          const target = String(url)
          if (target === `${baseUrl}/${apkName}.sha256`) {
            return new Response(`${checksum.hash}  ${apkName}\n`, { status: 200 })
          }
          if (target === `${baseUrl}/${apkName}`) return new Response(bytes, { status: 200 })
          return fetch(target, init)
        },
        retries: 0,
        retryDelaysMs: [0],
        log: () => undefined
      }
    )
    expect(result.tag).toBe(`mobile-v${VERSION}`)
    expect(result.action).toBe('created')
    expect(result.uploaded.sort()).toEqual([apkName, `${apkName}.sha256`].sort())
    expect(server.releases[0]).toMatchObject({
      tag_name: `mobile-v${VERSION}`,
      name: `简程 FlowTask 移动端 v${VERSION}`,
      target_commitish: 'abc123commit'
    })
    expect(server.uploads.get(apkName)).toEqual(bytes)
  })
})
