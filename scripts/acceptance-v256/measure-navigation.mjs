/* eslint-disable no-undef -- page.evaluate callbacks execute in the Electron renderer. */
/**
 * v2.5.6 T04 验收：100 次真实点击的页面内响应测量（设置 <-> 任务 50 个往返）。
 *
 * 运行：node scripts/acceptance-v256/measure-navigation.mjs
 * 结果：.dsh/evidence/v256-acceptance/navigation.json
 *
 * 指标均在渲染页面内用 performance.now() 采集：
 * - 点击反馈：pointerdown -> 当前导航项出现激活态后的下一帧绘制；
 * - 路由内容就绪：pointerdown -> 目标 h2 标题出现后的下一帧绘制。
 * Playwright 的 click() 调用耗时含协议往返与可操作性等待，不计入这里。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from '@playwright/test'

const root = process.cwd()
const outDir = path.join(root, '.dsh', 'evidence', 'v256-acceptance')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'navigation.json')

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v256-nav-data-'))
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v256-nav-user-'))
const app = await electron.launch({
  args: ['--disable-gpu', `--user-data-dir=${userDataDir}`, path.join(root, 'apps', 'desktop')],
  cwd: root,
  env: {
    ...process.env,
    FLOWTASK_DATA_DIR: dataDir,
    ELECTRON_DISABLE_SECURITY_WARNINGS: 'true'
  }
})

const page = await app.firstWindow({ timeout: 60_000 })
const consoleErrors = []
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text())
})
page.on('pageerror', (e) => consoleErrors.push(e.message))

try {
  await page.getByRole('heading', { name: '任务总览' }).waitFor({ timeout: 60_000 })
  await page.getByTestId('task-tree').getByText('还没有任务').waitFor({ timeout: 60_000 })

  await page.evaluate(() => {
    const w = window
    w.__v256 = { longTasks: [], eventTimings: [] }
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) w.__v256.longTasks.push({ duration: Math.round(e.duration), startTime: Math.round(e.startTime) })
      }).observe({ type: 'longtask', buffered: true })
    } catch {
      /* longtask 不支持时留空并如实记录 */
    }
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          w.__v256.eventTimings.push({
            name: e.name,
            duration: Math.round(e.duration),
            startTime: Math.round(e.startTime)
          })
        }
      }).observe({ type: 'event', buffered: true, durationThreshold: 16 })
    } catch {
      /* event timing 不支持时留空并如实记录 */
    }

    w.__beginNav = (target) => {
      const navEl = document.querySelector(`[data-testid="nav-${target}"]`)
      if (!navEl) throw new Error(`nav not found: ${target}`)
      const state = {
        target,
        downAt: null,
        activeAt: null,
        activePaintedAt: null,
        readyAt: null,
        readyPaintedAt: null
      }
      w.__nav = state
      if (w.__navObserver) w.__navObserver.disconnect()
      if (!w.__navDownInstalled) {
        w.__navDownInstalled = true
        w.addEventListener(
          'pointerdown',
          () => {
            if (w.__nav) w.__nav.downAt = performance.now()
          },
          true
        )
      }
      const ready = () =>
        target === 'settings'
          ? [...document.querySelectorAll('h2')].some((h) => h.textContent?.trim() === '设置')
          : [...document.querySelectorAll('h2')].some((h) => h.textContent?.trim() === '任务总览')
      const afterPaint = (fn) => requestAnimationFrame(() => requestAnimationFrame(fn))
      const check = () => {
        if (state.downAt == null) return
        if (state.activeAt == null && navEl.classList.contains('ft-navitem--active')) {
          state.activeAt = performance.now()
          afterPaint(() => {
            state.activePaintedAt = performance.now()
          })
        }
        if (state.readyAt == null && ready()) {
          state.readyAt = performance.now()
          afterPaint(() => {
            state.readyPaintedAt = performance.now()
          })
        }
      }
      const observer = new MutationObserver(check)
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true
      })
      w.__navObserver = observer
      check()
    }
  })

  async function navigate(target) {
    await page.evaluate((t) => window.__beginNav(t), target)
    await page.getByTestId(`nav-${target}`).click()
    await page.waitForFunction(
      () => window.__nav && window.__nav.readyPaintedAt != null && window.__nav.activePaintedAt != null,
      null,
      { timeout: 30_000, polling: 'raf' }
    )
    const sample = await page.evaluate(() => {
      const s = window.__nav
      window.__navObserver?.disconnect()
      return {
        target: s.target,
        clickFeedbackMs: +(s.activePaintedAt - s.downAt).toFixed(2),
        activeCommitMs: +(s.activeAt - s.downAt).toFixed(2),
        routeReadyMs: +(s.readyPaintedAt - s.downAt).toFixed(2),
        at: Math.round(performance.now())
      }
    })
    return sample
  }

  // 预热：加载两条懒路由的 chunk，不计入稳态统计。
  await navigate('settings')
  await navigate('tasks')
  await page.waitForTimeout(500)

  const qCounts = []
  async function queryCount(label) {
    const c = await page.evaluate(() => {
      const qc = window.__flowtaskQueryClient
      if (!qc) return null
      return {
        all: qc.getQueryCache().getAll().length,
        observed: qc.getQueryCache().getAll().filter((q) => q.getObserversCount() > 0).length
      }
    })
    qCounts.push({ label, ...(c ?? { all: null, observed: null }) })
    return c
  }

  await page.evaluate(() => {
    window.__v256.longTasks.length = 0
    window.__v256.eventTimings.length = 0
  })
  await queryCount('before')

  const samples = []
  const startedAt = Date.now()
  for (let round = 1; round <= 50; round += 1) {
    samples.push(await navigate('settings'))
    samples.push(await navigate('tasks'))
    if (round === 1 || round === 10 || round === 25 || round === 50) {
      await queryCount(`after-round-${round}`)
    }
    if (round % 10 === 0) console.log(`round ${round}/50`)
  }
  const durationMs = Date.now() - startedAt

  const tail = await page.evaluate(() => ({
    longTasks: window.__v256.longTasks,
    eventTimings: window.__v256.eventTimings,
    queryCacheKeys: window.__flowtaskQueryClient
      ? window.__flowtaskQueryClient.getQueryCache().getAll().map((q) => q.queryKey)
      : null
  }))
  await page.waitForTimeout(300)
  const finalLongTasks = await page.evaluate(() => window.__v256.longTasks)

  const nums = (key) => samples.map((s) => s[key]).sort((a, b) => a - b)
  const p = (arr, q) => arr[Math.min(arr.length - 1, Math.max(0, Math.ceil(q * arr.length) - 1))]
  const summary = (key) => {
    const a = nums(key)
    return {
      n: a.length,
      min: a[0],
      p50: p(a, 0.5),
      p95: p(a, 0.95),
      max: a[a.length - 1],
      mean: +(a.reduce((s, v) => s + v, 0) / a.length).toFixed(2)
    }
  }
  const evDurations = tail.eventTimings
    .filter((e) => e.name === 'click' || e.name === 'pointerdown' || e.name === 'pointerup')
    .map((e) => e.duration)
    .sort((a, b) => a - b)

  const result = {
    startedAt: new Date().toISOString(),
    host: {
      platform: process.platform,
      totalmemMB: Math.round(os.totalmem() / 1024 / 1024),
      cpus: os.cpus().length
    },
    rounds: 50,
    transitions: samples.length,
    durationMs,
    transitionsPerSecond: +(samples.length / (durationMs / 1000)).toFixed(2),
    summary: {
      clickFeedbackMs: summary('clickFeedbackMs'),
      activeCommitMs: summary('activeCommitMs'),
      routeReadyMs: summary('routeReadyMs')
    },
    eventTiming: {
      count: evDurations.length,
      p50: evDurations.length ? p(evDurations, 0.5) : null,
      p95: evDurations.length ? p(evDurations, 0.95) : null,
      max: evDurations.length ? evDurations[evDurations.length - 1] : null,
      note: 'Chromium Event Timing durationThreshold=16；只用于交叉验证。'
    },
    longTasks: {
      count: finalLongTasks.length,
      over200ms: finalLongTasks.filter((d) => d.duration > 200),
      over100ms: finalLongTasks.filter((d) => d.duration > 100),
      max: finalLongTasks.length ? Math.max(...finalLongTasks.map((d) => d.duration)) : 0
    },
    queryCounts: qCounts,
    finalQueryCacheKeys: tail.queryCacheKeys,
    consoleErrors,
    samples
  }
  fs.writeFileSync(outFile, JSON.stringify(result, null, 2))
  console.log('SUMMARY', JSON.stringify({ ...result.summary, ...result.eventTiming, longTasks: result.longTasks, queryCounts: qCounts, consoleErrors }, null, 2))
  console.log('WROTE', outFile)
} finally {
  await app.close().catch(() => undefined)
  try {
    fs.rmSync(dataDir, { recursive: true, force: true })
    fs.rmSync(userDataDir, { recursive: true, force: true })
  } catch {
    /* cleanup is best-effort */
  }
}
