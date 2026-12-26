/* global window, document, getComputedStyle */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Transformer } from '@napi-rs/image'
import { _electron as electron } from '@playwright/test'

const root = process.cwd()
const out = path.resolve('.dsh/evidence/v2.6.1/contrast')
fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(out, { recursive: true })
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v261-contrast-data-'))
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v261-contrast-userdata-'))
const wallDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v261-contrast-walls-'))

const thresholds = { text: 4.5, control: 3, focus: 3 }
const palettes = ['ocean', 'jade', 'violet', 'amber', 'rose', 'graphite']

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
      // @napi-rs/image rawPixels() for a colorType-2 PNG is packed RGB (3 bytes),
      // not RGBA. Indexing it by 4 was the fatal flaw in the v2.6.0 audit.
      const index = (yy * width + xx) * 3
      colors.push([pixels[index], pixels[index + 1], pixels[index + 2]])
    }
  }
  if (colors.length === 0) return null
  colors.sort((a, b) => luminance(a) - luminance(b))
  return colors[Math.floor(colors.length / 2)]
}

// 真实 1672×941 内置壁纸 + 两个最坏纯色壁纸，全部走主进程真实壁纸目录。
fs.copyFileSync(path.join(root, 'wallpaper', '1.png'), path.join(wallDir, '01-hd.png'))
const dark = new Uint8Array(64 * 64 * 4)
for (let i = 0; i < dark.length; i += 4) dark[i + 3] = 255
const white = new Uint8Array(64 * 64 * 4).fill(255)
fs.writeFileSync(path.join(wallDir, '02-black.png'), await Transformer.fromRgbaPixels(dark, 64, 64).png())
fs.writeFileSync(path.join(wallDir, '03-white.png'), await Transformer.fromRgbaPixels(white, 64, 64).png())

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
      description: '验证最坏壁纸与全部配色下的文字、控件和焦点对比度。'
    })
    await window.flowtask.tasks.create({ parentId: task.id, title: '子任务标题' })
  })
  const catalog = await page.evaluate(() => window.flowtask.appearance.catalog({}))
  if (catalog.items.length !== 3) throw new Error(`期望 3 张审计壁纸，实际 ${catalog.items.length}`)
  const hd = catalog.items.find((item) => item.width > 1000)
  if (!hd) throw new Error('没有找到真实高清内置壁纸')
  const black = catalog.items.find((item) => item.width === 64 && item.height === 64)
  const whiteItem = catalog.items.find(
    (item) => item.id !== black?.id && item.width === 64 && item.height === 64
  )
  if (!black || !whiteItem) throw new Error('没有找到最坏纯黑/纯白壁纸')
  const wallpapers = [
    { label: 'hd', item: hd },
    { label: 'black', item: black },
    { label: 'white', item: whiteItem }
  ]
  const states = [
    { label: 'on-0', glassEnabled: true, glassBlurPx: 0 },
    { label: 'on-16', glassEnabled: true, glassBlurPx: 16 },
    { label: 'on-32', glassEnabled: true, glassBlurPx: 32 },
    { label: 'off', glassEnabled: false, glassBlurPx: 16 }
  ]
  const results = []

  async function applyState(theme, palette, state, wallpaperId) {
    await page.evaluate(
      async ({ theme, palette, glassEnabled, glassBlurPx, wallpaperId }) => {
        await window.flowtask.settings.updatePreferences({
          theme,
          colorPalette: palette,
          glassEnabled,
          glassBlurPx,
          wallpaper: { source: 'bundled', id: wallpaperId }
        })
      },
      {
        theme,
        palette,
        glassEnabled: state.glassEnabled,
        glassBlurPx: state.glassBlurPx,
        wallpaperId
      }
    )
    await page.getByTestId('nav-tasks').click()
    await page.waitForFunction(
      ({ theme, palette, glassEnabled, glassBlurPx }) => {
        const html = document.documentElement
        return (
          html.dataset.theme === theme &&
          html.dataset.palette === palette &&
          html.dataset.glass === (glassEnabled ? 'on' : 'off') &&
          getComputedStyle(html).getPropertyValue('--ft-glass-blur').trim() === `${glassBlurPx}px`
        )
      },
      {
        theme,
        palette,
        glassEnabled: state.glassEnabled,
        glassBlurPx: state.glassBlurPx
      },
      { timeout: 15_000 }
    )
    await page.waitForTimeout(220)
  }

  async function measure(theme, palette, state, wallpaper) {
    await applyState(theme, palette, state, wallpaper.item.id)
    const shot = await page.screenshot()
    const meta = await new Transformer(shot).metadata()
    const pixels = await new Transformer(shot).rawPixels()
    const ratio = await page.evaluate(() => window.devicePixelRatio)
    const candidates = [
      { name: '页面标题', selector: '.ft-page-head h2', surface: 'header', aspect: 'text' },
      { name: '页面说明', selector: '.ft-page-head p', surface: 'header', aspect: 'text' },
      { name: '卡片标题', selector: '.ft-card h3', surface: 'card', aspect: 'text' },
      { name: '卡片提示', selector: '.ft-card .ft-hint', surface: 'card', aspect: 'text' },
      { name: '主按钮文字', selector: '.ft-sidebar .ts-btn--primary', surface: 'self', aspect: 'control' }
    ]
    for (const candidate of candidates) {
      const info = await page.evaluate(
        ({ selector, surface }) => {
          const element = document.querySelector(selector)
          if (!element) return null
          const style = getComputedStyle(element)
          const rect = element.getBoundingClientRect()
          const bounds = (surface === 'self'
            ? element
            : surface === 'card'
              ? element.closest('.ft-card') ?? element.closest('.ft-card-head')
              : element.closest('.ft-page-head')
          )?.getBoundingClientRect()
          return {
            color: style.color,
            rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
            surface: bounds
              ? { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }
              : null
          }
        },
        candidate
      )
      if (!info?.surface) continue
      const s = info.surface
      const pad = 8
      const background = medianColor(
        pixels,
        meta.width,
        meta.height,
        s.x * ratio + pad,
        s.y * ratio + pad,
        s.width * ratio - pad * 2,
        s.height * ratio - pad * 2
      )
      if (!background) continue
      results.push({
        theme,
        palette,
        state: state.label,
        wallpaper: wallpaper.label,
        aspect: candidate.aspect,
        name: candidate.name,
        color: info.color,
        background,
        ratio: contrast(info.color, background)
      })
    }
    const focus = await page.evaluate(() => {
      const html = getComputedStyle(document.documentElement)
      const surface = document.querySelector('.ft-sidebar')?.getBoundingClientRect()
      return {
        color: html.getPropertyValue('--ts-color-border-focus').trim(),
        surface: surface ? { x: surface.x, y: surface.y, width: surface.width, height: surface.height } : null
      }
    })
    if (focus.surface && focus.color) {
      const s = focus.surface
      const background = medianColor(
        pixels,
        meta.width,
        meta.height,
        s.x * ratio + 8,
        s.y * ratio + 8,
        s.width * ratio - 16,
        s.height * ratio - 16
      )
      if (background) {
        results.push({
          theme,
          palette,
          state: state.label,
          wallpaper: wallpaper.label,
          aspect: 'focus',
          name: '焦点环令牌',
          color: focus.color,
          background,
          ratio: contrast(focus.color, background)
        })
      }
    }
    if (
      (palette === 'ocean' && state.label === 'on-16') ||
      (palette === 'ocean' && state.label === 'off')
    ) {
      fs.writeFileSync(
        path.join(out, `${theme}-${palette}-${wallpaper.label}-${state.label}.png`),
        shot
      )
    }
  }

  for (const theme of ['light', 'dark']) {
    for (const palette of palettes) {
      for (const wallpaper of wallpapers) {
        for (const state of states) {
          await measure(theme, palette, state, wallpaper)
        }
      }
    }
  }

  const failed = results.filter((result) => result.ratio < thresholds[result.aspect])
  const byAspect = Object.fromEntries(
    Object.keys(thresholds).map((aspect) => {
      const rows = results.filter((result) => result.aspect === aspect)
      const min = rows.reduce((best, row) => (row.ratio < best.ratio ? row : best), rows[0])
      return [aspect, { samples: rows.length, min: min?.ratio ?? null, minSample: min ?? null }]
    })
  )
  const report = {
    capturedAt: new Date().toISOString(),
    threshold: thresholds,
    samples: results.length,
    dimensions: {
      themes: ['light', 'dark'],
      palettes,
      wallpapers: wallpapers.map((wallpaper) => ({
        label: wallpaper.label,
        name: wallpaper.item.name,
        width: wallpaper.item.width,
        height: wallpaper.item.height
      })),
      states
    },
    byAspect,
    failed: failed.slice(0, 200),
    failures: failed.length
  }
  fs.writeFileSync(path.join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
  process.stdout.write(`${JSON.stringify({ samples: report.samples, byAspect, failures: failed.length }, null, 2)}\n`)
  if (failed.length > 0) process.exitCode = 1
} finally {
  await app.close().catch(() => undefined)
  for (const dir of [dataDir, userDataDir, wallDir]) {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
}
