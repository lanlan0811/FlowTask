import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import path from 'node:path'
import { ResizeFit, Transformer } from '@napi-rs/image'
import {
  WALLPAPER_VIDEO_MAX_BYTES,
  WALLPAPER_VIDEO_MAX_DURATION_MS,
  WALLPAPER_VIDEO_MAX_EDGE,
  WALLPAPER_FORMATS,
  type AppearanceCatalog,
  type WallpaperFallbackReason,
  type WallpaperFormat,
  type WallpaperItem,
  type WallpaperResolution,
  type WallpaperSelection
} from '@flowtask/contracts'
import { FlowTaskError } from '@flowtask/core'
import {
  MAX_WALLPAPER_BYTES,
  WALLPAPER_PIPELINE_VERSION,
  WallpaperCodecError,
  hasWebpSignature,
  isVideoContent,
  type NormalizedWallpaper,
  type WallpaperCodecReason
} from './wallpaper-codec'
import { Mp4InspectionError, inspectMp4File } from './mp4-inspector'
import type { VideoWallpaperProbe } from './video-wallpaper-probe'

export const WALLPAPER_PROTOCOL = 'flowtask-wallpaper'
export const MAX_CATALOG_ITEMS = 500
export type WallpaperVariant = 'full' | 'thumb' | 'animation' | 'video' | 'poster'
const PROBE_TICKET_TTL_MS = 60_000

export interface WallpaperServiceOptions {
  builtinDir: string
  dataDir: string
  normalize: (input: Uint8Array) => Promise<NormalizedWallpaper>
  probeVideo?: VideoWallpaperProbe
  now?: () => Date
}

interface BuiltinCacheMeta {
  version: number
  sourceHash: string
  format: WallpaperFormat
  width: number
  height: number
}

interface ImportedMeta {
  id: string
  name: string
  format: WallpaperFormat
  width: number
  height: number
  sizeBytes: number
  importedAt: string
  animated?: boolean
  frameCount?: number
  durationMs?: number
  frameRate?: number
  codec?: string
}

const LOCAL_ID_PATTERN = /^[bi]_[0-9a-f]{32}$/
const IMPORTED_FORMATS = new Set<string>(WALLPAPER_FORMATS)

function compareNames(a: string, b: string): number {
  return a.localeCompare(b, 'zh-CN', { numeric: true, sensitivity: 'base' })
}

export function resolveBuiltinWallpaperDir(
  appPath: string,
  resourcesPath: string,
  isPackaged: boolean
): string {
  return isPackaged
    ? path.join(resourcesPath, 'wallpaper')
    : path.resolve(appPath, '..', '..', 'wallpaper')
}

export function wallpaperAssetUrl(id: string, variant: WallpaperVariant): string {
  const url = new URL(`${WALLPAPER_PROTOCOL}://asset/${encodeURIComponent(id)}`)
  url.searchParams.set('variant', variant)
  return url.toString()
}

