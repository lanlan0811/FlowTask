/* global window, document, getComputedStyle */
// v2.6.6 T08 视觉验收素材：真实 Electron 页面截图与启动页 5° 倾斜实测。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from '@playwright/test'

const root = process.cwd()
const screens = path.join(root, 'scripts', 'acceptance-v266', 'screens')
const evidence = path.join(root, '.dsh', 'evidence', 'v2.6.6', 'visual-capture')
fs.mkdirSync(screens, { recursive: true })
fs.rmSync(evidence, { recursive: true, force: true })
fs.mkdirSync(evidence, { recursive: true })

const cleanupDirs = []
const report = { capturedAt: new Date().toISOString(), screenshots: [], checks: {} }
const failures = []
function check(condition, message) {
  if (!condition) failures.push(message)
  return Boolean(condition)
}
function tempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  cleanupDirs.push(dir)
  return dir
}
function cleanEnv(extra = {}) {
  const env = {
    ...process.env,
    ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
    ...extra
  }
  delete env.ELECTRON_RUN_AS_NODE
  return env
}
async function launchDev(env = {}) {
  const dataDir = tempDir('flowtask-visual-data-')
  const userDataDir = tempDir('flowtask-visual-user-')
  const app = await electron.launch({
    args: [
      '--disable-gpu',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--disable-background-timer-throttling',
      `--user-data-dir=${userDataDir}`,
      path.join(root, 'apps', 'desktop')
    ],
    cwd: root,
    env: cleanEnv({ FLOWTASK_DATA_DIR: dataDir, ...env })
  })
  const page = await app.firstWindow({ timeout: 60_000 })
  return { app, page, dataDir, userDataDir }
}
async function resizeWindow(app, page, width, height) {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const window = BrowserWindow.getAllWindows()[0]
      if (!window) return
      window.setSize(size.width, size.height, false)
      window.center()
    },
    { width, height }
  )
  await page.waitForTimeout(400)
}
async function closeLaunch(launch) {
  if (!launch) return
  await launch.app.close().catch(() => undefined)
  await new Promise((resolve) => setTimeout(resolve, 500))
}
async function capture(page, fileName) {
  const filePath = path.join(screens, fileName)
  await page.screenshot({ path: filePath })
  report.screenshots.push(path.relative(root, filePath).replaceAll('\\', '/'))
}

let normal = null
let startup = null
try {
  normal = await launchDev()
  const page = normal.page
  await page.getByRole('heading', { name: '任务总览' }).waitFor({ timeout: 60_000 })
  await resizeWindow(normal.app, page, 1440, 980)
  await page.evaluate(() => window.__flowtaskQueryClient?.invalidateQueries({ queryKey: ['settings'] }))
  await page.waitForFunction(
    () => document.querySelector('.ft-service')?.textContent?.trim().startsWith('本地服务 ·'),
    null,
    { timeout: 10_000 }
  )

  await page.getByTestId('nav-templates').click()
  await page.getByRole('heading', { name: '任务模板' }).waitFor()
  await page.locator('.ft-content').evaluate((element) => element.scrollTo(0, 0))
  await page.waitForTimeout(400)
  await capture(page, 'templates-page.png')

  const applyButton = page.getByRole('button', { name: '应用模板：调研与方案评审' })
  await applyButton.click()
  await page.getByRole('heading', { name: '套用模板' }).waitFor()
  const templateTrigger = page.getByTestId('template-select')
  await page.waitForFunction(
    () => {
      const node = document.querySelector('[data-testid="template-select"]')
      return Boolean(node && node.textContent && node.textContent.includes('调研与方案评审'))
    },
    null,
    { timeout: 15_000 }
  )
  report.checks.templateApplyPreselect = (await templateTrigger.textContent()) ?? ''
  await page.waitForTimeout(250)
  await capture(page, 'templates-apply-dialog.png')
  await page.keyboard.press('Escape')
  await page.getByRole('heading', { name: '套用模板' }).waitFor({ state: 'hidden' })

  await page.locator('.ft-content').evaluate((element) => element.scrollTo(0, element.scrollHeight))
  await page.waitForTimeout(400)
  await capture(page, 'templates-page-lower.png')

  await page.getByTestId('nav-skills').click()
  await page.getByRole('heading', { name: 'FlowTask 技能' }).waitFor()
  await page.getByRole('heading', { name: 'flowtask/SKILL.md' }).waitFor()
  await page.locator('.ft-content').evaluate((element) => element.scrollTo(0, 0))
  await page.waitForTimeout(400)
  await capture(page, 'skills-page.png')

  await page.getByTestId('nav-mcp').click()
  await page.getByRole('heading', { name: 'MCP 配置' }).waitFor()
  await page.getByRole('heading', { name: '给其他外部 AI 的配置提示词' }).waitFor()
  await page.locator('.ft-content').evaluate((element) => element.scrollTo(0, 0))
  await page.waitForTimeout(400)
  await capture(page, 'mcp-config-light.png')
  await resizeWindow(normal.app, page, 1164, 861)
  await page.locator('.ft-content').evaluate((element) => element.scrollTo(0, 0))
  await page.waitForTimeout(450)
  await capture(page, 'mcp-config-compact.png')

  await closeLaunch(normal)
  normal = null
} catch (error) {
  failures.push(`页面视觉采集失败：${error instanceof Error ? error.stack || error.message : String(error)}`)
}
await closeLaunch(normal)

