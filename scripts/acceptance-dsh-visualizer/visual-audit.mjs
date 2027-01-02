/* global window, document, getComputedStyle */
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { chromium } from '@playwright/test'

const root = process.cwd()
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version
const evidence = path.join(root, '.dsh', 'evidence', `v${version}`, 'visualizer-ui')
const runDir = path.join(evidence, 'run')
const templateHome =
  process.env.DSH_TEMPLATE_HOME ||
  path.join(root, '.dsh', 'evidence', 'v2.6.2', 'dsh-040', 'dsh-home')
const dshExecutable = process.env.DSH_EXECUTABLE || 'D:\\dsh\\DeepSeek Harness.exe'
const dshCliPath =
  process.env.DSH_CLI_PATH ||
  'D:\\dsh\\resources\\app.asar\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function getFreePort() {
  return await new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => resolve(port))
    })
  })
}

function prepareHome() {
  fs.mkdirSync(evidence, { recursive: true })
  fs.rmSync(runDir, { recursive: true, force: true })
  fs.mkdirSync(runDir, { recursive: true })
  const dshHome = path.join(runDir, 'dsh-home')
  fs.cpSync(templateHome, dshHome, { recursive: true, verbatimSymlinks: false })
  for (const item of ['cache', 'sessions', 'storages', '.credentials.yaml']) {
    fs.rmSync(path.join(dshHome, item), { recursive: true, force: true })
  }
  const profileDir = path.join(dshHome, 'profiles', 'desktop')
  fs.rmSync(path.join(profileDir, 'node_modules'), { recursive: true, force: true })
  for (const file of ['pnpm-lock.yaml', 'pnpm-workspace.yaml']) {
    fs.rmSync(path.join(profileDir, file), { force: true })
  }
  fs.writeFileSync(
    path.join(profileDir, 'package.json'),
    JSON.stringify({
      name: 'dsh-profile-desktop',
      private: true,
      dsh: {
        profile: {
          bundles: [
            '@deepseek-ai/dsh-base',
            '@deepseek-ai/dsh-web-app',
            '@deepseek-ai/dsh-desktop-host'
          ]
        }
      },
      dependencies: {}
    }, null, 2) + '\n'
  )
  return dshHome
}

function installPlugins(dshHome) {
  for (const directory of [
    path.join(root, 'packages', 'dsh-brainstorm-plugin'),
    path.join(root, 'packages', 'dsh-visualizer-plugin'),
    path.join(root, 'scripts', 'acceptance-dsh-visualizer', 'fixture-plugin')
  ]) {
    const result = spawnSync(
      dshExecutable,
      ['--expose-internals', dshCliPath, 'plugin', '--profile', 'desktop', 'add', directory],
      {
        cwd: path.dirname(dshExecutable),
        env: { ...process.env, DSH_HOME: dshHome, ELECTRON_RUN_AS_NODE: '1' },
        encoding: 'utf8',
        timeout: 180_000,
        windowsHide: true
      }
    )
    if (result.status !== 0) {
      throw new Error(`DSH 插件安装失败：${directory}\n${result.stdout}\n${result.stderr}`)
    }
  }
}

async function launch(dshHome) {
  const userData = path.join(runDir, 'dsh-user-data')
  fs.mkdirSync(userData, { recursive: true })
  const port = await getFreePort()
  const environment = { ...process.env, DSH_HOME: dshHome, VISUALIZER_UI_AUDIT: '1' }
  delete environment.ELECTRON_RUN_AS_NODE
  const child = spawn(
    dshExecutable,
    [`--remote-debugging-port=${port}`, `--user-data-dir=${userData}`],
    {
      cwd: path.dirname(dshExecutable),
      env: environment,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: false
    }
  )
  let stderr = ''
  let stdout = ''
  child.stdout.on('data', (chunk) => {
    stdout += chunk.toString()
  })
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString()
  })
  let browser = null
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
      break
    } catch {
      await sleep(500)
    }
  }
  if (!browser) throw new Error(`无法连接隔离 DSH 的 CDP\n${stderr}`)
  let page = null
  for (let attempt = 0; attempt < 90; attempt += 1) {
    page = browser
      .contexts()
      .flatMap((context) => context.pages())
      .find((candidate) => candidate.url().startsWith('dsh-app://app/'))
    if (page) break
    await sleep(500)
  }
  if (!page) throw new Error('未找到隔离 DSH 页面')
  await page.waitForLoadState('domcontentloaded').catch(() => undefined)
  return { child, browser, page, logs: { get stdout() { return stdout }, get stderr() { return stderr } } }
}

