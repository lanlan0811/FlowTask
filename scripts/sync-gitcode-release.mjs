#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { computeFileSha256 } from './release-checksum.mjs'

const DEFAULT_API_BASE = 'https://api.gitcode.com/api/v5'
const DEFAULT_OWNER = 'lan0811'
const DEFAULT_REPO = 'flowtask'
const USER_AGENT = 'FlowTask-Release-Sync'
const ARG_TO_OPTION = {
  '--version': 'version',
  '--notes-file': 'notesFile',
  '--exe': 'exePath',
  '--checksum': 'checksumPath',
  '--target': 'target',
  '--owner': 'owner',
  '--repo': 'repo',
  '--api-base': 'apiBase',
  '--name': 'name'
}

export function parseSyncArgs(argv) {
  const options = { owner: DEFAULT_OWNER, repo: DEFAULT_REPO, apiBase: DEFAULT_API_BASE }
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    const key = ARG_TO_OPTION[flag]
    if (!key) throw new Error(`未知参数：${flag}`)
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`参数 ${flag} 缺少取值`)
    }
    options[key] = value
    index += 1
  }
  if (!options.version) throw new Error('缺少 --version')
  if (!options.notesFile) throw new Error('缺少 --notes-file')
  if (!options.exePath) throw new Error('缺少 --exe')
  if (!options.checksumPath) throw new Error('缺少 --checksum')
  if (!/^\d+\.\d+\.\d+$/.test(options.version)) {
    throw new Error(`版本号格式无效：${options.version}`)
  }
  return options
}

export function parseChecksumFile(content, expectedFileName) {
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
  if (lines.length !== 1) return null
  const match = /^([0-9a-fA-F]{64})(?:[ \t]+\*?(.+))?$/.exec(lines[0])
  if (!match) return null
  if (match[2] !== undefined && match[2].trim() !== expectedFileName) return null
  return match[1].toLowerCase()
}

function sanitizeSnippet(text, token) {
  const value = String(text ?? '')
  const scrubbed = token ? value.replaceAll(token, '***') : value
  return scrubbed.replace(/\s+/g, ' ').trim().slice(0, 300)
}

async function readErrorSnippet(response, token) {
  try {
    return sanitizeSnippet(await response.text(), token)
  } catch {
    return ''
  }
}

function isMissingReleaseResponse(response) {
  return response.status === 404 || response.status === 400
}