try {
  startup = await launchDev({
    FLOWTASK_BACKEND_TEST_FAULT: JSON.stringify([{ generation: 1, delayCoreMs: 120000 }])
  })
  const page = startup.page
  await page.getByTestId('backend-gate').waitFor({ timeout: 60_000 })
  await page.getByTestId('startup-frame').waitFor()
  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid="backend-gate"]')?.getAttribute('data-phase') ===
      'starting-core',
    null,
    { timeout: 60_000 }
  )
  await resizeWindow(startup.app, page, 1440, 980)
  await startup.app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]
    if (!window) return
    if (typeof window.webContents.setBackgroundThrottling === 'function') {
      window.webContents.setBackgroundThrottling(false)
    }
    window.show()
    window.focus()
    window.moveTop()
  })
  await page.bringToFront()
  await page.waitForTimeout(700)
  report.checks.startupAnimationFrame = await page.evaluate(
    () =>
      new Promise((resolve) => {
        let settled = false
        window.requestAnimationFrame(() => {
          settled = true
          resolve(true)
        })
        window.setTimeout(() => {
          if (!settled) resolve(false)
        }, 1500)
      })
  )
  await capture(page, 'startup-rest.png')

  const frame = page.getByTestId('startup-frame')
  const box = await frame.boundingBox()
  if (!box) throw new Error('未取得启动页主框位置')
  report.checks.startupMedia = await page.evaluate(() => ({
    hoverFine: window.matchMedia('(hover: hover) and (pointer: fine)').matches,
    reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    gateClass: document.querySelector('[data-testid="backend-gate"]')?.className ?? '',
    frameBox: (() => {
      const rect = document.querySelector('[data-testid="startup-frame"]')?.getBoundingClientRect()
      return rect
        ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
        : null
    })(),
    hitAtEdge: (() => {
      const rect = document.querySelector('[data-testid="startup-frame"]')?.getBoundingClientRect()
      if (!rect) return null
      const element = document.elementFromPoint(rect.right - 3, rect.top + rect.height / 2)
      return {
        tag: element?.tagName ?? null,
        className: typeof element?.className === 'string' ? element.className : null,
        inFrame: Boolean(element?.closest('[data-testid="startup-frame"]'))
      }
    })()
  }))
  const readTilt = () =>
    page.evaluate(() => {
      const node = document.querySelector('[data-testid="startup-frame"]')
      const rootNode = document.documentElement
      const computed = node ? getComputedStyle(node).transform : ''
      return {
        rotateX: node ? node.style.getPropertyValue('--ft-startup-rx') : '',
        rotateY: node ? node.style.getPropertyValue('--ft-startup-ry') : '',
        pointerActive: node?.dataset.pointerActive ?? null,
        transform: computed,
        parallaxX: rootNode.style.getPropertyValue('--ft-startup-parallax-x'),
        parallaxY: rootNode.style.getPropertyValue('--ft-startup-parallax-y'),
        startupPointer: rootNode.dataset.startupPointer ?? null
      }
    })
  const composite = (state) => {
    const x = Number.parseFloat(state.rotateX || '0')
    const y = Number.parseFloat(state.rotateY || '0')
    return Math.hypot(x, y)
  }

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForTimeout(250)
  await page.mouse.move(box.x + box.width - 24, box.y + box.height / 2)
  await page.waitForFunction(
    () => document.querySelector('[data-testid="startup-frame"]')?.dataset.pointerActive === 'true',
    null,
    { timeout: 5_000 }
  )
  await page.waitForTimeout(180)
  const edge = await readTilt()
  report.checks.startupEdge = { ...edge, composite: composite(edge) }
  check(edge.pointerActive === 'true', '启动页轴边缘移动后未标记指针激活')
  check(composite(edge) <= 5.001, `启动页轴边缘合成角超过 5°：${composite(edge)}`)
  check(composite(edge) > 4.6, `启动页轴边缘合成角未接近 5°：${composite(edge)}`)
  check(edge.parallaxX.startsWith('-'), '启动页背景视差方向与指针方向应相反')
  await capture(page, 'startup-tilt-edge.png')

  await page.mouse.move(box.x + 28, box.y + 28)
  await page.waitForFunction(
    () => document.querySelector('[data-testid="startup-frame"]')?.dataset.pointerActive === 'true',
    null,
    { timeout: 5_000 }
  )
  await page.waitForTimeout(180)
  const corner = await readTilt()
  report.checks.startupCorner = { ...corner, composite: composite(corner) }
  check(corner.pointerActive === 'true', '启动页角落移动后未标记指针激活')
  check(composite(corner) <= 5.001, `启动页四角合成角超过 5°：${composite(corner)}`)
  check(
    Math.abs(Number.parseFloat(corner.rotateX)) > 2.5 &&
      Math.abs(Number.parseFloat(corner.rotateY)) > 2.5,
    '启动页角落未产生双轴倾斜'
  )
  await capture(page, 'startup-tilt-corner.png')

  await page.mouse.move(6, 6)
  await page.waitForFunction(
    () => {
      const node = document.querySelector('[data-testid="startup-frame"]')
      return !node || !node.dataset.pointerActive
    },
    null,
    { timeout: 5_000 }
  )
  await page.waitForTimeout(250)
  const left = await readTilt()
  report.checks.startupPointerLeave = left
  check(left.pointerActive === null && left.rotateX === '' && left.rotateY === '', '鼠标离开主框后未复位')
  check(left.parallaxX === '' && left.parallaxY === '', '鼠标离开主框后背景视差未复位')

  await page.mouse.move(box.x + box.width - 24, box.y + box.height / 2)
  await page.waitForFunction(
    () => document.querySelector('[data-testid="startup-frame"]')?.dataset.pointerActive === 'true',
    null,
    { timeout: 5_000 }
  )
  await page.waitForTimeout(250)
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.waitForFunction(
    () => {
      const node = document.querySelector('[data-testid="startup-frame"]')
      const rootNode = document.documentElement
      return (
        (!node || !node.dataset.pointerActive) &&
        (!node || !node.style.getPropertyValue('--ft-startup-ry')) &&
        !rootNode.dataset.startupPointer
      )
    },
    null,
    { timeout: 5_000 }
  )
  await page.waitForTimeout(300)
  const blurred = await readTilt()
  report.checks.startupBlur = blurred
  check(blurred.pointerActive === null && blurred.rotateY === '', '启动页失焦后未复位')

  await closeLaunch(startup)
  startup = null
} catch (error) {
  failures.push(`启动页视觉采集失败：${error instanceof Error ? error.stack || error.message : String(error)}`)
}
await closeLaunch(startup)

report.failures = failures
fs.writeFileSync(path.join(evidence, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
for (const dir of cleanupDirs) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  } catch {
    // 临时目录清理失败不影响视觉证据；目录位于系统临时区。
  }
}
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
if (failures.length > 0) process.exitCode = 1
