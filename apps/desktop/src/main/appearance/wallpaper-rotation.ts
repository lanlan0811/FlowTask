import fs from 'node:fs'
import path from 'node:path'
import type {
  AppPreferences,
  AppearanceCatalog,
  WallpaperItem,
  WallpaperRotationPreferences,
  WallpaperRotationStatus,
  WallpaperSelection
} from '@flowtask/contracts'

export interface WallpaperRotationState {
  version: 1
  configKey: string
  observedSelection: string
  nextChangeAt: string | null
}

export interface WallpaperRotationSchedulerOptions {
  statePath: string
  getPreferences: () => AppPreferences
  /** Revision used for compare-and-swap when applying a scheduled switch. */
  getRevision?: () => number
  getCatalog: () => Promise<AppearanceCatalog>
  applySelection: (selection: WallpaperSelection, expectedRevision: number) => Promise<unknown>
  now?: () => Date
  random?: () => number
  onChange?: (preferences: AppPreferences) => void
  onError?: (error: unknown) => void
  setTimer?: (callback: () => void, delayMs: number) => NodeJS.Timeout
  clearTimer?: (timer: NodeJS.Timeout) => void
}

/** Re-read the wall clock at least once a minute for suspend/time changes. */
export const MAX_CLOCK_RECHECK_MS = 60_000

export function wallpaperSelectionKey(selection: WallpaperSelection): string {
  if (selection.source === 'none') return 'none'
  return `${selection.source}:${selection.id ?? 'default'}`
}

export function rotationConfigKey(rotation: WallpaperRotationPreferences): string {
  return JSON.stringify([
    rotation.mode,
    rotation.order,
    rotation.intervalMinutes,
    [...rotation.dailyTimes].sort()
  ])
}

/**
 * Computes the next wall-clock change in the local timezone. Invalid/off
 * schedules return null; an interval is always measured from `now`.
 */
export function computeNextChangeAt(
  rotation: WallpaperRotationPreferences,
  now: Date
): Date | null {
  if (rotation.mode === 'off') return null
  if (rotation.mode === 'interval') {
    return new Date(now.getTime() + rotation.intervalMinutes * 60_000)
  }
  let best: Date | null = null
  for (const value of rotation.dailyTimes) {
    const match = /^(\d{2}):(\d{2})$/.exec(value)
    if (!match) continue
    const hours = Number(match[1])
    const minutes = Number(match[2])
    const candidate = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      hours,
      minutes,
      0,
      0
    )
    if (candidate.getTime() <= now.getTime()) {
      candidate.setDate(candidate.getDate() + 1)
    }
    if (!best || candidate.getTime() < best.getTime()) best = candidate
  }
  return best
}

/**
 * Picks from the usable wallpapers only. With two or more items it never
 * repeats the current item; sequential order follows the stable catalog order.
 */
export function pickNextWallpaper(
  items: WallpaperItem[],
  current: WallpaperSelection,
  order: WallpaperRotationPreferences['order'],
  random: () => number = Math.random
): WallpaperItem | null {
  if (items.length === 0) return null
  if (items.length === 1) {
    const only = items[0]!
    return wallpaperSelectionKey(current) === wallpaperSelectionKey({ source: only.source, id: only.id })
      ? null
      : only
  }
  const currentIndex = items.findIndex(
    (item) => wallpaperSelectionKey({ source: item.source, id: item.id }) === wallpaperSelectionKey(current)
  )
  if (order === 'random') {
    const candidates = items.filter((_, index) => index !== currentIndex)
    const raw = random()
    const index = Number.isFinite(raw) ? Math.min(candidates.length - 1, Math.max(0, Math.floor(raw * candidates.length))) : 0
    return candidates[index] ?? null
  }
  if (currentIndex < 0) return items[0] ?? null
  return items[(currentIndex + 1) % items.length] ?? null
}

export function parseRotationState(raw: unknown): WallpaperRotationState | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  if (value.version !== 1) return null
  if (typeof value.configKey !== 'string' || typeof value.observedSelection !== 'string') return null
  if (value.nextChangeAt !== null && typeof value.nextChangeAt !== 'string') return null
  const next = value.nextChangeAt as string | null
  if (next !== null && Number.isNaN(Date.parse(next))) return null
  return {
    version: 1,
    configKey: value.configKey,
    observedSelection: value.observedSelection,
    nextChangeAt: next
  }
}

export class WallpaperRotationScheduler {
  private state: WallpaperRotationState | null = null
  private timer: NodeJS.Timeout | null = null
  private applying = false
  private stopped = false
  private operation: Promise<void> = Promise.resolve()
  private readonly statePath: string
  private readonly now: () => Date
  private readonly random: () => number
  private readonly setTimer: (callback: () => void, delayMs: number) => NodeJS.Timeout
  private readonly clearTimer: (timer: NodeJS.Timeout) => void

  constructor(private readonly options: WallpaperRotationSchedulerOptions) {
    this.statePath = options.statePath
    this.now = options.now ?? (() => new Date())
    this.random = options.random ?? Math.random
    this.setTimer = options.setTimer ?? ((callback, delay) => setTimeout(callback, delay))
    this.clearTimer = options.clearTimer ?? ((timer) => clearTimeout(timer))
  }

