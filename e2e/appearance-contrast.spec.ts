import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Transformer } from '@napi-rs/image'
import { expect, test } from '@playwright/test'
import { launchApp } from './app-context'

function parseRgb(input: string): [number, number, number] {
  const match = input.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/)
  if (!match) throw new Error(`无法解析颜色: ${input}`)
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

function luminance([r, g, b]: [number, number, number]): number {
  const values = [r, g, b].map((channel) => {
    const value = channel / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * values[0] + 0.7152 * values[1] + 0.0722 * values[2]
}

function contrast(foreground: string, background: [number, number, number]): number {
  const a = luminance(parseRgb(foreground))
  const b = luminance(background)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

function medianColor(
  pixels: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  w: number,
  h: number
) {
  const colors: Array<[number, number, number]> = []
  // Clamp to the visible screenshot: a tall card can extend below the viewport
  // and those pixels do not exist in the captured image.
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

test('worst-case wallpaper contrast audit', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-worst-'))
  fs.mkdirSync(path.resolve('.dsh/evidence/appearance-final/contrast'), { recursive: true })
  const black = path.join(dir, '极暗纯黑.png')
  const white = path.join(dir, '极亮纯白.png')
  const blackPixels = new Uint8Array(64 * 64 * 4)
  for (let i = 0; i < blackPixels.length; i += 4) {
    blackPixels[i] = 0
    blackPixels[i + 1] = 0
    blackPixels[i + 2] = 0
    blackPixels[i + 3] = 255
  }
  const whitePixels = blackPixels.map((value, i) => (i % 4 === 3 ? 255 : 255))
  fs.writeFileSync(black, await Transformer.fromRgbaPixels(blackPixels, 64, 64).png())
  fs.writeFileSync(white, await Transformer.fromRgbaPixels(whitePixels, 64, 64).png())
  const context = await launchApp()
  const { page, app } = context
  try {
    await page.getByRole('heading', { name: '任务' }).waitFor()
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 920)
    })
    await page.evaluate(async () => {
      const task = await window.flowtask.tasks.create({
        title: '最坏壁纸可读性验证任务',
        description: '用于检验黑色与白色极端壁纸下的文字对比度。'
      })
      await window.flowtask.tasks.create({ parentId: task.id, title: '子任务' })
    })

    const measure = async (theme: 'light' | 'dark') => {
      const shot = await page.screenshot()
      const meta = await new Transformer(shot).metadata()
      const pixels = await new Transformer(shot).rawPixels()
      const ratio = await page.evaluate(() => window.devicePixelRatio)
      const width = meta.width
      const candidateSelectors: Array<{ name: string; selector: string; surface: 'card' | 'header' }> = [
        { name: '页面标题', selector: '.ft-page-head h2', surface: 'header' },
        { name: '页面说明', selector: '.ft-page-head p', surface: 'header' },
        { name: '卡片标题', selector: '.ft-card h3', surface: 'card' },
        { name: '卡片提示', selector: '.ft-card .ft-hint', surface: 'card' }
      ]
      const results: Array<{ name: string; color: string; bg: number[]; ratio: number }> = []
      for (const candidate of candidateSelectors) {
        const info = await page.evaluate(({ selector, surface }) => {
          const el = document.querySelector(selector)
          if (!el) return null
          const style = getComputedStyle(el)
          const bounds = (surface === 'card'
            ? el.closest('.ft-card') ?? el.closest('.ft-card-head')
            : el.closest('.ft-page-head'))?.getBoundingClientRect()
          const rect = el.getBoundingClientRect()
          return {
            color: style.color,
            fontSize: style.fontSize,
            fontWeight: style.fontWeight,
            rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
            surface: bounds ? { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height } : null
          }
        }, candidate)
        if (!info || !info.surface) continue
        const s = info.surface
        // Use a mid-height strip of the surface excluding its border; median rejects text pixels.
        const pad = 10
        const bg = medianColor(pixels, width, meta.height, s.x * ratio + pad, s.y * ratio + pad, s.width * ratio - pad * 2, s.height * ratio - pad * 2)
        results.push({
          name: candidate.name,
          color: info.color,
          bg,
          ratio: contrast(info.color, bg)
        })
      }
      console.log(`--- contrast ${theme} ---`, results)
      return results
    }

    // black worst-case wallpaper
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] })
    }, black)
    await page.getByTestId('nav-settings').click()
    await page.getByTestId('wallpaper-import-button').click()
    await expect(page.getByText('图片已导入并应用')).toBeVisible({ timeout: 30_000 })
    await page.getByTestId('nav-tasks').click()
    await page.waitForTimeout(600)
    await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'active')
    await page.screenshot({ path: path.resolve('.dsh/evidence/appearance-final/contrast/worst-black-tasks.png') })
    await page.getByTestId('nav-settings').click()
    await page.waitForTimeout(350)
    const blackResults = await measure('light')
    for (const result of blackResults) {
      expect(result.ratio, `${result.name} on black wallpaper: ${result.color} / ${result.bg.join(',')}`).toBeGreaterThanOrEqual(4.5)
    }

    // white wallpaper
    await page.getByTestId('nav-settings').click()
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] })
    }, white)
    await page.getByTestId('wallpaper-import-button').click()
    await expect(page.getByText('图片已导入并应用')).toBeVisible({ timeout: 30_000 })
    await page.getByTestId('nav-tasks').click()
    await page.waitForTimeout(600)
    await page.screenshot({ path: path.resolve('.dsh/evidence/appearance-final/contrast/worst-white-tasks.png') })
    await page.getByTestId('nav-settings').click()
    await page.waitForTimeout(350)
    const whiteResults = await measure('light')
    for (const result of whiteResults) {
      expect(result.ratio, `${result.name} on white wallpaper`).toBeGreaterThanOrEqual(4.5)
    }

    // dark mode ambient (no wallpaper)
    await page.evaluate(() => window.flowtask.settings.updatePreferences({ theme: 'dark' }))
    await expect(page.locator('html')).toHaveClass(/dark/)
    await page.getByTestId('nav-settings').click()
    await page.waitForTimeout(400)
    await page.getByTestId('nav-tasks').click()
    await page.waitForTimeout(400)
    await page.screenshot({ path: path.resolve('.dsh/evidence/appearance-final/contrast/contrast-dark-tasks.png') })
    await page.getByTestId('nav-settings').click()
    await page.waitForTimeout(350)
    const darkResults = await measure('dark')
    for (const result of darkResults) {
      expect(result.ratio, `${result.name} on dark ambient: ${result.color} / ${result.bg.join(',')}`).toBeGreaterThanOrEqual(4.5)
    }

    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
