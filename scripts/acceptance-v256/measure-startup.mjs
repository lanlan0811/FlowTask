/**
 * v2.5.6 验收用启动耗时实测脚本（本机 Windows 样本）。
 *
 * 运行：node scripts/acceptance-v256/measure-startup.mjs
 * 结果写入 .dsh/evidence/v256-acceptance/startup.json（.dsh 被 git 忽略）。
 *
 * 口径：从 Electron 主进程 creationTime 到"任务"主标题可见，不含 Playwright
 * 启动前的耗时；另记从调用 electron.launch 到可见的总耗时作为参考。
 * 冷启动 = 全新 dataDir/userDataDir；热启动 = 完整退出后复用同一对目录。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from '@playwright/test'

const root = process.cwd()
const outDir = path.join(root, '.dsh', 'evidence', 'v256-acceptance')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'startup.json')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function launchOnce({ dataDir, userDataDir }) {
  const tCall = Date.now()
  const app = await electron.launch({
    args: ['--disable-gpu', `--user-data-dir=${userDataDir}`, path.join(root, 'apps', 'desktop')],
    cwd: root,
    env: {
      ...process.env,
      FLOWTASK_DATA_DIR: dataDir,
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true'
    }
  })
  const tLaunched = Date.now()
  const page = await app.firstWindow({ timeout: 60_000 })
  const tFirstWindow = Date.now()
  // 等待任务树完成首个查询（空库显示“还没有任务”），此时页面已加载完数据并可交互。
  await page.getByTestId('task-tree').getByText('还没有任务').waitFor({ timeout: 60_000 })
  const tHeading = Date.now()
  const info = await app.evaluate(({ app }) => ({
    now: Date.now(),
    metrics: app.getAppMetrics().map((m) => ({
      pid: m.pid,
      type: m.type,
      serviceName: m.serviceName,
      name: m.name,
      creationTime: m.creationTime,
      privateBytes: m.memory?.privateBytes,
      workingSetBytes: m.memory?.workingSetSize
    }))
  }))
  const serverPath = path.join(dataDir, 'server.json')
  const serverStat = fs.existsSync(serverPath) ? fs.statSync(serverPath) : null
  const browser = info.metrics.find((m) => m.type === 'Browser')
  const backend = info.metrics.find((m) => m.type === 'Utility' && m.name === 'FlowTask Backend')
  const result = {
    startedAt: new Date(tCall).toISOString(),
    dataDir,
    userDataDir,
    // 从主进程创建到“任务”标题可见（含 Chromium/渲染管线启动）。
    processCreationToTaskReadyMs: Math.round(tHeading - browser.creationTime),
    // 从调用 electron.launch 到“任务”标题可见（含 Playwright 协议开销，偏保守）。
    launchCallToTaskReadyMs: tHeading - tCall,
    launchCallToFirstWindowMs: tFirstWindow - tCall,
    processCreationToFirstWindowMs: Math.round(tFirstWindow - browser.creationTime),
    serverJsonMtimeFromCreationMs: serverStat
      ? Math.round(serverStat.mtimeMs - browser.creationTime)
      : null,
    printedNowVsCreationMs: Math.round(info.now - browser.creationTime),
    firstWindowBeforeServerJson:
      serverStat !== null ? tFirstWindow - browser.creationTime < serverStat.mtimeMs - browser.creationTime : null,
    backendPid: backend?.pid ?? null,
    backendCreationFromBrowserCreationMs: backend
      ? Math.round(backend.creationTime - browser.creationTime)
      : null,
    launchedAfterMs: tLaunched - tCall
  }
  const tClose0 = Date.now()
  await app.close()
  result.closeMs = Date.now() - tClose0
  return result
}

function summarize(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const p = (q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))]
  return {
    n: sorted.length,
    min: sorted[0],
    p50: p(0.5),
    p95: p(0.95),
    max: sorted[sorted.length - 1],
    mean: Math.round(sorted.reduce((a, b) => a + b, 0) / sorted.length)
  }
}

const result = {
  startedAt: new Date().toISOString(),
  host: {
    platform: process.platform,
    release: os.release(),
    totalmemMB: Math.round(os.totalmem() / 1024 / 1024),
    freememMB: Math.round(os.freemem() / 1024 / 1024),
    cpus: os.cpus().length,
    node: process.version
  },
  cold: [],
  warm: []
}

const sampleCount = Number(process.env.STARTUP_SAMPLES || 5)
for (let i = 0; i < sampleCount; i += 1) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v256-cold-data-'))
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v256-cold-user-'))
  const sample = await launchOnce({ dataDir, userDataDir })
  result.cold.push(sample)
  fs.writeFileSync(outFile, JSON.stringify(result, null, 2))
  console.log(`cold ${i + 1}/${sampleCount}: ${sample.processCreationToTaskReadyMs}ms`)
  fs.rmSync(dataDir, { recursive: true, force: true })
  fs.rmSync(userDataDir, { recursive: true, force: true })
}

const warmDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v256-warm-data-'))
const warmUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v256-warm-user-'))
// 预热一次，使数据目录、配置、数据库、打包缓存都已建立。
const warmup = await launchOnce({ dataDir: warmDataDir, userDataDir: warmUserDataDir })
result.warmup = warmup
for (let i = 0; i < sampleCount; i += 1) {
  await sleep(250)
  const sample = await launchOnce({ dataDir: warmDataDir, userDataDir: warmUserDataDir })
  result.warm.push(sample)
  fs.writeFileSync(outFile, JSON.stringify(result, null, 2))
  console.log(`warm ${i + 1}/${sampleCount}: ${sample.processCreationToTaskReadyMs}ms`)
}
fs.rmSync(warmDataDir, { recursive: true, force: true })
fs.rmSync(warmUserDataDir, { recursive: true, force: true })

result.summary = {
  coldProcessCreationToTaskReadyMs: summarize(result.cold.map((x) => x.processCreationToTaskReadyMs)),
  warmProcessCreationToTaskReadyMs: summarize(result.warm.map((x) => x.processCreationToTaskReadyMs)),
  coldLaunchCallToTaskReadyMs: summarize(result.cold.map((x) => x.launchCallToTaskReadyMs)),
  warmLaunchCallToTaskReadyMs: summarize(result.warm.map((x) => x.launchCallToTaskReadyMs)),
  coldProcessCreationToFirstWindowMs: summarize(result.cold.map((x) => x.processCreationToFirstWindowMs)),
  warmProcessCreationToFirstWindowMs: summarize(result.warm.map((x) => x.processCreationToFirstWindowMs)),
  coldCloseMs: summarize(result.cold.map((x) => x.closeMs)),
  warmCloseMs: summarize(result.warm.map((x) => x.closeMs))
}
fs.writeFileSync(outFile, JSON.stringify(result, null, 2))
console.log('SUMMARY', JSON.stringify(result.summary, null, 2))
console.log('WROTE', outFile)

