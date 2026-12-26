/* global window, document, getComputedStyle */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { Transformer } from '@napi-rs/image'
import { _electron as electron } from '@playwright/test'

const root = process.cwd()
const out = path.resolve('.dsh/evidence/v2.6.3/contrast-logs')
fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(out, { recursive: true })
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v263-logs-contrast-data-'))
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v263-logs-contrast-userdata-'))
const wallDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-v263-logs-contrast-walls-'))
const palettes = ['ocean', 'jade', 'violet', 'amber', 'rose', 'graphite']
const threshold = 4.5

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
const seeded = createCore({ dataDir })
try {
  const wc = { source: 'ui', actor: 'contrast-audit' }
  const task = seeded.tasks.create(
    { title: '日志对比度审计样本任务', dueAt: '2026-12-20T09:00:00.000Z' },
    wc
  )
  seeded.notifications.fireDueNotifications(new Date('2026-12-26T12:00:00.000Z'))
  seeded.notifications.recordCognitiveEscalation({
    eventId: '30000000-0000-4000-8000-000000000902',
    sessionId: '20000000-0000-4000-8000-000000000902',
    taskId: task.id,
    title: 'FCVM 需要人工介入',
    body: '「日志对比度审计样本任务」等待人工确认'
  })
  seeded.logs.recordIntegration({
    kind: 'rest',
    toolOrRoute: '/api/tasks',
    client: 'contrast-audit',
    durationMs: 18,
    ok: false,
    errorCode: 'VALIDATION_FAILED',
    requestSummary: '{"title":"对比度审计"}'
  })
} finally {
  seeded.close()
}