async function stop(child) {
  if (child.exitCode !== null) return
  spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
    windowsHide: true,
    stdio: 'ignore'
  })
  await sleep(500)
}

function contrastRatio(foreground, background) {
  const parse = (value) => {
    const rgb = value.match(/rgba?\(([^)]+)\)/)
    if (rgb) {
      const parts = rgb[1].split(/[,\s/]+/).filter(Boolean).map(Number)
      return parts.slice(0, 3)
    }
    const srgb = value.match(/color\(srgb\s+([^)]+)\)/)
    if (srgb) {
      const parts = srgb[1].split(/[\s/]+/).filter(Boolean).map(Number)
      return parts.slice(0, 3).map((component) => component * 255)
    }
    return null
  }
  const luminance = (rgb) => {
    const channels = rgb.map((value) => {
      const normalized = value / 255
      return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
  }
  const fg = parse(foreground)
  const bg = parse(background)
  if (!fg || !bg) return null
  const l1 = luminance(fg)
  const l2 = luminance(bg)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

async function measureContrast(page) {
  const tokens = await page.evaluate(() => {
    const host = document.querySelector('.ftv-root')
    if (!host) return []
    const probe = document.createElement('span')
    probe.style.cssText = 'position:absolute;left:-9999px;top:-9999px;visibility:hidden'
    host.appendChild(probe)
    const pairs = [
      ['--ftv-text', '--ftv-bg'],
      ['--ftv-text', '--ftv-panel'],
      ['--ftv-text', '--ftv-raised'],
      ['--ftv-muted', '--ftv-bg'],
      ['--ftv-muted', '--ftv-panel'],
      ['--ftv-brand-text', '--ftv-soft'],
      ['--ftv-success-text', '--ftv-success-soft'],
      ['--ftv-warning-text', '--ftv-warning-soft'],
      ['--ftv-danger-text', '--ftv-danger-soft']
    ]
    const results = pairs.map(([fg, bg]) => {
      probe.style.color = `var(${fg})`
      const foreground = getComputedStyle(probe).color
      probe.style.color = `var(${bg})`
      const background = getComputedStyle(probe).color
      return { fg, bg, foreground, background }
    })
    probe.remove()
    return results
  })
  const rendered = await page.evaluate(() => {
    const selectors = [
      '.ftv-status-pill--completed',
      '.ftv-status-pill--running',
      '.ftv-status-pill--error',
      '.ftv-session__badge.is-live',
      '.ftv-session__badge.is-error',
      '.ftv-mode-badge.is-live',
      '.ftv-chip--warn',
      '.ftv-kind-mark--tool',
      '.ftv-kind-mark--assistant'
    ]
    return Array.from(document.querySelectorAll(selectors.join(','))).map((element) => {
      const style = getComputedStyle(element)
      return {
        text: (element.textContent ?? '').trim().slice(0, 24),
        className: String(element.className),
        color: style.color,
        backgroundColor: style.backgroundColor
      }
    })
  })
  return [
    ...tokens.map((sample) => ({
      kind: 'token',
      ...sample,
      ratio: contrastRatio(sample.foreground, sample.background)
    })),
    ...rendered.map((sample) => ({
      kind: 'rendered',
      ...sample,
      ratio: contrastRatio(sample.color, sample.backgroundColor)
    }))
  ].filter((sample) => typeof sample.ratio === 'number')
}

async function measureOverflow(page) {
  return page.evaluate(() => {
    const rootElement = document.querySelector('.ftv-root')
    if (!rootElement) return { error: 'root missing', overflowX: true }
    const selectors = [
      '.ftv-root',
      '.ftv-header',
      '.ftv-body',
      '.ftv-main',
      '.ftv-toolbar',
      '.ftv-view-wrap',
      '.ftv-playback',
      '.ftv-session-hero',
      '.ftv-inspector'
    ]
    const containers = selectors
      .map((selector) => rootElement.matches(selector) ? rootElement : rootElement.querySelector(selector))
      .filter(Boolean)
      .map((element) => ({
        className: element.className,
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth,
        overflowX: element.scrollWidth > element.clientWidth + 1
      }))
    const documentOverflow = document.documentElement.scrollWidth > window.innerWidth + 1
    return {
      viewportWidth: window.innerWidth,
      rootWidth: rootElement.getBoundingClientRect().width,
      documentOverflow,
      containers,
      overflowX: documentOverflow || containers.some((container) => container.overflowX)
    }
  })
}

async function capture(page, cdp, name) {
  await sleep(350)
  const file = path.join(evidence, `${name}.png`)
  let screenshotError = null
  try {
    await page.screenshot({ path: file, timeout: 15_000 })
  } catch (firstError) {
    const styleTag = await page.addStyleTag({
      content:
        '.ftv-root *, .ftv-root *::before, .ftv-root *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }'
    })
    try {
      await page.screenshot({ path: file, timeout: 20_000, animations: 'disabled' })
    } catch (secondError) {
      try {
        const shot = await cdp.send('Page.captureScreenshot', {
          format: 'png',
          fromSurface: true
        })
        fs.writeFileSync(file, Buffer.from(shot.data, 'base64'))
      } catch (cdpError) {
        screenshotError = `${String(firstError)} | ${String(secondError)} | ${String(cdpError)}`
      }
    } finally {
      await styleTag.evaluate((node) => node.remove()).catch(() => undefined)
    }
  }
  const overflow = await measureOverflow(page)
  const contrast = await measureContrast(page)
  return { name, file: path.relative(root, file), screenshotError, overflow, contrast }
}

async function setViewport(page, cdp, width, height) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false
  })
  await sleep(450)
  const actual = await page.evaluate(() => window.innerWidth)
  if (actual !== width) throw new Error(`视口宽度未生效：期望 ${width}，实际 ${actual}`)
}

