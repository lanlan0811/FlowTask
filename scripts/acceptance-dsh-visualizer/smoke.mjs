import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { chromium } from '@playwright/test'

const root = process.cwd()
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version
const evidence = path.join(root, '.dsh', 'evidence', `v${version}`, 'visualizer-smoke')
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

const dshHome = prepareHome()
installPlugins(dshHome)
const { child, browser, page, logs } = await launch(dshHome)
const errors = []
page.on('pageerror', (error) => {
  errors.push(`pageerror: ${error.message}`)
  console.log(`PAGEERROR ${error.message}`)
})
page.on('console', (message) => {
  if (message.type() === 'error') {
    errors.push(`console: ${message.text()}`)
    console.log(`CONSOLE ${message.text()}`)
  }
})

try {
  await page.getByText('DSH Visualizer', { exact: true }).first().waitFor({ timeout: 60_000 })
  await page.getByText('DSH Visualizer', { exact: true }).first().click()
  await page.getByText('执行会话', { exact: true }).first().waitFor({ timeout: 30_000 })
  await page.getByText('可视化验收会话', { exact: true }).first().waitFor({ timeout: 30_000 })
  await page.getByText('可视化验收会话', { exact: true }).first().click()
  await page.locator('.ftv-view-wrap').getByText('用户消息', { exact: true }).first()
    .waitFor({ timeout: 30_000 })
  await page.locator('.ftv-mode-badge.is-live').waitFor({ timeout: 20_000 })
  const pending = page.locator('.ftv-flow-node', { hasText: '模型响应（实时）' }).first()
  await pending.waitFor({ timeout: 20_000 })
  fs.writeFileSync(path.join(dshHome, 'visualizer-live-release'), 'release\n', 'utf8')
  await pending.waitFor({ state: 'detached', timeout: 30_000 })
  const liveNodeCount = await page.locator('.ftv-flow-node').count()
  if (liveNodeCount !== 4) {
    throw new Error(`实时流提交后流程图节点数应为 4，实际为 ${liveNodeCount}`)
  }
  try {
    await page.screenshot({
      path: path.join(evidence, 'visualizer-page.png'),
      fullPage: false,
      timeout: 15_000
    })
  } catch (error) {
    console.log(`截图未完成，不影响 DOM 验收：${error instanceof Error ? error.message : String(error)}`)
  }
  await page.locator('.ftv-flow-node').first().click()
  await page.getByText('Session 事实', { exact: true }).first().waitFor({ timeout: 10_000 })
  await page.getByRole('tab', { name: '时间轴' }).click()
  await page.locator('.ftv-timeline-row').first().waitFor({ timeout: 10_000 })
  await page.getByRole('tab', { name: '执行树' }).click()
  await page.locator('.ftv-tree-row').first().waitFor({ timeout: 10_000 })
  const bodyText = await page.locator('body').innerText()
  if (!bodyText.includes('DSH Visualizer') || !bodyText.includes('执行会话')) {
    throw new Error('Visualizer 页面未显示预期内容')
  }
  const artifactResult = await page.evaluate(async () => {
    const base = '/flowtask-visualizer/api'
    const listResponse = await fetch(`${base}/artifacts?sessionId=visualizer-fixture-artifacts-004`)
    const list = await listResponse.json()
    const report = list.artifacts?.find((item) => item.name === 'report.md')
    if (!report) return { ok: false, reason: 'missing-report-artifact', listStatus: listResponse.status, list }
    const reportPreview = await fetch(`${base}/artifacts/${encodeURIComponent(report.id)}/preview`).then((response) => response.json())
    const page = list.artifacts.find((item) => item.name === 'page.html')
    const pagePreview = page
      ? await fetch(`${base}/artifacts/${encodeURIComponent(page.id)}/preview`).then((response) => response.json())
      : null
    return {
      ok: true,
      total: list.total,
      reportId: report.id,
      reportSourceAgent: report.sourceAgentId,
      reportPreview: reportPreview.preview,
      pagePreview: pagePreview?.preview
    }
  })
  if (!artifactResult.ok) {
    throw new Error(`Artifact Center 冒烟失败：${JSON.stringify(artifactResult)}`)
  }
  if (artifactResult.total < 4) {
    throw new Error(`Artifact Center 至少应索引 4 个文件产物，实际为 ${artifactResult.total}`)
  }
  if (!artifactResult.reportSourceAgent ||
      !String(artifactResult.reportPreview?.text ?? '').includes('发布报告 v2') ||
      String(artifactResult.reportPreview?.text ?? '').includes('fixture-secret')) {
    throw new Error('Artifact 来源或脱敏预览不符合预期')
  }
  if (String(artifactResult.pagePreview?.html ?? '').includes('parent.__artifactPreviewExecuted')) {
    throw new Error('HTML 预览未移除脚本内容')
  }
  const pluginErrors = errors.filter((message) =>
    /flowtask|visualizer|slot entry crashed/i.test(message)
  )
  if (pluginErrors.length > 0) {
    throw new Error(`插件控制台错误：\n${pluginErrors.join('\n')}`)
  }
  console.log('DSH Visualizer 已加载，页面文本与截图已保存。')
  console.log(`证据目录：${evidence}`)
} finally {
  fs.writeFileSync(
    path.join(evidence, 'dsh-launch.log'),
    `STDOUT\n${logs.stdout}\nSTDERR\n${logs.stderr}\n`
  )
  await browser.close().catch(() => undefined)
  await stop(child)
}

const restarted = await launch(dshHome)
try {
  const restartPage = restarted.page
  await restartPage.getByText('DSH Visualizer', { exact: true }).first().waitFor({ timeout: 60_000 })
  const persisted = await restartPage.evaluate(async () => {
    const base = '/flowtask-visualizer/api'
    const listResponse = await fetch(`${base}/artifacts?sessionId=visualizer-fixture-artifacts-004`)
    const list = await listResponse.json()
    const report = list.artifacts?.find((item) => item.name === 'report.md')
    const preview = report
      ? await fetch(`${base}/artifacts/${encodeURIComponent(report.id)}/preview`).then((response) => response.json())
      : null
    return { status: listResponse.status, total: list.total, report: Boolean(report), preview: preview?.preview }
  })
  if (persisted.status !== 200 || persisted.total < 4 || !persisted.report ||
      !String(persisted.preview?.text ?? '').includes('发布报告 v2') ||
      String(persisted.preview?.text ?? '').includes('fixture-secret')) {
    throw new Error(`DSH 重启后 Artifact 索引恢复失败：${JSON.stringify(persisted)}`)
  }
  console.log('DSH 重启后 Artifact 索引与脱敏预览保持可恢复。')
} finally {
  fs.writeFileSync(
    path.join(evidence, 'dsh-launch-restart.log'),
    `STDOUT\n${restarted.logs.stdout}\nSTDERR\n${restarted.logs.stderr}\n`
  )
  await restarted.browser.close().catch(() => undefined)
  await stop(restarted.child)
}
