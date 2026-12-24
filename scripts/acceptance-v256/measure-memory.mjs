/* eslint-disable no-undef -- page.evaluate callbacks execute in the Electron renderer. */
/**
 * v2.5.6 T05 验收：本机样本口径内存实测（不建虚拟机，明确记录本机总内存）。
 *
 * 运行：node scripts/acceptance-v256/measure-memory.mjs
 * 结果：.dsh/evidence/v256-acceptance/memory.json
 *
 * 流程：全新隔离数据目录启动 -> 空闲采样 -> 建立 30 个任务并完成浏览的典型使用
 * -> 采样峰值 -> manual optimize -> 50 轮 设置<->任务 往返，每轮取一次 status
 * -> 停止后趋势分析 -> 再次 optimize。另起一次设置 FLOWTASK_LOW_MEMORY_TIER=1
 * 的低内存档位会话，记录阈值/状态。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from '@playwright/test'

const root = process.cwd()
const outDir = path.join(root, '.dsh', 'evidence', 'v256-acceptance')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'memory.json')
const MB = 1024 * 1024
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function launch(env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v256-mem-data-'))
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v256-mem-user-'))
  const app = await electron.launch({
    args: ['--disable-gpu', `--user-data-dir=${userDataDir}`, path.join(root, 'apps', 'desktop')],
    cwd: root,
    env: {
      ...process.env,
      FLOWTASK_DATA_DIR: dataDir,
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
      ...env
    }
  })
  const page = await app.firstWindow({ timeout: 60000 })
  const consoleErrors = []
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text())
  })
  page.on('pageerror', (e) => consoleErrors.push(e.message))
  await page.getByRole('heading', { name: '任务总览' }).waitFor({ timeout: 60000 })
  await page.getByTestId('task-tree').getByText('还没有任务').waitFor({ timeout: 60000 })
  const close = async () => {
    await app.close().catch(() => undefined)
    await sleep(200)
    for (const dir of [dataDir, userDataDir]) {
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
      } catch {
        /* cleanup best effort */
      }
    }
  }
  return { app, page, dataDir, userDataDir, consoleErrors, close }
}

const read = (page) => page.evaluate(() => window.flowtask.memory.status({}))

async function gotoViaNav(page, target) {
  await page.getByTestId(`nav-${target}`).click()
  await page.waitForFunction(
    (t) => {
      const wanted = t === 'settings' ? '设置' : '任务总览'
      return [...document.querySelectorAll('h2')].some((h) => h.textContent?.trim() === wanted)
    },
    target,
    { timeout: 30000, polling: 'raf' }
  )
}

function summarize(values) {
  const a = [...values].sort((x, y) => x - y)
  const p = (q) => a[Math.min(a.length - 1, Math.max(0, Math.ceil(q * a.length) - 1))]
  return { n: a.length, min: a[0], p50: p(0.5), p95: p(0.95), max: a[a.length - 1], mean: Math.round(a.reduce((s, v) => s + v, 0) / a.length) }
}

function trend(values) {
  const n = values.length
  const xs = values.map((_, i) => i + 1)
  const mx = xs.reduce((s, x) => s + x, 0) / n
  const my = values.reduce((s, y) => s + y, 0) / n
  let num = 0
  let den = 0
  for (let i = 0; i < n; i += 1) {
    num += (xs[i] - mx) * (values[i] - my)
    den += (xs[i] - mx) ** 2
  }
  const slope = den === 0 ? 0 : num / den
  const intercept = my - slope * mx
  let ssTot = 0
  let ssRes = 0
  for (let i = 0; i < n; i += 1) {
    ssTot += (values[i] - my) ** 2
    ssRes += (values[i] - (intercept + slope * xs[i])) ** 2
  }
  return {
    first: values[0],
    last: values[n - 1],
    delta: values[n - 1] - values[0],
    min: Math.min(...values),
    max: Math.max(...values),
    linearSlopeBytesPerRound: Math.round(slope),
    rSquared: ssTot === 0 ? 0 : +(1 - ssRes / ssTot).toFixed(3),
    increasingSteps: values.slice(1).filter((v, i) => v > values[i]).length
  }
}

