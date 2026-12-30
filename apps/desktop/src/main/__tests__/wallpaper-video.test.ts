import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WALLPAPER_VIDEO_MAX_BYTES } from '@flowtask/contracts'
import { normalizeWallpaperBytes, hasWebpSignature } from '../appearance/wallpaper-codec'
import { WallpaperService, type WallpaperServiceOptions } from '../appearance/wallpaper-service'

const fixtures = fileURLToPath(new URL('./fixtures/appearance', import.meta.url))
const fixture = (name: string) => path.join(fixtures, name)
const temporaryDirs: string[] = []

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flowtask-video-wallpaper-'))
  temporaryDirs.push(dir)
  return dir
}

async function setupVideo() {
  const root = await makeTempDir()
  const dataDir = path.join(root, 'data')
  const builtinDir = path.join(root, 'builtin')
  await fs.mkdir(builtinDir, { recursive: true })
  await fs.copyFile(fixture('base.png'), path.join(builtinDir, 'base.png'))
  const poster = await fs.readFile(fixture('sample.webp'))
  const probeVideo = vi.fn(async (url: string) => {
    expect(url).toMatch(/^flowtask-wallpaper:\/\/probe\/[A-Za-z0-9_-]{32}\?variant=probe$/)
    return { width: 320, height: 180, poster, thumbnail: poster }
  })
  const options: WallpaperServiceOptions = {
    builtinDir,
    dataDir,
    normalize: normalizeWallpaperBytes,
    probeVideo,
    now: () => new Date('2026-12-30T03:00:00.000Z')
  }
  return { root, dataDir, builtinDir, options, probeVideo, service: new WallpaperService(options) }
}

afterEach(async () => {
  for (const dir of temporaryDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})

describe('MP4 视频壁纸导入、存储与回退', () => {
  it('导入真实 MP4，生成受控视频/封面/缩略图地址并保持重启与去重', async () => {
    const { service, options, dataDir, probeVideo } = await setupVideo()
    const imported = await service.importFromPath(fixture('sample.mp4'))
    expect(imported).toMatchObject({
      format: 'mp4',
      width: 320,
      height: 180,
      durationMs: 1000
    })
    expect(imported.imageUrl).toContain('variant=video')
    expect(imported.posterUrl).toContain('variant=poster')
    expect(imported.thumbnailUrl).toContain('variant=thumb')
    expect(imported.animated).toBeUndefined()
    expect(probeVideo).toHaveBeenCalledTimes(1)

    const videoPath = await service.getAssetPath(imported.id, 'video')
    const posterPath = await service.getAssetPath(imported.id, 'poster')
    expect(videoPath).toMatch(/\.mp4$/)
    expect(posterPath).toMatch(/\.poster\.webp$/)
    expect(await fs.readFile(videoPath!)).toEqual(await fs.readFile(fixture('sample.mp4')))
    expect(hasWebpSignature(await fs.readFile(posterPath!))).toBe(true)
    expect(await service.getAssetPath(imported.id, 'full')).toBeNull()
    expect(await service.getAssetPath(imported.id, 'animation')).toBeNull()

    const duplicate = await service.importFromPath(fixture('sample.mp4'))
    expect(duplicate.id).toBe(imported.id)
    expect(probeVideo).toHaveBeenCalledTimes(1)

    const reloaded = new WallpaperService(options)
    const catalog = await reloaded.catalog({ source: 'imported', id: imported.id })
    expect(catalog.items.map((item) => item.id)).toContain(imported.id)
    expect(catalog.effective).toMatchObject({
      kind: 'available',
      wallpaper: { id: imported.id, format: 'mp4' }
    })
    const importedDir = path.join(dataDir, 'appearance', 'imported')
    expect((await fs.readdir(importedDir)).sort()).toEqual(
      [`${imported.id}.json`, `${imported.id}.mp4`, `${imported.id}.poster.webp`].sort()
    )
  })

  it('删除当前视频后回退；待删除标记会隐藏目录项并清理全部文件', async () => {
    const { service, options, dataDir } = await setupVideo()
    const imported = await service.importFromPath(fixture('sample.mp4'))
    await service.deleteImported(imported.id)
    const catalog = await service.catalog({ source: 'imported', id: imported.id })
    expect(catalog.items.map((item) => item.id)).not.toContain(imported.id)
    expect(catalog.effective.kind).toBe('fallback')
    const importedDir = path.join(dataDir, 'appearance', 'imported')
    expect(await fs.readdir(importedDir)).toEqual([])

    const second = await service.importFromPath(fixture('sample.mp4'))
    await fs.writeFile(
      path.join(importedDir, `${second.id}.deleted`),
      JSON.stringify({ deletedAt: new Date().toISOString() })
    )
    const reloaded = new WallpaperService(options)
    const afterRestart = await reloaded.catalog({ source: 'imported', id: second.id })
    expect(afterRestart.items.map((item) => item.id)).not.toContain(second.id)
    expect(afterRestart.effective.kind).toBe('fallback')
    expect(await fs.readdir(importedDir)).toEqual([])
  })

  it('缺少封面或视频资产时不发布损坏项，当前选择安全回退', async () => {
    const { service, options, dataDir } = await setupVideo()
    const imported = await service.importFromPath(fixture('sample.mp4'))
    const importedDir = path.join(dataDir, 'appearance', 'imported')
    await fs.rm(path.join(importedDir, `${imported.id}.poster.webp`))
    const reloaded = new WallpaperService(options)
    const catalog = await reloaded.catalog({ source: 'imported', id: imported.id })
    expect(catalog.items.map((item) => item.id)).not.toContain(imported.id)
    expect(catalog.effective.kind).toBe('fallback')
  })

  it('超过 50 MiB 或超过容器护栏时拒绝且不调用解码探针', async () => {
    const { service, probeVideo, dataDir } = await setupVideo()
    const tooLarge = path.join(await makeTempDir(), 'too-large.mp4')
    await fs.copyFile(fixture('sample.mp4'), tooLarge)
    await fs.truncate(tooLarge, WALLPAPER_VIDEO_MAX_BYTES + 1)
    await expect(service.importFromPath(tooLarge)).rejects.toMatchObject({
      code: 'BODY_TOO_LARGE',
      details: { reason: 'video-too-large' }
    })
    await expect(service.importFromPath(fixture('long.mp4'))).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { reason: 'duration-too-long' }
    })
    expect(probeVideo).not.toHaveBeenCalled()
    const importedDir = path.join(dataDir, 'appearance', 'imported')
    await expect(fs.readdir(importedDir)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('恰好 50 MiB 可通过大小边界；解码探针失败时不留下半成品', async () => {
    const { service, dataDir } = await setupVideo()
    const exact = path.join(await makeTempDir(), 'exact.mp4')
    await fs.copyFile(fixture('sample.mp4'), exact)
    await fs.truncate(exact, WALLPAPER_VIDEO_MAX_BYTES)
    const imported = await service.importFromPath(exact)
    expect(imported.sizeBytes).toBe(WALLPAPER_VIDEO_MAX_BYTES)

    const failing = await setupVideo()
    failing.probeVideo.mockRejectedValueOnce(new Error('decode failed'))
    await expect(failing.service.importFromPath(fixture('sample.mp4'))).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { reason: 'video-unplayable' }
    })
    const importedDir = path.join(dataDir, 'appearance', 'imported')
    expect((await fs.readdir(importedDir)).filter((name) => name.endsWith('.mp4'))).toHaveLength(1)
    const failedDir = path.join(failing.dataDir, 'appearance', 'imported')
    await expect(fs.readdir(failedDir)).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
