import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import type { WallpaperSelection } from '@flowtask/contracts'
import { normalizeWallpaperBytes, hasWebpSignature } from '../appearance/wallpaper-codec'
import {
  WallpaperService,
  resolveBuiltinWallpaperDir,
  resolveWallpaperSelection,
  sanitizeWallpaperName,
  wallpaperAssetUrl,
  type WallpaperServiceOptions
} from '../appearance/wallpaper-service'
import { parseWallpaperAssetRequest } from '../appearance/wallpaper-asset-url'

const fixtures = fileURLToPath(new URL('./fixtures/appearance', import.meta.url))
const fixture = (name: string) => path.join(fixtures, name)
const temporaryDirs: string[] = []

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flowtask-wallpaper-test-'))
  temporaryDirs.push(dir)
  return dir
}

async function setup(
  builtinFiles: string[] = ['base.png', 'sample.svg']
): Promise<{
  root: string
  dataDir: string
  builtinDir: string
  service: WallpaperService
  options: WallpaperServiceOptions
}> {
  const root = await makeTempDir()
  const dataDir = path.join(root, 'data')
  const builtinDir = path.join(root, 'builtin')
  await fs.mkdir(builtinDir, { recursive: true })
  for (const file of builtinFiles) {
    await fs.copyFile(fixture(file), path.join(builtinDir, file))
  }
  const options: WallpaperServiceOptions = {
    builtinDir,
    dataDir,
    normalize: normalizeWallpaperBytes,
    now: () => new Date('2026-12-24T03:00:00.000Z')
  }
  return { root, dataDir, builtinDir, service: new WallpaperService(options), options }
}

function localId(prefix: 'b' | 'i', fill = '0'): string {
  return `${prefix}_${fill.repeat(32)}`
}

