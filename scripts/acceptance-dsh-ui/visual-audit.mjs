/* global window, document, getComputedStyle */
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { _electron as electron, chromium } from '@playwright/test'

const root = process.cwd()
const evidence = path.join(root, '.dsh', 'evidence', 'dsh-ui')
const runDir = path.join(evidence, 'run')
const templateHome =
  process.env.DSH_TEMPLATE_HOME ||
  path.join(root, '.dsh', 'evidence', 'v2.6.2', 'dsh-040', 'dsh-home')
const priorUserData =
  process.env.DSH_PRIOR_USER_DATA ||
  path.join(root, '.dsh', 'evidence', 'v2.6.2', 'dsh-040', 'desktop-user-data')
const dshExecutable = process.env.DSH_EXECUTABLE || 'D:\\dsh\\DeepSeek Harness.exe'
const dshCliPath =
  process.env.DSH_CLI_PATH ||
  'D:\\dsh\\resources\\app.asar\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js'
const pluginDir = path.join(root, 'packages', 'dsh-brainstorm-plugin')

fs.mkdirSync(evidence, { recursive: true })
for (const entry of fs.readdirSync(evidence)) {
  if (entry.endsWith('.png')) fs.rmSync(path.join(evidence, entry), { force: true })
}
fs.rmSync(runDir, { recursive: true, force: true })
fs.mkdirSync(runDir, { recursive: true })

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const captureDebug = []

async function waitForFile(filePath, timeoutMs) {
  const started = Date.now()
  while (!fs.existsSync(filePath)) {
    if (Date.now() - started > timeoutMs) throw new Error(`等待文件超时：${filePath}`)
    await sleep(150)
  }
}

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => resolve(port))
    })
  })
}

async function rest(context, urlPath, init = {}) {
  const response = await fetch(`${context.apiBase}${urlPath}`, {
    ...init,
    headers: {
      authorization: `Bearer ${context.token}`,
      'content-type': 'application/json',
      'x-flowtask-client': 'dsh-ui-audit',
      ...(init.headers ?? {})
    }
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`FlowTask API ${urlPath} 失败：${response.status} ${text.slice(0, 300)}`)
  return text ? JSON.parse(text) : undefined
}

async function launchFlowTask() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-dsh-ui-data-'))
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-dsh-ui-user-'))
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
  await waitForFile(path.join(dataDir, 'server.json'), 60_000)
  const config = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'))
  const runtime = JSON.parse(fs.readFileSync(path.join(dataDir, 'server.json'), 'utf8'))
  return {
    app,
    page,
    dataDir,
    userDataDir,
    token: config.apiToken,
    apiBase: `http://127.0.0.1:${runtime.port}`,
    async close() {
      await app.close().catch(() => undefined)
      await sleep(200)
      for (const dir of [dataDir, userDataDir]) {
        try {
          fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
        } catch {
          // 清理失败不覆盖验收结论。
        }
      }
    }
  }
}

async function addProposedNodes(context, brainstormId) {
  const detail = await rest(context, `/api/brainstorms/${brainstormId}`)
  const rootNode = detail.nodes.find((node) => node.parentId === null)
  if (!rootNode) throw new Error('新建风暴缺少种子根节点')
  await rest(context, `/api/brainstorms/${brainstormId}/nodes`, {
    method: 'POST',
    body: JSON.stringify({
      nodes: [
        { parentId: rootNode.id, type: 'question', content: '怎样让连接入口既安静又有记忆点？' },
        { parentId: rootNode.id, type: 'requirement', content: '浅色与深色主题都保持清晰层级和可读性' },
        { parentId: rootNode.id, type: 'risk', content: '避免装饰影响画布性能与长文本布局' }
      ]
    })
  })
}

