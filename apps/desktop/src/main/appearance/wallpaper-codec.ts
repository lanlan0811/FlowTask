import { ResizeFilterType, ResizeFit, Transformer } from '@napi-rs/image'
import { decompressFrames, parseGIF, type ParsedFrame } from 'gifuct-js'
import heicDecode from 'heic-decode'

export const MAX_WALLPAPER_BYTES = 64 * 1024 * 1024
export const MAX_WALLPAPER_PIXELS = 80_000_000
export const MAX_WALLPAPER_EDGE = 5120
export const THUMBNAIL_EDGE = 480
export const WALLPAPER_WEBP_QUALITY = 82
export const WALLPAPER_THUMB_QUALITY = 76
export const WALLPAPER_PIPELINE_VERSION = 1
export const WALLPAPER_DECODE_TIMEOUT_MS = 20_000

export type WallpaperFormat =
  | 'png'
  | 'jpeg'
  | 'webp'
  | 'avif'
  | 'gif'
  | 'bmp'
  | 'ico'
  | 'tiff'
  | 'heic'
  | 'svg'

export type WallpaperCodecReason =
  | 'empty-file'
  | 'video-unsupported'
  | 'unsupported-format'
  | 'invalid-image'
  | 'too-large'
  | 'too-many-pixels'
  | 'edge-too-long'
  | 'svg-unsafe'
  | 'decode-timeout'
  | 'decode-failed'

export class WallpaperCodecError extends Error {
  constructor(
    readonly reason: WallpaperCodecReason,
    message: string
  ) {
    super(message)
    this.name = 'WallpaperCodecError'
  }
}

export interface NormalizedWallpaper {
  format: WallpaperFormat
  width: number
  height: number
  webp: Uint8Array
  thumbnail: Uint8Array
}

const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx'])
const AVIF_BRANDS = new Set(['avif', 'avis'])
const AVIF_COMPATIBLE_BRANDS = new Set(['avif', 'avis'])
const VIDEO_BRANDS = new Set([
  'isom',
  'iso2',
  'iso3',
  'iso4',
  'iso5',
  'iso6',
  'mp41',
  'mp42',
  'avc1',
  'mp71',
  'm4v ',
  'qt  ',
  '3gp4',
  '3gp5',
  'dash'
])
const ALLOWED_FORMATS = new Set<WallpaperFormat>([
  'png',
  'jpeg',
  'webp',
  'avif',
  'gif',
  'bmp',
  'ico',
  'tiff',
  'heic',
  'svg'
])

function ascii(bytes: Uint8Array, start: number, end: number): string {
  const safeStart = Math.min(start, bytes.length)
  const safeEnd = Math.min(end, bytes.length)
  if (safeStart >= safeEnd) return ''
  return Buffer.from(
    bytes.buffer,
    bytes.byteOffset + safeStart,
    safeEnd - safeStart
  ).toString('latin1')
}

function isoBrands(bytes: Uint8Array): { major: string; compatible: string[] } | null {
  if (bytes.length < 16 || ascii(bytes, 4, 8) !== 'ftyp') return null
  const boxSize = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0)
  const limit = Math.min(bytes.length, boxSize > 0 && boxSize < bytes.length ? boxSize : bytes.length)
  const major = ascii(bytes, 8, 12)
  const compatible: string[] = []
  for (let offset = 16; offset + 4 <= limit; offset += 4) {
    compatible.push(ascii(bytes, offset, offset + 4))
  }
  return { major, compatible }
}

/**
 * Recognize common video containers by content. This deliberately checks the
 * ISO-BMFF brands before the image decoders so an MP4 renamed to .png never
 * reaches a video-capable decoder.
 */
export function isVideoContent(bytes: Uint8Array): boolean {
  const brands = isoBrands(bytes)
  if (brands) {
    const allBrands = [brands.major, ...brands.compatible]
    if (allBrands.some((brand) => HEIC_BRANDS.has(brand) || AVIF_BRANDS.has(brand))) {
      return false
    }
    return allBrands.some((brand) => VIDEO_BRANDS.has(brand))
  }
  if (bytes.length >= 4) {
    if (ascii(bytes, 0, 4) === 'FLV\x01') return true
    if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
      return true
    }
    if (ascii(bytes, 0, 4) === 'RIFF' && bytes.length >= 12 && ascii(bytes, 8, 12) === 'AVI ') {
      return true
    }
  }
  return false
}

