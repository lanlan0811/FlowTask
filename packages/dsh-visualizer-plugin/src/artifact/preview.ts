import fs from 'node:fs'
import path from 'node:path'
import type { ArtifactStore } from './artifact-store'
import {
  classifyArtifactType,
  previewKindFor,
  sniffMime,
  type PreviewKind
} from './mime'
import { readBoundedBytes, resolveAuthorizedPath, ResourceAccessError } from './resource'
import { sanitizeHtml, sanitizeSvg, wrapSandboxHtml } from './sanitize'
import { redactText } from './security'
import type { ArtifactCapabilities, ArtifactVersionRecord } from './types'

export class PreviewError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'PreviewError'
    this.status = status
    this.code = code
  }
}

export interface ArtifactReadContext {
  cwd?: string
  parentSessionId?: string
  native: boolean
}

export interface PreviewManifest {
  artifactId: string
  versionId?: string
  kind: PreviewKind | 'binary'
  source: 'current' | 'snapshot'
  historical: boolean
  historicalFallback: boolean
  mimeType: string
  name: string
  sizeBytes?: number
  contentHash?: string
  text?: string
  html?: string
  svg?: string
  contentUrl?: string
  truncated: boolean
  message?: string
}

export interface BinaryPreviewTarget {
  artifactId: string
  versionId?: string
  resource: Awaited<ReturnType<typeof resolveAuthorizedPath>>
  mimeType: string
  sizeBytes: number
  kind: PreviewKind
}

export interface PreviewServiceOptions {
  store: ArtifactStore
  getContext: (sessionId: string) => Promise<ArtifactReadContext>
}

function textFrom(buffer: Buffer): string | undefined {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    return undefined
  }
}

export class ArtifactPreviewService {
  private readonly store: ArtifactStore
  private readonly getContext: PreviewServiceOptions['getContext']

  constructor(options: PreviewServiceOptions) {
    this.store = options.store
    this.getContext = options.getContext
  }

  private capabilities(): ArtifactCapabilities {
    return this.store.getCapabilities()
  }

  private resolveVersion(
    artifactId: string,
    options: { versionId?: string; atSeq?: number }
  ): { version?: ArtifactVersionRecord; historical: boolean } {
    if (options.atSeq !== undefined) {
      const state = this.store.getStateAtCursor(artifactId, options.atSeq)
      if (!state.visible) throw new PreviewError(409, 'not_visible', '该产物在此历史时刻尚未出现')
      const version = state.versionId ? this.store.getVersion(state.versionId) : undefined
      return { ...(version ? { version } : {}), historical: true }
    }
    if (options.versionId) {
      const version = this.store.getVersion(options.versionId)
      if (!version || version.artifactId !== artifactId) {
        throw new PreviewError(404, 'version_not_found', '产物版本不存在')
      }
      const artifact = this.store.getArtifact(artifactId)
      return {
        version,
        historical: version.id !== artifact?.latestVersionId
      }
    }
    const artifact = this.store.getArtifact(artifactId)
    const version = artifact?.latestVersionId ? this.store.getVersion(artifact.latestVersionId) : undefined
    return { ...(version ? { version } : {}), historical: false }
  }

  private snapshotManifest(
    artifactId: string,
    version: ArtifactVersionRecord | undefined,
    mimeType: string,
    name: string,
    historical: boolean,
    historicalFallback: boolean,
    sizeBytes?: number,
    contentHash?: string
  ): PreviewManifest {
    if (!version) throw new PreviewError(409, 'snapshot_unavailable', '该产物没有可用的历史内容快照')
    const snapshot = this.store.getSnapshot(version.id)
    if (!snapshot) throw new PreviewError(409, 'snapshot_unavailable', '该版本没有保存内容快照，无法恢复历史内容')
    const kind = previewKindFor(mimeType, classifyArtifactType(mimeType, path.extname(name).slice(1)))
    if (kind === 'image' || kind === 'pdf' || kind === 'audio' || kind === 'video' || kind === 'binary') {
      throw new PreviewError(409, 'snapshot_binary_unavailable', '该版本只保存了文本快照，无法预览二进制内容')
    }
    const base: PreviewManifest = {
      artifactId,
      versionId: version.id,
      kind,
      source: 'snapshot',
      historical,
      historicalFallback,
      mimeType,
      name,
      ...(sizeBytes !== undefined ? { sizeBytes } : {}),
      ...(contentHash ? { contentHash } : {}),
      truncated: false,
      ...(historicalFallback ? { message: '当前文件不可访问，显示已保存的脱敏快照，不代表当前文件内容' } : {}),
      ...(historical ? { message: '历史版本预览来自已保存的脱敏快照' } : {})
    }
    if (kind === 'html') {
      const sanitized = sanitizeHtml(snapshot.content, this.capabilities().previewHtmlMaxBytes)
      return { ...base, html: wrapSandboxHtml(sanitized.html), truncated: sanitized.truncated }
    }
    if (kind === 'svg') {
      const sanitized = sanitizeSvg(snapshot.content, this.capabilities().previewTextMaxBytes)
      if (!sanitized.svg) throw new PreviewError(409, 'svg_invalid', 'SVG 内容无法安全预览')
      return { ...base, svg: sanitized.svg, truncated: sanitized.truncated }
    }
    return { ...base, text: snapshot.content }
  }

