/* eslint-disable no-undef -- page.evaluate callbacks execute in the Electron renderer. */
/**
 * v2.5.6 T03 验收：本机真实 Electron 故障注入实测。
 *
 * 运行：node scripts/acceptance-v256/measure-faults.mjs
 * 结果：.dsh/evidence/v256-acceptance/faults.json
 *
 * 覆盖：端口占用回退、数据库损坏后的错误态与“重试”恢复、渲染层加载失败
 * （单次自动重试后显示本地错误页）、后台进程崩溃自动恢复且已提交数据仍在、
 * 第二实例仅唤醒已有实例（单实例/单写者）、正常退出耗时。
 */
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { _electron as electron } from '@playwright/test'

const require = createRequire(import.meta.url)
const electronPath = require('electron')
const root = process.cwd()
const outDir = path.join(root, '.dsh', 'evidence', 'v256-acceptance')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'faults.json')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const result = {
  startedAt: new Date().toISOString(),
  host: {
    platform: process.platform,
    totalmemMB: Math.round(os.totalmem() / 1024 / 1024),
    cpus: os.cpus().length
  },
  exitTimesMs: []
}

function newDirs(prefix) {
  return {
    dataDir: fs.mkdtempSync(path.join(os.tmpdir(), `flowtask-v256-${prefix}-data-`)),
    userDataDir: fs.mkdtempSync(path.join(os.tmpdir(), `flowtask-v256-${prefix}-user-`))
  }
}

async function openRaw({ dataDir, userDataDir, env = {} }) {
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
    if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 500))
  })
  page.on('pageerror', (e) => consoleErrors.push(e.message.slice(0, 500)))
  return { app, page, consoleErrors }
}

async function waitTaskReady(page) {
  await page.getByRole('heading', { name: '任务总览' }).waitFor({ timeout: 60000 })
  await page.getByTestId('task-tree').getByText('还没有任务').waitFor({ timeout: 60000 })
}

async function closeTimed(app) {
  const t = Date.now()
  await app.close().catch(() => undefined)
  const ms = Date.now() - t
  result.exitTimesMs.push(ms)
  return ms
}

async function clean(dirs) {
  for (const dir of Object.values(dirs)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    } catch {
      /* clean best effort */
    }
  }
}

// ---------- 1. 端口被占用 ----------
{
  const dirs = newDirs('port')
  const first = await openRaw(dirs)
  try {
    await waitTaskReady(first.page)
  } finally {
    await closeTimed(first.app)
  }
  const configPath = path.join(dirs.dataDir, 'config.json')
  const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'))
  const probe = net.createServer()
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const blockedPort = probe.address().port
  await new Promise((resolve) => probe.close(resolve))
  cfg.port = blockedPort
  fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2))

  const blocker = net.createServer()
  await new Promise((resolve) => blocker.listen(blockedPort, '127.0.0.1', resolve))
  const session = await openRaw(dirs)
  try {
    await waitTaskReady(session.page)
    const runtime = JSON.parse(fs.readFileSync(path.join(dirs.dataDir, 'server.json'), 'utf8'))
    const health = await fetch(`http://127.0.0.1:${runtime.port}/health`).then((r) => r.status).catch(() => null)
    result.portConflict = {
      configuredPort: blockedPort,
      actualPort: runtime.port,
      fellBackToNextFreePort: runtime.port !== blockedPort,
      healthStatus: health,
      pageLoaded: true,
      consoleErrors: session.consoleErrors
    }
    console.log('portConflict', result.portConflict)
  } finally {
    await closeTimed(session.app)
    await new Promise((resolve) => blocker.close(resolve))
    await clean(dirs)
  }
}

// ---------- 2. 数据库损坏：错误态 -> 修复数据文件 -> 点击“重试” -> 恢复 ----------
{
  const dirs = newDirs('db')
  fs.writeFileSync(path.join(dirs.dataDir, 'flowtask-v2.db'), 'not a sqlite database (v2.5.6 fault injection)')
  const session = await openRaw(dirs)
  try {
    const page = session.page
    await page.waitForFunction(
      () => document.body.innerText.includes('加载失败') || document.body.innerText.includes('初始化失败'),
      null,
      { timeout: 30000 }
    )
    const beforeText = await page.locator('body').innerText()
    const retry = page.getByRole('button', { name: '重试' }).first()
    const hasRetry = (await retry.count()) > 0
    // 页面仍可响应：主进程/渲染进程都活着，DOM 能读取、按钮能定位。
    const responsive = await page.evaluate(() => document.readyState === 'complete')
    await sleep(500)
    // 用空数据文件替换损坏文件（模拟用户修复数据目录后点重试）。
    for (const suffix of ['', '-wal', '-shm']) {
      const p = path.join(dirs.dataDir, `flowtask-v2.db${suffix}`)
      if (fs.existsSync(p)) fs.rmSync(p, { force: true })
    }
    if (hasRetry) await retry.click()
    await page.getByTestId('task-tree').getByText('还没有任务').waitFor({ timeout: 60000 })
    result.dbFailure = {
      beforeTextExcerpt: beforeText.slice(0, 900),
      showsActionableError: beforeText.includes('后台初始化失败'),
      showsRetryButton: hasRetry,
      windowResponsive: responsive,
      recoveredAfterFixAndRetry: true,
      afterTextHasEmptyState: true,
      consoleErrors: session.consoleErrors
    }
    console.log('dbFailure', result.dbFailure)
  } finally {
    await closeTimed(session.app)
    await clean(dirs)
  }
}

