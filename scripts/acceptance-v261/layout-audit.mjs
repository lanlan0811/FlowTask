/* global window, document, getComputedStyle, requestAnimationFrame */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from '@playwright/test'

const root = process.cwd()
const out = path.resolve('.dsh/evidence/v2.6.1/layout')
fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(out, { recursive: true })
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v261-layout-data-'))
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v261-layout-userdata-'))
const viewports = [
  { width: 1180, height: 720 },
  { width: 1366, height: 705 },
  { width: 1440, height: 920 }
]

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

async function setViewport(app, page, viewport) {
  await app.evaluate(({ BrowserWindow }, { width, height }) => {
    const window = BrowserWindow.getAllWindows()[0]
    window?.setContentViewSize?.(width, height) // harmless when unavailable
    window?.setContentSize(width, height)
  }, viewport)
  await page.waitForFunction(
    ({ width, height }) => Math.abs(window.innerWidth - width) <= 1 && Math.abs(window.innerHeight - height) <= 1,
    viewport,
    { timeout: 10_000 }
  )
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
}

function pageMetrics() {
  return (() => {
    const root = document.documentElement
    const width = window.innerWidth
    const height = window.innerHeight
    const visible = (element) => {
      const style = getComputedStyle(element)
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false
      const rect = element.getBoundingClientRect()
      if (rect.width < 1 || rect.height < 1) return false
      if (rect.right <= 0 || rect.left >= width || rect.bottom <= 0 || rect.top >= height) return false
      return true
    }
    const toBox = (element) => {
      const rect = element.getBoundingClientRect()
      return {
        tag: element.tagName.toLowerCase(),
        text: (element.getAttribute('aria-label') || element.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
        testid: element.getAttribute('data-testid'),
        className: typeof element.className === 'string' ? element.className.slice(0, 100) : '',
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        top: Math.round(rect.top),
        bottom: Math.round(rect.bottom),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      }
    }
    const controls = [
      ...document.querySelectorAll(
        'button, a[href], input, select, textarea, [role="button"], [role="tab"], [role="radio"], [role="switch"], summary'
      )
    ].filter(visible)
    const offscreenControls = controls.filter((element) => {
      const rect = element.getBoundingClientRect()
      return rect.left < -1 || rect.right > width + 1
    })
    const content = document.querySelector('.ft-content')
    const contentRect = content?.getBoundingClientRect()
    return {
      innerWidth: width,
      innerHeight: height,
      scrollWidth: root.scrollWidth,
      clientWidth: root.clientWidth,
      bodyScrollWidth: document.body.scrollWidth,
      horizontalOverflow: Math.max(root.scrollWidth - root.clientWidth, document.body.scrollWidth - width),
      contentRight: contentRect ? Math.round(contentRect.right) : null,
      contentBottom: contentRect ? Math.round(contentRect.bottom) : null,
      offscreenControls: offscreenControls.slice(0, 12).map(toBox),
      dialog: (() => {
        const dialog = document.querySelector('[role="dialog"], [role="alertdialog"]')
        if (!dialog || !visible(dialog)) return null
        const rect = dialog.getBoundingClientRect()
        return {
          ...toBox(dialog),
          insideViewport:
            rect.left >= -1 && rect.top >= -1 && rect.right <= width + 1 && rect.bottom <= height + 1
        }
      })()
    }
  })()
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
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const seed = await page.evaluate(async () => {
    const longTitle = '一个需要换行但不能撑破布局的超长根任务标题'.repeat(4)
    const rootTask = await window.flowtask.tasks.create({
      title: longTitle,
      description: '用于三档视口布局审计：长标题、长描述与验收标准。'
    })
    await window.flowtask.tasks.create({ parentId: rootTask.id, title: '子任务：检查弹层不被裁切' })
    await window.flowtask.tasks.create({ parentId: rootTask.id, title: '子任务：检查长标题换行' })
    const storm = await window.flowtask.brainstorm.create({
      title: '一个需要换行的超长头脑风暴标题'.repeat(3),
      seedIdea: '用于 1180×720、1366×705、1440×920 画布布局审计。'
    })
    return { rootTaskId: rootTask.id, stormId: storm.brainstorm.id }
  })

  const routes = [
    { name: 'tasks', hash: '#/tasks', waitText: '任务总览' },
    { name: 'task-detail', hash: `#/tasks/${seed.rootTaskId}`, waitText: '验收标准' },
    { name: 'brainstorms', hash: '#/brainstorms', waitText: '头脑风暴' },
    { name: 'brainstorm-canvas', hash: `#/brainstorms/${seed.stormId}`, waitText: '阶段' },
    { name: 'cognitive', hash: '#/cognitive', waitText: '认知' },
    { name: 'delivery-gate', hash: '#/delivery-gate', waitText: '交付门禁' },
    { name: 'templates', hash: '#/templates', waitText: '模板' },
    { name: 'logs', hash: '#/logs', waitText: '审计日志' },
    { name: 'mcp', hash: '#/mcp', waitText: 'MCP' },
    { name: 'dsh-plugin', hash: '#/dsh-plugin', waitText: 'DSH 插件' },
    { name: 'settings', hash: '#/settings', waitText: '设置' }
  ]
  const failures = []
  const pages = []
  for (const viewport of viewports) {
    await setViewport(app, page, viewport)
    for (const route of routes) {
      await page.evaluate((hash) => {
        window.location.hash = hash
      }, route.hash)
      await page.waitForTimeout(250)
      await page.waitForFunction(
        (text) => (document.querySelector('main')?.innerText ?? '').includes(text),
        route.waitText,
        { timeout: 20_000 }
      )
      await page.waitForTimeout(250)
      const metrics = await page.evaluate(pageMetrics)
      const screenshot = path.join(out, `${viewport.width}x${viewport.height}-${route.name}.png`)
      await page.screenshot({ path: screenshot })
      pages.push({ viewport, route: route.name, metrics })
      if (metrics.horizontalOverflow > 2 || metrics.offscreenControls.length > 0) {
        failures.push({
          kind: 'overflow',
          viewport,
          route: route.name,
          horizontalOverflow: metrics.horizontalOverflow,
          offscreenControls: metrics.offscreenControls
        })
      }
    }

    // 在所有视口打开最长的新建根任务弹层，确认 dialog 完整落在视口内。
    await page.evaluate(() => {
      window.location.hash = '#/tasks'
    })
    await page.waitForTimeout(350)
    await page.getByTestId('new-root-task').click()
    await page.waitForSelector('[role="dialog"]')
    await page.waitForTimeout(200)
    const dialogMetrics = await page.evaluate(pageMetrics)
    await page.screenshot({ path: path.join(out, `${viewport.width}x${viewport.height}-new-task-dialog.png`) })
    pages.push({ viewport, route: 'new-task-dialog', metrics: dialogMetrics })
    if (!dialogMetrics.dialog?.insideViewport) {
      failures.push({ kind: 'dialog-clipped', viewport, dialog: dialogMetrics.dialog })
    }
    await page.keyboard.press('Escape')
    await page.waitForTimeout(150)
  }

  const report = {
    capturedAt: new Date().toISOString(),
    viewports,
    pagesChecked: pages.length,
    threshold: 'horizontalOverflow <= 2 and visible controls inside viewport; dialogs fully inside viewport',
    failures,
    pages
  }
  fs.writeFileSync(path.join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
  process.stdout.write(
    `${JSON.stringify({ viewports, pagesChecked: pages.length, failures: failures.length, sample: failures.slice(0, 3) }, null, 2)}\n`
  )
  if (failures.length > 0) process.exitCode = 1
} finally {
  await app.close().catch(() => undefined)
  for (const dir of [dataDir, userDataDir]) {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
}
