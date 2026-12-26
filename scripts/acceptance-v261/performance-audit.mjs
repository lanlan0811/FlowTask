/* global window, document */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from '@playwright/test'

const root = process.cwd()
const out = path.resolve('.dsh/evidence/v2.6.1/performance')
fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(out, { recursive: true })
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v261-perf-data-'))
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v261-perf-userdata-'))
const sampleMs = 20_000
const intervalMs = 500
const thresholds = {
  maxMainThreadBusyRatio: 0.05,
  maxScriptBusyRatio: 0.03,
  maxHeapGrowthBytes: 8 * 1024 * 1024,
  maxHeapSlopeBytesPerMinute: 2 * 1024 * 1024,
  maxMonotonicHeapSteps: 8
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForFile(filePath, timeoutMs = 60_000) {
  const started = Date.now()
  while (!fs.existsSync(filePath)) {
    if (Date.now() - started > timeoutMs) throw new Error(`等待文件超时：${filePath}`)
    await sleep(100)
  }
}

function metricMap(metrics) {
  return Object.fromEntries(metrics.metrics.map((metric) => [metric.name, metric.value]))
}

function slopePerMinute(values, intervalMsValue) {
  const n = values.length
  const meanX = (n - 1) / 2
  const meanY = values.reduce((sum, value) => sum + value, 0) / n
  let numerator = 0
  let denominator = 0
  for (let i = 0; i < n; i += 1) {
    numerator += (i - meanX) * (values[i] - meanY)
    denominator += (i - meanX) ** 2
  }
  const perSample = denominator === 0 ? 0 : numerator / denominator
  return (perSample * 60_000) / intervalMsValue
}

const app = await electron.launch({
  args: [`--user-data-dir=${userDataDir}`, path.join(root, 'apps', 'desktop')],
  cwd: root,
  env: {
    ...process.env,
    FLOWTASK_DATA_DIR: dataDir,
    ELECTRON_DISABLE_SECURITY_WARNINGS: 'true'
  }
})

try {
  const page = await app.firstWindow({ timeout: 60_000 })
  await waitForFile(path.join(dataDir, 'server.json'))
  await page.getByRole('heading', { name: '任务' }).waitFor({ timeout: 60_000 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 920))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.evaluate(async () => {
    await window.flowtask.settings.updatePreferences({
      theme: 'light',
      colorPalette: 'ocean',
      glassEnabled: true,
      glassBlurPx: 16
    })
    const rootTask = await window.flowtask.tasks.create({
      title: '性能审计根任务',
      description: '等待稳定后采样主线程与 JS heap。'
    })
    for (let index = 0; index < 8; index += 1) {
      await window.flowtask.tasks.create({ parentId: rootTask.id, title: `性能子任务 ${index}` })
    }
  })
  await page.waitForTimeout(1_500)

  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const samples = []
  const started = Date.now()
  for (let i = 0; i * intervalMs <= sampleMs; i += 1) {
    const metrics = metricMap(await cdp.send('Performance.getMetrics'))
    samples.push({
      atMs: Date.now() - started,
      TaskDuration: metrics.TaskDuration,
      ScriptDuration: metrics.ScriptDuration,
      JsheapUsedSize: metrics.JSHeapUsedSize,
      Nodes: metrics.Nodes,
      LayoutCount: metrics.LayoutCount,
      RecalcStyleCount: metrics.RecalcStyleCount
    })
    await sleep(intervalMs)
  }

  const first = samples[0]
  const last = samples[samples.length - 1]
  const elapsedSeconds = (last.atMs - first.atMs) / 1000
  const taskDelta = last.TaskDuration - first.TaskDuration
  const scriptDelta = last.ScriptDuration - first.ScriptDuration
  const heapValues = samples.map((sample) => sample.JsheapUsedSize)
  const heapStepsUp = heapValues.slice(1).filter((value, index) => value > heapValues[index]).length
  const heapGrowthBytes = last.JsheapUsedSize - first.JsheapUsedSize
  const heapPeakGrowthBytes = Math.max(...heapValues) - first.JsheapUsedSize
  const animations = await page.evaluate(() =>
    document.getAnimations().map((animation) => ({
      name: animation.animationName,
      playState: animation.playState,
      properties: animation.effect && 'getKeyframes' in animation.effect
        ? [...new Set(animation.effect.getKeyframes().flatMap((frame) => Object.keys(frame)))].filter(
            (key) => !['offset', 'easing', 'computedOffset', 'composite'].includes(key)
          )
        : []
    }))
  )
  const idleAnimations = animations.filter((animation) => animation.playState === 'running')
  const useCompositorFriendlyProperties =
    idleAnimations.length >= 4 &&
    idleAnimations.every((animation) => animation.properties.every((key) => key === 'transform' || key === 'opacity'))
  const busyRatio = taskDelta / elapsedSeconds
  const scriptRatio = scriptDelta / elapsedSeconds
  const heapSlopeBytesPerMinute = slopePerMinute(heapValues, intervalMs)

  const violations = []
  if (busyRatio > thresholds.maxMainThreadBusyRatio) violations.push(`main-thread-busy-ratio ${busyRatio}`)
  if (scriptRatio > thresholds.maxScriptBusyRatio) violations.push(`script-busy-ratio ${scriptRatio}`)
  if (heapGrowthBytes > thresholds.maxHeapGrowthBytes) violations.push(`heap-growth ${heapGrowthBytes}`)
  if (heapSlopeBytesPerMinute > thresholds.maxHeapSlopeBytesPerMinute) violations.push(`heap-slope ${heapSlopeBytesPerMinute}`)
  if (heapStepsUp > thresholds.maxMonotonicHeapSteps) violations.push(`monotonic-heap-steps ${heapStepsUp}`)
  if (!useCompositorFriendlyProperties) violations.push('liquid-animations-not-compositor-friendly')

  const report = {
    capturedAt: new Date().toISOString(),
    sampleMs,
    intervalMs,
    samples: samples.length,
    thresholds,
    elapsedSeconds,
    taskDelta,
    scriptDelta,
    mainThreadBusyRatio: busyRatio,
    scriptBusyRatio: scriptRatio,
    heapStart: first.JsheapUsedSize,
    heapEnd: last.JsheapUsedSize,
    heapGrowthBytes,
    heapPeakGrowthBytes,
    heapSlopeBytesPerMinute,
    heapStepsUp,
    nodesStart: first.Nodes,
    nodesEnd: last.Nodes,
    layoutCountDelta: last.LayoutCount - first.LayoutCount,
    recalcStyleCountDelta: last.RecalcStyleCount - first.RecalcStyleCount,
    idleAnimations,
    useCompositorFriendlyProperties,
    violations,
    series: samples
  }
  fs.writeFileSync(path.join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  if (violations.length > 0) process.exitCode = 1
} finally {
  await app.close().catch(() => undefined)
  for (const dir of [dataDir, userDataDir]) {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
}
