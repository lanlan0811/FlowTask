import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Transformer } from '@napi-rs/image'
import { describe, expect, it } from 'vitest'
import {
  MAX_WALLPAPER_BYTES,
  MAX_WALLPAPER_EDGE,
  WallpaperCodecError,
  assertWallpaperDimensions,
  hasWebpSignature,
  isVideoContent,
  normalizeWallpaperBytes,
  validateSvgText
} from '../appearance/wallpaper-codec'

const fixtures = fileURLToPath(new URL('./fixtures/appearance', import.meta.url))
const fixture = (name: string) => fs.readFile(path.join(fixtures, name))

const matrix: Array<{ file: string; format: string; width: number; height: number }> = [
  { file: 'base.png', format: 'png', width: 4, height: 2 },
  { file: 'sample.jpg', format: 'jpeg', width: 4, height: 2 },
  { file: 'sample.webp', format: 'webp', width: 4, height: 2 },
  { file: 'sample.avif', format: 'avif', width: 4, height: 2 },
  { file: 'sample.bmp', format: 'bmp', width: 4, height: 2 },
  { file: 'sample.ico', format: 'ico', width: 4, height: 2 },
  { file: 'sample.tiff', format: 'tiff', width: 4, height: 2 },
  { file: 'sample.svg', format: 'svg', width: 1024, height: 640 },
  { file: 'sample.heic', format: 'heic', width: 1280, height: 854 }
]

describe('壁纸图片规范化', () => {
  it.each(matrix)('$file 按内容解码为静态 WebP 并保留尺寸', async (entry) => {
    const result = await normalizeWallpaperBytes(await fixture(entry.file))
    expect(result.format).toBe(entry.format)
    expect(result.width).toBe(entry.width)
    expect(result.height).toBe(entry.height)
    expect(hasWebpSignature(result.webp)).toBe(true)
    expect(hasWebpSignature(result.thumbnail)).toBe(true)
    const output = await new Transformer(result.webp).metadata()
    expect(output.format).toBe('webp')
    expect(output.width).toBe(entry.width)
    expect(output.height).toBe(entry.height)
  })

  it('GIF 与 APNG 只输出静态首帧', async () => {
    for (const file of ['animated.gif', 'animated.png']) {
      const result = await normalizeWallpaperBytes(await fixture(file))
      expect([result.width, result.height]).toEqual([8, 6])
      const pixels = await new Transformer(result.webp).rawPixels()
      // The first fixture frame is red; the second is green.
      expect(pixels[0]).toBeGreaterThan(150)
      expect(pixels[1]).toBeLessThan(120)
    }
  })

  it('多帧 GIF 返回动画元数据，单帧 GIF 不标记为动画', async () => {
    const animated = await normalizeWallpaperBytes(await fixture('animated.gif'))
    expect(animated.format).toBe('gif')
    expect(animated.animation?.frames).toBeGreaterThanOrEqual(2)
    expect(animated.animation?.durationMs).toBeGreaterThan(0)
    const first = await new Transformer(animated.webp).rawPixels()
    expect(first[0]).toBeGreaterThan(150)
    // 首帧仍然是稳定的静态海报（浏览器回退/减少动态效果时使用）
    expect(await hasWebpSignature(animated.webp)).toBe(true)
  })

  it('应用 EXIF 方向并保留透明通道', async () => {
    const rotated = await normalizeWallpaperBytes(await fixture('oriented.jpg'))
    expect([rotated.width, rotated.height]).toEqual([2, 4])
    const alpha = await normalizeWallpaperBytes(await fixture('alpha.png'))
    const pixels = await new Transformer(alpha.webp).rawPixels()
    expect(pixels.length).toBe(8 * 6 * 4)
    expect(pixels[3]).toBe(0)
    expect(pixels[(2 * 8 + 2) * 4 + 3]).toBeGreaterThan(120)
  })

  it('输出不含原始 EXIF/GPS 元数据', async () => {
    const normalized = await normalizeWallpaperBytes(await fixture('oriented.jpg'))
    const meta = await new Transformer(normalized.webp).metadata(true)
    expect(meta.exif).toBeUndefined()
    expect(meta.orientation).toBeUndefined()
  })

  it('识别视频魔数，视频改名也无法进入解码器', async () => {
    const mp4 = Buffer.from([
      0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0, 0x6d,
      0x70, 0x34, 0x31
    ])
    const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0])
    expect(isVideoContent(mp4)).toBe(true)
    expect(isVideoContent(webm)).toBe(true)
    await expect(normalizeWallpaperBytes(mp4)).rejects.toMatchObject({
      reason: 'video-unsupported'
    })
  })

  it('拒绝空文件、损坏/截断图片和未知内容', async () => {
    await expect(normalizeWallpaperBytes(new Uint8Array())).rejects.toMatchObject({
      reason: 'empty-file'
    })
    const png = await fixture('base.png')
    await expect(normalizeWallpaperBytes(png.subarray(0, Math.floor(png.length / 2)))).rejects.toMatchObject({
      reason: 'invalid-image'
    })
    await expect(normalizeWallpaperBytes(Buffer.from('not an image'))).rejects.toMatchObject({
      reason: 'invalid-image'
    })
  })

  it('拒绝超出字节、像素与最长边上限的输入', async () => {
    await expect(
      normalizeWallpaperBytes(new Uint8Array(MAX_WALLPAPER_BYTES + 1))
    ).rejects.toMatchObject({ reason: 'too-large' })
    expect(() => assertWallpaperDimensions(MAX_WALLPAPER_EDGE + 1, 1)).toThrow(
      WallpaperCodecError
    )
    expect(() => assertWallpaperDimensions(9000, 9000)).toThrow(WallpaperCodecError)
    expect(() => assertWallpaperDimensions(0, 1)).toThrow(WallpaperCodecError)
  })

  it('SVG 仅允许静态自包含内容，拒绝脚本、事件、外链与 DOCTYPE', () => {
    const safe = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="20"><rect width="32" height="20" fill="url(#g)"/><defs><linearGradient id="g"/></defs></svg>'
    expect(validateSvgText(safe)).toBe(safe)
    const dangerous = [
      '<svg><script>alert(1)</script></svg>',
      '<svg onload="alert(1)"></svg>',
      '<svg><foreignObject><div/></foreignObject></svg>',
      '<svg><image href="https://example.com/a.png"/></svg>',
      '<svg><rect style="fill:url(https://example.com/a.svg#x)"/></svg>',
      '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg>&xxe;</svg>',
      '<svg><a href="javascript:alert(1)"/></svg>',
      '<svg><animate attributeName="x" dur="1s"/></svg>'
    ]
    for (const svg of dangerous) {
      expect(() => validateSvgText(svg)).toThrowError(WallpaperCodecError)
    }
    const inlineImage =
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/png;base64,iVBORw0KGgo="/></svg>'
    expect(validateSvgText(inlineImage)).toBe(inlineImage)
  })
})
