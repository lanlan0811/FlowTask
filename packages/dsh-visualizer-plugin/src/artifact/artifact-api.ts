import fs from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { ArtifactStore } from './artifact-store'
import { diffText } from './diff'
import type { ArtifactIndexer } from './engine'
import type { GitAdapter } from './git'
import { GitAdapterError } from './git'
import {
  ArtifactPreviewService,
  PreviewError,
  type ArtifactReadContext
} from './preview'
import { ResourceAccessError } from './resource'

const API_PREFIX = '/flowtask-visualizer/api'
const SESSION_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,200}$/
const ARTIFACT_ID_PATTERN = /^art:[A-Za-z0-9_-]{8,64}$/
const VERSION_ID_PATTERN = /^ver:[A-Za-z0-9_-]{8,64}$/

export interface ArtifactApiOptions {
  store: ArtifactStore
  indexer: ArtifactIndexer
  preview: ArtifactPreviewService
  git: GitAdapter
  ensureSession: (sessionId: string) => Promise<void>
  getContext: (sessionId: string) => Promise<ArtifactReadContext>
  now?: () => number
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  if (response.destroyed) return
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('X-Content-Type-Options', 'nosniff')
  response.end(JSON.stringify(body))
}

function errorBody(error: unknown): { status: number; code: string; message: string } {
  if (error instanceof PreviewError) {
    return { status: error.status, code: error.code, message: error.message }
  }
  if (error instanceof ResourceAccessError) {
    return { status: 403, code: error.code, message: error.message }
  }
  if (error instanceof GitAdapterError) {
    return {
      status: error.code === 'git_not_found' || error.code === 'git_timeout' ? 503 : 409,
      code: error.code,
      message: error.message
    }
  }
  const message = error instanceof Error ? error.message : '请求失败'
  if (message.includes('不存在') || message.includes('已删除')) {
    return { status: 404, code: 'session_not_found', message: 'Session 不存在或已删除' }
  }
  return { status: 500, code: 'internal_error', message: '请求处理失败' }
}

function intParam(
  url: URL,
  name: string,
  options: { min?: number; max?: number } = {}
): number | undefined {
  const raw = url.searchParams.get(name)
  if (raw === null || raw === '') return undefined
  if (!/^-?\d+$/.test(raw)) throw new PreviewError(400, 'invalid_parameter', `${name} 参数不合法`)
  const value = Number(raw)
  if (!Number.isSafeInteger(value)) throw new PreviewError(400, 'invalid_parameter', `${name} 参数不合法`)
  if (options.min !== undefined && value < options.min) {
    throw new PreviewError(400, 'invalid_parameter', `${name} 参数超出范围`)
  }
  if (options.max !== undefined && value > options.max) {
    throw new PreviewError(400, 'invalid_parameter', `${name} 参数超出范围`)
  }
  return value
}

function artifactIdFrom(raw: string): string {
  let id: string
  try {
    id = decodeURIComponent(raw)
  } catch {
    throw new PreviewError(400, 'invalid_artifact_id', 'Artifact ID 不合法')
  }
  if (!ARTIFACT_ID_PATTERN.test(id)) throw new PreviewError(400, 'invalid_artifact_id', 'Artifact ID 不合法')
  return id
}

function versionIdFrom(raw: string | null): string | undefined {
  if (!raw) return undefined
  if (!VERSION_ID_PATTERN.test(raw)) throw new PreviewError(400, 'invalid_version_id', '版本 ID 不合法')
  return raw
}

function parseRange(header: string | undefined, size: number): { start: number; end: number } | 'invalid' | undefined {
  if (!header) return undefined
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match) return 'invalid'
  const startText = match[1] ?? ''
  const endText = match[2] ?? ''
  if (!startText && !endText) return 'invalid'
  let start: number
  let end: number
  if (!startText) {
    const suffix = Number(endText)
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return 'invalid'
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(startText)
    end = endText ? Number(endText) : size - 1
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= size) {
    return 'invalid'
  }
  return { start, end: Math.min(end, size - 1) }
}

export class ArtifactApi {
  private readonly store: ArtifactStore
  private readonly indexer: ArtifactIndexer
  private readonly preview: ArtifactPreviewService
  private readonly git: GitAdapter
  private readonly ensureSession: ArtifactApiOptions['ensureSession']
  private readonly getContext: ArtifactApiOptions['getContext']

  constructor(options: ArtifactApiOptions) {
    this.store = options.store
    this.indexer = options.indexer
    this.preview = options.preview
    this.git = options.git
    this.ensureSession = options.ensureSession
    this.getContext = options.getContext
  }

