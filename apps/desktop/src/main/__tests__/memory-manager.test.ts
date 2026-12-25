import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  LOW_MEMORY_THRESHOLD_BYTES,
  LOW_MEMORY_TIER_BYTES,
  MemoryManager,
  STANDARD_THRESHOLD_BYTES,
  type MemorySample
} from '../memory-manager'

vi.mock('electron', () => ({
  app: { getAppMetrics: () => [] }
}))

const MB = 1024 * 1024
const BASE_TIME = Date.parse('2026-01-01T00:00:00.000Z')

interface Harness {
  manager: MemoryManager
  state: {
    sample: MemorySample
    auto: boolean
    cleared: number
    now: number
    events: Array<{ phase: string; reason: string; beforeBytes: number; afterBytes: number }>
  }
}

function createHarness(
  overrides: Partial<{
    intervalMs: number
    cooldownMs: number
    afterDropBytes: number
    getVisible: () => boolean
    getBusy: () => boolean
    getBackgroundPressure: () => number
  }> = {}
): Harness {
  const state: Harness['state'] = {
    sample: { privateBytes: 0, workingSetBytes: 0 },
    auto: true,
    cleared: 0,
    now: BASE_TIME,
    events: []
  }
  const fakeWindow = {
    webContents: {
      send: (_channel: string, payload: Harness['state']['events'][number]) => {
        state.events.push(payload)
      }
    }
  }
  const manager = new MemoryManager({
    getAutoEnabled: () => state.auto,
    getWindow: () => fakeWindow as never,
    now: () => new Date(state.now),
    intervalMs: overrides.intervalMs ?? 30_000,
    cooldownMs: overrides.cooldownMs ?? 60_000,
    sample: () => ({ ...state.sample }),
    ...(overrides.getVisible ? { getVisible: overrides.getVisible } : {}),
    ...(overrides.getBusy ? { getBusy: overrides.getBusy } : {}),
    ...(overrides.getBackgroundPressure
      ? { getBackgroundPressure: overrides.getBackgroundPressure }
      : {}),
    clearCaches: async () => {
      state.cleared += 1
      const drop = overrides.afterDropBytes ?? 0
      state.sample = {
        ...state.sample,
        privateBytes: Math.max(0, state.sample.privateBytes - drop)
      }
    }
  })
  return { manager, state }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('MemoryManager 阈值、冷却与关闭策略', () => {
  it('默认标准阈值 1200MB，低于阈值不触发；达到阈值才清理一次，冷却期阻止重复抖动', async () => {
    vi.useFakeTimers()
    const { manager, state } = createHarness({ afterDropBytes: 600 * MB })
    expect(manager.thresholdBytes).toBe(STANDARD_THRESHOLD_BYTES)
    expect(manager.lowMemoryTier).toBe(false)

    state.sample = { privateBytes: 1199 * MB, workingSetBytes: 1300 * MB }
    const p0 = manager.evaluate()
    await vi.advanceTimersByTimeAsync(300)
    await p0
    expect(state.cleared).toBe(0)

    state.sample = { privateBytes: 1201 * MB, workingSetBytes: 1300 * MB }
    const p1 = manager.evaluate()
    await vi.advanceTimersByTimeAsync(300)
    await p1
    expect(state.cleared).toBe(1)
    expect(manager.status().optimizationCount).toBe(1)
    expect(manager.status().lastReason).toBe('auto:memory-threshold')
    expect(manager.status().lastOptimizationAt).toBe(new Date(BASE_TIME).toISOString())

    // 清理后仍高于阈值，但 60s 冷却未过，不得再次优化。
    state.sample = { privateBytes: 1201 * MB, workingSetBytes: 1300 * MB }
    state.now = BASE_TIME + 59_999
    const p2 = manager.evaluate()
    await vi.advanceTimersByTimeAsync(300)
    await p2
    expect(state.cleared).toBe(1)

    // 冷却结束后仍高于阈值才可再次优化。
    state.now = BASE_TIME + 60_000
    const p3 = manager.evaluate()
    await vi.advanceTimersByTimeAsync(300)
    await p3
    expect(state.cleared).toBe(2)
    expect(manager.status().optimizationCount).toBe(2)
  })

  it('迟滞：优化后未回落到低水位，即使冷却结束也不再自动触发；回落后重新布防', async () => {
    vi.useFakeTimers()
    const { manager, state } = createHarness({ afterDropBytes: 100 * MB })
    state.sample = { privateBytes: 1201 * MB, workingSetBytes: 1300 * MB }
    const first = manager.evaluate()
    await vi.advanceTimersByTimeAsync(300)
    await first
    expect(state.cleared).toBe(1)
    expect(manager.status().hysteresisArmed).toBe(false)
    expect(manager.status().lowThresholdBytes).toBe(Math.floor(1200 * 0.85 * MB))

    state.now = BASE_TIME + 120_000
    const stillHigh = manager.evaluate()
    await vi.advanceTimersByTimeAsync(300)
    await stillHigh
    expect(state.cleared).toBe(1)

    state.sample = { privateBytes: 1000 * MB, workingSetBytes: 1300 * MB }
    const rearm = manager.evaluate()
    await vi.advanceTimersByTimeAsync(300)
    await rearm
    expect(manager.status().hysteresisArmed).toBe(true)
    expect(state.cleared).toBe(1)

    state.sample = { privateBytes: 1201 * MB, workingSetBytes: 1300 * MB }
    const second = manager.evaluate()
    await vi.advanceTimersByTimeAsync(300)
    await second
    expect(state.cleared).toBe(2)
  })

  it('窗口隐藏时在低水位以上提前回收；正在忙时暂缓自动优化', async () => {
    vi.useFakeTimers()
    let visible = true
    let busy = true
    const { manager, state } = createHarness({
      getVisible: () => visible,
      getBusy: () => busy,
      getBackgroundPressure: () => 0
    })
    state.sample = { privateBytes: 1050 * MB, workingSetBytes: 1100 * MB }
    const visibleAndBusy = manager.evaluate()
    await vi.advanceTimersByTimeAsync(300)
    await visibleAndBusy
    expect(state.cleared).toBe(0)

    busy = false
    const visibleOnly = manager.evaluate()
    await vi.advanceTimersByTimeAsync(300)
    await visibleOnly
    expect(state.cleared).toBe(0)

    visible = false
    const hidden = manager.evaluate()
    await vi.advanceTimersByTimeAsync(300)
    await hidden
    expect(state.cleared).toBe(1)
    expect(manager.status().lastReason).toBe('auto:hidden-window')
  })

  it('后台压力升高时在低水位以上触发，原因可追溯', async () => {
    vi.useFakeTimers()
    let pressure = 0
    const { manager, state } = createHarness({
      getVisible: () => true,
      getBusy: () => false,
      getBackgroundPressure: () => pressure
    })
    state.sample = { privateBytes: 1050 * MB, workingSetBytes: 1100 * MB }
    const idle = manager.evaluate()
    await vi.advanceTimersByTimeAsync(300)
    await idle
    expect(state.cleared).toBe(0)
    pressure = 1
    const stressed = manager.evaluate()
    await vi.advanceTimersByTimeAsync(300)
    await stressed
    expect(state.cleared).toBe(1)
    expect(manager.status().lastReason).toBe('auto:background-pressure')
  })

  it('自动优化关闭时 evaluate 不清理；手动 optimize 仍可执行', async () => {
    vi.useFakeTimers()
    const { manager, state } = createHarness()
    state.auto = false
    state.sample = { privateBytes: 2000 * MB, workingSetBytes: 2100 * MB }
    const p1 = manager.evaluate()
    await vi.advanceTimersByTimeAsync(300)
    await p1
    expect(state.cleared).toBe(0)
    expect(manager.status().autoOptimize).toBe(false)

    const p2 = manager.optimize('manual')
    await vi.advanceTimersByTimeAsync(300)
    const status = await p2
    expect(state.cleared).toBe(1)
    expect(status.lastReason).toBe('manual')
    expect(status.optimizationCount).toBe(1)
  })

  it('FLOWTASK_LOW_MEMORY_TIER=1 进入低内存档位，阈值为 550MB 并覆盖标准阈值', async () => {
    vi.stubEnv('FLOWTASK_LOW_MEMORY_TIER', '1')
    const { manager } = createHarness()
    expect(manager.lowMemoryTier).toBe(true)
    expect(manager.thresholdBytes).toBe(LOW_MEMORY_THRESHOLD_BYTES)
    expect(LOW_MEMORY_TIER_BYTES).toBe(2.5 * 1024 * MB)
    expect(LOW_MEMORY_THRESHOLD_BYTES).toBe(550 * MB)
  })

  it('优化期间 busy 锁避免并发重入，完成后释放可再次优化', async () => {
    vi.useFakeTimers()
    const { manager, state } = createHarness()
    state.sample = { privateBytes: 1000 * MB, workingSetBytes: 1000 * MB }
    const first = manager.optimize('manual')
    const second = manager.optimize('manual')
    await vi.advanceTimersByTimeAsync(300)
    await Promise.all([first, second])
    expect(state.cleared).toBe(1)
    expect(manager.status().optimizationCount).toBe(1)

    const third = manager.optimize('manual')
    await vi.advanceTimersByTimeAsync(300)
    await third
    expect(state.cleared).toBe(2)
  })

  it('start 按 interval 调用 evaluate，stop 后不再自动优化', async () => {
    vi.useFakeTimers()
    const { manager, state } = createHarness({ intervalMs: 1_000, cooldownMs: 0, afterDropBytes: 2000 * MB })
    state.sample = { privateBytes: 1300 * MB, workingSetBytes: 1300 * MB }
    manager.start()
    await vi.advanceTimersByTimeAsync(1_000 + 300)
    expect(state.cleared).toBe(1)

    manager.stop()
    state.sample = { privateBytes: 1300 * MB, workingSetBytes: 1300 * MB }
    await vi.advanceTimersByTimeAsync(5_000)
    expect(state.cleared).toBe(1)
  })

  it('status 返回真实采样值、阈值、上次优化时间与原因；事件记录 before/after', async () => {
    vi.useFakeTimers()
    const { manager, state } = createHarness({ afterDropBytes: 300 * MB })
    state.sample = { privateBytes: 800 * MB, workingSetBytes: 900 * MB }
    const before = manager.status()
    expect(before).toMatchObject({
      autoOptimize: true,
      lowMemoryTier: false,
      totalSystemBytes: expect.any(Number),
      privateBytes: 800 * MB,
      workingSetBytes: 900 * MB,
      thresholdBytes: STANDARD_THRESHOLD_BYTES,
      lastOptimizationAt: null,
      optimizationCount: 0,
      lastReason: null
    })

    const p = manager.optimize('manual')
    await vi.advanceTimersByTimeAsync(300)
    const after = await p
    expect(after.privateBytes).toBe(500 * MB)
    expect(after.workingSetBytes).toBe(900 * MB)
    expect(after.lastOptimizationAt).toBe(new Date(BASE_TIME).toISOString())
    expect(after.lastReason).toBe('manual')
    expect(state.events.map((e) => e.phase)).toEqual(['requested', 'completed'])
    expect(state.events[0]).toMatchObject({ reason: 'manual', beforeBytes: 800 * MB, afterBytes: 800 * MB })
    expect(state.events[1]).toMatchObject({ reason: 'manual', beforeBytes: 800 * MB, afterBytes: 500 * MB })
  })
})
