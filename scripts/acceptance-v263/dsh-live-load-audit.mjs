/* global window */
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { chromium } from '@playwright/test'

const root = process.cwd()
const evidence = path.join(root, '.dsh', 'evidence', 'v2.6.3', 'dsh-live')
fs.rmSync(evidence, { recursive: true, force: true })
fs.mkdirSync(evidence, { recursive: true })
const candidateHome = path.join(root, '.dsh', 'evidence', 'v2.6.3', 'dsh', 'candidate-home')
const priorUserData = path.join(root, '.dsh', 'evidence', 'v2.6.2', 'dsh-040', 'desktop-user-data')
const userDataDir = path.join(evidence, 'user-data')
if (fs.existsSync(priorUserData)) fs.cpSync(priorUserData, userDataDir, { recursive: true })
else fs.mkdirSync(userDataDir, { recursive: true })
const debugPort = 9334
const executable = 'D:\\dsh\\DeepSeek Harness.exe'
const launchEnv = { ...process.env, DSH_HOME: candidateHome }
delete launchEnv.ELECTRON_RUN_AS_NODE
let stdout = ''
let stderr = ''
const child = spawn(
  executable,
  [`--remote-debugging-port=${debugPort}`, `--user-data-dir=${userDataDir}`],
  {
    cwd: 'D:\\dsh',
    env: launchEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  }
)
child.stdout.on('data', (chunk) => {
  stdout += chunk.toString()
})
child.stderr.on('data', (chunk) => {
  stderr += chunk.toString()
})

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

let browser
let report
try {
  let connected = false
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`)
      connected = true
      break
    } catch {
      await sleep(500)
    }
  }
  if (!connected) throw new Error('无法连接隔离 DSH 的 CDP')

  let page = null
  for (let attempt = 0; attempt < 90; attempt += 1) {
    const pages = browser.contexts().flatMap((context) => context.pages())
    page = pages.find((candidate) => candidate.url().startsWith('dsh-app://app/'))
    if (page) break
    await sleep(500)
  }
  if (!page) throw new Error('未找到隔离 DSH 页面')
  await page.waitForLoadState('domcontentloaded').catch(() => undefined)

  let text = ''
  let hasEntry = false
  for (let attempt = 0; attempt < 60; attempt += 1) {
    text = await page.locator('body').innerText().catch(() => '')
    hasEntry = text.includes('FlowTask 头脑风暴')
    if (hasEntry) break
    await sleep(1000)
  }

  const boot = await page.evaluate(() => {
    const value = window.__DSH_BOOT__
    if (!value || !Array.isArray(value.entries)) return { entryCount: -1, flowtaskEntries: [] }
    return {
      entryCount: value.entries.length,
      flowtaskEntries: value.entries.filter((entry) =>
        JSON.stringify(entry).toLowerCase().includes('flowtask')
      )
    }
  })
  const hasIncompatible = text.includes('不兼容')
  const title = await page.title()
  await page.screenshot({ path: path.join(evidence, 'dsh-063-loaded.png') })
  report = {
    capturedAt: new Date().toISOString(),
    title,
    hasFlowtaskSidebarEntry: hasEntry,
    hasIncompatibleText: hasIncompatible,
    bodyExcerpt: text.slice(0, 2000),
    boot,
    pageUrl: page.url()
  }
} catch (error) {
  report = { capturedAt: new Date().toISOString(), error: String(error) }
  process.exitCode = 1
} finally {
  if (browser) await browser.close().catch(() => undefined)
  await sleep(300)
  spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
  fs.writeFileSync(path.join(evidence, 'dsh-main.stdout.txt'), stdout)
  fs.writeFileSync(path.join(evidence, 'dsh-main.stderr.txt'), stderr)
  fs.writeFileSync(path.join(evidence, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
}
if (!report?.hasFlowtaskSidebarEntry || report?.hasIncompatibleText) process.exitCode = 1
