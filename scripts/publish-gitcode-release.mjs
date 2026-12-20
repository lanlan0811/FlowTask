#!/usr/bin/env node
/**
 * 将当前版本的发布说明与 GitHub Release 安装包同步到 GitCode。
 * 需要环境变量 GITCODE_TOKEN；可选 VERSION、GITCODE_REPO。
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

const API_BASE = 'https://api.gitcode.com/api/v5'
const GITCODE_REPO = process.env.GITCODE_REPO?.trim() || 'lan0811/flowtask'
const GITHUB_REPO = process.env.GITHUB_REPOSITORY?.trim() || 'lanlan0811/FlowTask'
const token = process.env.GITCODE_TOKEN?.trim()

function fail(message) {
  throw new Error(message)
}

function log(message) {
  console.log(`[gitcode-release] ${message}`)
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function main() {
  if (!token) fail('缺少 GITCODE_TOKEN，无法发布 GitCode Release')
  const packageJson = JSON.parse(await fs.readFile('package.json', 'utf8'))
  const version = process.env.VERSION?.trim() || packageJson.version
  const tag = `v${version}`
  const installerName = `FlowTask-${version}-x64.exe`

  const request = async (pathname, options = {}) => {
    const url = new URL(`${API_BASE}${pathname}`)
    url.searchParams.set('access_token', token)
    const headers = {
      Accept: 'application/json',
      'User-Agent': 'flowtask-release'
    }
    let body
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json; charset=utf-8'
      body = JSON.stringify(options.body)
    }
    const response = await fetch(url, {
      method: options.method ?? 'GET',
      headers,
      body
    })
    const text = await response.text()
    let data = null
    if (text) {
      try {
        data = JSON.parse(text)
      } catch {
        data = null
      }
    }
    if (!response.ok) {
      const detail = (typeof data?.message === 'string' ? data.message : text).replace(/\s+/g, ' ').slice(0, 300)
      fail(`GitCode API ${options.method ?? 'GET'} ${pathname} 失败：HTTP ${response.status}${detail ? ` ${detail}` : ''}`)
    }
    return data
  }

  const findRelease = async () => {
    for (let page = 1; page <= 20; page += 1) {
      const list = await request(
        `/repos/${GITCODE_REPO}/releases?per_page=100&page=${page}`
      )
      if (!Array.isArray(list) || list.length === 0) return null
      const found = list.find((release) => release.tag_name === tag)
      if (found) return found
      if (list.length < 100) return null
    }
    return null
  }

  const findInstallerAsset = (release) =>
    Array.isArray(release?.assets)
      ? release.assets.find((asset) => asset.type === 'attach' && asset.name === installerName)
      : undefined

  let release = await findRelease()
  if (!release) {
    const notesPath = path.join('release', `release-${version}.md`)
    let notes
    try {
      notes = await fs.readFile(notesPath, 'utf8')
    } catch {
      fail(`缺少发布说明 ${notesPath}`)
    }
    log(`创建 GitCode Release ${tag}`)
    await request(`/repos/${GITCODE_REPO}/releases`, {
      method: 'POST',
      body: {
        tag_name: tag,
        name: `简程 FlowTask ${tag}`,
        body: notes,
        release_status: 'latest'
      }
    })
    release = await findRelease()
    if (!release) fail(`GitCode Release ${tag} 创建后未查询到`)
  }

  if (findInstallerAsset(release)) {
    log(`GitCode Release ${tag} 已存在安装包 ${installerName}，跳过发布`)
    return
  }

  log(`从 GitHub Release 下载 ${installerName}`)
  const downloadUrl = `https://github.com/${GITHUB_REPO}/releases/download/${tag}/${encodeURIComponent(installerName)}`
  let bytes = null
  let lastError = '未知错误'
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      const response = await fetch(downloadUrl, { redirect: 'follow' })
      if (response.ok) {
        bytes = Buffer.from(await response.arrayBuffer())
        if (bytes.length === 0) fail('下载到的安装包为空')
        break
      }
      lastError = `HTTP ${response.status}`
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    }
    if (attempt < 5) await sleep(3000)
  }
  if (!bytes) fail(`无法下载 GitHub Release 安装包：${lastError}`)

  log(`上传 ${installerName}（${bytes.length} 字节）到 GitCode Release ${tag}`)
  const session = await request(
    `/repos/${GITCODE_REPO}/releases/${tag}/upload_url?file_name=${encodeURIComponent(installerName)}`
  )
  if (!session?.url || !session?.headers) fail('GitCode 未返回有效的上传地址')
  const uploadHeaders = {}
  for (const [key, value] of Object.entries(session.headers)) {
    uploadHeaders[key] = String(value)
  }
  if (!uploadHeaders['Content-Type']) uploadHeaders['Content-Type'] = 'application/octet-stream'
  const uploadResponse = await fetch(session.url, {
    method: 'PUT',
    headers: uploadHeaders,
    body: bytes
  })
  if (!uploadResponse.ok) {
    const detail = (await uploadResponse.text()).replace(/\s+/g, ' ').slice(0, 300)
    fail(`上传安装包失败：HTTP ${uploadResponse.status}${detail ? ` ${detail}` : ''}`)
  }

  const expectedDigest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`
  let asset = null
  for (let attempt = 1; attempt <= 30; attempt += 1) {
    const current = await findRelease()
    asset = findInstallerAsset(current)
    if (asset) break
    await sleep(2000)
  }
  if (!asset) fail(`上传后未在 GitCode Release ${tag} 中查询到 ${installerName}`)
  if (asset.digest && String(asset.digest).toLowerCase() !== expectedDigest) {
    fail(`GitCode 安装包摘要不一致：${asset.digest}`)
  }
  if (asset.size && Number(asset.size) !== bytes.length) {
    fail(`GitCode 安装包大小不一致：${asset.size} != ${bytes.length}`)
  }
  log(`GitCode Release ${tag} 发布完成：${installerName}（${expectedDigest}）`)
}

main().catch((error) => {
  console.error(`[gitcode-release] 发布失败：${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