  async getManifest(
    artifactId: string,
    options: { versionId?: string; atSeq?: number }
  ): Promise<PreviewManifest> {
    const artifact = this.store.getArtifact(artifactId)
    if (!artifact) throw new PreviewError(404, 'artifact_not_found', '产物不存在')
    const resolved = this.resolveVersion(artifactId, options)
    const latest = artifact.latestVersionId ? this.store.getVersion(artifact.latestVersionId) : undefined
    const currentRequested = !resolved.historical && resolved.version?.id === latest?.id
    const explicitCurrent = options.versionId === undefined && options.atSeq === undefined
    const current = currentRequested || explicitCurrent
    const capabilities = this.capabilities()
    const fallbackSnapshot = (): PreviewManifest => {
      const version = resolved.version ?? latest
      return this.snapshotManifest(
        artifact.id,
        version,
        artifact.mimeType ?? 'application/octet-stream',
        artifact.name,
        resolved.historical,
        !resolved.historical,
        artifact.sizeBytes,
        artifact.contentHash
      )
    }
    if (!current) return fallbackSnapshot()
    const context = await this.getContext(artifact.sessionId)
    if (!context.native || !context.cwd || !artifact.relativePath ||
        !['available', 'updated', 'detected'].includes(artifact.status)) {
      return fallbackSnapshot()
    }
    const extension = path.extname(artifact.relativePath).slice(1).toLowerCase()
    let headResult: Awaited<ReturnType<typeof readBoundedBytes>>
    try {
      headResult = await readBoundedBytes(context.cwd, artifact.relativePath, 4096)
    } catch (error) {
      if (error instanceof ResourceAccessError) return fallbackSnapshot()
      throw error
    }
    const mimeType = sniffMime(headResult.bytes, artifact.relativePath)
    const kind = previewKindFor(mimeType, classifyArtifactType(mimeType, extension))
    if (kind === 'image' || kind === 'pdf' || kind === 'audio' || kind === 'video') {
      const limit = kind === 'image'
        ? capabilities.previewImageMaxBytes
        : kind === 'pdf'
          ? capabilities.previewPdfMaxBytes
          : capabilities.previewMediaMaxBytes
      if (headResult.sizeBytes > limit) {
        return {
          artifactId: artifact.id,
          ...(latest?.id ? { versionId: latest.id } : {}),
          kind: 'binary',
          source: 'current',
          historical: false,
          historicalFallback: false,
          mimeType,
          name: artifact.name,
          sizeBytes: headResult.sizeBytes,
          truncated: true,
          message: '文件超出当前类型的预览限制，仅显示元数据'
        }
      }
      return {
        artifactId: artifact.id,
        ...(latest?.id ? { versionId: latest.id } : {}),
        kind,
        source: 'current',
        historical: false,
        historicalFallback: false,
        mimeType,
        name: artifact.name,
        sizeBytes: headResult.sizeBytes,
        truncated: false
      }
    }
    if (kind === 'binary') {
      return {
        artifactId: artifact.id,
        ...(latest?.id ? { versionId: latest.id } : {}),
        kind: 'binary',
        source: 'current',
        historical: false,
        historicalFallback: false,
        mimeType,
        name: artifact.name,
        sizeBytes: headResult.sizeBytes,
        truncated: false,
        message: '二进制文件仅显示类型和大小'
      }
    }
    const textLimit = kind === 'html' ? capabilities.previewHtmlMaxBytes : capabilities.previewTextMaxBytes
    const read = await readBoundedBytes(context.cwd, artifact.relativePath, textLimit)
    const text = textFrom(read.bytes)
    if (text === undefined) {
      return {
        artifactId: artifact.id,
        ...(latest?.id ? { versionId: latest.id } : {}),
        kind: 'binary',
        source: 'current',
        historical: false,
        historicalFallback: false,
        mimeType: 'application/octet-stream',
        name: artifact.name,
        sizeBytes: read.sizeBytes,
        truncated: read.truncated,
        message: '内容不是有效 UTF-8 文本，仅显示元数据'
      }
    }
    const safeText = redactText(text)
    const base: PreviewManifest = {
      artifactId: artifact.id,
      ...(latest?.id ? { versionId: latest.id } : {}),
      kind,
      source: 'current',
      historical: false,
      historicalFallback: false,
      mimeType,
      name: artifact.name,
      sizeBytes: read.sizeBytes,
      truncated: read.truncated
    }
    if (kind === 'html') {
      const sanitized = sanitizeHtml(safeText, capabilities.previewHtmlMaxBytes)
      return {
        ...base,
        html: wrapSandboxHtml(sanitized.html),
        truncated: read.truncated || sanitized.truncated
      }
    }
    if (kind === 'svg') {
      const sanitized = sanitizeSvg(safeText, capabilities.previewTextMaxBytes)
      if (!sanitized.svg) return fallbackSnapshot()
      return { ...base, svg: sanitized.svg, truncated: read.truncated || sanitized.truncated }
    }
    return { ...base, text: safeText }
  }