function svgTextFromBytes(bytes: Uint8Array): string | null {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
  const head = text.replace(/^\uFEFF/, '').slice(0, 16_384)
  const withoutProlog = head
    .replace(/^\s*<\?xml[\s\S]*?\?>/i, '')
    .replace(/^(?:\s*<!--[\s\S]*?-->)*\s*/i, '')
  if (/^<(?:[A-Za-z_][\w.-]*:)?svg(?:\s|>)/i.test(withoutProlog)) return text
  // Dangerous declarations are rejected by validateSvgText rather than being
  // silently treated as a raster candidate.
  if (/<!doctype/i.test(head) && /<svg(?:\s|>)/i.test(head)) return text
  return null
}

function isAllowedSvgHref(raw: string): boolean {
  const value = raw.trim()
  if (value.startsWith('#')) return true
  return /^data:image\/(?:png|jpeg|jpg|webp|gif|avif);base64,[a-z0-9+/=\s]+$/i.test(value)
}

/** Only static, self-contained SVG documents are allowed. */
export function validateSvgText(text: string): string {
  if (text.length > MAX_WALLPAPER_BYTES) {
    throw new WallpaperCodecError('too-large', '图片文件超过 64 MiB 上限')
  }
  if (
    /<!doctype|<!entity|<\?xml-stylesheet/i.test(text) ||
    /<(?:script|foreignobject|iframe|embed|object|link|meta|base|audio|video|animate|animatetransform|animatemotion|set|discard)(?=[\s/>])/i.test(
      text
    ) ||
    /\son[a-z][a-z0-9:-]*\s*=/i.test(text) ||
    /(?:javascript|vbscript):|data:text\/html|data:image\/svg\+xml/i.test(text) ||
    /@import\b|expression\s*\(|-moz-binding|behavior\s*:/i.test(text)
  ) {
    throw new WallpaperCodecError(
      'svg-unsafe',
      'SVG 含脚本、事件属性、外部资源或非静态内容，已拒绝'
    )
  }
  const hrefPattern = /(?<![\w:-])(?:xlink:href|href)\s*=\s*(["'])([\s\S]*?)\1/gi
  let hrefCount = 0
  for (const match of text.matchAll(hrefPattern)) {
    hrefCount += 1
    if (!isAllowedSvgHref(match[2])) {
      throw new WallpaperCodecError('svg-unsafe', 'SVG 引用了外部资源，已拒绝')
    }
  }
  const rawHrefCount = (text.match(/(?<![\w:-])(?:xlink:href|href)\s*=/gi) ?? []).length
  if (hrefCount !== rawHrefCount) {
    throw new WallpaperCodecError('svg-unsafe', 'SVG 的资源引用格式不受支持，已拒绝')
  }
  const urlPattern = /url\s*\(\s*(["']?)(.*?)\1\s*\)/gi
  for (const match of text.matchAll(urlPattern)) {
    if (!match[2].trim().startsWith('#')) {
      throw new WallpaperCodecError('svg-unsafe', 'SVG 引用了外部资源，已拒绝')
    }
  }
  return text
}

export function assertWallpaperDimensions(
  width: number,
  height: number
): void {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new WallpaperCodecError('invalid-image', '图片尺寸无效')
  }
  if (width * height > MAX_WALLPAPER_PIXELS) {
    throw new WallpaperCodecError('too-many-pixels', '图片像素超过 8000 万上限')
  }
  if (width > MAX_WALLPAPER_EDGE || height > MAX_WALLPAPER_EDGE) {
    throw new WallpaperCodecError('edge-too-long', '图片最长边超过 5120px 上限')
  }
}

function rotatedDimensions(
  width: number,
  height: number,
  orientation: number | undefined
): { width: number; height: number } {
  return orientation !== undefined && orientation >= 5 && orientation <= 8
    ? { width: height, height: width }
    : { width, height }
}

function mapFormat(format: string): WallpaperFormat | null {
  const normalized = format.toLowerCase() === 'jpg' ? 'jpeg' : format.toLowerCase()
  return ALLOWED_FORMATS.has(normalized as WallpaperFormat)
    ? (normalized as WallpaperFormat)
    : null
}

async function encodeThumbnail(
  source: Transformer,
  width: number,
  height: number
): Promise<Uint8Array> {
  const maxEdge = Math.max(width, height)
  if (maxEdge <= THUMBNAIL_EDGE) return source.webp(WALLPAPER_WEBP_QUALITY)
  const factor = THUMBNAIL_EDGE / maxEdge
  return source
    .resize({
      width: Math.max(1, Math.round(width * factor)),
      height: Math.max(1, Math.round(height * factor)),
      fit: ResizeFit.Inside,
      filter: ResizeFilterType.Lanczos3
    })
    .webp(WALLPAPER_THUMB_QUALITY)
}

function firstGifFrame(bytes: Uint8Array): {
  width: number
  height: number
  pixels: Uint8Array
} {
  let gif: ReturnType<typeof parseGIF>
  try {
    gif = parseGIF(new Uint8Array(bytes).buffer as ArrayBuffer)
  } catch {
    throw new WallpaperCodecError('invalid-image', 'GIF 图片损坏或无法解码')
  }
  const width = gif.lsd?.width
  const height = gif.lsd?.height
  if (typeof width !== 'number' || typeof height !== 'number') {
    throw new WallpaperCodecError('invalid-image', 'GIF 尺寸无效')
  }
  assertWallpaperDimensions(width, height)
  let frame: ParsedFrame | undefined
  try {
    frame = decompressFrames(gif, true)[0]
  } catch {
    throw new WallpaperCodecError('invalid-image', 'GIF 图片损坏或无法解码')
  }
  if (!frame || !frame.patch || frame.patch.length < 4) {
    throw new WallpaperCodecError('invalid-image', 'GIF 没有可用的首帧')
  }
  const { dims, patch } = frame
  if (
    dims.width <= 0 ||
    dims.height <= 0 ||
    dims.left < 0 ||
    dims.top < 0 ||
    dims.left + dims.width > width ||
    dims.top + dims.height > height ||
    patch.length < dims.width * dims.height * 4
  ) {
    throw new WallpaperCodecError('invalid-image', 'GIF 首帧尺寸无效')
  }
  const pixels = new Uint8Array(width * height * 4)
  for (let y = 0; y < dims.height; y += 1) {
    for (let x = 0; x < dims.width; x += 1) {
      const from = (y * dims.width + x) * 4
      const to = ((dims.top + y) * width + dims.left + x) * 4
      pixels[to] = patch[from]
      pixels[to + 1] = patch[from + 1]
      pixels[to + 2] = patch[from + 2]
      pixels[to + 3] = patch[from + 3]
    }
  }
  return { width, height, pixels }
}

/**
 * Decode an untrusted image using content (not its extension), enforce all
 * limits, apply EXIF orientation and return static WebP preview bytes.
 */
export async function normalizeWallpaperBytes(input: Uint8Array): Promise<NormalizedWallpaper> {
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  if (bytes.length === 0) {
    throw new WallpaperCodecError('empty-file', '图片文件为空')
  }
  if (bytes.length > MAX_WALLPAPER_BYTES) {
    throw new WallpaperCodecError('too-large', '图片文件超过 64 MiB 上限')
  }
  if (isVideoContent(bytes)) {
    throw new WallpaperCodecError('video-unsupported', '不支持视频格式，请选择图片文件')
  }

  const svgText = svgTextFromBytes(bytes)
  if (svgText !== null) {
    validateSvgText(svgText)
    try {
      const meta = await Transformer.fromSvg(svgText).metadata()
      assertWallpaperDimensions(meta.width, meta.height)
      const full = await Transformer.fromSvg(svgText).webp(WALLPAPER_WEBP_QUALITY)
      const thumb = await encodeThumbnail(
        Transformer.fromSvg(svgText),
        meta.width,
        meta.height
      )
      return {
        format: 'svg',
        width: meta.width,
        height: meta.height,
        webp: new Uint8Array(full),
        thumbnail: new Uint8Array(thumb)
      }
    } catch (error) {
      if (error instanceof WallpaperCodecError) throw error
      throw new WallpaperCodecError('invalid-image', 'SVG 图片损坏或无法解码')
    }
  }

  if (ascii(bytes, 0, 6) === 'GIF87a' || ascii(bytes, 0, 6) === 'GIF89a') {
    const frame = firstGifFrame(bytes)
    try {
      const source = Transformer.fromRgbaPixels(frame.pixels, frame.width, frame.height)
      const full = await source.webp(WALLPAPER_WEBP_QUALITY)
      const thumb = await encodeThumbnail(
        Transformer.fromRgbaPixels(frame.pixels, frame.width, frame.height),
        frame.width,
        frame.height
      )
      return {
        format: 'gif',
        width: frame.width,
        height: frame.height,
        webp: new Uint8Array(full),
        thumbnail: new Uint8Array(thumb)
      }
    } catch {
      throw new WallpaperCodecError('invalid-image', 'GIF 图片损坏或无法解码')
    }
  }

  const brands = isoBrands(bytes)
  const isHeic =
    brands !== null &&
    ((brands.major && HEIC_BRANDS.has(brands.major)) ||
      brands.compatible.some((brand) => HEIC_BRANDS.has(brand)) ||
      ((brands.major === 'mif1' || brands.major === 'msf1') &&
        ![...AVIF_COMPATIBLE_BRANDS].some(
          (brand) => brands.major === brand || brands.compatible.includes(brand)
        )))

  if (isHeic) {
    let decoded: { width: number; height: number; data: Uint8ClampedArray }
    try {
      decoded = await heicDecode({ buffer: bytes })
    } catch {
      throw new WallpaperCodecError('invalid-image', 'HEIC 图片损坏或无法解码')
    }
    assertWallpaperDimensions(decoded.width, decoded.height)
    try {
      const full = await Transformer.fromRgbaPixels(
        decoded.data,
        decoded.width,
        decoded.height
      ).webp(WALLPAPER_WEBP_QUALITY)
      const thumb = await encodeThumbnail(
        Transformer.fromRgbaPixels(decoded.data, decoded.width, decoded.height),
        decoded.width,
        decoded.height
      )
      return {
        format: 'heic',
        width: decoded.width,
        height: decoded.height,
        webp: new Uint8Array(full),
        thumbnail: new Uint8Array(thumb)
      }
    } catch {
      throw new WallpaperCodecError('invalid-image', 'HEIC 图片损坏或无法解码')
    }
  }

  let format: WallpaperFormat | null
  let width: number
  let height: number
  let orientation: number | undefined
  try {
    const meta = await new Transformer(bytes).metadata(true)
    format = mapFormat(meta.format)
    if (format === null) {
      throw new WallpaperCodecError('unsupported-format', '无法识别或暂不支持的图片格式')
    }
    orientation = meta.orientation
    const oriented = rotatedDimensions(meta.width, meta.height, orientation)
    width = oriented.width
    height = oriented.height
    assertWallpaperDimensions(width, height)
  } catch (error) {
    if (error instanceof WallpaperCodecError) throw error
    throw new WallpaperCodecError('invalid-image', '图片文件损坏或无法解码')
  }

  try {
    const full = await new Transformer(bytes).rotate().webp(WALLPAPER_WEBP_QUALITY)
    const thumb = await encodeThumbnail(new Transformer(bytes).rotate(), width, height)
    return {
      format,
      width,
      height,
      webp: new Uint8Array(full),
      thumbnail: new Uint8Array(thumb)
    }
  } catch {
    throw new WallpaperCodecError('invalid-image', '图片文件损坏或无法解码')
  }
}

const WEBP_MAGIC = Buffer.from('WEBP', 'ascii')
const RIFF_MAGIC = Buffer.from('RIFF', 'ascii')

export function hasWebpSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 12 &&
    Buffer.from(bytes.buffer, bytes.byteOffset, 4).equals(RIFF_MAGIC) &&
    Buffer.from(bytes.buffer, bytes.byteOffset + 8, 4).equals(WEBP_MAGIC)
  )
}