const result = {
  startedAt: new Date().toISOString(),
  host: {
    platform: process.platform,
    release: os.release(),
    totalmemMB: Math.round(os.totalmem() / MB),
    freememMB: Math.round(os.freemem() / MB),
    cpus: os.cpus().length
  },
  scopeNote:
    '本机样本口径：用户指示直接本机测试、不建虚拟机。本机总内存 %TOTAL%MB；低内存档位用 FLOWTASK_LOW_MEMORY_TIER=1 模拟 2GB 档位阈值（550MB），不冒称真实 2GB 虚拟机结果。'.replace(
      '%TOTAL%',
      String(Math.round(os.totalmem() / MB))
    )
}

// ---------- 标准档位：空闲 -> 典型使用 -> 优化 -> 50 轮 ----------
{
  const session = await launch()
  const { page, consoleErrors, close } = session
  try {
    await sleep(1000)
    const idle = await read(page)

    // 典型使用：新建 30 个任务（有验收标准），进入设置/内存分区再回任务页。
    await page.evaluate(async () => {
      for (let i = 0; i < 30; i += 1) {
        await window.flowtask.tasks.create({
          title: `内存验收任务 ${i + 1}`,
          description: '用于典型使用负载：任务列表、详情统计与查询缓存。',
          priority: i % 3 === 0 ? 'high' : 'medium',
          acceptanceCriteria: [{ content: '内存与响应验收通过' }]
        })
      }
    })
    await page.getByTestId('task-tree').getByText('任务树 · 按 position 排序').waitFor({ timeout: 30000 }).catch(() => undefined)
    await gotoViaNav(page, 'settings')
    await page.getByRole('tab', { name: '内存与性能' }).click()
    await page.getByTestId('memory-settings-section').waitFor()
    const duringSettings = await read(page)
    await gotoViaNav(page, 'tasks')
    // 打开第一个任务的详情
    await page.getByTestId('task-tree').getByText('内存验收任务 1', { exact: true }).first().click()
    await page.waitForTimeout(300)
    const duringDetail = await read(page)
    await gotoViaNav(page, 'settings')
    await gotoViaNav(page, 'tasks')
    await page.waitForTimeout(300)

    const samples = []
    const take = async (label) => {
      const s = await read(page)
      samples.push({ label, privateMB: +(s.privateBytes / MB).toFixed(1), workingSetMB: +(s.workingSetBytes / MB).toFixed(1), thresholdMB: +(s.thresholdBytes / MB).toFixed(1), lowMemoryTier: s.lowMemoryTier, optimizationCount: s.optimizationCount, lastReason: s.lastReason, lastOptimizationAt: s.lastOptimizationAt })
      return s
    }
    const peakWorkload = await take('after-typical-workload')
    const peak = Math.max(idle.privateBytes, duringSettings.privateBytes, duringDetail.privateBytes, peakWorkload.privateBytes)

    await page.evaluate(() => window.flowtask.memory.optimize({}))
    await sleep(500)
    const afterOptimizeStatus = await read(page)

    const roundValues = []
    const roundSamples = []
    const roundStart = Date.now()
    for (let round = 1; round <= 50; round += 1) {
      await gotoViaNav(page, 'settings')
      await gotoViaNav(page, 'tasks')
      const s = await read(page)
      roundValues.push(s.privateBytes)
      roundSamples.push({
        round,
        privateMB: +(s.privateBytes / MB).toFixed(1),
        workingSetMB: +(s.workingSetBytes / MB).toFixed(1),
        optimizationCount: s.optimizationCount,
        lastReason: s.lastReason
      })
      if (round % 10 === 0) console.log(`memory round ${round}/50: private ${(s.privateBytes / MB).toFixed(1)}MB`)
    }
    const afterRounds = await read(page)
    await page.evaluate(() => window.flowtask.memory.optimize({}))
    await sleep(300)
    const finalStatus = await read(page)

    result.standard = {
      idle: { privateMB: +(idle.privateBytes / MB).toFixed(1), workingSetMB: +(idle.workingSetBytes / MB).toFixed(1), thresholdMB: +(idle.thresholdBytes / MB).toFixed(1), lowMemoryTier: idle.lowMemoryTier, autoOptimize: idle.autoOptimize },
      typical: {
        duringSettingsPrivateMB: +(duringSettings.privateBytes / MB).toFixed(1),
        duringDetailPrivateMB: +(duringDetail.privateBytes / MB).toFixed(1),
        afterWorkloadPrivateMB: +(peakWorkload.privateBytes / MB).toFixed(1),
        peakPrivateMB: +(peak / MB).toFixed(1),
        peakWorkingSetMB: +(Math.max(idle.workingSetBytes, duringSettings.workingSetBytes, duringDetail.workingSetBytes, peakWorkload.workingSetBytes) / MB).toFixed(1)
      },
      afterOptimize: { privateMB: +(afterOptimizeStatus.privateBytes / MB).toFixed(1), workingSetMB: +(afterOptimizeStatus.workingSetBytes / MB).toFixed(1), optimizationCount: afterOptimizeStatus.optimizationCount, lastReason: afterOptimizeStatus.lastReason, lastOptimizationAt: afterOptimizeStatus.lastOptimizationAt },
      rounds: {
        durationMs: Date.now() - roundStart,
        privateStats: summarize(roundValues.map((v) => Math.round(v / MB))),
        trend: trend(roundValues.map((v) => Math.round(v / MB))),
        roundSamples
      },
      afterRounds: { privateMB: +(afterRounds.privateBytes / MB).toFixed(1), workingSetMB: +(afterRounds.workingSetBytes / MB).toFixed(1), optimizationCount: afterRounds.optimizationCount },
      finalAfterSecondOptimize: { privateMB: +(finalStatus.privateBytes / MB).toFixed(1), workingSetMB: +(finalStatus.workingSetBytes / MB).toFixed(1), optimizationCount: finalStatus.optimizationCount, lastReason: finalStatus.lastReason },
      consoleErrors
    }
    console.log('STANDARD', JSON.stringify({ idle: result.standard.idle, typical: result.standard.typical, afterOptimize: result.standard.afterOptimize, rounds: result.standard.rounds.privateStats, trend: result.standard.rounds.trend, afterRounds: result.standard.afterRounds, final: result.standard.finalAfterSecondOptimize, consoleErrors }, null, 1))
  } finally {
    await close()
  }
  fs.writeFileSync(outFile, JSON.stringify(result, null, 2))
}

