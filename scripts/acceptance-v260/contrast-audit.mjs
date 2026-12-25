/* global window, document, getComputedStyle */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Transformer } from '@napi-rs/image'
import { _electron as electron } from '@playwright/test'

const root = process.cwd()
const out = path.resolve('.dsh/evidence/v2.6.0/contrast')
fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(out, { recursive: true })
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v260-contrast-data-'))
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v260-contrast-userdata-'))
const wallDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v260-contrast-walls-'))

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

function parseRgb(input) {
  const rgb = input.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/)
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
  const srgb = input.match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/)
  if (srgb) return [srgb[1], srgb[2], srgb[3]].map((value) => Math.round(Number(value) * 255))
  throw new Error(`无法解析颜色: ${input}`)
}

function luminance([r, g, b]) {
  const values = [r, g, b].map((channel) => {
    const value = channel / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * values[0] + 0.7152 * values[1] + 0.0722 * values[2]
}

function contrast(foreground, background) {
  const a = luminance(parseRgb(foreground))
  const b = luminance(background)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

function medianColor(pixels, width, height, x, y, w, h) {
  const colors = []
  const yEnd = Math.min(height, Math.floor(y + h))
  const xEnd = Math.min(width, Math.floor(x + w))
  for (let yy = Math.max(0, Math.ceil(y)); yy < yEnd; yy += 2) {
    for (let xx = Math.max(0, Math.ceil(x)); xx < xEnd; xx += 2) {
      const index = (yy * width + xx) * 4
      colors.push([pixels[index], pixels[index + 1], pixels[index + 2]])
    }
  }
  colors.sort((a, b) => luminance(a) - luminance(b))
  return colors[Math.floor(colors.length / 2)]
}

const dark = new Uint8Array(64 * 64 * 4)
for (let i = 0; i < dark.length; i += 4) {
  dark[i + 3] = 255
}
const white = new Uint8Array(64 * 64 * 4).fill(255)
fs.writeFileSync(path.join(wallDir, '01-black.png'), await Transformer.fromRgbaPixels(dark, 64, 64).png())
fs.writeFileSync(path.join(wallDir, '02-white.png'), await Transformer.fromRgbaPixels(white, 64, 64).png())

const app = await electron.launch({
  args: [`--user-data-dir=${userDataDir}`, path.join(root, 'apps', 'desktop')],
  cwd: root,
  env: {
    ...process.env,
    FLOWTASK_DATA_DIR: dataDir,
    FLOWTASK_WALLPAPER_TEST_DIR: wallDir,
    ELECTRON_DISABLE_SECURITY_WARNINGS: 'true'
  }
})

try {
  const page = await app.firstWindow({ timeout: 60_000 })
  await waitForFile(path.join(dataDir, 'server.json'))
  await page.getByRole('heading', { name: '任务' }).waitFor({ timeout: 60_000 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 920))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.evaluate(async () => {
    const task = await window.flowtask.tasks.create({
      title: '液态玻璃可读性验收',
      description: '验证最坏壁纸与全部配色下的文字对比度。'
    })
    await window.flowtask.tasks.create({ parentId: task.id, title: '子任务标题' })
  })
  const catalog = await page.evaluate(() => window.flowtask.appearance.catalog({}))
  if (catalog.items.length !== 2) throw new Error(`期望 2 张审计壁纸，实际 ${catalog.items.length}`)
  const wallpaperIds = catalog.items.map((item) => item.id)
  const palettes = ['ocean', 'jade', 'violet', 'amber', 'rose', 'graphite']
  const results = []

  const measure = async (theme, palette, glassEnabled, wallpaperId) => {
    await page.evaluate(
      async ({ theme, palette, glassEnabled, wallpaperId }) => {
        await window.flowtask.settings.updatePreferences({
          theme,
          colorPalette: palette,
          glassEnabled,
          glassBlurPx: 24,
          wallpaper: { source: 'bundled', id: wallpaperId }
        })
      },
      { theme, palette, glassEnabled, wallpaperId }
    )
    await page.getByTestId('nav-tasks').click()
    await page.waitForTimeout(650)
    await page.screenshot({
      path: path.join(out, `${theme}-${palette}-${glassEnabled ? 'blur' : 'no-blur'}.png`)
    })
    const shot = await page.screenshot()
    const meta = await new Transformer(shot).metadata()
    const pixels = await new Transformer(shot).rawPixels()
    const ratio = await page.evaluate(() => window.devicePixelRatio)
    const candidates = [
      { name: '页面标题', selector: '.ft-page-head h2', surface: 'header' },
      { name: '页面说明', selector: '.ft-page-head p', surface: 'header' },
      { name: '卡片标题', selector: '.ft-card h3', surface: 'card' },
      { name: '卡片提示', selector: '.ft-card .ft-hint', surface: 'card' }
    ]
    for (const candidate of candidates) {
      const info = await page.evaluate(({ selector, surface }) => {
        const element = document.querySelector(selector)
        if (!element) return null
        const style = getComputedStyle(element)
        const bounds = (surface === 'card'
          ? element.closest('.ft-card') ?? element.closest('.ft-card-head')
          : element.closest('.ft-page-head')
        )?.getBoundingClientRect()
        const rect = element.getBoundingClientRect()
        return {
          color: style.color,
          rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
          surface: bounds
            ? { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }
            : null
        }
      }, candidate)
      if (!info?.surface) continue
      const s = info.surface
      const pad = 10
      const background = medianColor(
        pixels,
        meta.width,
        meta.height,
        s.x * ratio + pad,
        s.y * ratio + pad,
        s.width * ratio - pad * 2,
        s.height * ratio - pad * 2
      )
      results.push({
        theme,
        palette,
        blur: glassEnabled,
        wallpaper: wallpaperId === wallpaperIds[0] ? 'black' : 'white',
        name: candidate.name,
        color: info.color,
        background,
        ratio: contrast(info.color, background)
      })
    }
  }

  for (const theme of ['light', 'dark']) {
    for (const glassEnabled of [true, false]) {
      for (const palette of palettes) {
        for (const wallpaperId of theme === 'light' ? wallpaperIds : [wallpaperIds[0]]) {
          await measure(theme, palette, glassEnabled, wallpaperId)
        }
      }
    }
  }

  await page.evaluate(() => window.flowtask.settings.updatePreferences({ theme: 'light', glassEnabled: true }))
  await page.getByTestId('nav-tasks').click()
  await page.waitForTimeout(500)

  const failed = results.filter((result) => result.ratio < 4.5)
  const min = results.reduce((best, result) => (result.ratio < best.ratio ? result : best), results[0])
  fs.writeFileSync(
    path.join(out, 'report.json'),
    `${JSON.stringify({ capturedAt: new Date().toISOString(), samples: results.length, min, failed }, null, 2)}\n`
  )
  process.stdout.write(`${JSON.stringify({ samples: results.length, min, failed: failed.length }, null, 2)}\n`)
  if (failed.length > 0) process.exitCode = 1
} finally {
  await app.close().catch(() => undefined)
  for (const dir of [dataDir, userDataDir, wallDir]) {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
}
