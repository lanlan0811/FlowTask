/* global window, document, getComputedStyle */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { Transformer } from '@napi-rs/image'
import { _electron as electron } from '@playwright/test'

const root = process.cwd()
const out = path.resolve('.dsh/evidence/v2.6.3/startup')
fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(out, { recursive: true })
const palettes = ['ocean', 'jade', 'violet', 'amber', 'rose', 'graphite']
const threshold = 4.5

function parseColor(input) {
  const text = input.trim()
  const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (hex) {
    const value = hex[1].length === 3 ? hex[1].replace(/./g, (c) => c + c) : hex[1]
    return [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16))
  }
  const rgb = text.match(/rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i)
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
  const srgb = text.match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/i)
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
  const a = luminance(parseColor(foreground))
  const b = luminance(background)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

function medianColor(pixels, width, height, x, y, w, h) {
  const colors = []
  const yEnd = Math.min(height, Math.floor(y + h))
  const xEnd = Math.min(width, Math.floor(x + w))
  for (let yy = Math.max(0, Math.ceil(y)); yy < yEnd; yy += 2) {
    for (let xx = Math.max(0, Math.ceil(x)); xx < xEnd; xx += 2) {
      const index = (yy * width + xx) * 3
      colors.push([pixels[index], pixels[index + 1], pixels[index + 2]])
    }
  }
  if (colors.length === 0) return null
  colors.sort((a, b) => luminance(a) - luminance(b))
  return colors[Math.floor(colors.length / 2)]
}

const require = createRequire(import.meta.url)
const { createCore } = require(path.join(root, 'packages', 'core', 'dist', 'index.cjs'))

function seedDataDir(theme, palette, glassEnabled) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v263-startup-data-'))
  const core = createCore({ dataDir })
  try {
    core.settings.updatePreferences(
      { theme, colorPalette: palette, glassEnabled, glassBlurPx: 16 },
      { source: 'ui', actor: 'startup-audit' }
    )
  } finally {
    core.close()
  }
  return dataDir
}

function startupMetrics() {
  const visible = (element) => {
    const style = getComputedStyle(element)
    const rect = element.getBoundingClientRect()
    return (
      style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      rect.width >= 1 &&
      rect.height >= 1
    )
  }
  const controls = [
    ...document.querySelectorAll(
      'button, a[href], input, select, textarea, [role="button"], [role="tab"]'
    )
  ].filter(visible)
  const frame = document.querySelector('.ft-startup__frame')?.getBoundingClientRect()
  const backdropCount = [...document.querySelectorAll('*')].filter((element) => {
    const style = getComputedStyle(element)
    const filter = style.backdropFilter || style.webkitBackdropFilter || 'none'
    return filter !== 'none'
  }).length
  return {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    docHorizontalOverflow: Math.max(
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
      document.body.scrollWidth - window.innerWidth
    ),
    frame: frame
      ? {
          left: Math.round(frame.left),
          top: Math.round(frame.top),
          right: Math.round(frame.right),
          bottom: Math.round(frame.bottom),
          width: Math.round(frame.width),
          height: Math.round(frame.height)
        }
      : null,
    frameInsideViewport: frame
      ? frame.left >= -1 &&
        frame.top >= -1 &&
        frame.right <= window.innerWidth + 1 &&
        frame.bottom <= window.innerHeight + 1
      : false,
    offscreenControls: controls.filter((element) => {
      const rect = element.getBoundingClientRect()
      return rect.left < -1 || rect.right > window.innerWidth + 1
    }).length,
    backdropCount,
    liquidLayer: document.querySelectorAll('.ft-liquid-layer').length,
    glassPlate: document.querySelectorAll('.ft-glass-plate').length,
    theme: document.documentElement.dataset.theme,
    palette: document.documentElement.dataset.palette,
    glass: document.documentElement.dataset.glass,
    phase: document.querySelector('[data-testid="backend-gate"]')?.getAttribute('data-phase')
  }
}

const candidates = [
  ['品牌标题', '.ft-startup__brandline strong', '.ft-startup__brand'],
  ['品牌副标', '.ft-startup__brandline small', '.ft-startup__brand'],
  ['主标语', '.ft-startup__pitch p', '.ft-startup__brand'],
  ['品牌标签', '.ft-startup__eyebrow', '.ft-startup__brand'],
  ['主标题', '.ft-startup__title h1', '.ft-startup__panel'],
  ['阶段标题', '.ft-startup__phase', '.ft-startup__panel'],
  ['阶段详情', '.ft-startup__detail', '.ft-startup__panel'],
  ['步骤标题', '.ft-startup__stepcopy strong', '.ft-startup__step'],
  ['步骤说明', '.ft-startup__stepcopy small', '.ft-startup__step'],
  ['步骤状态', '.ft-startup__stepstate', '.ft-startup__step'],
  ['底部提示', '.ft-startup__hint', '.ft-startup__panel']
]

const results = []
const failures = []
let index = 0