// ---------- 3. 渲染层加载失败：单次自动重试后显示本地错误页 ----------
{
  const dirs = newDirs('render')
  const session = await openRaw({ ...dirs, env: { ELECTRON_RENDERER_URL: 'http://127.0.0.1:1' } })
  try {
    const page = session.page
    await page.waitForFunction(() => document.body.innerText.includes('界面加载失败'), null, { timeout: 30000 })
    const text = await page.locator('body').innerText()
    result.rendererLoadFailure = {
      errorPageShown: text.includes('界面加载失败'),
      textExcerpt: text.slice(0, 300),
      hasExitButton: (await page.getByRole('button', { name: '退出应用' }).count()) > 0,
      windowResponsive: await page.evaluate(() => document.readyState === 'complete')
    }
    console.log('rendererLoadFailure', result.rendererLoadFailure)
  } finally {
    await closeTimed(session.app)
    await clean(dirs)
  }
}

// ---------- 4. 后台崩溃自动恢复 + 已提交数据不丢 ----------
{
  const dirs = newDirs('crash')
  const session = await openRaw(dirs)
  try {
    const page = session.page
    await waitTaskReady(page)
    await page.evaluate(() => window.flowtask.tasks.create({ title: '崩溃前已提交' }))
    const getBackend = () =>
      session.app.evaluate(({ app }) =>
        app
          .getAppMetrics()
          .filter((m) => m.type === 'Utility' && m.name === 'FlowTask Backend')
          .map((m) => ({ pid: m.pid, type: m.type, name: m.name }))
      )
    const before = await getBackend()
    if (before.length !== 1) throw new Error(`expected 1 backend, got ${JSON.stringify(before)}`)
    const killedAt = Date.now()
    process.kill(before[0].pid, 'SIGTERM')
    let after = []
    for (let i = 0; i < 200; i += 1) {
      after = await getBackend()
      if (after.length === 1 && after[0].pid !== before[0].pid) break
      await sleep(100)
    }
    const recoveredMs = Date.now() - killedAt
    let readback = null
    for (let i = 0; i < 100; i += 1) {
      try {
        readback = await page.evaluate(() => window.flowtask.tasks.list({ limit: 10 }))
        if (readback.items.some((t) => t.title === '崩溃前已提交')) break
      } catch {
        /* waiting for backend restart */
      }
      await sleep(200)
    }
    result.backendCrash = {
      oldPid: before[0].pid,
      newPid: after[0]?.pid ?? null,
      backendCountAfter: after.length,
      recoveryMs: recoveredMs,
      submittedTaskStillPresent: Boolean(readback?.items?.some((t) => t.title === '崩溃前已提交')),
      taskCountReadback: readback?.items?.length ?? 0,
      consoleErrors: session.consoleErrors
    }
    console.log('backendCrash', result.backendCrash)
  } finally {
    await closeTimed(session.app)
    await clean(dirs)
  }
}

// ---------- 5. 第二实例只唤醒已有实例 ----------
{
  const dirs = newDirs('second')
  const session = await openRaw(dirs)
  try {
    const app = session.app
    await waitTaskReady(session.page)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.hide())
    await sleep(300)
    const hidden = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((w) => w.isVisible())
    )
    const backendCount = await app.evaluate(({ app }) =>
      app.getAppMetrics().filter((m) => m.type === 'Utility' && m.name === 'FlowTask Backend').length
    )
    const childArgv = ['--disable-gpu', `--user-data-dir=${dirs.userDataDir}`, path.join(root, 'apps', 'desktop')]
    const childEnv = { ...process.env, FLOWTASK_DATA_DIR: dirs.dataDir, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }
    // 当前 shell 可能带 ELECTRON_RUN_AS_NODE=1；第二实例必须作为 Electron 应用启动。
    delete childEnv.ELECTRON_RUN_AS_NODE
    const child = spawn(electronPath, childArgv, {
      cwd: root,
      env: childEnv,
      stdio: 'ignore'
    })
    const t0 = Date.now()
    const exit = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ timedOut: true }), 30000)
      child.once('exit', (code) => {
        clearTimeout(timer)
        resolve({ code, timedOut: false })
      })
    })
    const secondExitMs = Date.now() - t0
    let visibleAfter = false
    for (let i = 0; i < 50; i += 1) {
      visibleAfter = await app.evaluate(({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows()[0]
        return Boolean(w && w.isVisible())
      })
      if (visibleAfter) break
      await sleep(100)
    }
    const backendCountAfter = await app.evaluate(({ app }) =>
      app.getAppMetrics().filter((m) => m.type === 'Utility' && m.name === 'FlowTask Backend').length
    )
    result.secondInstance = {
      firstWindowHiddenBeforeSecond: hidden,
      secondExit: exit,
      secondExitMs,
      firstWindowVisibleAfterSecond: visibleAfter,
      backendCountBefore: backendCount,
      backendCountAfter
    }
    console.log('secondInstance', result.secondInstance)
  } finally {
    await closeTimed(session.app)
    await clean(dirs)
  }
}

result.finishedAt = new Date().toISOString()
result.exitTimesMsSummary = {
  n: result.exitTimesMs.length,
  min: Math.min(...result.exitTimesMs),
  max: Math.max(...result.exitTimesMs),
  samples: result.exitTimesMs
}
fs.writeFileSync(outFile, JSON.stringify(result, null, 2))
console.log('WROTE', outFile)
