import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_PREFERENCES,
  DEFAULT_WALLPAPER_ROTATION,
  type AppearanceCatalog,
  type AppPreferences,
  type WallpaperItem
} from '@flowtask/contracts'
import {
  WallpaperRotationScheduler,
  MAX_CLOCK_RECHECK_MS,
  computeNextChangeAt,
  parseRotationState,
  pickNextWallpaper,
  type WallpaperRotationSchedulerOptions
} from '../appearance/wallpaper-rotation'

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await fs.rm(dir, { recursive: true, force: true })
})

function item(id: string, source: 'bundled' | 'imported' = 'bundled'): WallpaperItem {
  return {
    id,
    source,
    name: id,
    format: 'webp',
    width: 100,
    height: 100,
    sizeBytes: 100,
    imageUrl: 'flowtask-wallpaper://asset/x?variant=full',
    thumbnailUrl: 'flowtask-wallpaper://asset/x?variant=thumb'
  }
}

describe('壁纸轮换计划', () => {
  it('固定间隔从当前时间起算，每日定点取最近的下一次（跨天）', () => {
    const now = new Date(2026, 0, 1, 23, 30, 0)
    expect(
      computeNextChangeAt({ ...DEFAULT_WALLPAPER_ROTATION, mode: 'interval', intervalMinutes: 90 }, now)?.getTime()
    ).toBe(now.getTime() + 90 * 60_000)
    const next = computeNextChangeAt(
      { ...DEFAULT_WALLPAPER_ROTATION, mode: 'daily', dailyTimes: ['08:00', '23:00'] },
      now
    )
    expect(next?.getDate()).toBe(2)
    expect(next?.getHours()).toBe(8)
    expect(next?.getMinutes()).toBe(0)
    expect(computeNextChangeAt({ ...DEFAULT_WALLPAPER_ROTATION, mode: 'off' }, now)).toBeNull()
  })

  it('固定顺序循环，随机不重复当前，单项与空库不切', () => {
    const items = [item('a'), item('b'), item('c')]
    const current = { source: 'bundled' as const, id: 'b' }
    expect(pickNextWallpaper(items, current, 'sequential')?.id).toBe('c')
    expect(pickNextWallpaper(items, { source: 'bundled', id: 'c' }, 'sequential')?.id).toBe('a')
    for (const r of [0, 0.1, 0.5, 0.999]) {
      const picked = pickNextWallpaper(items, current, 'random', () => r)
      expect(picked?.id).not.toBe('b')
      expect(items.map((value) => value.id)).toContain(picked?.id)
    }
    expect(pickNextWallpaper([item('a')], current, 'sequential')?.id).toBe('a')
    expect(pickNextWallpaper([item('a')], { source: 'bundled', id: 'a' }, 'sequential')).toBeNull()
    expect(pickNextWallpaper([], current, 'sequential')).toBeNull()
  })

  it('损坏或未知版本的计划状态被丢弃', () => {
    expect(parseRotationState(null)).toBeNull()
    expect(parseRotationState({ version: 2 })).toBeNull()
    expect(
      parseRotationState({ version: 1, configKey: 'x', observedSelection: 'a', nextChangeAt: 'not-a-date' })
    ).toBeNull()
    expect(
      parseRotationState({ version: 1, configKey: 'x', observedSelection: 'a', nextChangeAt: null })
    ).toMatchObject({ observedSelection: 'a', nextChangeAt: null })
  })

  it('到点切换一次并保存下一时间；手动选择会重排计划；关闭时不设定时器', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flowtask-rotation-'))
    dirs.push(dir)
    const statePath = path.join(dir, 'rotation.json')
    const items = [item('a'), item('b')]
    let now = new Date(2026, 0, 1, 10, 0, 0)
    let prefs: AppPreferences = {
      ...DEFAULT_PREFERENCES,
      wallpaper: { source: 'bundled', id: 'a' },
      wallpaperRotation: { ...DEFAULT_WALLPAPER_ROTATION, mode: 'interval', intervalMinutes: 30 }
    }
    const applied: string[] = []
    let timerCallback: (() => void) | null = null
    let timerDelay = -1
    const catalog = {
      items,
      effective: { requested: prefs.wallpaper, kind: 'available', wallpaper: items[0], fallbackReason: null },
      defaultId: 'a'
    } as AppearanceCatalog
    const scheduler = new WallpaperRotationScheduler({
      statePath,
      getPreferences: () => prefs,
      getCatalog: async () => catalog,
      applySelection: async (selection) => {
        applied.push(selection.source === 'none' ? 'none' : (selection.id ?? ''))
        prefs = { ...prefs, wallpaper: selection }
      },
      now: () => now,
      setTimer: ((callback: () => void, delay: number) => {
        timerCallback = callback
        timerDelay = delay
        return 1 as unknown as NodeJS.Timeout
      }) as unknown as WallpaperRotationSchedulerOptions['setTimer'],
      clearTimer: (() => undefined) as unknown as WallpaperRotationSchedulerOptions['clearTimer']
    })
    await scheduler.refresh()
    expect(timerDelay).toBe(MAX_CLOCK_RECHECK_MS)
    expect(scheduler.status(2).nextChangeAt).toBe(new Date(2026, 0, 1, 10, 30, 0).toISOString())

    // Fire the scheduled callback: the next item is applied and a new boundary saved.
    now = new Date(2026, 0, 1, 10, 30, 0)
    const cb = timerCallback as (() => void) | null
    cb?.()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(applied).toEqual(['b'])
    expect(prefs.wallpaper).toEqual({ source: 'bundled', id: 'b' })
    expect(scheduler.status(2).nextChangeAt).toBe(new Date(2026, 0, 1, 11, 0, 0).toISOString())
    const saved = JSON.parse(await fs.readFile(statePath, 'utf8')) as { nextChangeAt: string }
    expect(saved.nextChangeAt).toBe(new Date(2026, 0, 1, 11, 0, 0).toISOString())

    // A manual selection in between reschedules from that selection.
    prefs = { ...prefs, wallpaper: { source: 'bundled', id: 'a' } }
    await scheduler.refresh()
    expect(scheduler.status(2).nextChangeAt).toBe(new Date(2026, 0, 1, 11, 0, 0).toISOString())

    prefs = { ...prefs, wallpaperRotation: { ...prefs.wallpaperRotation, mode: 'off' } }
    timerCallback = null
    await scheduler.refresh()
    expect(scheduler.status(2).nextChangeAt).toBeNull()
    expect(timerCallback).toBeNull()
    scheduler.stop()
  })

  it('时钟回拨导致提前触发时只重设同一计划，不切换且不丢计划', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flowtask-rotation-'))
    dirs.push(dir)
    const statePath = path.join(dir, 'rotation.json')
    const items = [item('a'), item('b')]
    let now = new Date(2026, 0, 1, 10, 0, 0)
    let prefs: AppPreferences = {
      ...DEFAULT_PREFERENCES,
      wallpaper: { source: 'bundled', id: 'a' },
      wallpaperRotation: { ...DEFAULT_WALLPAPER_ROTATION, mode: 'interval', intervalMinutes: 30 }
    }
    const applied: string[] = []
    let timerCallback: (() => void) | null = null
    const catalog = {
      items,
      effective: { requested: prefs.wallpaper, kind: 'available', wallpaper: items[0], fallbackReason: null },
      defaultId: 'a'
    } as AppearanceCatalog
    const scheduler = new WallpaperRotationScheduler({
      statePath,
      getPreferences: () => prefs,
      getCatalog: async () => catalog,
      applySelection: async (selection) => {
        applied.push(selection.source === 'none' ? 'none' : (selection.id ?? ''))
        prefs = { ...prefs, wallpaper: selection }
      },
      now: () => now,
      setTimer: ((callback: () => void) => {
        timerCallback = callback
        return 1 as unknown as NodeJS.Timeout
      }) as unknown as WallpaperRotationSchedulerOptions['setTimer'],
      clearTimer: (() => undefined) as unknown as WallpaperRotationSchedulerOptions['clearTimer']
    })
    await scheduler.refresh()
    expect(scheduler.status(2).nextChangeAt).toBe(new Date(2026, 0, 1, 10, 30, 0).toISOString())

    // System clock moved backwards: the timer fires early (well before the
    // persisted boundary). It must re-arm the same boundary, not apply or drop.
    now = new Date(2026, 0, 1, 9, 50, 0)
    const early = timerCallback as (() => void) | null
    early?.()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(applied).toEqual([])
    expect(scheduler.status(2).nextChangeAt).toBe(new Date(2026, 0, 1, 10, 30, 0).toISOString())
    expect(timerCallback).not.toBeNull()

    now = new Date(2026, 0, 1, 10, 30, 0)
    ;(timerCallback as (() => void) | null)?.()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(applied).toEqual(['b'])
    scheduler.stop()
  })

  it('目录读取期间发生手动选择时按修订号 CAS 放弃定时写入并从新选择重排', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flowtask-rotation-'))
    dirs.push(dir)
    const statePath = path.join(dir, 'rotation.json')
    const items = [item('a'), item('b'), item('c')]
    let now = new Date(2026, 0, 1, 10, 0, 0)
    let revision = 0
    let injectManual = false
    let prefs: AppPreferences = {
      ...DEFAULT_PREFERENCES,
      wallpaper: { source: 'bundled', id: 'a' },
      wallpaperRotation: { ...DEFAULT_WALLPAPER_ROTATION, mode: 'interval', intervalMinutes: 30 }
    }
    const applied: string[] = []
    let timerCallback: (() => void) | null = null
    const catalog = {
      items,
      effective: { requested: prefs.wallpaper, kind: 'available', wallpaper: items[0], fallbackReason: null },
      defaultId: 'a'
    } as AppearanceCatalog
    const scheduler = new WallpaperRotationScheduler({
      statePath,
      getPreferences: () => prefs,
      getRevision: () => revision,
      getCatalog: async () => {
        if (injectManual) {
          injectManual = false
          prefs = { ...prefs, wallpaper: { source: 'bundled', id: 'c' } }
          revision += 1
        }
        return catalog
      },
      applySelection: async (selection, expectedRevision) => {
        if (expectedRevision !== revision) return null
        applied.push(selection.source === 'none' ? 'none' : (selection.id ?? ''))
        prefs = { ...prefs, wallpaper: selection }
        revision += 1
        return prefs
      },
      now: () => now,
      setTimer: ((callback: () => void) => {
        timerCallback = callback
        return 1 as unknown as NodeJS.Timeout
      }) as unknown as WallpaperRotationSchedulerOptions['setTimer'],
      clearTimer: (() => undefined) as unknown as WallpaperRotationSchedulerOptions['clearTimer']
    })
    await scheduler.refresh()
    now = new Date(2026, 0, 1, 10, 30, 0)
    injectManual = true
    ;(timerCallback as (() => void) | null)?.()
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(applied).toEqual([])
    expect(prefs.wallpaper).toEqual({ source: 'bundled', id: 'c' })
    expect(scheduler.status(3).nextChangeAt).toBe(new Date(2026, 0, 1, 11, 0, 0).toISOString())
    scheduler.stop()
  })
})
