import fs from 'node:fs/promises'
import { Log, createFile, type MP4BoxBuffer, type Movie } from 'mp4box'
import {
  WALLPAPER_VIDEO_MAX_DURATION_MS,
  WALLPAPER_VIDEO_MAX_EDGE,
  WALLPAPER_VIDEO_MAX_FPS
} from '@flowtask/contracts'

const INSPECTION_CHUNK_BYTES = 1024 * 1024
Log.setLogLevel(Log.error)
Log.warn = () => undefined
Log.error = () => undefined
const MP4_BRANDS = new Set([
  'isom',
  'iso2',
  'iso3',
  'iso4',
  'iso5',
  'iso6',
  'iso7',
  'iso8',
  'iso9',
  'mp41',
  'mp42',
  'mp71',
  'avc1',
  'dash',
  'msdh',
  'msix',
  'm4v'
])
const ENCRYPTED_BOX_TYPES = new Set([
  'encv',
  'enca',
  'encs',
  'drms',
  'drmi',
  'sinf',
  'schm',
  'tenc'
])

export type Mp4InspectionReason =
  | 'not-mp4'
  | 'invalid-mp4'
  | 'no-video-track'
  | 'encrypted-video'
  | 'external-data-reference'
  | 'duration-too-long'
  | 'dimensions-too-large'
  | 'frame-rate-too-high'

export class Mp4InspectionError extends Error {
  constructor(
    readonly reason: Mp4InspectionReason,
    message: string
  ) {
    super(message)
    this.name = 'Mp4InspectionError'
  }
}

export interface Mp4Inspection {
  width: number
  height: number
  durationMs: number
  frameRate: number
  codec: string
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object'
}

function containsBoxType(value: unknown, seen = new Set<object>()): boolean {
  if (Array.isArray(value)) return value.some((item) => containsBoxType(item, seen))
  if (!isObject(value) || seen.has(value)) return false
  seen.add(value)
  if (typeof value.type === 'string' && ENCRYPTED_BOX_TYPES.has(value.type)) return true
  if (Array.isArray(value.boxes) && containsBoxType(value.boxes, seen)) return true
  if (Array.isArray(value.entries) && containsBoxType(value.entries, seen)) return true
  return false
}

function durationSeconds(info: Movie, track: Movie['videoTracks'][number]): number {
  const candidates = [
    track.timescale > 0 ? track.duration / track.timescale : 0,
    info.timescale > 0 ? info.duration / info.timescale : 0,
    info.fragment_duration && info.fragment_duration.den > 0
      ? info.fragment_duration.num / info.fragment_duration.den
      : 0
  ]
  return candidates.find((value) => Number.isFinite(value) && value > 0) ?? 0
}

function validateContainer(file: ReturnType<typeof createFile>, info: Movie): void {
  const brands = info.brands.map((brand) => brand.trim().toLowerCase())
  if (!brands.some((brand) => MP4_BRANDS.has(brand))) {
    throw new Mp4InspectionError('not-mp4', '仅支持标准 MP4 视频文件')
  }
  if (containsBoxType(file.boxes)) {
    throw new Mp4InspectionError('encrypted-video', '不支持加密或受 DRM 保护的 MP4 视频')
  }
  const tracks = file.getBoxes('trak', false)
  if (tracks.length === 0) {
    throw new Mp4InspectionError('invalid-mp4', 'MP4 视频缺少有效轨道')
  }
  for (const track of tracks) {
    const dinf = track.mdia?.minf?.dinf as unknown as
      | { dref?: { entries?: Array<{ type: string; flags: number }> } }
      | undefined
    const references = dinf?.dref?.entries
    if (
      !Array.isArray(references) ||
      references.length === 0 ||
      references.some((entry) => entry.type !== 'url ' || (entry.flags & 1) !== 1)
    ) {
      throw new Mp4InspectionError(
        'external-data-reference',
        'MP4 视频必须完全自包含，不能引用外部数据'
      )
    }
    const entries = track.mdia?.minf?.stbl?.stsd?.entries
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new Mp4InspectionError('invalid-mp4', 'MP4 视频轨道格式无效')
    }
  }
}

/**
 * Bounded structural inspection of an MP4 before Chromium is asked to decode it.
 * Media payload is discarded by MP4Box as it streams, so the main process never
 * holds a second copy of the complete video.
 */
export async function inspectMp4File(filePath: string): Promise<Mp4Inspection> {
  const file = createFile()
  let info: Movie | null = null
  let parseFailure: string | null = null
  file.onReady = (movie) => {
    info = movie
  }
  file.onError = (_module, message) => {
    parseFailure = message
  }

  const handle = await fs.open(filePath, 'r')
  try {
    const buffer = Buffer.allocUnsafe(INSPECTION_CHUNK_BYTES)
    let offset = 0
    while (!info) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset)
      if (bytesRead === 0) break
      const chunk = buffer.buffer.slice(
        buffer.byteOffset,
        buffer.byteOffset + bytesRead
      ) as MP4BoxBuffer
      chunk.fileStart = offset
      try {
        file.appendBuffer(chunk)
      } catch {
        parseFailure = 'MP4 容器结构损坏或无法解析'
      }
      offset += bytesRead
      if (parseFailure) break
    }
    file.flush()
  } finally {
    await handle.close()
  }
  if (!info) {
    throw new Mp4InspectionError(
      'invalid-mp4',
      parseFailure ?? 'MP4 容器结构不完整或已损坏'
    )
  }

  const movie: Movie = info
  validateContainer(file, movie)
  const track = movie.videoTracks[0]
  if (!track) {
    throw new Mp4InspectionError('no-video-track', 'MP4 文件没有可播放的视频轨道')
  }
  const width = Math.round(track.video?.width ?? track.track_width)
  const height = Math.round(track.video?.height ?? track.track_height)
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new Mp4InspectionError('invalid-mp4', 'MP4 视频分辨率无效')
  }
  if (Math.max(width, height) > WALLPAPER_VIDEO_MAX_EDGE) {
    throw new Mp4InspectionError(
      'dimensions-too-large',
      `视频最长边不能超过 ${WALLPAPER_VIDEO_MAX_EDGE} 像素`
    )
  }
  const seconds = durationSeconds(movie, track)
  const durationMs = Math.round(seconds * 1000)
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    throw new Mp4InspectionError('invalid-mp4', 'MP4 视频时长无效')
  }
  if (durationMs > WALLPAPER_VIDEO_MAX_DURATION_MS) {
    throw new Mp4InspectionError(
      'duration-too-long',
      '视频时长不能超过 120 秒'
    )
  }
  const frameRate = track.nb_samples > 0 ? track.nb_samples / seconds : 0
  if (frameRate > WALLPAPER_VIDEO_MAX_FPS + 0.5) {
    throw new Mp4InspectionError('frame-rate-too-high', '视频帧率不能超过 60 fps')
  }
  return {
    width,
    height,
    durationMs,
    frameRate: Math.round(frameRate * 1000) / 1000,
    codec: typeof track.codec === 'string' ? track.codec.slice(0, 80) : 'unknown'
  }
}