export async function syncGitCodeRelease(options, deps = {}) {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch
  const readFileImpl = deps.readFileImpl ?? readFile
  const computeSha256 = deps.computeSha256 ?? computeFileSha256
  const log = deps.log ?? options.log ?? ((message) => console.log(message))
  const token = String(options.token ?? '').trim()
  if (!token) {
    throw new Error(
      '缺少 GITCODE_TOKEN：请在 GitHub 仓库 Settings → Secrets and variables → Actions 中配置 GitCode 访问令牌，然后重新发布。'
    )
  }
  const apiBase = String(options.apiBase ?? DEFAULT_API_BASE).replace(/\/+$/, '')
  let parsedBase
  try {
    parsedBase = new URL(apiBase)
  } catch {
    throw new Error(`GitCode API 地址无效：${apiBase}`)
  }
  if (!['http:', 'https:'].includes(parsedBase.protocol) || parsedBase.username || parsedBase.password) {
    throw new Error('GitCode API 地址必须是 http/https 且不能包含凭据')
  }
  const owner = String(options.owner ?? DEFAULT_OWNER)
  const repo = String(options.repo ?? DEFAULT_REPO)
  const version = String(options.version ?? '')
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`版本号格式无效：${version}`)
  }
  const tag = String(options.tag ?? `v${version}`)
  if (!/^(?:mobile-)?v\d+\.\d+\.\d+$/.test(tag)) {
    throw new Error(`Release 标签格式无效：${tag}`)
  }
  const exePath = path.resolve(String(options.exePath ?? ''))
  const checksumPath = path.resolve(String(options.checksumPath ?? ''))
  const notesPath = path.resolve(String(options.notesFile ?? ''))
  const fileName = path.basename(exePath)
  const expectedFileName = String(options.fileName ?? `FlowTask-${version}-x64.exe`)
  if (fileName !== expectedFileName) {
    throw new Error(`安装包文件名必须为 ${expectedFileName}，当前为 ${fileName}`)
  }

  let notes
  try {
    notes = await readFileImpl(notesPath, 'utf8')
  } catch {
    throw new Error(`无法读取发布说明：${notesPath}`)
  }
  if (typeof notes !== 'string' || !notes.trim()) {
    throw new Error('发布说明文件为空')
  }
  const releaseName =
    String(options.name ?? '').trim() ||
    (fileName.endsWith('.apk') ? `简程 FlowTask 移动端 v${version}` : `简程 FlowTask v${version}`)
  let checksumText
  try {
    checksumText = await readFileImpl(checksumPath, 'utf8')
  } catch {
    throw new Error(`无法读取 SHA-256 校验文件：${checksumPath}`)
  }
  const expectedHash = parseChecksumFile(checksumText, fileName)
  if (!expectedHash) {
    throw new Error('SHA-256 校验文件格式无效或文件名不匹配')
  }
  let exeHash
  try {
    exeHash = await computeSha256(exePath)
  } catch {
    throw new Error(`无法读取安装包：${exePath}`)
  }
  if (exeHash !== expectedHash) {
    throw new Error('本地安装包 SHA-256 与校验文件不一致，已中止同步')
  }
  const checksumFileHash = createHash('sha256').update(checksumText).digest('hex')
  const files = [
    { name: fileName, path: exePath, sha256: exeHash },
    { name: `${fileName}.sha256`, path: checksumPath, sha256: checksumFileHash }
  ]

  const api = (suffix) =>
    `${apiBase}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}${suffix}`
  const authHeaders = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'User-Agent': USER_AGENT
  }
  const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' }
  const httpFailure = async (action, response) => {
    const snippet = await readErrorSnippet(response, token)
    throw new Error(
      `${action}失败（HTTP ${response.status}）${snippet ? `：${snippet}` : ''}`
    )
  }

  const listResponse = await fetchImpl(`${api('/releases')}?per_page=100&direction=desc`, {
    headers: authHeaders
  })
  if (!listResponse.ok) await httpFailure('获取 GitCode Release 列表', listResponse)
  let releases
  try {
    releases = await listResponse.json()
  } catch {
    throw new Error('GitCode Release 列表返回了无法解析的内容')
  }
  if (!Array.isArray(releases)) throw new Error('GitCode Release 列表格式异常')
  const existing = releases.find(
    (item) => item && typeof item === 'object' && item.tag_name === tag
  )

  let action
  if (existing) {
    const patchResponse = await fetchImpl(api(`/releases/${encodeURIComponent(tag)}`), {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ name: releaseName, body: notes })
    })
    if (!patchResponse.ok) await httpFailure(`更新 GitCode Release ${tag}`, patchResponse)
    action = 'updated'
    log(`已更新 GitCode Release ${tag} 的名称与完整发布说明`)
  } else {
    const createBody = { tag_name: tag, name: releaseName, body: notes }
    if (options.target) createBody.target_commitish = String(options.target)
    const createResponse = await fetchImpl(api('/releases'), {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify(createBody)
    })
    if (!createResponse.ok) await httpFailure(`创建 GitCode Release ${tag}`, createResponse)
    action = 'created'
    log(`已创建 GitCode Release ${tag}`)
  }

  const getRelease = async () => {
    let response = await fetchImpl(api(`/releases/tags/${encodeURIComponent(tag)}`), {
      headers: authHeaders
    })
    if (!response.ok && isMissingReleaseResponse(response)) {
      response = await fetchImpl(api(`/releases/${encodeURIComponent(tag)}`), {
        headers: authHeaders
      })
    }
    if (!response.ok) await httpFailure(`读取 GitCode Release ${tag}`, response)
    let data
    try {
      data = await response.json()
    } catch {
      throw new Error(`GitCode Release ${tag} 返回了无法解析的内容`)
    }
    if (!data || typeof data !== 'object') throw new Error('GitCode Release 详情格式异常')
    return data
  }

  let release = await getRelease()
  const existingAssets = Array.isArray(release.assets) ? release.assets : []
  const uploaded = []
  const skipped = []
  for (const file of files) {
    const existingAsset = existingAssets.find(
      (asset) =>
        asset &&
        typeof asset === 'object' &&
        asset.name === file.name &&
        (asset.type === undefined || asset.type === 'attach')
    )
    if (existingAsset) {
      const remoteDigest =
        typeof existingAsset.digest === 'string' && /^sha256:[0-9a-f]{64}$/i.test(existingAsset.digest)
          ? existingAsset.digest.slice(7).toLowerCase()
          : null
      if (remoteDigest && remoteDigest !== file.sha256) {
        throw new Error(
          `GitCode Release ${tag} 已存在同名附件 ${file.name}，但摘要与本地不一致；请先在 GitCode 删除该附件后重新发布。`
        )
      }
      skipped.push(file.name)
      log(`附件 ${file.name} 已存在，跳过上传`)
      continue
    }
    const uploadUrlResponse = await fetchImpl(
      `${api(`/releases/${encodeURIComponent(tag)}/upload_url`)}?file_name=${encodeURIComponent(file.name)}`,
      { headers: authHeaders }
    )
    if (!uploadUrlResponse.ok) await httpFailure(`获取附件 ${file.name} 的上传地址`, uploadUrlResponse)
    let uploadInfo
    try {
      uploadInfo = await uploadUrlResponse.json()
    } catch {
      throw new Error('GitCode 上传地址响应格式异常')
    }
    if (!uploadInfo || typeof uploadInfo !== 'object' || typeof uploadInfo.url !== 'string') {
      throw new Error('GitCode 上传地址响应格式异常')
    }
    let uploadTarget
    try {
      uploadTarget = new URL(uploadInfo.url)
    } catch {
      throw new Error('GitCode 返回了无效的附件上传地址')
    }
    if (
      !['http:', 'https:'].includes(uploadTarget.protocol) ||
      uploadTarget.username ||
      uploadTarget.password
    ) {
      throw new Error('GitCode 返回了不安全的附件上传地址')
    }
    if (parsedBase.protocol === 'https:' && uploadTarget.protocol !== 'https:') {
      throw new Error('生产环境 GitCode 附件上传地址必须使用 HTTPS')
    }
    const uploadHeaders = {}
    if (uploadInfo.headers && typeof uploadInfo.headers === 'object') {
      for (const [key, value] of Object.entries(uploadInfo.headers)) {
        if (typeof value === 'string') uploadHeaders[key] = value
      }
    }
    let bytes
    try {
      bytes = await readFileImpl(file.path)
    } catch {
      throw new Error(`无法读取待上传文件：${file.path}`)
    }
    const putResponse = await fetchImpl(uploadTarget.toString(), {
      method: 'PUT',
      headers: uploadHeaders,
      body: bytes
    })
    if (!putResponse.ok) await httpFailure(`上传附件 ${file.name} 到 GitCode`, putResponse)
    uploaded.push(file.name)
    log(`已上传附件 ${file.name}（${bytes.length} 字节）`)
  }

  release = await getRelease()
  const finalAssets = Array.isArray(release.assets) ? release.assets : []
  for (const file of files) {
    const asset = finalAssets.find(
      (item) =>
        item &&
        typeof item === 'object' &&
        item.name === file.name &&
        (item.type === undefined || item.type === 'attach')
    )
    if (!asset) {
      throw new Error(`发布后核对失败：GitCode Release ${tag} 缺少附件 ${file.name}`)
    }
    if (
      typeof asset.digest === 'string' &&
      /^sha256:[0-9a-f]{64}$/i.test(asset.digest) &&
      asset.digest.slice(7).toLowerCase() !== file.sha256
    ) {
      throw new Error(`发布后核对失败：附件 ${file.name} 的 SHA-256 与本地不一致`)
    }
  }

  return { tag, action, release, uploaded, skipped, files: files.map((file) => file.name) }
}

async function main() {
  const args = parseSyncArgs(process.argv.slice(2))
  const result = await syncGitCodeRelease({ ...args, token: process.env.GITCODE_TOKEN })
  console.log(
    `GitCode Release ${result.tag} 同步完成：${result.action}，上传 ${result.uploaded.length} 个附件，跳过 ${result.skipped.length} 个附件`
  )
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(
      `GitCode Release 同步失败：${error instanceof Error ? error.message : String(error)}`
    )
    process.exit(1)
  })
}