export function sanitizeWallpaperName(filePath: string, fallback = '导入壁纸'): string {
  let raw: string
  try {
    raw = path.basename(filePath, path.extname(filePath))
  } catch {
    raw = ''
  }
  const cleaned = raw
    .normalize('NFC')
    .split('')
    .map((character) => {
      const code = character.charCodeAt(0)
      const unsafe =
        code <= 0x1f ||
        (code >= 0x7f && code <= 0x9f) ||
        (code >= 0x202a && code <= 0x202e) ||
        (code >= 0x2066 && code <= 0x2069)
      return unsafe ? ' ' : character
    })
    .join('')
    .replace(/[\\/]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .trim()
  if (!cleaned) return fallback
  return Array.from(cleaned).slice(0, 80).join('')
}

function hashBytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function defaultWallpaper(items: WallpaperItem[]): WallpaperItem | null {
  return items.find((item) => item.source === 'bundled') ?? null
}

/**
 * Decide which wallpaper a preference points at. Unavailable choices fall back
 * to the first bundled wallpaper (or none) without mutating the preference.
 */
export function resolveWallpaperSelection(
  items: WallpaperItem[],
  selection: WallpaperSelection
): WallpaperResolution {
  const first = defaultWallpaper(items)
  let fallbackReason: WallpaperFallbackReason | null = null
  if (selection.source === 'none') {
    return { requested: selection, kind: 'none', wallpaper: null, fallbackReason: null }
  }
  let selected: WallpaperItem | undefined
  if (selection.source === 'bundled') {
    selected =
      selection.id === null
        ? first ?? undefined
        : items.find((item) => item.source === 'bundled' && item.id === selection.id)
    if (!selected) {
      fallbackReason =
        selection.id === null ? 'no-bundled-wallpaper' : 'missing-wallpaper'
    }
  } else {
    selected = items.find((item) => item.source === 'imported' && item.id === selection.id)
    if (!selected) fallbackReason = 'missing-wallpaper'
  }
  if (selected) {
    return {
      requested: selection,
      kind: 'available',
      wallpaper: selected,
      fallbackReason: null
    }
  }
  if (first) {
    return {
      requested: selection,
      kind: 'fallback',
      wallpaper: first,
      fallbackReason: fallbackReason ?? 'missing-wallpaper'
    }
  }
  return {
    requested: selection,
    kind: 'none',
    wallpaper: null,
    fallbackReason: fallbackReason ?? 'no-bundled-wallpaper'
  }
}

export function mapCodecError(error: unknown): FlowTaskError {
  if (error instanceof WallpaperCodecError) {
    return new FlowTaskError(
      error.reason === 'too-large' ? 'BODY_TOO_LARGE' : 'VALIDATION_FAILED',
      error.message,
      { reason: error.reason }
    )
  }
  return new FlowTaskError('INTERNAL_ERROR', '图片解码失败', { reason: 'decode-failed' })
}

export class WallpaperService {
  readonly appearanceDir: string
  private readonly builtinDir: string
  private readonly cacheDir: string
  private readonly thumbsDir: string
  private readonly importedDir: string
  private readonly temporaryDir: string
  private readonly normalize: (input: Uint8Array) => Promise<NormalizedWallpaper>
  private readonly probeVideo: VideoWallpaperProbe
  private readonly now: () => Date
  private readonly probeTickets = new Map<string, { filePath: string; expiresAt: number }>()
  private queue: Promise<void> = Promise.resolve()
  private publishedItems: WallpaperItem[] | null = null
  private temporarySweep: Promise<void> | null = null

  constructor(options: WallpaperServiceOptions) {
    this.builtinDir = options.builtinDir
    this.appearanceDir = path.join(options.dataDir, 'appearance')
    this.cacheDir = path.join(this.appearanceDir, 'cache')
    this.thumbsDir = path.join(this.appearanceDir, 'thumbs')
    this.importedDir = path.join(this.appearanceDir, 'imported')
    this.temporaryDir = path.join(this.appearanceDir, 'tmp')
    this.normalize = options.normalize
    this.probeVideo =
      options.probeVideo ??
      (async () => {
        throw new Error('video probe unavailable')
      })
    this.now = options.now ?? (() => new Date())
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task)
    this.queue = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  private cachePath(id: string): string {
    return path.join(this.cacheDir, `${id}.webp`)
  }

  private thumbnailPath(id: string): string {
    return path.join(this.thumbsDir, `${id}.webp`)
  }

  private importedPath(id: string): string {
    return path.join(this.importedDir, `${id}.webp`)
  }

  private importedAnimationPath(id: string): string {
    return path.join(this.importedDir, `${id}.gif`)
  }

  private importedMetaPath(id: string): string {
    return path.join(this.importedDir, `${id}.json`)
  }

  private importedVideoPath(id: string): string {
    return path.join(this.importedDir, `${id}.mp4`)
  }

  private importedPosterPath(id: string): string {
    return path.join(this.importedDir, `${id}.poster.webp`)
  }

  private deletedMarkerPath(id: string): string {
    return path.join(this.importedDir, `${id}.deleted`)
  }

  private async writeAtomic(filePath: string, data: string | Uint8Array): Promise<void> {
    await fs.mkdir(path.dirname(filePath), { recursive: true })
    const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
    try {
      if (typeof data === 'string') {
        await fs.writeFile(tempPath, data, { encoding: 'utf8', mode: 0o600 })
      } else {
        await fs.writeFile(tempPath, data, { mode: 0o600 })
      }
      await fs.rename(tempPath, filePath)
    } finally {
      await fs.rm(tempPath, { force: true }).catch(() => undefined)
    }
  }

  private async isValidWebpFile(filePath: string): Promise<boolean> {
    try {
      const file = await fs.open(filePath, 'r')
      try {
        const header = Buffer.alloc(12)
        const { bytesRead } = await file.read(header, 0, 12, 0)
        return bytesRead === 12 && hasWebpSignature(header)
      } finally {
        await file.close()
      }
    } catch {
      return false
    }
  }

  private async isValidGifFile(filePath: string): Promise<boolean> {
    try {
      const file = await fs.open(filePath, 'r')
      try {
        const header = Buffer.alloc(6)
        const { bytesRead } = await file.read(header, 0, 6, 0)
        const magic = header.subarray(0, 6).toString('latin1')
        return bytesRead === 6 && (magic === 'GIF87a' || magic === 'GIF89a')
      } finally {
        await file.close()
      }
    } catch {
      return false
    }
  }

  private async isValidVideoFile(filePath: string): Promise<boolean> {
    try {
      const stat = await fs.stat(filePath)
      if (!stat.isFile() || stat.size <= 0 || stat.size > WALLPAPER_VIDEO_MAX_BYTES) {
        return false
      }
      const file = await fs.open(filePath, 'r')
      try {
        const header = Buffer.alloc(64)
        const { bytesRead } = await file.read(header, 0, header.length, 0)
        return bytesRead > 0 && isVideoContent(header.subarray(0, bytesRead))
      } finally {
        await file.close()
      }
    } catch {
      return false
    }
  }

  private cleanupTemporaryFilesOnce(): Promise<void> {
    if (!this.temporarySweep) {
      this.temporarySweep = (async () => {
        let entries
        try {
          entries = await fs.readdir(this.temporaryDir, { withFileTypes: true })
        } catch {
          return
        }
        for (const entry of entries) {
          if (!entry.isFile()) continue
          await fs.rm(path.join(this.temporaryDir, entry.name), { force: true }).catch(
            () => undefined
          )
        }
      })()
    }
    return this.temporarySweep
  }

  private async cleanupDeleted(): Promise<void> {
    let entries
    try {
      entries = await fs.readdir(this.importedDir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.deleted')) continue
      const id = entry.name.slice(0, -'.deleted'.length)
      if (!id.startsWith('i_') || !LOCAL_ID_PATTERN.test(id)) continue
      try {
        await this.removeImportedFiles(id, false)
        await fs.rm(this.deletedMarkerPath(id), { force: true })
      } catch {
        // A media stream may still hold the file. Keep the hidden marker and
        // retry on a later catalog scan or the next application start.
      }
    }
  }

  private async removeImportedFiles(id: string, includeMarker = true): Promise<void> {
    await fs.rm(this.importedPath(id), { force: true })
    await fs.rm(this.importedVideoPath(id), { force: true })
    await fs.rm(this.importedPosterPath(id), { force: true })
    await fs.rm(this.thumbnailPath(id), { force: true })
    await fs.rm(this.importedAnimationPath(id), { force: true })
    await fs.rm(this.importedMetaPath(id), { force: true })
    if (includeMarker) await fs.rm(this.deletedMarkerPath(id), { force: true })
  }

  private pruneProbeTickets(): void {
    const now = this.now().getTime()
    for (const [ticket, entry] of this.probeTickets) {
      if (now >= entry.expiresAt) this.probeTickets.delete(ticket)
    }
  }

  private createProbeUrl(filePath: string): { url: string; ticket: string } {
    this.pruneProbeTickets()
    const ticket = randomBytes(24).toString('base64url')
    this.probeTickets.set(ticket, {
      filePath,
      expiresAt: this.now().getTime() + PROBE_TICKET_TTL_MS
    })
    const url = new URL(`${WALLPAPER_PROTOCOL}://probe/${ticket}`)
    url.searchParams.set('variant', 'probe')
    return { url: url.toString(), ticket }
  }

  private releaseProbeTicket(ticket: string): void {
    this.probeTickets.delete(ticket)
  }

  getProbePath(ticket: string): string | null {
    this.pruneProbeTickets()
    const entry = this.probeTickets.get(ticket)
    return entry ? entry.filePath : null
  }

  private async isValidCachedBuiltin(id: string, sourceHash: string): Promise<
    BuiltinCacheMeta | null
  > {
    if (!LOCAL_ID_PATTERN.test(id)) return null
    try {
      const raw = await fs.readFile(path.join(this.cacheDir, `${id}.json`), 'utf8')
      const meta = JSON.parse(raw) as Partial<BuiltinCacheMeta>
      if (
        meta.version !== WALLPAPER_PIPELINE_VERSION ||
        meta.sourceHash !== sourceHash ||
        typeof meta.width !== 'number' ||
        typeof meta.height !== 'number' ||
        typeof meta.format !== 'string'
      ) {
        return null
      }
      if (
        !(await this.isValidWebpFile(this.cachePath(id))) ||
        !(await this.isValidWebpFile(this.thumbnailPath(id)))
      ) {
        return null
      }
      return meta as BuiltinCacheMeta
    } catch {
      return null
    }
  }

  private builtinItem(
    id: string,
    name: string,
    sizeBytes: number,
    meta: Pick<BuiltinCacheMeta, 'format' | 'width' | 'height'>
  ): WallpaperItem {
    return {
      id,
      source: 'bundled',
      name: sanitizeWallpaperName(name, '内置壁纸'),
      format: meta.format,
      width: meta.width,
      height: meta.height,
      sizeBytes,
      imageUrl: wallpaperAssetUrl(id, 'full'),
      thumbnailUrl: wallpaperAssetUrl(id, 'thumb')
    }
  }

  private importedItem(record: ImportedMeta): WallpaperItem {
    const animated = record.animated === true && record.format === 'gif'
    const video = record.format === 'mp4'
    return {
      id: record.id,
      source: 'imported',
      name: record.name,
      format: record.format,
      width: record.width,
      height: record.height,
      sizeBytes: record.sizeBytes,
      imageUrl: wallpaperAssetUrl(
        record.id,
        video ? 'video' : animated ? 'animation' : 'full'
      ),
      ...(animated
        ? { animated: true, posterUrl: wallpaperAssetUrl(record.id, 'full') }
        : video
          ? { posterUrl: wallpaperAssetUrl(record.id, 'poster') }
          : {}),
      ...(video && record.durationMs ? { durationMs: record.durationMs } : {}),
      thumbnailUrl: wallpaperAssetUrl(record.id, 'thumb'),
      importedAt: record.importedAt
    }
  }

  private async scanBuiltin(): Promise<WallpaperItem[]> {
    let entries
    try {
      entries = await fs.readdir(this.builtinDir, { withFileTypes: true })
    } catch {
      return []
    }
    const files = entries
      .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort(compareNames)
    const items: WallpaperItem[] = []
    const seen = new Set<string>()
    for (const fileName of files) {
      let bytes: Buffer
      try {
        const stat = await fs.lstat(path.join(this.builtinDir, fileName))
        if (!stat.isFile() || stat.size === 0 || stat.size > MAX_WALLPAPER_BYTES) continue
        bytes = await fs.readFile(path.join(this.builtinDir, fileName))
      } catch {
        continue
      }
      if (isVideoContent(bytes)) continue
      const sourceHash = hashBytes(bytes)
      const id = `b_${sourceHash.slice(0, 32)}`
      if (seen.has(id)) continue
      try {
        let meta = await this.isValidCachedBuiltin(id, sourceHash)
        if (!meta) {
          const normalized = await this.normalize(bytes)
          if (
            !hasWebpSignature(normalized.webp) ||
            !hasWebpSignature(normalized.thumbnail) ||
            normalized.width <= 0 ||
            normalized.height <= 0
          ) {
            continue
          }
          meta = {
            version: WALLPAPER_PIPELINE_VERSION,
            sourceHash,
            format: normalized.format,
            width: normalized.width,
            height: normalized.height
          }
          await this.writeAtomic(this.cachePath(id), normalized.webp)
          await this.writeAtomic(this.thumbnailPath(id), normalized.thumbnail)
          await this.writeAtomic(
            path.join(this.cacheDir, `${id}.json`),
            JSON.stringify(meta)
          )
        }
        seen.add(id)
        items.push(this.builtinItem(id, fileName, bytes.length, meta))
      } catch {
        // A broken bundled file must never prevent other wallpapers loading.
      }
    }
    return items
  }

  private parseImportedMeta(raw: string, id: string): ImportedMeta | null {
    try {
      const meta = JSON.parse(raw) as Partial<ImportedMeta>
      if (
        meta.id !== id ||
        typeof meta.name !== 'string' ||
        meta.name.length === 0 ||
        meta.name.length > 120 ||
        typeof meta.format !== 'string' ||
        typeof meta.width !== 'number' ||
        typeof meta.height !== 'number' ||
        typeof meta.sizeBytes !== 'number' ||
        typeof meta.importedAt !== 'string' ||
        !IMPORTED_FORMATS.has(meta.format) ||
        !Number.isFinite(meta.width) ||
        !Number.isFinite(meta.height) ||
        meta.width <= 0 ||
        meta.height <= 0
      ) {
        return null
      }
      if (meta.animated !== undefined && typeof meta.animated !== 'boolean') return null
      if (meta.format === 'mp4') {
        if (
          typeof meta.durationMs !== 'number' ||
          !Number.isFinite(meta.durationMs) ||
          meta.durationMs <= 0 ||
          meta.durationMs > WALLPAPER_VIDEO_MAX_DURATION_MS ||
          meta.sizeBytes <= 0 ||
          meta.sizeBytes > WALLPAPER_VIDEO_MAX_BYTES ||
          Math.max(meta.width, meta.height) > WALLPAPER_VIDEO_MAX_EDGE
        ) {
          return null
        }
      }
      return meta as ImportedMeta
    } catch {
      return null
    }
  }

  private async recoverImportedMeta(id: string, webpPath: string): Promise<ImportedMeta | null> {
    try {
      const bytes = await fs.readFile(webpPath)
      if (!hasWebpSignature(bytes)) return null
      const meta = await new Transformer(bytes).metadata()
      const stat = await fs.stat(webpPath)
      if (!meta.width || !meta.height) return null
      return {
        id,
        name: '导入壁纸',
        format: 'webp',
        width: meta.width,
        height: meta.height,
        sizeBytes: bytes.length,
        importedAt: stat.mtime.toISOString()
      }
    } catch {
      return null
    }
  }

  private async scanImported(): Promise<WallpaperItem[]> {
    await this.cleanupTemporaryFilesOnce()
    await this.cleanupDeleted()
    let entries
    try {
      entries = await fs.readdir(this.importedDir, { withFileTypes: true })
    } catch {
      return []
    }
    const deletedIds = new Set(
      entries
        .filter((entry) => entry.isFile() && entry.name.endsWith('.deleted'))
        .map((entry) => entry.name.slice(0, -'.deleted'.length))
    )
    const ids = new Set<string>()
    for (const entry of entries) {
      if (!entry.isFile()) continue
      const id = entry.name.endsWith('.webp')
        ? entry.name.slice(0, -'.webp'.length)
        : entry.name.endsWith('.mp4')
          ? entry.name.slice(0, -'.mp4'.length)
          : null
      if (
        id &&
        id.startsWith('i_') &&
        LOCAL_ID_PATTERN.test(id) &&
        !deletedIds.has(id)
      ) {
        ids.add(id)
      }
    }
    const items: WallpaperItem[] = []
    for (const id of ids) {
      const filePath = this.importedPath(id)
      let meta: ImportedMeta | null = null
      try {
        meta = this.parseImportedMeta(
          await fs.readFile(this.importedMetaPath(id), 'utf8'),
          id
        )
      } catch {
        // Metadata sidecar is recoverable from the canonical WebP below.
      }
      if (meta?.format === 'mp4') {
        if (
          (await this.isValidVideoFile(this.importedVideoPath(id))) &&
          (await this.isValidWebpFile(this.importedPosterPath(id))) &&
          (await this.isValidWebpFile(this.thumbnailPath(id)))
        ) {
          items.push(this.importedItem(meta))
        }
        continue
      }
      if (!(await this.isValidWebpFile(filePath))) continue
      if (!meta) {
        meta = await this.recoverImportedMeta(id, filePath)
        if (!meta) continue
        await this.writeAtomic(this.importedMetaPath(id), JSON.stringify(meta)).catch(
          () => undefined
        )
      }
      if (!(await this.isValidWebpFile(this.thumbnailPath(id)))) {
        try {
          const bytes = await fs.readFile(filePath)
          const thumb = await new Transformer(bytes)
            .resize({ width: 480, fit: ResizeFit.Inside })
            .webp(76)
          await this.writeAtomic(this.thumbnailPath(id), thumb)
        } catch {
          continue
        }
      }
      if (meta.animated && !(await this.isValidGifFile(this.importedAnimationPath(id)))) {
        // Keep the safe static poster readable; never advertise a missing
        // animation payload as a playable GIF.
        meta = { ...meta, animated: false }
      }
      items.push(this.importedItem(meta))
    }
    return items.sort((a, b) => {
      const byTime = (b.importedAt ?? '').localeCompare(a.importedAt ?? '')
      return byTime !== 0 ? byTime : compareNames(a.name, b.name)
    })
  }

  private async scanAll(): Promise<WallpaperItem[]> {
    const [builtin, imported] = await Promise.all([this.scanBuiltin(), this.scanImported()])
    return [...builtin, ...imported].slice(0, MAX_CATALOG_ITEMS)
  }

  private async catalogInternal(selection: WallpaperSelection): Promise<AppearanceCatalog> {
    const items = await this.scanAll()
    this.publishedItems = items
    return {
      items,
      effective: resolveWallpaperSelection(items, selection),
      defaultId: defaultWallpaper(items)?.id ?? null
    }
  }

  catalog(selection: WallpaperSelection): Promise<AppearanceCatalog> {
    return this.enqueue(() => this.catalogInternal(selection))
  }

  importFromPath(filePath: string): Promise<WallpaperItem> {
    return this.enqueue(async () => {
      let stat
      try {
        stat = await fs.stat(filePath)
      } catch {
        throw new FlowTaskError('VALIDATION_FAILED', '无法读取所选壁纸文件', {
          reason: 'file-unreadable'
        })
      }
      if (!stat.isFile()) {
        throw new FlowTaskError('VALIDATION_FAILED', '请选择一个壁纸文件', {
          reason: 'not-a-file'
        })
      }
      if (stat.size === 0) {
        throw new FlowTaskError('VALIDATION_FAILED', '壁纸文件为空', { reason: 'empty-file' })
      }
      let head: Buffer
      try {
        const handle = await fs.open(filePath, 'r')
        try {
          head = Buffer.alloc(64)
          const { bytesRead } = await handle.read(head, 0, head.length, 0)
          head = head.subarray(0, bytesRead)
        } finally {
          await handle.close()
        }
      } catch {
        throw new FlowTaskError('VALIDATION_FAILED', '无法读取所选壁纸文件', {
          reason: 'file-unreadable'
        })
      }
      if (isVideoContent(head)) {
        if (stat.size > WALLPAPER_VIDEO_MAX_BYTES) {
          throw new FlowTaskError('BODY_TOO_LARGE', 'MP4 视频超过 50 MiB 上限', {
            reason: 'video-too-large'
          })
        }
        return this.importVideoFromPath(filePath)
      }
      if (stat.size > MAX_WALLPAPER_BYTES) {
        throw new FlowTaskError('BODY_TOO_LARGE', '图片文件超过 64 MiB 上限', {
          reason: 'too-large'
        })
      }
      let bytes: Buffer
      try {
        bytes = await fs.readFile(filePath)
      } catch {
        throw new FlowTaskError('VALIDATION_FAILED', '无法读取所选图片文件', {
          reason: 'file-unreadable'
        })
      }
      if (isVideoContent(bytes)) {
        return this.importVideoFromPath(filePath)
      }
      const id = `i_${hashBytes(bytes).slice(0, 32)}`
      const existing = await this.scanImported()
      const existingItem = existing.find((item) => item.id === id)
      if (
        existingItem &&
        (await this.isValidWebpFile(this.importedPath(id))) &&
        (await this.isValidWebpFile(this.thumbnailPath(id))) &&
        (!existingItem.animated ||
          (await this.isValidGifFile(this.importedAnimationPath(id))))
      ) {
        return existingItem
      }
      const currentCount = (await this.scanBuiltin()).length + existing.length
      if (currentCount >= MAX_CATALOG_ITEMS) {
        throw new FlowTaskError('STATE_CONFLICT', '壁纸数量已达上限，请先删除不再使用的导入壁纸', {
          reason: 'catalog-full'
        })
      }
      let normalized: NormalizedWallpaper
      try {
        normalized = await this.normalize(bytes)
      } catch (error) {
        throw mapCodecError(error)
      }
      if (
        !hasWebpSignature(normalized.webp) ||
        !hasWebpSignature(normalized.thumbnail) ||
        normalized.width <= 0 ||
        normalized.height <= 0
      ) {
        throw new FlowTaskError('INTERNAL_ERROR', '图片规范化结果无效', {
          reason: 'invalid-normalized-output'
        })
      }
      const record: ImportedMeta = {
        id,
        name: sanitizeWallpaperName(filePath),
        format: normalized.format,
        width: normalized.width,
        height: normalized.height,
        sizeBytes: bytes.length,
        importedAt: this.now().toISOString(),
        ...(normalized.format === 'gif' && normalized.animation
          ? {
              animated: true,
              frameCount: normalized.animation.frames,
              durationMs: normalized.animation.durationMs
            }
          : {})
      }
      try {
        await this.writeAtomic(this.importedPath(id), normalized.webp)
        await this.writeAtomic(this.thumbnailPath(id), normalized.thumbnail)
        if (record.animated) {
          await this.writeAtomic(this.importedAnimationPath(id), bytes)
        }
        await this.writeAtomic(this.importedMetaPath(id), JSON.stringify(record))
      } catch {
        await Promise.all([
          fs.rm(this.importedPath(id), { force: true }).catch(() => undefined),
          fs.rm(this.thumbnailPath(id), { force: true }).catch(() => undefined),
          fs.rm(this.importedAnimationPath(id), { force: true }).catch(() => undefined),
          fs.rm(this.importedMetaPath(id), { force: true }).catch(() => undefined)
        ])
        throw new FlowTaskError('INTERNAL_ERROR', '保存导入壁纸失败，请检查数据目录权限')
      }
      this.publishedItems = null
      return this.importedItem(record)
    })
  }

  private async importVideoFromPath(filePath: string): Promise<WallpaperItem> {
    await this.cleanupTemporaryFilesOnce()
    await this.cleanupDeleted()
    await fs.mkdir(this.temporaryDir, { recursive: true, mode: 0o700 })
    const temporaryPath = path.join(
      this.temporaryDir,
      `video-${randomBytes(12).toString('hex')}.mp4`
    )
    const hash = createHash('sha256')
    let totalBytes = 0
    try {
      const source = await fs.open(filePath, 'r')
      let target: FileHandle | null = null
      try {
        const stat = await source.stat()
        if (!stat.isFile()) {
          throw new FlowTaskError('VALIDATION_FAILED', '请选择一个 MP4 视频文件', {
            reason: 'not-a-file'
          })
        }
        target = await fs.open(temporaryPath, 'w', 0o600)
        const buffer = Buffer.allocUnsafe(1024 * 1024)
        while (true) {
          const { bytesRead } = await source.read(buffer, 0, buffer.length, null)
          if (bytesRead === 0) break
          totalBytes += bytesRead
          if (totalBytes > WALLPAPER_VIDEO_MAX_BYTES) {
            throw new FlowTaskError('BODY_TOO_LARGE', 'MP4 视频超过 50 MiB 上限', {
              reason: 'video-too-large'
            })
          }
          const chunk = buffer.subarray(0, bytesRead)
          hash.update(chunk)
          await target.write(chunk)
        }
      } finally {
        await target?.close().catch(() => undefined)
        await source.close()
      }
    } catch (error) {
      await fs.rm(temporaryPath, { force: true }).catch(() => undefined)
      if (error instanceof FlowTaskError) throw error
      throw new FlowTaskError('VALIDATION_FAILED', '无法读取所选 MP4 视频文件', {
        reason: 'file-unreadable'
      })
    }
    if (totalBytes === 0) {
      await fs.rm(temporaryPath, { force: true }).catch(() => undefined)
      throw new FlowTaskError('VALIDATION_FAILED', '视频文件为空', { reason: 'empty-file' })
    }

    const id = `i_${hash.digest('hex').slice(0, 32)}`
    try {
      const existing = await this.scanImported()
      const existingItem = existing.find((item) => item.id === id)
      if (
        existingItem?.format === 'mp4' &&
        (await this.isValidVideoFile(this.importedVideoPath(id))) &&
        (await this.isValidWebpFile(this.importedPosterPath(id))) &&
        (await this.isValidWebpFile(this.thumbnailPath(id)))
      ) {
        return existingItem
      }
      try {
        await fs.access(this.deletedMarkerPath(id))
        throw new FlowTaskError(
          'STATE_CONFLICT',
          '同一视频正在清理旧文件，请稍后重试',
          { reason: 'video-cleanup-pending' }
        )
      } catch (error) {
        if (error instanceof FlowTaskError) throw error
      }
      const currentCount = (await this.scanBuiltin()).length + existing.length
      if (currentCount >= MAX_CATALOG_ITEMS) {
        throw new FlowTaskError(
          'STATE_CONFLICT',
          '壁纸数量已达上限，请先删除不再使用的导入壁纸',
          { reason: 'catalog-full' }
        )
      }

      let inspection
      try {
        inspection = await inspectMp4File(temporaryPath)
      } catch (error) {
        if (error instanceof Mp4InspectionError) {
          throw new FlowTaskError('VALIDATION_FAILED', error.message, {
            reason: error.reason
          })
        }
        throw new FlowTaskError('VALIDATION_FAILED', 'MP4 视频无法解析', {
          reason: 'invalid-mp4'
        })
      }

      const ticket = this.createProbeUrl(temporaryPath)
      let probeOutput
      try {
        probeOutput = await this.probeVideo(ticket.url)
      } catch {
        throw new FlowTaskError(
          'VALIDATION_FAILED',
          '该 MP4 视频无法在 FlowTask 中解码播放，请转换为常见 MP4 编码后重试',
          { reason: 'video-unplayable' }
        )
      } finally {
        this.releaseProbeTicket(ticket.ticket)
      }
      if (
        !Number.isInteger(probeOutput.width) ||
        !Number.isInteger(probeOutput.height) ||
        probeOutput.width <= 0 ||
        probeOutput.height <= 0 ||
        Math.max(probeOutput.width, probeOutput.height) > WALLPAPER_VIDEO_MAX_EDGE ||
        !hasWebpSignature(probeOutput.poster) ||
        !hasWebpSignature(probeOutput.thumbnail)
      ) {
        throw new FlowTaskError('INTERNAL_ERROR', '视频封面生成结果无效', {
          reason: 'invalid-video-poster'
        })
      }

      const record: ImportedMeta = {
        id,
        name: sanitizeWallpaperName(filePath),
        format: 'mp4',
        width: probeOutput.width,
        height: probeOutput.height,
        sizeBytes: totalBytes,
        importedAt: this.now().toISOString(),
        durationMs: inspection.durationMs,
        frameRate: inspection.frameRate,
        codec: inspection.codec
      }
      try {
        await this.writeAtomic(this.importedPosterPath(id), probeOutput.poster)
        await this.writeAtomic(this.thumbnailPath(id), probeOutput.thumbnail)
        await fs.rm(this.importedVideoPath(id), { force: true })
        await fs.rename(temporaryPath, this.importedVideoPath(id))
        await this.writeAtomic(this.importedMetaPath(id), JSON.stringify(record))
      } catch {
        await this.removeImportedFiles(id).catch(() => undefined)
        throw new FlowTaskError(
          'INTERNAL_ERROR',
          '保存导入的视频壁纸失败，请检查数据目录权限'
        )
      }
      this.publishedItems = null
      return this.importedItem(record)
    } finally {
      await fs.rm(temporaryPath, { force: true }).catch(() => undefined)
    }
  }

  deleteImported(id: string): Promise<void> {
    return this.enqueue(async () => {
      if (!LOCAL_ID_PATTERN.test(id) || !id.startsWith('i_')) {
        if (LOCAL_ID_PATTERN.test(id) || id.startsWith('b_')) {
          throw new FlowTaskError('VALIDATION_FAILED', '内置壁纸不可删除')
        }
        throw new FlowTaskError('NOT_FOUND', '壁纸不存在')
      }
      const exists =
        (await this.isValidWebpFile(this.importedPath(id))) ||
        (await this.isValidVideoFile(this.importedVideoPath(id)))
      if (!exists) throw new FlowTaskError('NOT_FOUND', '导入的壁纸不存在')
      try {
        await this.writeAtomic(
          this.deletedMarkerPath(id),
          JSON.stringify({ deletedAt: this.now().toISOString() })
        )
      } catch {
        throw new FlowTaskError('INTERNAL_ERROR', '标记待删除壁纸失败，请稍后重试')
      }
      try {
        await this.removeImportedFiles(id, false)
        await fs.rm(this.deletedMarkerPath(id), { force: true })
      } catch {
        // Keep the marker: the catalog hides the item immediately while a
        // Windows media handle is still open. A later scan/start removes it.
      }
      this.publishedItems = null
    })
  }

  /**
   * Only IDs that appeared in the latest catalog and match the server-side
   * format are mapped to normalized WebP files. No request string becomes a path.
   */
  async getAssetPath(id: string, variant: WallpaperVariant): Promise<string | null> {
    const variants: WallpaperVariant[] = ['full', 'thumb', 'animation', 'video', 'poster']
    if (
      !LOCAL_ID_PATTERN.test(id) ||
      !variants.includes(variant)
    ) {
      return null
    }
    if (!this.publishedItems) {
      await this.catalog({ source: 'none' })
    }
    const item = this.publishedItems?.find((candidate) => candidate.id === id)
    if (!item) return null
    if (variant === 'video') {
      if (item.format !== 'mp4' || item.source !== 'imported') return null
      const videoFile = this.importedVideoPath(id)
      return (await this.isValidVideoFile(videoFile)) ? videoFile : null
    }
    if (variant === 'poster') {
      if (item.format !== 'mp4') return null
      const posterFile = this.importedPosterPath(id)
      return (await this.isValidWebpFile(posterFile)) ? posterFile : null
    }
    if (item.format === 'mp4') {
      if (variant !== 'thumb') return null
      const thumbnail = this.thumbnailPath(id)
      return (await this.isValidWebpFile(thumbnail)) ? thumbnail : null
    }
    if (variant === 'animation') {
      if (!item.animated) return null
      const animationFile = this.importedAnimationPath(id)
      return (await this.isValidGifFile(animationFile)) ? animationFile : null
    }
    const filePath =
      variant === 'thumb'
        ? this.thumbnailPath(id)
        : item.source === 'bundled'
          ? this.cachePath(id)
          : this.importedPath(id)
    return (await this.isValidWebpFile(filePath)) ? filePath : null
  }
}

export type { WallpaperCodecReason }