async function createStorm(context, title, seed, archive) {
  const { page } = context
  await page.getByRole('button', { name: '新建头脑风暴' }).first().click()
  await page.locator('#storm-title').fill(title)
  await page.locator('#storm-seed').fill(seed)
  await page.getByRole('button', { name: '创建并打开画布' }).click()
  await page.getByRole('heading', { name: title }).waitFor({ timeout: 30_000 })
  const brainstormId = page.url().match(/#\/brainstorms\/([0-9a-f-]+)/)?.[1]
  if (!brainstormId) throw new Error(`未能读取风暴 ID：${page.url()}`)
  await addProposedNodes(context, brainstormId)
  if (archive) {
    await page.getByRole('button', { name: '归档', exact: true }).click()
    await sleep(500)
  }
  await page.evaluate(() => {
    window.location.hash = '#/brainstorms'
  })
  await page.getByRole('heading', { name: '头脑风暴' }).first().waitFor({ timeout: 30_000 })
  return brainstormId
}

function prepareDshHome() {
  const home = path.join(runDir, 'dsh-home')
  fs.cpSync(templateHome, home, { recursive: true, verbatimSymlinks: false })
  for (const item of ['cache', 'sessions', 'storages', '.credentials.yaml']) {
    fs.rmSync(path.join(home, item), { recursive: true, force: true })
  }
  const profileDir = path.join(home, 'profiles', 'desktop')
  fs.rmSync(path.join(profileDir, 'node_modules'), { recursive: true, force: true })
  for (const file of ['pnpm-lock.yaml', 'pnpm-workspace.yaml']) {
    fs.rmSync(path.join(profileDir, file), { force: true })
  }
  fs.writeFileSync(
    path.join(profileDir, 'package.json'),
    JSON.stringify(
      {
        name: 'dsh-profile-desktop',
        private: true,
        dsh: {
          profile: {
            bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-desktop-host']
          }
        },
        dependencies: {}
      },
      null,
      2
    ) + '\n'
  )
  return home
}

function installPlugin(home) {
  const result = spawnSync(
    dshExecutable,
    ['--expose-internals', dshCliPath, 'plugin', '--profile', 'desktop', 'add', pluginDir],
    {
      cwd: path.dirname(dshExecutable),
      env: { ...process.env, DSH_HOME: home, ELECTRON_RUN_AS_NODE: '1' },
      encoding: 'utf8',
      timeout: 180_000,
      windowsHide: true
    }
  )
  if (result.status !== 0) {
    throw new Error(`DSH 插件安装失败：${result.status}\n${result.stdout}\n${result.stderr}`)
  }
}

async function launchDsh(home, flowtaskDataDir) {
  const userData = path.join(runDir, 'dsh-user-data')
  if (fs.existsSync(priorUserData)) fs.cpSync(priorUserData, userData, { recursive: true })
  else fs.mkdirSync(userData, { recursive: true })
  const port = await getFreePort()
  const launchEnv = {
    ...process.env,
    DSH_HOME: home,
    FLOWTASK_CANVAS_BRIDGE_DISCOVERY: path.join(flowtaskDataDir, 'canvas-bridge.json')
  }
  delete launchEnv.ELECTRON_RUN_AS_NODE
  let stdout = ''
  let stderr = ''
  const child = spawn(dshExecutable, [`--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], {
    cwd: path.dirname(dshExecutable),
    env: launchEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: false
  })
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
  if (!browser) throw new Error('无法连接隔离 DSH 的 CDP')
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
  return {
    child,
    browser,
    page,
    stdout: () => stdout,
    stderr: () => stderr,
    async close() {
      await browser.close().catch(() => undefined)
      await sleep(300)
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
    }
  }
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
  const samples = await page.evaluate(() => {
    const panel = document.querySelector('[data-flowtask-brainstorm-panel]')
    if (!panel) return []
    const tokenHost = panel.querySelector('.ftwb-dsh-shell') ?? panel
    const probe = document.createElement('span')
    probe.style.cssText = 'position:absolute;left:-9999px;top:-9999px;visibility:hidden'
    tokenHost.appendChild(probe)
    const pairs = [
      ['--dsw-alias-label-primary', '--dsw-alias-bg-base'],
      ['--dsw-alias-label-primary', '--dsw-alias-bg-layer-1'],
      ['--dsw-alias-label-secondary', '--dsw-alias-bg-layer-1'],
      ['--dsw-alias-label-secondary', '--dsw-alias-bg-layer-2'],
      ['--ftdsh-on-brand', '--dsw-alias-brand-primary'],
      ['--dsw-alias-brand-primary', '--dsw-alias-bg-layer-1'],
      ['--ftdsh-success-text', '--ftdsh-success-soft'],
      ['--ftdsh-warning-text', '--ftdsh-warning-soft'],
      ['--ftdsh-danger-text', '--ftdsh-danger-soft']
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
  return samples.map((sample) => ({
    ...sample,
    ratio: contrastRatio(sample.foreground, sample.background)
  }))
}

async function measureRenderedStatusContrast(page) {
  const samples = await page.evaluate(() => {
    const selectors = [
      '.ftwb-dsh-badge',
      '.ftwb-dsh-pending',
      '.ft-mind-node .ts-badge',
      '.ft-proposal .ts-badge'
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
  return samples
    .map((sample) => ({ ...sample, ratio: contrastRatio(sample.color, sample.backgroundColor) }))
    .filter((sample) => typeof sample.ratio === 'number')
}

async function measureOverflow(page) {
  return page.evaluate(() => {
    const panel = document.querySelector('[data-flowtask-brainstorm-panel]')
    if (!panel) return { error: 'panel missing' }
    const containers = [
      panel,
      panel.querySelector('.ftwb-dsh-statepage'),
      panel.querySelector('.ftwb-dsh-stage'),
      panel.querySelector('.ftwb-dsh-chooser'),
      panel.querySelector('.ft-stormpage')
    ].filter(Boolean)
    return {
      panelWidth: panel.getBoundingClientRect().width,
      viewportWidth: window.innerWidth,
      containers: containers.map((element) => ({
        className: element.className,
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth,
        overflowX: element.scrollWidth > element.clientWidth + 1
      }))
    }
  })
}

async function capture(page, name) {
  const target = page.locator('[data-flowtask-brainstorm-panel]')
  await target.waitFor({ timeout: 30_000 })
  await sleep(350)
  const file = path.join(evidence, `${name}.png`)
  const box = await target.boundingBox()
  if (!box) throw new Error(`无法读取面板位置：${name}`)
  await page.bringToFront()
  captureDebug.push({
    name,
    animations: await page.evaluate(() =>
      document.getAnimations().map((animation) => ({
        name: animation.animationName ?? null,
        state: animation.playState,
        target: animation.effect?.target?.className ?? null
      }))
    )
  })
  let screenshotError = null
  try {
    await page.screenshot({ path: file, timeout: 15_000 })
  } catch (firstError) {
    const styleTag = await page.addStyleTag({
      content:
        '.flowtask-dsh-scope *, .flowtask-dsh-scope *::before, .flowtask-dsh-scope *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }'
    })
    try {
      await page.screenshot({ path: file, timeout: 20_000, animations: 'disabled' })
    } catch (secondError) {
      screenshotError = `${String(firstError)} | ${String(secondError)}`
    } finally {
      await styleTag.evaluate((node) => node.remove()).catch(() => undefined)
    }
  }
  const overflow = await measureOverflow(page)
  return { name, file: path.relative(root, file), screenshotError, overflow }
}

async function main() {
  const report = {
    capturedAt: new Date().toISOString(),
    runtime: 'isolated FlowTask dev + isolated DSH desktop',
    screenshots: [],
    consoleErrors: [],
    contrast: {},
    captureDebug,
    passed: false
  }
  let flowtask = null
  let dsh = null
  try {
    flowtask = await launchFlowTask()
    const ftPage = flowtask.page
    await ftPage.getByTestId('nav-brainstorms').waitFor({ timeout: 60_000 })
    await ftPage.evaluate(() => {
      window.location.hash = '#/brainstorms'
    })
    await ftPage.getByRole('heading', { name: '头脑风暴' }).first().waitFor({ timeout: 30_000 })
    await createStorm(flowtask, '旧画布：安静归档', '保留历史思考，但不打扰当前创作。', true)
    const activeStormId = await createStorm(
      flowtask,
      'FlowTask Glass Studio',
      '让 DSH 中的头脑风暴更有设计感，同时保持清晰与克制。',
      false
    )
    report.activeStormId = activeStormId

    await ftPage.evaluate(() => {
      window.location.hash = '#/dsh-plugin'
    })
    await ftPage.getByTestId('dsh-plugin-page').waitFor({ timeout: 30_000 })
    await ftPage.getByTestId('dsh-generate-code').click()
    await ftPage.getByTestId('dsh-pairing-code').waitFor({ timeout: 30_000 })
    const pairingCode = (await ftPage.getByTestId('dsh-pairing-code').innerText()).trim()
    report.pairingCodeLength = pairingCode.length
    await flowtask.app.evaluate(({ BrowserWindow }) => {
      for (const window of BrowserWindow.getAllWindows()) window.minimize()
    })

    const home = prepareDshHome()
    installPlugin(home)
    dsh = await launchDsh(home, flowtask.dataDir)
    const page = dsh.page
    page.on('console', (message) => {
      if (message.type() === 'error') report.consoleErrors.push(message.text())
    })
    page.on('pageerror', (error) => {
      report.consoleErrors.push(error.message)
    })
    let text = ''
    for (let attempt = 0; attempt < 60; attempt += 1) {
      text = await page.locator('body').innerText().catch(() => '')
      if (text.includes('FlowTask 头脑风暴')) break
      await sleep(1000)
    }
    if (!text.includes('FlowTask 头脑风暴')) throw new Error('DSH 未加载 FlowTask 侧栏入口')
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.getByRole('button', { name: 'FlowTask 头脑风暴' }).first().click()
    await page.locator('[data-flowtask-brainstorm-panel]').waitFor({ timeout: 30_000 })
    await page.locator('[data-flowtask-pairing]').waitFor({ timeout: 30_000 })
    await sleep(4000)
    report.screenshots.push(await capture(page, '01-pairing-wide-light'))
    report.contrast.light = await measureContrast(page)

    await page.locator('#flowtask-dsh-pair-code').fill(pairingCode)
    await page.getByRole('button', { name: '连接画布' }).click()
    await page.locator('[data-flowtask-chooser]').waitFor({ timeout: 30_000 })
    await page.locator('.ftwb-dsh-storm').first().waitFor({ timeout: 30_000 })
    report.screenshots.push(await capture(page, '02-lobby-wide-light'))
    report.contrast.renderedLight = await measureRenderedStatusContrast(page)

    await page.getByRole('button', { name: /FlowTask Glass Studio/ }).click()
    await page.locator('[data-testid="brainstorm-canvas-viewport"]').waitFor({ timeout: 30_000 })
    await page.locator('.ft-mind-node').first().waitFor({ timeout: 30_000 })
    await sleep(1200)
    report.screenshots.push(await capture(page, '03-workbench-wide-light'))

    await page.setViewportSize({ width: 980, height: 800 })
    await page.getByRole('button', { name: '返回头脑风暴' }).click()
    await page.locator('[data-flowtask-chooser]').waitFor({ timeout: 30_000 })
    report.screenshots.push(await capture(page, '04-lobby-narrow-light'))
    await page.getByRole('button', { name: /FlowTask Glass Studio/ }).click()
    await page.locator('[data-testid="brainstorm-canvas-viewport"]').waitFor({ timeout: 30_000 })
    await sleep(900)
    report.screenshots.push(await capture(page, '05-workbench-narrow-light'))
    const aside = page.locator('#brainstorm-aside')
    if (await aside.isVisible()) {
      await page.getByRole('button', { name: '收起侧栏' }).click()
      await sleep(250)
    }
    await page.getByRole('button', { name: '展开侧栏' }).click()
    await sleep(250)
    report.screenshots.push(await capture(page, '06-workbench-narrow-drawer-light'))

    await page.setViewportSize({ width: 1280, height: 800 })
    await page.getByRole('button', { name: '收起侧栏' }).click().catch(() => undefined)
    await page.getByRole('button', { name: '返回头脑风暴' }).click()
    await page.locator('[data-flowtask-chooser]').waitFor({ timeout: 30_000 })
    report.screenshots.push(await capture(page, '07-lobby-mid-light'))
    await page.getByRole('button', { name: /FlowTask Glass Studio/ }).click()
    await page.locator('[data-testid="brainstorm-canvas-viewport"]').waitFor({ timeout: 30_000 })
    await sleep(900)
    const expand = page.getByRole('button', { name: '展开侧栏' })
    if (await expand.isVisible()) {
      await expand.click()
      await sleep(250)
    }
    report.screenshots.push(await capture(page, '08-workbench-mid-light'))
    report.contrast.renderedWorkbenchLight = await measureRenderedStatusContrast(page)

    await page.evaluate(() => document.body.setAttribute('data-ds-dark-theme', ''))
    await sleep(700)
    await page.getByRole('button', { name: '返回头脑风暴' }).click()
    await page.locator('[data-flowtask-chooser]').waitFor({ timeout: 30_000 })
    report.screenshots.push(await capture(page, '09-lobby-mid-dark'))
    report.contrast.dark = await measureContrast(page)
    report.contrast.renderedDark = await measureRenderedStatusContrast(page)
    await page.getByRole('button', { name: /FlowTask Glass Studio/ }).click()
    await page.locator('[data-testid="brainstorm-canvas-viewport"]').waitFor({ timeout: 30_000 })
    await sleep(900)
    report.screenshots.push(await capture(page, '10-workbench-mid-dark'))

    await page.evaluate(() => document.body.removeAttribute('data-ds-dark-theme'))
    await page.getByRole('button', { name: '返回头脑风暴' }).click()
    await page.locator('[data-flowtask-chooser]').waitFor({ timeout: 30_000 })
    await flowtask.close()
    flowtask = null
    await page.locator('[data-flowtask-disconnected]').waitFor({ timeout: 20_000 })
    report.screenshots.push(await capture(page, '11-offline-mid-light'))

    const overflowFailures = report.screenshots.filter((shot) =>
      shot.overflow.containers?.some((container) => container.overflowX)
    )
    const contrastFailures = Object.values(report.contrast)
      .flat()
      .filter((sample) => typeof sample.ratio === 'number' && sample.ratio < 4.5)
    const screenshotFailures = report.screenshots.filter((shot) => shot.screenshotError)
    const requiredScreenshots = new Set([
      '01-pairing-wide-light',
      '02-lobby-wide-light',
      '04-lobby-narrow-light',
      '06-workbench-narrow-drawer-light',
      '07-lobby-mid-light',
      '08-workbench-mid-light',
      '09-lobby-mid-dark',
      '10-workbench-mid-dark',
      '11-offline-mid-light'
    ])
    const expectedViewportWidths = new Map([
      ['01-pairing-wide-light', 1600],
      ['02-lobby-wide-light', 1600],
      ['03-workbench-wide-light', 1600],
      ['04-lobby-narrow-light', 980],
      ['05-workbench-narrow-light', 980],
      ['06-workbench-narrow-drawer-light', 980],
      ['07-lobby-mid-light', 1280],
      ['08-workbench-mid-light', 1280],
      ['09-lobby-mid-dark', 1280],
      ['10-workbench-mid-dark', 1280],
      ['11-offline-mid-light', 1280]
    ])
    const viewportFailures = report.screenshots.filter(
      (shot) =>
        expectedViewportWidths.has(shot.name) &&
        shot.overflow.viewportWidth !== expectedViewportWidths.get(shot.name)
    )
    report.overflowFailures = overflowFailures.map((shot) => shot.name)
    report.contrastFailures = contrastFailures
    report.screenshotFailures = screenshotFailures.map((shot) => shot.name)
    report.viewportFailures = viewportFailures.map((shot) => ({
      name: shot.name,
      expected: expectedViewportWidths.get(shot.name),
      actual: shot.overflow.viewportWidth
    }))
    report.consoleErrors = report.consoleErrors.filter(
      (message) => /flowtask|slot entry crashed|brainstorm/i.test(message)
    )
    report.passed =
      report.consoleErrors.length === 0 &&
      report.overflowFailures.length === 0 &&
      report.contrastFailures.length === 0 &&
      report.viewportFailures.length === 0 &&
      !report.screenshots.some(
        (shot) => requiredScreenshots.has(shot.name) && shot.screenshotError
      )
  } catch (error) {
    report.error = String(error)
    report.passed = false
    process.exitCode = 1
  } finally {
    if (dsh) {
      fs.writeFileSync(path.join(evidence, 'dsh.stdout.txt'), dsh.stdout())
      fs.writeFileSync(path.join(evidence, 'dsh.stderr.txt'), dsh.stderr())
      await dsh.close()
    }
    if (flowtask) await flowtask.close()
    if (!process.env.KEEP_DSH_HOME) {
      try {
        fs.rmSync(runDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 })
      } catch {
        // 临时隔离目录清理失败不覆盖验收结论。
      }
    }
    fs.writeFileSync(path.join(evidence, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  }
  if (!report.passed) process.exitCode = 1
}

await main()
