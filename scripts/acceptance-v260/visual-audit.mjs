/* global window, document, getComputedStyle */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from '@playwright/test'

const root = process.cwd()
const out = path.resolve('.dsh/evidence/v2.6.0/liquid-glass')
fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(out, { recursive: true })
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v260-audit-data-'))
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v260-audit-userdata-'))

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
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 920))
  await page.evaluate(async () => {
    const task = await window.flowtask.tasks.create({
      title: '液态玻璃视觉验收',
      description: '检查液态高光、壁纸与毛玻璃层次是否清晰且不干扰阅读。',
      priority: 'high',
      acceptanceCriteria: [{ content: '正文清晰且液态材质可感知' }]
    })
    await window.flowtask.tasks.create({ parentId: task.id, title: '检查浅色与深色表面' })
    await window.flowtask.tasks.create({ parentId: task.id, title: '检查设置与弹层可读性' })
    await window.flowtask.settings.updatePreferences({
      theme: 'light',
      colorPalette: 'ocean',
      glassEnabled: true,
      glassBlurPx: 16,
      wallpaper: { source: 'bundled', id: null }
    })
  })
  await page.waitForTimeout(700)
  await page.screenshot({ path: path.join(out, 'light-tasks-1440.png') })

  const light = await page.evaluate(() => {
    const card = document.querySelector('.ft-card')
    const layer = document.querySelector('.ft-liquid-layer')
    const plate = document.querySelector('.ft-glass-plate')
    return {
      theme: document.documentElement.dataset.theme,
      glass: document.documentElement.dataset.glass,
      cardBackground: card ? getComputedStyle(card).backgroundColor : null,
      cardBackgroundImage: card ? getComputedStyle(card).backgroundImage : null,
      cardShadow: card ? getComputedStyle(card).boxShadow : null,
      plateBackdrop: plate ? getComputedStyle(plate).backdropFilter : null,
      liquidAnimation: layer ? getComputedStyle(layer, '::before').animationName : null,
      cards: document.querySelectorAll('.ft-card').length,
      filteredCards: [...document.querySelectorAll('.ft-card')].filter(
        (node) => getComputedStyle(node).backdropFilter !== 'none'
      ).length
    }
  })

  await page.getByTestId('nav-settings').click()
  await page.locator('#appearance').scrollIntoViewIfNeeded()
  await page.waitForTimeout(500)
  await page.screenshot({ path: path.join(out, 'light-settings-1440.png') })

  await page.evaluate(() =>
    window.flowtask.settings.updatePreferences({ theme: 'dark', glassBlurPx: 24 })
  )
  await page.locator('#appearance').scrollIntoViewIfNeeded()
  await page.waitForTimeout(500)
  await page.screenshot({ path: path.join(out, 'dark-settings-1440.png') })
  await page.getByTestId('nav-tasks').click()
  await page.waitForTimeout(500)
  await page.screenshot({ path: path.join(out, 'dark-tasks-1440.png') })

  const dark = await page.evaluate(() => {
    const card = document.querySelector('.ft-card')
    return {
      theme: document.documentElement.dataset.theme,
      glass: document.documentElement.dataset.glass,
      cardBackground: card ? getComputedStyle(card).backgroundColor : null,
      cardBackgroundImage: card ? getComputedStyle(card).backgroundImage : null,
      rootBlur: getComputedStyle(document.documentElement).getPropertyValue('--ft-glass-blur').trim()
    }
  })

  fs.writeFileSync(
    path.join(out, 'metrics.json'),
    `${JSON.stringify({ capturedAt: new Date().toISOString(), light, dark }, null, 2)}\n`
  )
  process.stdout.write(`${JSON.stringify({ light, dark }, null, 2)}\n`)
} finally {
  await app.close().catch(() => undefined)
  fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
}