  async handle(
    relative: string,
    url: URL,
    request: IncomingMessage,
    response: ServerResponse
  ): Promise<boolean> {
    if (!relative.startsWith('/artifacts')) return false
    try {
      if (relative === '/artifacts/capabilities') {
        sendJson(response, 200, { ok: true, capabilities: this.store.getCapabilities() })
        return true
      }
      if (relative === '/artifacts/git/refresh') {
        await this.handleGitRefresh(url, response)
        return true
      }
      if (relative === '/artifacts') {
        await this.handleList(url, response)
        return true
      }
      const match = /^\/artifacts\/([^/]+)(?:\/(versions|diff|provenance|preview|preview\/content|revalidate))?$/.exec(relative)
      if (!match) {
        sendJson(response, 404, { ok: false, code: 'not_found', error: '未找到接口' })
        return true
      }
      const artifactId = artifactIdFrom(match[1]!)
      const action = match[2]
      if (!action) {
        await this.handleDetail(artifactId, url, response)
      } else if (action === 'versions') {
        await this.handleVersions(artifactId, response)
      } else if (action === 'provenance') {
        await this.handleProvenance(artifactId, response)
      } else if (action === 'diff') {
        await this.handleDiff(artifactId, url, response)
      } else if (action === 'preview') {
        await this.handlePreview(artifactId, url, response)
      } else if (action === 'preview/content') {
        await this.handlePreviewContent(artifactId, url, request, response)
      } else {
        await this.handleRevalidate(artifactId, response)
      }
      return true
    } catch (error) {
      const failure = errorBody(error)
      sendJson(response, failure.status, {
        ok: false,
        code: failure.code,
        error: failure.message
      })
      return true
    }
  }

  private sessionId(value: string | null): string {
    if (!value || !SESSION_ID_PATTERN.test(value)) {
      throw new PreviewError(400, 'invalid_session_id', 'Session ID 不合法')
    }
    return value
  }