afterEach(async () => {
  for (const dir of temporaryDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})

describe('壁纸库与有效选择', () => {
  it('内置库自然排序，默认选第一张；无选择和不存在的选择有明确状态', async () => {
    const { service, dataDir } = await setup()
    const catalog = await service.catalog({ source: 'bundled', id: null })
    expect(catalog.items.map((item) => item.name)).toEqual(['base', 'sample'])
    expect(catalog.items.every((item) => item.source === 'bundled')).toBe(true)
    expect(catalog.defaultId).toBe(catalog.items[0].id)
    expect(catalog.effective).toMatchObject({
      kind: 'available',
      wallpaper: { id: catalog.defaultId },
      fallbackReason: null
    })
    for (const item of catalog.items) {
      expect(item.imageUrl).toMatch(/^flowtask-wallpaper:\/\/asset\/[bi]_[0-9a-f]{32}/)
      expect(item.thumbnailUrl).toContain('variant=thumb')
      expect(JSON.stringify(item)).not.toContain(dataDir)
    }
    expect((await service.catalog({ source: 'none' })).effective).toMatchObject({
      kind: 'none',
      wallpaper: null,
      fallbackReason: null
    })
    const missing = await service.catalog({ source: 'bundled', id: localId('b') })
    expect(missing.effective).toMatchObject({
      kind: 'fallback',
      fallbackReason: 'missing-wallpaper',
      wallpaper: { id: catalog.defaultId }
    })
    const missingImported = await service.catalog({ source: 'imported', id: localId('i') })
    expect(missingImported.effective.kind).toBe('fallback')
  })

  it('空库/不存在的内置目录返回 none，不抛错', async () => {
    const root = await makeTempDir()
    const service = new WallpaperService({
      builtinDir: path.join(root, 'does-not-exist'),
      dataDir: path.join(root, 'data'),
      normalize: normalizeWallpaperBytes
    })
    const catalog = await service.catalog({ source: 'bundled', id: null })
    expect(catalog.items).toEqual([])
    expect(catalog.defaultId).toBeNull()
    expect(catalog.effective).toEqual({
      requested: { source: 'bundled', id: null },
      kind: 'none',
      wallpaper: null,
      fallbackReason: 'no-bundled-wallpaper'
    })
  })

  it('导入、去重、持久化、删除及删除后选择回退', async () => {
    const { root, service, dataDir } = await setup()
    const source = path.join(root, '旅行.照片.png')
    await fs.copyFile(fixture('alpha.png'), source)
    const before = await fs.readFile(source)
    const item = await service.importFromPath(source)
    expect(item).toMatchObject({ source: 'imported', name: '旅行.照片', format: 'png' })
    expect(item.imageUrl).toContain(item.id)
    expect(JSON.stringify(item)).not.toContain(source)
    expect(await fs.readFile(source)).toEqual(before)
    const importedDir = path.join(dataDir, 'appearance', 'imported')
    const meta = JSON.parse(
      await fs.readFile(path.join(importedDir, `${item.id}.json`), 'utf8')
    ) as Record<string, unknown>
    expect(JSON.stringify(meta)).not.toContain(root)
    expect(meta.name).toBe('旅行.照片')
    expect(
      hasWebpSignature(
        await fs.readFile(path.join(dataDir, 'appearance', 'imported', `${item.id}.webp`))
      )
    ).toBe(true)
    expect(
      hasWebpSignature(
        await fs.readFile(path.join(dataDir, 'appearance', 'thumbs', `${item.id}.webp`))
      )
    ).toBe(true)

    const same = await service.importFromPath(source)
    expect(same.id).toBe(item.id)
    const selected: WallpaperSelection = { source: 'imported', id: item.id }
    let catalog = await service.catalog(selected)
    expect(catalog.effective).toMatchObject({
      kind: 'available',
      wallpaper: { id: item.id, source: 'imported' }
    })
    expect(catalog.items.filter((entry) => entry.id === item.id)).toHaveLength(1)
    expect(await service.getAssetPath(item.id, 'full')).toBe(
      path.join(importedDir, `${item.id}.webp`)
    )
    expect(await service.getAssetPath(item.id, 'thumb')).toBe(
      path.join(dataDir, 'appearance', 'thumbs', `${item.id}.webp`)
    )

    await service.deleteImported(item.id)
    await expect(
      fs.access(path.join(importedDir, `${item.id}.webp`))
    ).rejects.toMatchObject({ code: 'ENOENT' })
    catalog = await service.catalog(selected)
    expect(catalog.effective.kind).toBe('fallback')
    expect(catalog.effective.fallbackReason).toBe('missing-wallpaper')
    expect(catalog.effective.wallpaper?.source).toBe('bundled')
    expect(catalog.items.some((entry) => entry.id === item.id)).toBe(false)
    expect(await service.getAssetPath(item.id, 'full')).toBeNull()
    expect(await fs.readFile(source)).toEqual(before)
    await expect(service.deleteImported(item.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(service.deleteImported(catalog.defaultId ?? 'b_0'.padEnd(34, '0'))).rejects.toMatchObject({
      code: 'VALIDATION_FAILED'
    })
  })

  it('损坏、危险 SVG、视频与超限文件不留下任何导入产物', async () => {
    const { root, service, dataDir } = await setup([])
    const importedDir = path.join(dataDir, 'appearance', 'imported')
    const png = await fs.readFile(fixture('base.png'))
    const broken = path.join(root, 'broken.png')
    await fs.writeFile(broken, png.subarray(0, Math.floor(png.length / 2)))
    await expect(service.importFromPath(broken)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { reason: 'invalid-image' }
    })
    const video = path.join(root, 'renamed-to-png.png')
    await fs.writeFile(
      video,
      Buffer.from([
        0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0, 0x6d,
        0x70, 0x34, 0x31
      ])
    )
    await expect(service.importFromPath(video)).rejects.toMatchObject({
      details: { reason: 'video-unsupported' }
    })
    const svg = path.join(root, 'danger.svg')
    await fs.writeFile(svg, '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
    await expect(service.importFromPath(svg)).rejects.toMatchObject({
      details: { reason: 'svg-unsafe' }
    })
    await expect(fs.readdir(importedDir)).rejects.toMatchObject({ code: 'ENOENT' })
    expect((await service.catalog({ source: 'none' })).items).toEqual([])
  })

  it('内置缓存损坏可重建，导入元数据/缩略图丢失可恢复，失效选择回退', async () => {
    const { service, dataDir } = await setup(['base.png'])
    let catalog = await service.catalog({ source: 'bundled', id: null })
    const builtin = catalog.items[0]
    const cachePath = path.join(dataDir, 'appearance', 'cache', `${builtin.id}.webp`)
    const thumbPath = path.join(dataDir, 'appearance', 'thumbs', `${builtin.id}.webp`)
    expect(hasWebpSignature(await fs.readFile(cachePath))).toBe(true)
    await fs.writeFile(cachePath, 'corrupted')
    await fs.rm(thumbPath)
    catalog = await service.catalog({ source: 'bundled', id: null })
    expect(catalog.items[0].id).toBe(builtin.id)
    expect(hasWebpSignature(await fs.readFile(cachePath))).toBe(true)
    expect(hasWebpSignature(await fs.readFile(thumbPath))).toBe(true)

    const item = await service.importFromPath(fixture('alpha.png'))
    const importedDir = path.join(dataDir, 'appearance', 'imported')
    await fs.rm(path.join(importedDir, `${item.id}.json`))
    await fs.rm(path.join(dataDir, 'appearance', 'thumbs', `${item.id}.webp`))
    catalog = await service.catalog({ source: 'imported', id: item.id })
    expect(catalog.effective.kind).toBe('available')
    expect(catalog.effective.wallpaper?.name).toBe('导入壁纸')
    expect(hasWebpSignature(await fs.readFile(path.join(importedDir, `${item.id}.json`)))).toBe(false)
    expect(
      hasWebpSignature(
        await fs.readFile(path.join(dataDir, 'appearance', 'thumbs', `${item.id}.webp`))
      )
    ).toBe(true)
    await fs.rm(path.join(importedDir, `${item.id}.json`))
    await fs.writeFile(path.join(importedDir, `${item.id}.json`), '{broken json')
    catalog = await service.catalog({ source: 'imported', id: item.id })
    expect(catalog.effective.kind).toBe('available')

    await fs.rm(path.join(importedDir, `${item.id}.webp`))
    catalog = await service.catalog({ source: 'imported', id: item.id })
    expect(catalog.effective.kind).toBe('fallback')
    expect(catalog.effective.fallbackReason).toBe('missing-wallpaper')
    expect(catalog.effective.wallpaper?.id).toBe(builtin.id)
  })

  it('并发导入串行化，同一内容只保留一条，资源 ID 不会被当作路径', async () => {
    const { service, dataDir } = await setup([])
    const [a, b] = await Promise.all([
      service.importFromPath(fixture('alpha.png')),
      service.importFromPath(fixture('alpha.png'))
    ])
    expect(a.id).toBe(b.id)
    // Imported content can be listed even without any bundled wallpaper.
    const catalog = await service.catalog({ source: 'imported', id: a.id })
    expect(catalog.items).toHaveLength(1)
    expect(catalog.effective.kind).toBe('available')
    expect(await service.getAssetPath('../../secret', 'full')).toBeNull()
    expect(await service.getAssetPath(localId('i', 'a'), 'full')).toBeNull()
    expect(await service.getAssetPath(a.id, 'thumb')).toContain(
      path.join(dataDir, 'appearance', 'thumbs')
    )
    expect(
      parseWallpaperAssetRequest(wallpaperAssetUrl(a.id, 'full'))
    ).toEqual({ id: a.id, variant: 'full' })
    expect(parseWallpaperAssetRequest(`flowtask-wallpaper://evil/${a.id}?variant=full`)).toBeNull()
    expect(parseWallpaperAssetRequest(`flowtask-wallpaper://asset/${a.id}?variant=../../x`)).toBeNull()
    expect(parseWallpaperAssetRequest('file:///C:/secret.png')).toBeNull()
    expect(parseWallpaperAssetRequest(`flowtask-wallpaper://asset/..%2F${a.id}?variant=full`)).toBeNull()
    expect(parseWallpaperAssetRequest('not-a-url')).toBeNull()
  })
})

describe('壁纸辅助规则', () => {
  it('按路径的格式特征输入解析开发/打包内置目录', () => {
    expect(
      path.win32.normalize(
        resolveBuiltinWallpaperDir('D:/Trae项目/FlowTask/apps/desktop', '', false)
      )
    ).toBe(path.win32.normalize('D:/Trae项目/FlowTask/wallpaper'))
    expect(
      path.win32.normalize(resolveBuiltinWallpaperDir('', 'D:/app/resources', true))
    ).toBe(path.win32.normalize('D:/app/resources/wallpaper'))
  })

  it('清洗显示名，移除控制/方向字符并限制长度', () => {
    expect(sanitizeWallpaperName('C:\\secret\\晚霞.png')).toBe('晚霞')
    expect(sanitizeWallpaperName('.hidden\\...')).toBe('导入壁纸')
    expect(sanitizeWallpaperName('..\\..\\x')).toBe('x')
    expect(sanitizeWallpaperName('x'.repeat(120))).toHaveLength(80)
    expect(sanitizeWallpaperName('')).toBe('导入壁纸')
    expect(sanitizeWallpaperName('bad\u202e name.png')).toBe('bad name')
  })

  it('纯函数解析选择不修改输入，无内置时导入选择可回退/可用', () => {
    const item = {
      id: localId('i', '1'),
      source: 'imported' as const,
      name: '导入',
      format: 'png' as const,
      width: 2,
      height: 2,
      sizeBytes: 10,
      imageUrl: 'u',
      thumbnailUrl: 't'
    }
    const selection: WallpaperSelection = { source: 'imported', id: item.id }
    expect(resolveWallpaperSelection([item], selection)).toMatchObject({
      requested: selection,
      kind: 'available',
      wallpaper: item
    })
    expect(resolveWallpaperSelection([], selection)).toMatchObject({
      kind: 'none',
      fallbackReason: 'missing-wallpaper'
    })
  })
})
