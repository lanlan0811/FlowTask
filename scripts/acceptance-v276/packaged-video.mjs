#!/usr/bin/env node
/* global document, window */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from '@playwright/test'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version
const exe = path.join(root, 'apps', 'desktop', 'release', 'win-unpacked', '简程 FlowTask.exe')
const fixture = path.join(
  root,
  'apps',
  'desktop',
  'src',
  'main',
  '__tests__',
  'fixtures',
  'appearance',
  'sample.mp4'
)
const outDir = path.join(root, '.dsh', 'evidence', `v${version}`, 'packaged-video')
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-packaged-video-data-'))
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-packaged-video-user-'))
const checks = []
const failures = []
const consoleErrors = []
let current = null

function check(name, condition, message) {
  checks.push({ name, passed: Boolean(condition) })
  if (!condition) failures.push(message)
}

async function closeCurrent() {
  if (!current) return
  await current.app.close().catch(() => undefined)
  current = null
}

async function launch() {
  const app = await electron.launch({
    executablePath: exe,
    args: ['--disable-gpu', `--user-data-dir=${userDataDir}`],
    cwd: root,
    env: {
      ...process.env,
      FLOWTASK_DATA_DIR: dataDir,
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true'
    }
  })
  const page = await app.firstWindow({ timeout: 60_000 })
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('pageerror', (error) => consoleErrors.push(error.message))
  await page.getByTestId('nav-settings').waitFor({ timeout: 60_000 })
  await page.getByRole('heading', { name: /任务/ }).first().waitFor({ timeout: 60_000 })
  current = { app, page }
  return current
}

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

try {
  check('executable-exists', fs.existsSync(exe), `找不到打包程序：${exe}`)
  const first = await launch()
  await first.page.getByTestId('nav-settings').click()
  await first.page.locator('#appearance').scrollIntoViewIfNeeded()
  await first.app.evaluate(({ dialog }, filePath) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] })
  }, fixture)
  await first.page.getByTestId('wallpaper-import-button').click()
  const option = first.page.getByRole('radio', { name: /MP4 视频/ })
  await option.waitFor({ timeout: 60_000 })
  check('packaged-import-selected', await option.isChecked(), '打包态导入后未选中 MP4 视频')
  const video = first.page.getByTestId('appearance-wallpaper-video')
  await video.waitFor({ timeout: 30_000 })
  await first.page.waitForFunction(
    () => document.querySelector('[data-testid="appearance-wallpaper-video"]')?.getAttribute('data-playing') === 'true',
    undefined,
    { timeout: 30_000 }
  )
  const media = await video.evaluate((element) => ({
    muted: element.muted,
    loop: element.loop,
    controls: element.controls,
    paused: element.paused,
    currentTime: element.currentTime
  }))
  check(
    'packaged-video-playing',
    media.muted && media.loop && !media.controls && !media.paused && media.currentTime > 0,
    `打包态视频未按预期静音循环播放：${JSON.stringify(media)}`
  )
  const range = await first.page.evaluate(async () => {
    const catalog = await window.flowtask.appearance.catalog({})
    const url = catalog.effective.wallpaper?.imageUrl
    if (!url) return null
    const response = await fetch(url, { headers: { Range: 'bytes=0-99' } })
    return {
      status: response.status,
      contentRange: response.headers.get('content-range'),
      length: (await response.arrayBuffer()).byteLength
    }
  })
  check(
    'packaged-range-206',
    range?.status === 206 && range.length === 100 && /^bytes 0-99\/\d+$/.test(range.contentRange ?? ''),
    `打包态视频 Range 响应异常：${JSON.stringify(range)}`
  )
  await first.page.screenshot({ path: path.join(outDir, 'video-playing.png') })
  await closeCurrent()

  const second = await launch()
  const videoAfterRestart = second.page.getByTestId('appearance-wallpaper-video')
  await videoAfterRestart.waitFor({ timeout: 45_000 })
  await second.page.waitForFunction(
    () => document.querySelector('[data-testid="appearance-wallpaper-video"]')?.getAttribute('data-playing') === 'true',
    undefined,
    { timeout: 45_000 }
  )
  check('packaged-restart-playing', true, '打包态重启后视频未恢复播放')
  await second.page.getByTestId('nav-settings').click()
  await second.page.locator('#appearance').scrollIntoViewIfNeeded()
  const optionAfterRestart = second.page.getByRole('radio', { name: /MP4 视频/ })
  await optionAfterRestart.waitFor()
  check('packaged-restart-selection', await optionAfterRestart.isChecked(), '打包态重启后未保留视频选择')
  const wallpaperId = await optionAfterRestart.getAttribute('value')
  await second.page.getByTestId(`wallpaper-delete-${wallpaperId}`).click()
  await second.page.getByRole('button', { name: '确认删除' }).click()
  await optionAfterRestart.waitFor({ state: 'detached', timeout: 30_000 })
  await second.page.getByTestId('appearance-wallpaper-video').waitFor({ state: 'detached' })
  await second.page.locator('html[data-wallpaper="active"]').waitFor({ timeout: 30_000 })
  await second.page.screenshot({ path: path.join(outDir, 'video-deleted-fallback.png') })
  check('packaged-delete-fallback', true, '打包态删除当前视频后未回退')
  await closeCurrent()

  const third = await launch()
  await third.page.getByTestId('nav-settings').click()
  await third.page.locator('#appearance').scrollIntoViewIfNeeded()
  check(
    'packaged-delete-persisted',
    (await third.page.getByRole('radio', { name: /MP4 视频/ }).count()) === 0,
    '打包态重启后被删除的视频重新出现'
  )
  const importedDir = path.join(dataDir, 'appearance', 'imported')
  const remaining = fs.existsSync(importedDir)
    ? fs.readdirSync(importedDir).filter((name) => name.endsWith('.mp4'))
    : []
  check(
    'packaged-delete-cleanup',
    remaining.length === 0,
    `打包态删除后仍残留 MP4：${remaining.join(', ')}`
  )
  await closeCurrent()
  check(
    'no-console-errors',
    consoleErrors.length === 0,
    `打包态出现 console error：${consoleErrors.join(' | ')}`
  )
} catch (error) {
  failures.push(`打包态视频验收异常：${error instanceof Error ? error.stack ?? error.message : String(error)}`)
} finally {
  await closeCurrent()
  fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
}

const report = {
  capturedAt: new Date().toISOString(),
  version,
  executable: path.relative(root, exe).replaceAll('\\', '/'),
  checks,
  failures,
  consoleErrors
}
fs.writeFileSync(path.join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
if (failures.length > 0) process.exit(1)