  start(): void {
    this.stopped = false
    this.loadState()
    void this.refresh()
  }

  stop(): void {
    this.stopped = true
    if (this.timer) {
      this.clearTimer(this.timer)
      this.timer = null
    }
  }

  status(eligibleCount: number): WallpaperRotationStatus {
    return {
      nextChangeAt: this.state?.nextChangeAt ?? null,
      eligibleCount
    }
  }

  refresh(): Promise<void> {
    this.operation = this.operation
      .then(() => this.reconcile())
      .catch((error) => {
        this.options.onError?.(error)
      })
    return this.operation
  }

  private loadState(): void {
    try {
      if (!fs.existsSync(this.statePath)) {
        this.state = null
        return
      }
      this.state = parseRotationState(JSON.parse(fs.readFileSync(this.statePath, 'utf8')))
    } catch {
      this.state = null
    }
  }

  private saveState(): void {
    if (!this.state) return
    try {
      fs.mkdirSync(path.dirname(this.statePath), { recursive: true })
      const temp = `${this.statePath}.${process.pid}.tmp`
      fs.writeFileSync(temp, `${JSON.stringify(this.state, null, 2)}\n`, 'utf8')
      fs.renameSync(temp, this.statePath)
    } catch (error) {
      this.options.onError?.(error)
    }
  }

  private arm(nextChangeAt: string | null): void {
    if (this.timer) {
      this.clearTimer(this.timer)
      this.timer = null
    }
    if (this.stopped || this.applying || !nextChangeAt) return
    const delay = Math.max(
      0,
      Math.min(
        2_147_483_647,
        MAX_CLOCK_RECHECK_MS,
        Date.parse(nextChangeAt) - this.now().getTime()
      )
    )
    this.timer = this.setTimer(() => {
      this.timer = null
      void this.tick()
    }, delay)
  }

  private async reconcile(): Promise<void> {
    if (this.stopped || this.applying) return
    const preferences = this.options.getPreferences()
    const rotation = preferences.wallpaperRotation
    const catalog = await this.options.getCatalog()
    const eligible = catalog.items
    if (rotation.mode === 'off' || eligible.length < 2) {
      this.state = {
        version: 1,
        configKey: rotationConfigKey(rotation),
        observedSelection: wallpaperSelectionKey(preferences.wallpaper),
        nextChangeAt: null
      }
      this.saveState()
      if (this.timer) {
        this.clearTimer(this.timer)
        this.timer = null
      }
      return
    }
    const configKey = rotationConfigKey(rotation)
    const observedSelection = wallpaperSelectionKey(preferences.wallpaper)
    let next: Date | null
    if (
      this.state &&
      this.state.configKey === configKey &&
      this.state.observedSelection === observedSelection &&
      this.state.nextChangeAt !== null
    ) {
      // Preserve a future boundary, and also an overdue one so that a missed
      // change while the app was closed is applied exactly once.
      next = new Date(this.state.nextChangeAt)
    } else {
      next = computeNextChangeAt(rotation, this.now())
    }
    this.state = {
      version: 1,
      configKey,
      observedSelection,
      nextChangeAt: next?.toISOString() ?? null
    }
    this.saveState()
    this.arm(this.state.nextChangeAt)
  }

  private async tick(): Promise<void> {
    if (this.stopped || this.applying) return
    const now = this.now()
    const state = this.state
    if (!state?.nextChangeAt) return
    if (Date.parse(state.nextChangeAt) > now.getTime()) {
      // The timer may have been capped (clock changed forward/suspend); keep
      // re-arming the same persisted boundary instead of losing the plan.
      this.arm(state.nextChangeAt)
      return
    }
    const preferences = this.options.getPreferences()
    const expectedRevision = this.options.getRevision?.() ?? 0
    const rotation = preferences.wallpaperRotation
    if (rotation.mode === 'off') return
    const catalog = await this.options.getCatalog()
    if (catalog.items.length < 2) {
      await this.reconcile()
      return
    }
    const nextItem = pickNextWallpaper(catalog.items, preferences.wallpaper, rotation.order, this.random)
    if (!nextItem) {
      await this.reconcile()
      return
    }
    const selection: WallpaperSelection = { source: nextItem.source, id: nextItem.id }
    this.applying = true
    try {
      const applied = await this.options.applySelection(selection, expectedRevision)
      if (applied === null) {
        // A manual selection (or any other config write) won the race. Leave it
        // untouched and rebuild the next boundary from the new current state.
        this.applying = false
        await this.reconcile()
        return
      }
      const updated = this.options.getPreferences()
      this.state = {
        version: 1,
        configKey: rotationConfigKey(updated.wallpaperRotation),
        observedSelection: wallpaperSelectionKey(updated.wallpaper),
        nextChangeAt: null
      }
      this.applying = false
      await this.reconcile()
      this.options.onChange?.(updated)
    } catch (error) {
      this.applying = false
      this.options.onError?.(error)
      // Retry with backoff, keeping the configured schedule intact.
      const retryAt = new Date(now.getTime() + 30_000)
      if (this.state) {
        this.state = { ...this.state, nextChangeAt: retryAt.toISOString() }
        this.saveState()
        this.arm(this.state.nextChangeAt)
      }
    }
  }
}