// ---------- 低内存档位：阈值/分支/功能 ----------
{
  const session = await launch({ FLOWTASK_LOW_MEMORY_TIER: '1' })
  const { page, consoleErrors, close } = session
  try {
    const status = await read(page)
    await gotoViaNav(page, 'settings')
    await page.getByRole('tab', { name: '内存与性能' }).click()
    await page.getByTestId('memory-settings-section').waitFor()
    const text = await page.getByTestId('memory-settings-section').innerText()
    await gotoViaNav(page, 'tasks')
    const afterNav = await read(page)
    result.lowTier = {
      status: { lowMemoryTier: status.lowMemoryTier, thresholdMB: +(status.thresholdBytes / MB).toFixed(1), privateMB: +(status.privateBytes / MB).toFixed(1), workingSetMB: +(status.workingSetBytes / MB).toFixed(1), autoOptimize: status.autoOptimize },
      afterNavPrivateMB: +(afterNav.privateBytes / MB).toFixed(1),
      settingsShowsLowTierBadge: text.includes('低内存档位'),
      settingsShowsThreshold550: text.includes('550 MB'),
      consoleErrors
    }
    console.log('LOWTIER', JSON.stringify(result.lowTier, null, 1))
  } finally {
    await close()
  }
  fs.writeFileSync(outFile, JSON.stringify(result, null, 2))
}

result.finishedAt = new Date().toISOString()
fs.writeFileSync(outFile, JSON.stringify(result, null, 2))
console.log('WROTE', outFile)