  private async handleList(url: URL, response: ServerResponse): Promise<void> {
    const sessionId = this.sessionId(url.searchParams.get('sessionId'))
    await this.ensureSession(sessionId)
    const atSeq = intParam(url, 'atSeq', { min: 0 })
    const limit = intParam(url, 'limit', { min: 1, max: 100 })
    const from = intParam(url, 'from', { min: 0 })
    const to = intParam(url, 'to', { min: 0 })
    const result = this.store.listArtifacts({
      sessionId,
      ...(url.searchParams.get('type') ? { type: url.searchParams.get('type')! } : {}),
      ...(url.searchParams.get('status') ? { status: url.searchParams.get('status')! } : {}),
      ...(url.searchParams.get('agentId') ? { agentId: url.searchParams.get('agentId')! } : {}),
      ...(url.searchParams.get('confidence') ? { confidence: url.searchParams.get('confidence')! } : {}),
      ...(url.searchParams.get('keyword') ? { keyword: url.searchParams.get('keyword')!.slice(0, 200) } : {}),
      ...(from !== undefined ? { from } : {}),
      ...(to !== undefined ? { to } : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(url.searchParams.get('cursor') ? { cursor: url.searchParams.get('cursor')! } : {}),
      ...(atSeq !== undefined ? { atSeq } : {})
    })
    sendJson(response, 200, { ok: true, ...result })
  }

  private async handleDetail(artifactId: string, url: URL, response: ServerResponse): Promise<void> {
    const artifact = this.store.getArtifact(artifactId)
    if (!artifact) throw new PreviewError(404, 'artifact_not_found', '产物不存在')
    await this.ensureSession(artifact.sessionId)
    const atSeq = intParam(url, 'atSeq', { min: 0 })
    const detail = this.store.getDetail(artifactId, atSeq)
    if (!detail) throw new PreviewError(404, 'artifact_not_found', '产物不存在')
    sendJson(response, 200, { ok: true, ...detail })
  }

  private async handleVersions(artifactId: string, response: ServerResponse): Promise<void> {
    if (!this.store.getArtifact(artifactId)) throw new PreviewError(404, 'artifact_not_found', '产物不存在')
    sendJson(response, 200, { ok: true, versions: this.store.listVersions(artifactId) })
  }

  private async handleProvenance(artifactId: string, response: ServerResponse): Promise<void> {
    if (!this.store.getArtifact(artifactId)) throw new PreviewError(404, 'artifact_not_found', '产物不存在')
    sendJson(response, 200, { ok: true, provenance: this.store.listProvenance(artifactId) })
  }

  private async handleDiff(artifactId: string, url: URL, response: ServerResponse): Promise<void> {
    if (!this.store.getArtifact(artifactId)) throw new PreviewError(404, 'artifact_not_found', '产物不存在')
    const fromId = versionIdFrom(url.searchParams.get('from'))
    const toId = versionIdFrom(url.searchParams.get('to'))
    if (!fromId || !toId) throw new PreviewError(400, 'invalid_parameter', '必须指定 from 和 to 版本')
    const from = this.store.getVersion(fromId)
    const to = this.store.getVersion(toId)
    if (!from || from.artifactId !== artifactId || !to || to.artifactId !== artifactId) {
      throw new PreviewError(404, 'version_not_found', '产物版本不存在')
    }
    const fromSnapshot = this.store.getSnapshot(from.id)
    const toSnapshot = this.store.getSnapshot(to.id)
    if (!fromSnapshot || !toSnapshot) {
      throw new PreviewError(409, 'snapshot_unavailable', '至少一个版本没有内容快照，无法比较历史内容')
    }
    const diff = diffText(fromSnapshot.content, toSnapshot.content)
    sendJson(response, 200, {
      ok: true,
      from: from.id,
      to: to.id,
      redacted: true,
      diff
    })
  }

  private async handlePreview(artifactId: string, url: URL, response: ServerResponse): Promise<void> {
    const atSeq = intParam(url, 'atSeq', { min: 0 })
    const versionId = versionIdFrom(url.searchParams.get('versionId'))
    const manifest = await this.preview.getManifest(artifactId, {
      ...(versionId ? { versionId } : {}),
      ...(atSeq !== undefined ? { atSeq } : {})
    })
    if (['image', 'pdf', 'audio', 'video'].includes(manifest.kind)) {
      const query = new URLSearchParams()
      if (versionId) query.set('versionId', versionId)
      if (atSeq !== undefined) query.set('atSeq', String(atSeq))
      manifest.contentUrl = `${API_PREFIX}/artifacts/${encodeURIComponent(artifactId)}/preview/content${query.size ? `?${query.toString()}` : ''}`
    }
    sendJson(response, 200, { ok: true, preview: manifest })
  }

  private async handlePreviewContent(
    artifactId: string,
    url: URL,
    request: IncomingMessage,
    response: ServerResponse
  ): Promise<void> {
    const atSeq = intParam(url, 'atSeq', { min: 0 })
    const versionId = versionIdFrom(url.searchParams.get('versionId'))
    const target = await this.preview.getBinaryTarget(artifactId, {
      ...(versionId ? { versionId } : {}),
      ...(atSeq !== undefined ? { atSeq } : {})
    })
    if (target.sizeBytes === 0) {
      response.statusCode = 200
      response.setHeader('Content-Type', target.mimeType)
      response.setHeader('Content-Length', '0')
      response.setHeader('Cache-Control', 'no-store')
      response.setHeader('X-Content-Type-Options', 'nosniff')
      response.end()
      return
    }
    const range = parseRange(request.headers.range, target.sizeBytes)
    if (range === 'invalid') {
      response.statusCode = 416
      response.setHeader('Content-Range', `bytes */${target.sizeBytes}`)
      response.end()
      return
    }
    const start = range?.start ?? 0
    const end = range?.end ?? target.sizeBytes - 1
    response.statusCode = range ? 206 : 200
    response.setHeader('Content-Type', target.mimeType)
    response.setHeader('Content-Length', String(end - start + 1))
    response.setHeader('Accept-Ranges', 'bytes')
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('Content-Security-Policy', "default-src 'none'; img-src data:; style-src 'unsafe-inline'")
    response.setHeader('Content-Disposition', 'inline')
    if (range) response.setHeader('Content-Range', `bytes ${start}-${end}/${target.sizeBytes}`)
    const stream = fs.createReadStream(target.resource.absolutePath, { start, end })
    stream.on('error', () => {
      if (!response.headersSent) sendJson(response, 404, { ok: false, code: 'read_failed', error: '内容读取失败' })
      else response.destroy()
    })
    stream.pipe(response)
  }

  private async handleRevalidate(artifactId: string, response: ServerResponse): Promise<void> {
    const artifact = this.store.getArtifact(artifactId)
    if (!artifact) throw new PreviewError(404, 'artifact_not_found', '产物不存在')
    await this.ensureSession(artifact.sessionId)
    const context = await this.getContext(artifact.sessionId)
    if (!context.native || !context.cwd) {
      throw new PreviewError(409, 'current_unavailable', '当前 Session 无法确认授权工作目录')
    }
    await this.indexer.revalidate(artifact.sessionId, artifactId, {
      cwd: context.cwd,
      ...(context.parentSessionId ? { parentSessionId: context.parentSessionId } : {})
    })
    await this.indexer.drain(artifact.sessionId)
    const detail = this.store.getDetail(artifactId)
    if (!detail) throw new PreviewError(404, 'artifact_not_found', '产物不存在')
    sendJson(response, 200, { ok: true, ...detail })
  }

  private async handleGitRefresh(url: URL, response: ServerResponse): Promise<void> {
    const sessionId = this.sessionId(url.searchParams.get('sessionId'))
    await this.ensureSession(sessionId)
    const context = await this.getContext(sessionId)
    if (!context.native || !context.cwd) {
      throw new PreviewError(409, 'current_unavailable', '当前 Session 无法确认授权工作目录')
    }
    const result = await this.git.refresh(sessionId, context.cwd)
    await this.indexer.drain(sessionId)
    sendJson(response, 200, { ok: true, ...result })
  }
}
