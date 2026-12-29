#!/usr/bin/env node
/**
 * 将移动端 GitHub Release 同步到 GitCode：
 * - 只接受 mobile-v<version> 标签与 FlowTask-Mobile-<version>.apk；
 * - 从 GitHub Release 下载 APK 与 SHA-256，校验一致后才上传；
 * - 使用相同发布说明、目标提交和附件摘要，可重复执行。
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseChecksumFile, syncGitCodeRelease } from './sync-gitcode-release.mjs'

const DEFAULT_GITHUB_REPO = 'lanlan0811/FlowTask'
const DEFAULT_GITCODE_REPO = 'lan0811/flowtask'
const DEFAULT_API_BASE = 'https://api.gitcode.com/api/v5'
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const MAX_CHECKSUM_BYTES = 8 * 1024
const DEFAULT_MAX_APK_BYTES = 512 * 1024 * 1024
const DEFAULT_RETRY_DELAYS_MS = [2000, 4000, 8000, 15000]

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function requireRepo(value, label) {
  const repo = String(value ?? '').trim()
  if (!REPO_PATTERN.test(repo)) {
    throw new Error(`${label} 仓库格式无效：${repo || '(空)'}`)
  }
  return repo
}

async function downloadBytes(fetchImpl, url, options) {
  const delays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS
  let lastError = '未知错误'
  let lastStatus = null
  for (let attempt = 0; attempt <= options.retries; attempt += 1) {
    lastStatus = null
    try {
      const response = await fetchImpl(url, {
        headers: {
          Accept: 'application/octet-stream, */*',
          'User-Agent': 'FlowTask-Mobile-Release-Sync'
        },
        redirect: 'follow'
      })
      if (response.ok) {
        const contentLength = Number(response.headers.get('content-length') ?? NaN)
        if (Number.isFinite(contentLength) && contentLength > options.maxBytes) {
          throw new Error(`${options.label}超过大小限制`)
        }
        const bytes = Buffer.from(await response.arrayBuffer())
        if (bytes.length === 0) throw new Error(`${options.label}内容为空`)
        if (bytes.length > options.maxBytes) throw new Error(`${options.label}超过大小限制`)
        return bytes
      }
      lastError = `HTTP ${response.status}`
      lastStatus = response.status
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    }
    if (attempt < options.retries) {
      const delay = delays[Math.min(attempt, delays.length - 1)] ?? 0
      if (delay > 0) await sleep(delay)
    }
  }
  const error = new Error(`从 GitHub Release 下载${options.label}失败：${lastError}`)
  error.httpStatus = lastStatus
  throw error
}

export async function publishGitCodeMobileRelease(options = {}, deps = {}) {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch
  const log = deps.log ?? options.log ?? ((message) => console.log(message))
  const token = String(options.token ?? '').trim()
  if (!token) {
    throw new Error(
      '缺少 GITCODE_TOKEN：请在 GitHub 仓库 Settings → Secrets and variables → Actions 中配置 GitCode 访问令牌，然后重新发布。'
    )
  }
  const version = String(options.version ?? '').trim()
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`版本号格式无效：${version}`)
  }
  const githubRepo = requireRepo(options.githubRepo ?? DEFAULT_GITHUB_REPO, 'GitHub')
  const gitcodeRepo = requireRepo(options.gitcodeRepo ?? DEFAULT_GITCODE_REPO, 'GitCode')
  const [gitcodeOwner, gitcodeName] = gitcodeRepo.split('/')
  const apiBase = String(options.apiBase ?? DEFAULT_API_BASE).replace(/\/+$/, '')
  const tag = `mobile-v${version}`
  const fileName = `FlowTask-Mobile-${version}.apk`
  const notesFile = path.resolve(
    String(options.notesFile ?? path.join('release', `release-app-${version}.md`))
  )
  const baseUrl = `https://github.com/${githubRepo}/releases/download/${tag}`
  const checksumUrl = `${baseUrl}/${encodeURIComponent(`${fileName}.sha256`)}`
  const apkUrl = `${baseUrl}/${encodeURIComponent(fileName)}`
  const retries = deps.retries ?? 5
  const retryDelaysMs = deps.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS
  const maxApkBytes = deps.maxApkBytes ?? DEFAULT_MAX_APK_BYTES

  log(`下载 GitHub Release ${tag} 的 SHA-256 文件与 APK`)
  const checksumBytes = await downloadBytes(fetchImpl, checksumUrl, {
    retries,
    retryDelaysMs,
    maxBytes: MAX_CHECKSUM_BYTES,
    label: ' SHA-256 校验文件'
  })
  const checksumText = checksumBytes.toString('utf8')
  const expectedHash = parseChecksumFile(checksumText, fileName)
  if (!expectedHash) {
    throw new Error('GitHub Release 的 SHA-256 文件格式无效或文件名不匹配')
  }
  const apkBytes = await downloadBytes(fetchImpl, apkUrl, {
    retries,
    retryDelaysMs,
    maxBytes: maxApkBytes,
    label: 'APK'
  })
  const actualHash = createHash('sha256').update(apkBytes).digest('hex')
  if (actualHash !== expectedHash) {
    throw new Error('GitHub Release APK 与 SHA-256 文件不一致，已中止同步')
  }

  const tempDir = await (deps.mkdtempImpl ?? fs.mkdtemp)(
    path.join((deps.tmpDirImpl ?? os.tmpdir)(), 'flowtask-gitcode-mobile-release-')
  )
  try {
    const apkPath = path.join(tempDir, fileName)
    const checksumPath = `${apkPath}.sha256`
    const writeFileImpl = deps.writeFileImpl ?? fs.writeFile
    await writeFileImpl(apkPath, apkBytes)
    await writeFileImpl(checksumPath, checksumText, 'utf8')
    const result = await syncGitCodeRelease(
      {
        version,
        tag,
        fileName,
        notesFile,
        exePath: apkPath,
        checksumPath,
        token,
        owner: gitcodeOwner,
        repo: gitcodeName,
        apiBase,
        target: options.target,
        log
      },
      {
        fetchImpl,
        readFileImpl: deps.readFileImpl,
        computeSha256: deps.computeSha256,
        log
      }
    )
    return { ...result, sha256: expectedHash, apkUrl, checksumUrl }
  } finally {
    await (deps.rmImpl ?? fs.rm)(tempDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

async function main() {
  const releaseConfig = JSON.parse(await fs.readFile('scripts/mobile-release-config.json', 'utf8'))
  const version = process.env.VERSION?.trim() || releaseConfig.versionName
  const result = await publishGitCodeMobileRelease({
    token: process.env.GITCODE_TOKEN,
    version,
    githubRepo: process.env.GITHUB_REPOSITORY?.trim() || DEFAULT_GITHUB_REPO,
    gitcodeRepo: process.env.GITCODE_REPO?.trim() || DEFAULT_GITCODE_REPO,
    apiBase: process.env.GITCODE_API_BASE?.trim() || DEFAULT_API_BASE,
    notesFile: process.env.RELEASE_NOTES_FILE?.trim() || undefined,
    target: process.env.TARGET_SHA?.trim() || undefined
  })
  console.log(
    `[gitcode-mobile-release] GitCode Release ${result.tag} 同步完成：${result.action}，上传 ${result.uploaded.length} 个附件，跳过 ${result.skipped.length} 个附件`
  )
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(
      `[gitcode-mobile-release] 发布失败：${error instanceof Error ? error.message : String(error)}`
    )
    process.exitCode = 1
  })
}
