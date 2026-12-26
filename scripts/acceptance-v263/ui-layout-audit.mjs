/* global window, document, getComputedStyle, requestAnimationFrame */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { _electron as electron } from '@playwright/test'

const root = process.cwd()
const out = path.join(root, '.dsh', 'evidence', 'v2.6.3', 'ui-layout')
const screens = path.join(out, 'screens')
fs.rmSync(screens, { recursive: true, force: true })
fs.mkdirSync(screens, { recursive: true })

const require = createRequire(import.meta.url)
const { createCore } = require(path.join(root, 'packages', 'core', 'dist', 'index.cjs'))
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v263-layout-data-'))
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v263-layout-userdata-'))
const wc = { source: 'ui', actor: 'baseline' }

const seeded = createCore({ dataDir })
try {
  const rootTask = seeded.tasks.create(
    {
      title: '发布 FlowTask v2.6.3：设置与日志布局、启动界面、通知日志与 DSH 版本门槛移除',
      description: '用于 v2.6.3 改前视觉基线的样例任务。'
    },
    wc
  )
  seeded.tasks.create(
    { parentId: rootTask.id, title: '02 通知日志统一记录：契约、0012 迁移、Core/Main 接入' },
    wc
  )
  seeded.tasks.create(
    { parentId: rootTask.id, title: '03 设置页 UI 布局优化：分组导航、限宽内容栏与统一面板头' },
    wc
  )
  seeded.tasks.create(
    {
      title: '到期提醒：核对通知日志是否记录并保留长标题换行展示的基线样本',
      dueAt: '2026-12-20T09:00:00.000Z'
    },
    wc
  )
  seeded.tasks.create(
    {
      title: '一个需要换行的超长任务标题，用来验证日志摘要不会把表格撑出视口'.repeat(2)
    },
    wc
  )
  seeded.logs.recordIntegration({
    kind: 'mcp',
    toolOrRoute: 'get_next_task',
    client: 'baseline-mcp',
    durationMs: 42,
    ok: true,
    requestSummary: '{"limit":20,"include":["task","criteria"]}'
  })
  seeded.logs.recordIntegration({
    kind: 'rest',
    toolOrRoute: '/api/tasks',
    client: 'baseline-rest',
    durationMs: 18,
    ok: false,
    errorCode: 'VALIDATION_FAILED',
    requestSummary: '{"title":"用于验证错误徽标与长摘要列"}'
  })
  seeded.notifications.fireDueNotifications(new Date('2026-12-26T12:00:00.000Z'))
} finally {
  seeded.close()
}

const viewports = [
  { width: 1180, height: 720 },
  { width: 1366, height: 705 },
  { width: 1440, height: 920 }
]
const settingsSections = [
  ['appearance', '外观'],
  ['memory', '内存与性能'],
  ['service', '本地 API 服务'],
  ['token', 'API 访问令牌'],
  ['preferences', '通知与托盘'],
  ['fcvm', 'FCVM 自动触发'],
  ['data', '数据目录与备份'],
  ['update', '自动更新'],
  ['about', '关于']
]

function waitForFile(filePath, timeoutMs = 60_000) {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const tick = () => {
      if (fs.existsSync(filePath)) return resolve()
      if (Date.now() - started > timeoutMs) return reject(new Error(`等待文件超时：${filePath}`))
      setTimeout(tick, 100)
    }
    tick()
  })
}

async function launch() {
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
  await waitForFile(path.join(dataDir, 'server.json'))
  await page.getByRole('heading', { name: '任务总览' }).waitFor({ timeout: 60_000 })
  return { app, page }
}

async function setViewport(app, page, viewport) {
  await app.evaluate(({ BrowserWindow }, size) => {
    BrowserWindow.getAllWindows()[0]?.setContentSize(size.width, size.height)
  }, viewport)
  await page.waitForFunction(
    ({ width, height }) =>
      Math.abs(window.innerWidth - width) <= 1 && Math.abs(window.innerHeight - height) <= 1,
    viewport,
    { timeout: 10_000 }
  )
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  )
}