for (const theme of ['light', 'dark']) {
  for (const palette of palettes) {
    for (const glassEnabled of [true, false]) {
      index += 1
      const dataDir = seedDataDir(theme, palette, glassEnabled)
      const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v263-startup-user-'))
      const app = await electron.launch({
        args: ['--disable-gpu', `--user-data-dir=${userDataDir}`, path.join(root, 'apps', 'desktop')],
        cwd: root,
        env: {
          ...process.env,
          FLOWTASK_DATA_DIR: dataDir,
          ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
          FLOWTASK_BACKEND_TEST_FAULT: JSON.stringify([{ generation: 1, delayCoreMs: 5000 }])
        }
      })
      try {
        const page = await app.firstWindow({ timeout: 60_000 })
        await page.locator('[data-testid="backend-gate"]').waitFor({ timeout: 30_000 })
        await page.waitForFunction(
          ({ theme, palette, glassEnabled }) => {
            const html = document.documentElement
            return (
              html.dataset.theme === theme &&
              html.dataset.palette === palette &&
              html.dataset.glass === (glassEnabled ? 'on' : 'off') &&
              Boolean(document.querySelector('.ft-startup__frame'))
            )
          },
          { theme, palette, glassEnabled },
          { timeout: 15_000 }
        )
        await app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 920)
        )
        await page.waitForFunction(() => window.innerWidth === 1440 && window.innerHeight === 920)
        await page.waitForTimeout(120)
        if (index === 1) {
          await page.emulateMedia({ reducedMotion: 'reduce' })
        }
        const shot = await page.screenshot()
        const file = `startup-${theme}-${palette}-${glassEnabled ? 'glass-on' : 'glass-off'}.png`
        fs.writeFileSync(path.join(out, file), shot)
        const metrics = await page.evaluate(startupMetrics)
        const reducedMotionAnimation =
          index === 1
            ? await page.evaluate(
                () =>
                  getComputedStyle(document.querySelector('.ft-startup__stepicon .animate-spin')).animationName
              )
            : null

        const meta = await new Transformer(shot).metadata()
        const pixels = await new Transformer(shot).rawPixels()
        const ratio = await page.evaluate(() => window.devicePixelRatio)
        const samples = []
        for (const [name, selector, surfaceSelector] of candidates) {
          const info = await page.evaluate(
            ({ selector, surfaceSelector }) => {
              const element = document.querySelector(selector)
              if (!element) return null
              const style = getComputedStyle(element)
              const surface = element.closest(surfaceSelector) ?? element
              const rect = surface.getBoundingClientRect()
              return {
                color: style.color,
                rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
              }
            },
            { selector, surfaceSelector }
          )
          if (!info) continue
          const background = medianColor(
            pixels,
            meta.width,
            meta.height,
            info.rect.x * ratio + 2,
            info.rect.y * ratio + 2,
            info.rect.width * ratio - 4,
            info.rect.height * ratio - 4
          )
          if (!background) continue
          const value = contrast(info.color, background)
          samples.push({ name, color: info.color, background, ratio: value })
          if (value < threshold) failures.push({ theme, palette, glassEnabled, name, value })
        }
        results.push({
          theme,
          palette,
          glassEnabled,
          screenshot: file,
          metrics,
          reducedMotionAnimation,
          minContrast: samples.reduce((min, item) => Math.min(min, item.ratio), 99),
          samples
        })
        if (
          metrics.docHorizontalOverflow > 2 ||
          metrics.offscreenControls > 0 ||
          !metrics.frameInsideViewport ||
          metrics.liquidLayer !== 1 ||
          metrics.glassPlate !== (glassEnabled ? 1 : 0) ||
          (glassEnabled && metrics.backdropCount !== 1) ||
          (!glassEnabled && metrics.backdropCount !== 0)
        ) {
          failures.push({ theme, palette, glassEnabled, kind: 'layout-or-material', metrics })
        }
        if (index === 1 && reducedMotionAnimation !== 'none') {
          failures.push({ kind: 'reduced-motion', reducedMotionAnimation })
        }
      } finally {
        await app.close().catch(() => undefined)
        fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
        fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
      }
    }
  }
}

// Failure state with a corrupt database: confirm the redesigned error screen is usable.
{
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v263-startup-failed-data-'))
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v263-startup-failed-user-'))
  fs.writeFileSync(path.join(dataDir, 'flowtask-v2.db'), 'not a sqlite database')
  const app = await electron.launch({
    args: ['--disable-gpu', `--user-data-dir=${userDataDir}`, path.join(root, 'apps', 'desktop')],
    cwd: root,
    env: { ...process.env, FLOWTASK_DATA_DIR: dataDir, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }
  })
  try {
    const page = await app.firstWindow({ timeout: 60_000 })
    await page.getByTestId('backend-gate').waitFor({ timeout: 60_000 })
    await page.waitForFunction(
      () => document.querySelector('[data-testid="backend-gate"]')?.getAttribute('data-phase') === 'failed',
      undefined,
      { timeout: 60_000 }
    )
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 920)
    )
    await page.waitForTimeout(200)
    await page.screenshot({ path: path.join(out, 'startup-failed.png') })
    results.push({
      theme: 'light',
      palette: 'ocean',
      glassEnabled: true,
      state: 'failed',
      screenshot: 'startup-failed.png',
      metrics: await page.evaluate(startupMetrics),
      actionVisible: await page.getByTestId('backend-gate-retry').isVisible()
    })
  } finally {
    await app.close().catch(() => undefined)
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
}

const report = {
  capturedAt: new Date().toISOString(),
  threshold,
  statesRun: index,
  screenshots: results.filter((item) => item.screenshot).length,
  failures: failures.length,
  failed: failures.slice(0, 100),
  minContrast: results.reduce((min, item) => Math.min(min, item.minContrast ?? 99), 99),
  results
}
fs.writeFileSync(path.join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
process.stdout.write(
  `${JSON.stringify(
    {
      statesRun: report.statesRun,
      screenshots: report.screenshots,
      failures: report.failures,
      minContrast: report.minContrast,
      failed: report.failed.slice(0, 5)
    },
    null,
    2
  )}\n`
)
if (failures.length > 0) process.exitCode = 1