async function setTheme(page, dark) {
  await page.evaluate((value) => {
    if (value) document.body.setAttribute('data-ds-dark-theme', '')
    else document.body.removeAttribute('data-ds-dark-theme')
  }, dark)
  await sleep(500)
}

const report = {
  runtime: 'isolated DSH desktop + local Visualizer plugin + UI fixture',
  screenshots: [],
  consoleErrors: [],
  overflowFailures: [],
  contrastFailures: [],
  screenshotFailures: [],
  viewportFailures: [],
  securityChecks: [],
  passed: false
}

let session = null
try {
  const isolatedHome = prepareHome()
  installPlugins(isolatedHome)
  session = await launch(isolatedHome)
  const { page } = session
  const cdp = await page.context().newCDPSession(page)
  page.on('pageerror', (error) => {
    report.consoleErrors.push(`pageerror: ${error.message}`)
  })
  page.on('console', (message) => {
    if (message.type() === 'error') report.consoleErrors.push(`console: ${message.text()}`)
  })

  await setViewport(page, cdp, 1600, 900)
  await page.getByText('DSH Visualizer', { exact: true }).first().waitFor({ timeout: 60_000 })
  await page.getByText('DSH Visualizer', { exact: true }).first().click()
  await page.getByText('执行会话', { exact: true }).first().waitFor({ timeout: 30_000 })
  await page.getByText('修复登录超时与重试策略', { exact: true }).first().waitFor({ timeout: 30_000 })
  await page.getByText('可视化验收会话', { exact: true }).first().click()
  await page.locator('.ftv-view-wrap').getByText('用户消息', { exact: true }).first()
    .waitFor({ timeout: 30_000 })
  await page.locator('.ftv-mode-badge.is-live').waitFor({ timeout: 20_000 })
  const pending = page.locator('.ftv-flow-node', { hasText: '模型响应（实时）' }).first()
  await pending.waitFor({ timeout: 20_000 })
  fs.writeFileSync(path.join(isolatedHome, 'visualizer-live-release'), 'release\n', 'utf8')
  await pending.waitFor({ state: 'detached', timeout: 30_000 })
  await page.waitForFunction(() => document.querySelectorAll('.ftv-flow-node').length === 4, null, { timeout: 30_000 })
  await sleep(700)

  report.screenshots.push(await capture(page, cdp, '01-flow-wide-light'))
  await page.locator('.ftv-flow-node').first().click()
  await page.getByText('Session 事实', { exact: true }).first().waitFor({ timeout: 10_000 })
  report.screenshots.push(await capture(page, cdp, '02-inspector-wide-light'))

  await page.getByRole('tab', { name: '时间轴' }).click()
  await page.locator('.ftv-timeline-row').first().waitFor({ timeout: 10_000 })
  report.screenshots.push(await capture(page, cdp, '03-timeline-wide-light'))

  await page.getByRole('tab', { name: '执行树' }).click()
  await page.locator('.ftv-tree-row').first().waitFor({ timeout: 10_000 })
  report.screenshots.push(await capture(page, cdp, '04-tree-wide-light'))

  await setViewport(page, cdp, 1280, 800)
  await page.getByRole('button', { name: '关闭节点详情' }).click()
  await page.getByRole('tab', { name: '流程图' }).click()
  await page.locator('.ftv-flow-node').first().waitFor({ timeout: 10_000 })
  await sleep(700)
  report.screenshots.push(await capture(page, cdp, '05-flow-mid-light'))

  await setTheme(page, true)
  report.screenshots.push(await capture(page, cdp, '06-flow-mid-dark'))
  await page.locator('.ftv-flow-node').first().click()
  await page.getByText('Session 事实', { exact: true }).first().waitFor({ timeout: 10_000 })
  report.screenshots.push(await capture(page, cdp, '07-inspector-mid-dark'))
  await page.getByRole('button', { name: '关闭节点详情' }).click()

  await setTheme(page, false)
  await setViewport(page, cdp, 1024, 800)
  await sleep(700)
  report.screenshots.push(await capture(page, cdp, '08-flow-narrow-light'))
  await page.locator('.ftv-flow-node').first().click()
  await page.getByText('Session 事实', { exact: true }).first().waitFor({ timeout: 10_000 })
  report.screenshots.push(await capture(page, cdp, '09-inspector-narrow-light'))
  await page.getByRole('button', { name: '关闭节点详情' }).click()
  await page.getByRole('tab', { name: '时间轴' }).click()
  await page.locator('.ftv-timeline-row').first().waitFor({ timeout: 10_000 })
  report.screenshots.push(await capture(page, cdp, '10-timeline-narrow-light'))

  await setViewport(page, cdp, 1600, 900)
  await setTheme(page, false)
  await page.getByPlaceholder('搜索标题、Session 或目录').fill('visualizer-fixture-artifacts-004')
  await page.locator('.ftv-session').first().click()
  await page.locator('.ftv-session-hero .ftv-surface-switch').waitFor({ timeout: 30_000 })
  await page.locator('.ftv-session-hero .ftv-surface-switch').evaluate((element) => {
    const buttons = element.querySelectorAll('button')
    buttons[1]?.click()
  })
  try {
    await page.locator('.ftv-artifact-card').first().waitFor({ timeout: 30_000 })
  } catch (error) {
    const centerText = await page.locator('.ftv-artifact-center').innerText().catch(() => '')
    const api = await page.evaluate(async () => {
      const response = await fetch('/flowtask-visualizer/api/artifacts?sessionId=visualizer-fixture-artifacts-004')
      return { status: response.status, body: (await response.text()).slice(0, 2000) }
    }).catch((reason) => ({ error: String(reason) }))
    console.error('ARTIFACT_DEBUG', centerText.slice(0, 2000), JSON.stringify(api))
    throw error
  }
  report.screenshots.push(await capture(page, cdp, '11-artifacts-wide-light'))

  await page.locator('.ftv-artifact-card', { hasText: 'report.md' }).first().click()
  await page.locator('.ftv-artifact-detail').getByText('report.md', { exact: true }).first()
    .waitFor({ timeout: 15_000 })
  report.screenshots.push(await capture(page, cdp, '12-artifact-detail-wide-light'))
  await page.getByRole('tab', { name: '预览' }).click()
  await page.locator('.ftv-artifact-markdown').getByText('发布报告 v2', { exact: true }).waitFor({ timeout: 15_000 })
  report.screenshots.push(await capture(page, cdp, '13-artifact-markdown-wide-light'))

  await page.locator('.ftv-artifact-card', { hasText: 'page.html' }).first().click()
  await page.locator('.ftv-artifact-html-frame').waitFor({ timeout: 15_000 })
  await sleep(700)
  const previewExecuted = await page.evaluate(() => Boolean(window.__artifactPreviewExecuted))
  report.securityChecks.push({
    name: 'sandboxed-html-preview-no-script',
    passed: previewExecuted === false
  })
  report.screenshots.push(await capture(page, cdp, '14-artifact-html-preview-wide-light'))

  await setViewport(page, cdp, 1024, 800)
  await sleep(600)
  report.screenshots.push(await capture(page, cdp, '15-artifacts-narrow-light'))
  await setViewport(page, cdp, 1280, 800)
  await setTheme(page, true)
  await page.locator('.ftv-artifact-card', { hasText: 'report.md' }).first().click()
  await sleep(600)
  report.screenshots.push(await capture(page, cdp, '16-artifacts-mid-dark'))

  report.consoleErrors = report.consoleErrors.filter((message) =>
    /flowtask|visualizer|slot entry crashed/i.test(message)
  )
  report.overflowFailures = report.screenshots
    .filter((shot) => shot.overflow?.overflowX)
    .map((shot) => shot.name)
  report.contrastFailures = report.screenshots
    .flatMap((shot) => shot.contrast
      .filter((sample) => sample.ratio < 4.5)
      .map((sample) => ({ shot: shot.name, ...sample })))
  report.screenshotFailures = report.screenshots
    .filter((shot) => shot.screenshotError)
    .map((shot) => ({ name: shot.name, error: shot.screenshotError }))
  const expectedViewportWidths = new Map([
    ['01-flow-wide-light', 1600],
    ['02-inspector-wide-light', 1600],
    ['03-timeline-wide-light', 1600],
    ['04-tree-wide-light', 1600],
    ['05-flow-mid-light', 1280],
    ['06-flow-mid-dark', 1280],
    ['07-inspector-mid-dark', 1280],
    ['08-flow-narrow-light', 1024],
    ['09-inspector-narrow-light', 1024],
    ['10-timeline-narrow-light', 1024],
    ['11-artifacts-wide-light', 1600],
    ['12-artifact-detail-wide-light', 1600],
    ['13-artifact-markdown-wide-light', 1600],
    ['14-artifact-html-preview-wide-light', 1600],
    ['15-artifacts-narrow-light', 1024],
    ['16-artifacts-mid-dark', 1280]
  ])
  report.viewportFailures = report.screenshots
    .filter((shot) => expectedViewportWidths.has(shot.name) &&
      shot.overflow.viewportWidth !== expectedViewportWidths.get(shot.name))
    .map((shot) => ({
      name: shot.name,
      expected: expectedViewportWidths.get(shot.name),
      actual: shot.overflow.viewportWidth
    }))
  report.passed =
    report.consoleErrors.length === 0 &&
    report.overflowFailures.length === 0 &&
    report.contrastFailures.length === 0 &&
    report.screenshotFailures.length === 0 &&
    report.viewportFailures.length === 0 &&
    report.securityChecks.every((check) => check.passed) &&
    report.screenshots.length === 16
} catch (error) {
  report.error = error instanceof Error ? error.stack : String(error)
} finally {
  if (session) {
    fs.writeFileSync(
      path.join(evidence, 'dsh-launch.log'),
      `STDOUT\n${session.logs.stdout}\nSTDERR\n${session.logs.stderr}\n`
    )
    await session.browser.close().catch(() => undefined)
    await stop(session.child)
  }
  fs.writeFileSync(path.join(evidence, 'report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8')
}

if (!report.passed) {
  console.error(report.error || `视觉验收失败：${JSON.stringify({
    consoleErrors: report.consoleErrors,
    overflowFailures: report.overflowFailures,
    contrastFailures: report.contrastFailures.slice(0, 5),
    screenshotFailures: report.screenshotFailures,
    viewportFailures: report.viewportFailures
  }, null, 2)}`)
  process.exitCode = 1
} else {
  console.log(`DSH Visualizer 视觉验收通过：${report.screenshots.length} 张截图`)
  console.log(`证据目录：${evidence}`)
}
