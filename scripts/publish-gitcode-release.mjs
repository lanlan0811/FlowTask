#!/usr/bin/env node
/**
 * 将当前版本的 GitCode Release 与 GitHub Release 对齐：
 * - 从 GitHub Release 下载安装包与 SHA-256 校验文件并校验；
 *   历史版本 GitHub Release 没有 .sha256 资产时，从安装包计算 SHA-256 后补传 GitCode；
 * - 创建或更新 GitCode Release 的名称与完整发布说明；
 * - 上传 GitCode 缺失的安装包 / SHA-256 附件，并核对摘要；
 * - 已存在且摘要一致的附件跳过，可重复执行。
 *
 * 环境变量：GITCODE_TOKEN（必需）、VERSION、GITHUB_REPO、GITCODE_REPO、
 * GITCODE_API_BASE、TARGET_SHA、RELEASE_NOTES_FILE（后四项可选）。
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
const DEFAULT_MAX_INSTALLER_BYTES = 512 * 1024 * 1024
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
          'User-Agent': 'FlowTask-Release-Sync'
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

export async function publishGitCodeRelease(options = {}, deps = {}) {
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
  const fileName = `FlowTask-${version}-x64.exe`
  const notesFile = path.resolve(
    String(options.notesFile ?? path.join('release', `release-${version}.md`))
  )
  const baseUrl = `https://github.com/${githubRepo}/releases/download/v${version}`
  const checksumUrl = `${baseUrl}/${encodeURIComponent(`${fileName}.sha256`)}`
  const installerUrl = `${baseUrl}/${encodeURIComponent(fileName)}`
  const retries = deps.retries ?? 5
  const retryDelaysMs = deps.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS
  const maxInstallerBytes = deps.maxInstallerBytes ?? DEFAULT_MAX_INSTALLER_BYTES

  log(`下载 GitHub Release v${version} 的 SHA-256 文件与安装包`)
  let checksumText = null
  let expectedHash = null
  try {
    const checksumBytes = await downloadBytes(fetchImpl, checksumUrl, {
      retries,
      retryDelaysMs,
      maxBytes: MAX_CHECKSUM_BYTES,
      label: ' SHA-256 校验文件'
    })
    checksumText = checksumBytes.toString('utf8')
    expectedHash = parseChecksumFile(checksumText, fileName)
    if (!expectedHash) {
      throw new Error('GitHub Release 的 SHA-256 文件格式无效或文件名不匹配')
    }
  } catch (error) {
    // 兼容未发布 .sha256 资产的历史 Release（如 v2.2.2 及更早版本）：
    // 仅当校验文件明确不存在（HTTP 404）时，才从下载到的安装包计算 SHA-256 并补传 GitCode。
    if (error && typeof error === 'object' && error.httpStatus === 404) {
      log('GitHub Release 缺少 .sha256 资产，将从安装包计算 SHA-256 后补传到 GitCode')
    } else {
      throw error
    }
  }
  const installerBytes = await downloadBytes(fetchImpl, installerUrl, {
    retries,
    retryDelaysMs,
    maxBytes: maxInstallerBytes,
    label: '安装包'
  })
  const actualHash = createHash('sha256').update(installerBytes).digest('hex')
  if (expectedHash) {
    if (actualHash !== expectedHash) {
      throw new Error('GitHub Release 安装包与 SHA-256 文件不一致，已中止同步')
    }
  } else {
    expectedHash = actualHash
    checksumText = `${actualHash}  ${fileName}\n`
  }

  const tempDir = await (deps.mkdtempImpl ?? fs.mkdtemp)(
    path.join((deps.tmpDirImpl ?? os.tmpdir)(), 'flowtask-gitcode-release-')
  )
  try {
    const exePath = path.join(tempDir, fileName)
    const checksumPath = `${exePath}.sha256`
    const writeFileImpl = deps.writeFileImpl ?? fs.writeFile
    await writeFileImpl(exePath, installerBytes)
    await writeFileImpl(checksumPath, checksumText, 'utf8')
    const result = await syncGitCodeRelease(
      {
        version,
        notesFile,
        exePath,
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
    return { ...result, sha256: expectedHash, installerUrl, checksumUrl }
  } finally {
    await (deps.rmImpl ?? fs.rm)(tempDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

async function main() {
  const packageJson = JSON.parse(await fs.readFile('package.json', 'utf8'))
  const version = process.env.VERSION?.trim() || packageJson.version
  const result = await publishGitCodeRelease({
    token: process.env.GITCODE_TOKEN,
    version,
    githubRepo: process.env.GITHUB_REPOSITORY?.trim() || DEFAULT_GITHUB_REPO,
    gitcodeRepo: process.env.GITCODE_REPO?.trim() || DEFAULT_GITCODE_REPO,
    apiBase: process.env.GITCODE_API_BASE?.trim() || DEFAULT_API_BASE,
    notesFile: process.env.RELEASE_NOTES_FILE?.trim() || undefined,
    target: process.env.TARGET_SHA?.trim() || undefined
  })
  console.log(
    `[gitcode-release] GitCode Release ${result.tag} 同步完成：${result.action}，上传 ${result.uploaded.length} 个附件，跳过 ${result.skipped.length} 个附件`
  )
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(
      `[gitcode-release] 发布失败：${error instanceof Error ? error.message : String(error)}`
    )
    process.exitCode = 1
  })
}