  async getBinaryTarget(
    artifactId: string,
    options: { versionId?: string; atSeq?: number }
  ): Promise<BinaryPreviewTarget> {
    const artifact = this.store.getArtifact(artifactId)
    if (!artifact) throw new PreviewError(404, 'artifact_not_found', '产物不存在')
    const resolved = this.resolveVersion(artifactId, options)
    const latest = artifact.latestVersionId ? this.store.getVersion(artifact.latestVersionId) : undefined
    if (resolved.historical || (resolved.version && resolved.version.id !== latest?.id)) {
      throw new PreviewError(409, 'snapshot_binary_unavailable', '历史二进制内容没有安全快照，无法预览')
    }
    if (!['available', 'updated', 'detected'].includes(artifact.status) || !artifact.relativePath) {
      throw new PreviewError(409, 'current_unavailable', '当前文件不可访问')
    }
    const context = await this.getContext(artifact.sessionId)
    if (!context.native || !context.cwd) {
      throw new PreviewError(409, 'current_unavailable', '当前 Session 无法确认授权工作目录')
    }
    const resource = await resolveAuthorizedPath(context.cwd, artifact.relativePath)
    const stat = await fs.promises.stat(resource.absolutePath)
    if (!stat.isFile()) throw new PreviewError(409, 'not_file', '目标不是普通文件')
    const head = await readBoundedBytes(context.cwd, artifact.relativePath, 4096)
    const mimeType = sniffMime(head.bytes, artifact.relativePath)
    const kind = previewKindFor(mimeType, classifyArtifactType(mimeType, path.extname(artifact.relativePath).slice(1)))
    const capabilities = this.capabilities()
    if (kind === 'image' && stat.size > capabilities.previewImageMaxBytes) {
      throw new PreviewError(413, 'too_large', '图片超出预览大小限制')
    }
    if (kind === 'pdf' && stat.size > capabilities.previewPdfMaxBytes) {
      throw new PreviewError(413, 'too_large', 'PDF 超出预览大小限制')
    }
    if ((kind === 'audio' || kind === 'video') && stat.size > capabilities.previewMediaMaxBytes) {
      throw new PreviewError(413, 'too_large', '媒体文件超出播放大小限制')
    }
    if (!['image', 'pdf', 'audio', 'video'].includes(kind)) {
      throw new PreviewError(409, 'binary_unavailable', '该类型不支持二进制内容预览')
    }
    return {
      artifactId: artifact.id,
      ...(latest?.id ? { versionId: latest.id } : {}),
      resource,
      mimeType,
      sizeBytes: stat.size,
      kind
    }
  }
}