function collectMetrics() {
  const visible = (element) => {
    const style = getComputedStyle(element)
    const rect = element.getBoundingClientRect()
    return (
      style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      style.opacity !== '0' &&
      rect.width >= 1 &&
      rect.height >= 1
    )
  }
  const controls = [
    ...document.querySelectorAll(
      'button, a[href], input, select, textarea, [role="button"], [role="tab"], [role="radio"], [role="switch"]'
    )
  ].filter(visible)
  const offscreen = controls
    .filter((element) => {
      const rect = element.getBoundingClientRect()
      return rect.left < -1 || rect.right > window.innerWidth + 1
    })
    .slice(0, 12)
    .map((element) => ({
      tag: element.tagName.toLowerCase(),
      text: (element.getAttribute('aria-label') || element.textContent || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 80),
      className: typeof element.className === 'string' ? element.className.slice(0, 120) : ''
    }))
  const content = document.querySelector('.ft-content')
  return {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    docHorizontalOverflow: Math.max(
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
      document.body.scrollWidth - window.innerWidth
    ),
    contentHorizontalOverflow: content ? content.scrollWidth - content.clientWidth : null,
    contentScrollHeight: content ? content.scrollHeight : null,
    contentClientHeight: content ? content.clientHeight : null,
    contentPadding: content ? getComputedStyle(content).padding : null,
    controlsVisible: controls.length,
    offscreenControls: offscreen
  }
}

const results = []
const { app, page } = await launch()
try {
  for (const viewport of viewports) {
    await setViewport(app, page, viewport)
    for (const [id, heading] of settingsSections) {
      await page.evaluate((section) => {
        window.location.hash = section === 'appearance' ? '#/settings' : `#/settings?section=${section}`
      }, id)
      await page.getByRole('heading', { name: heading, exact: true }).first().waitFor({ timeout: 20_000 })
      await page.evaluate(() => {
        const content = document.querySelector('.ft-content')
        if (content) content.scrollTop = 0
      })
      await page.waitForTimeout(250)
      const shot = path.join(screens, `${viewport.width}x${viewport.height}-settings-${id}.png`)
      await page.screenshot({ path: shot })
      results.push({
        kind: 'settings',
        id,
        viewport,
        theme: 'light',
        screenshot: path.relative(root, shot).replaceAll('\\', '/'),
        metrics: await page.evaluate(collectMetrics)
      })
    }
    for (const [tab, selector] of [
      ['audit', 'logs-panel-audit'],
      ['integrations', 'logs-panel-integrations'],
      ['notifications', 'logs-panel-notifications']
    ]) {
      await page.evaluate((nextTab) => {
        window.location.hash = nextTab === 'audit' ? '#/logs' : `#/logs?tab=${nextTab}`
      }, tab)
      await page.getByRole('heading', { name: '审计日志' }).waitFor()
      await page.waitForFunction(
        (id) => {
          const el = document.getElementById(id)
          return Boolean(el && !el.hasAttribute('hidden'))
        },
        selector,
        { timeout: 20_000 }
      )
      await page.waitForTimeout(500)
      const shot = path.join(screens, `${viewport.width}x${viewport.height}-logs-${tab}.png`)
      await page.screenshot({ path: shot })
      results.push({
        kind: 'logs',
        id: tab,
        viewport,
        theme: 'light',
        screenshot: path.relative(root, shot).replaceAll('\\', '/'),
        metrics: await page.evaluate(collectMetrics)
      })
    }
  }

  await setViewport(app, page, viewports[2])
  await page.evaluate(() => {
    window.location.hash = '#/settings'
  })
  await page.getByRole('heading', { name: '设置', exact: true }).waitFor()
  await page.getByRole('radio', { name: '黑色' }).click()
  await page.waitForFunction(() => document.documentElement.classList.contains('dark'))
  await page.waitForTimeout(500)
  for (const [id, heading] of settingsSections) {
    await page.evaluate((section) => {
      window.location.hash = section === 'appearance' ? '#/settings' : `#/settings?section=${section}`
    }, id)
    await page.getByRole('heading', { name: heading, exact: true }).first().waitFor({ timeout: 20_000 })
    await page.waitForTimeout(250)
    const shot = path.join(screens, `1440x920-dark-settings-${id}.png`)
    await page.screenshot({ path: shot })
    results.push({
      kind: 'settings',
      id,
      viewport: viewports[2],
      theme: 'dark',
      screenshot: path.relative(root, shot).replaceAll('\\', '/'),
      metrics: await page.evaluate(collectMetrics)
    })
  }
  for (const tab of ['audit', 'notifications']) {
    await page.evaluate((nextTab) => {
      window.location.hash = nextTab === 'audit' ? '#/logs' : `#/logs?tab=${nextTab}`
    }, tab)
    await page.waitForTimeout(700)
    const shot = path.join(screens, `1440x920-dark-logs-${tab}.png`)
    await page.screenshot({ path: shot })
    results.push({
      kind: 'logs',
      id: tab,
      viewport: viewports[2],
      theme: 'dark',
      screenshot: path.relative(root, shot).replaceAll('\\', '/'),
      metrics: await page.evaluate(collectMetrics)
    })
  }
} finally {
  await app.close().catch(() => undefined)
}