fs.copyFileSync(path.join(root, 'wallpaper', '1.png'), path.join(wallDir, '01-hd.png'))
const black = new Uint8Array(64 * 64 * 4)
for (let i = 0; i < black.length; i += 4) black[i + 3] = 255
const white = new Uint8Array(64 * 64 * 4).fill(255)
fs.writeFileSync(path.join(wallDir, '02-black.png'), await Transformer.fromRgbaPixels(black, 64, 64).png())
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
  const catalog = await page.evaluate(() => window.flowtask.appearance.catalog({}))
  const hd = catalog.items.find((item) => item.width > 1000)
  const blackItem = catalog.items.find((item) => item.width === 64 && item.height === 64)
  const whiteItem = catalog.items.find(
    (item) => item.id !== blackItem?.id && item.width === 64 && item.height === 64
  )
  if (!hd || !blackItem || !whiteItem) throw new Error('缺少对比度审计壁纸')
  const wallpapers = [
    { label: 'hd', item: hd },
    { label: 'black', item: blackItem },
    { label: 'white', item: whiteItem }
  ]
  const states = [
    { label: 'glass-on', glassEnabled: true, glassBlurPx: 16 },
    { label: 'glass-off', glassEnabled: false, glassBlurPx: 16 }
  ]
  const candidates = [
    ['页面标题', '.ft-logs-heading h2'],
    ['页面说明', '.ft-logs-heading p'],
    ['页眉小标签', '.ft-logs-eyebrow'],
    ['页脚说明', '.ft-logs-footnote span'],
    ['标签未选中', '.ft-logs-page .ft-logtabs .ts-tab:not(.ts-tab--active)'],
    ['标签选中', '.ft-logs-page .ft-logtabs .ts-tab--active'],
    ['标签计数', '.ft-logtab-count'],
    ['筛选标签', '.ft-logfilter .ft-filterlabel', '.ft-logfilter'],
    ['筛选提示', '.ft-logfilter-summary', '.ft-logfilter-summary'],
    ['筛选空态', '.ft-logfilter-summary__empty', '.ft-logfilter-summary'],
    ['表格表头', '.ft-logtable th'],
    ['摘要正文', '.ft-logtable .ft-summarycol'],
    ['操作码', '.ft-logtable .ft-action'],
    ['通知徽标', '.ft-noteheading .ts-badge'],
    ['通知正文', '.ft-notemain .ft-notebody'],
    ['通知元信息', '.ft-notemain .ft-notemeta span'],
    ['通知链接', '.ft-note-link', '.ft-notecard']
  ]
  const results = []
  const failures = []
  let index = 0

  for (const theme of ['light', 'dark']) {
    for (const palette of palettes) {
      for (const wallpaper of wallpapers) {
        for (const state of states) {
          index += 1
          await page.evaluate(
            async ({ theme, palette, state, wallpaperId }) => {
              await window.flowtask.settings.updatePreferences({
                theme,
                colorPalette: palette,
                glassEnabled: state.glassEnabled,
                glassBlurPx: state.glassBlurPx,
                wallpaper: { source: 'bundled', id: wallpaperId }
              })
            },
            { theme, palette, state, wallpaperId: wallpaper.item.id }
          )
          await page.waitForFunction(
            ({ theme, palette, enabled }) => {
              const html = document.documentElement
              return (
                html.dataset.theme === theme &&
                html.dataset.palette === palette &&
                html.dataset.glass === (enabled ? 'on' : 'off')
              )
            },
            { theme, palette, enabled: state.glassEnabled },
            { timeout: 15_000 }
          )

          for (const tab of ['audit', 'notifications']) {
            await page.evaluate((nextTab) => {
              window.location.hash = nextTab === 'audit' ? '#/logs' : '#/logs?tab=notifications'
            }, tab)
            await page.waitForFunction(
              (nextTab) => {
                const id = nextTab === 'audit' ? 'logs-panel-audit' : 'logs-panel-notifications'
                const el = document.getElementById(id)
                return Boolean(el && !el.hasAttribute('hidden'))
              },
              tab,
              { timeout: 20_000 }
            )
            await page.waitForTimeout(220)
            const shot = await page.screenshot()
            if (
              theme === 'light' &&
              palette === 'ocean' &&
              wallpaper.label === 'black' &&
              state.label === 'glass-on'
            ) {
              fs.writeFileSync(path.join(out, `light-ocean-black-${tab}.png`), shot)
            }
            const meta = await new Transformer(shot).metadata()
            const pixels = await new Transformer(shot).rawPixels()
            const ratio = await page.evaluate(() => window.devicePixelRatio)
            for (const [name, selector, surfaceSelector] of candidates) {
              if (
                (tab === 'audit' && (name.startsWith('通知') || name === '标签计数')) ||
                (tab === 'notifications' && name === '表格表头')
              ) {
                continue
              }
              const info = await page.evaluate(
                ({ selector, surfaceSelector }) => {
                  const element = document.querySelector(selector)
                  if (!element) return null
                  const style = getComputedStyle(element)
                  if (style.display === 'none' || style.visibility === 'hidden') return null
                  const rect = element.getBoundingClientRect()
                  if (
                    rect.width < 1 ||
                    rect.height < 1 ||
                    rect.right <= 0 ||
                    rect.bottom <= 0 ||
                    rect.top >= window.innerHeight ||
                    rect.left >= window.innerWidth
                  ) {
                    return null
                  }
                  const surface = surfaceSelector
                    ? (element.closest(surfaceSelector) ?? element)
                    : element
                  const surfaceRect = surface.getBoundingClientRect()
                  return {
                    color: style.color,
                    rect: {
                      x: surfaceRect.x,
                      y: surfaceRect.y,
                      width: surfaceRect.width,
                      height: surfaceRect.height
                    }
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
              const result = {
                theme,
                palette,
                wallpaper: wallpaper.label,
                state: state.label,
                tab,
                name,
                selector,
                color: info.color,
                background,
                ratio: value
              }
              results.push(result)
              if (value < threshold) failures.push(result)
            }
          }
          await page.getByTestId('nav-tasks').click()
          await page.getByRole('heading', { name: '任务总览' }).waitFor()
        }
      }
    }
  }

  const byName = {}
  for (const name of new Set(candidates.map(([name]) => name))) {
    const rows = results.filter((row) => row.name === name)
    const min = rows.reduce((best, row) => (row.ratio < best.ratio ? row : best), rows[0])
    byName[name] = { samples: rows.length, minRatio: min?.ratio ?? null, minSample: min ?? null }
  }
  const report = {
    capturedAt: new Date().toISOString(),
    threshold,
    statesRun: index,
    samples: results.length,
    failures: failures.length,
    byName,
    failed: failures.slice(0, 100)
  }
  fs.writeFileSync(path.join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
  process.stdout.write(
    `${JSON.stringify({ statesRun: index, samples: results.length, failures: failures.length, byName }, null, 2)}\n`
  )
  if (failures.length > 0) process.exitCode = 1
} finally {
  await app.close().catch(() => undefined)
  for (const dir of [dataDir, userDataDir, wallDir]) {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
}