const startup = []
for (const viewport of viewports) {
  const startupData = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v263-layout-startup-data-'))
  const startupUser = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v263-layout-startup-user-'))
  const startupApp = await electron.launch({
    args: ['--disable-gpu', `--user-data-dir=${startupUser}`, path.join(root, 'apps', 'desktop')],
    cwd: root,
    env: {
      ...process.env,
      FLOWTASK_DATA_DIR: startupData,
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
      FLOWTASK_BACKEND_TEST_FAULT: JSON.stringify([{ generation: 1, delayCoreMs: 5000 }])
    }
  })
  try {
    const startupPage = await startupApp.firstWindow({ timeout: 60_000 })
    await startupPage.locator('[data-testid="backend-gate"]').waitFor({ timeout: 30_000 })
    await setViewport(startupApp, startupPage, viewport)
    const seen = new Set()
    const deadline = Date.now() + 20_000
    while (Date.now() < deadline) {
      const state = await startupPage.evaluate(() => {
        const gate = document.querySelector('[data-testid="backend-gate"]')
        if (!gate) return { ready: true }
        return {
          ready: false,
          phase: gate.getAttribute('data-phase') ?? 'unknown',
          label: document.querySelector('[data-testid="backend-gate-phase"]')?.textContent ?? '',
          detail: document.querySelector('[data-testid="backend-gate-detail"]')?.textContent ?? ''
        }
      })
      if (state.ready) break
      if (!seen.has(state.phase)) {
        seen.add(state.phase)
        const shot = path.join(screens, `${viewport.width}x${viewport.height}-startup-${state.phase}.png`)
        await startupPage.screenshot({ path: shot })
        startup.push({
          kind: 'startup',
          id: state.phase,
          viewport,
          label: state.label,
          detail: state.detail,
          screenshot: path.relative(root, shot).replaceAll('\\', '/'),
          metrics: await startupPage.evaluate(collectMetrics)
        })
      }
      await startupPage.waitForTimeout(25)
    }
  } finally {
    await startupApp.close().catch(() => undefined)
    fs.rmSync(startupData, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    fs.rmSync(startupUser, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

const report = {
  capturedAt: new Date().toISOString(),
  version: JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version,
  viewports,
  screenshots: results.length + startup.length,
  pageResults: results,
  startup
}
fs.writeFileSync(path.join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
for (const dir of [dataDir, userDataDir]) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}
process.stdout.write(
  JSON.stringify(
    {
      screenshots: report.screenshots,
      pageSamples: results.length,
      startupPhases: [...new Set(startup.map((item) => item.id))],
      overflowPages: results.filter((item) => item.metrics.docHorizontalOverflow > 2).length
    },
    null,
    2
  ) + '\n'
)
