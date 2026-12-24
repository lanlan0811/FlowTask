import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp } from './app-context'

test('dragging the blur slider previews continuously and persists once', async () => {
  const context = await launchApp()
  const { page } = context
  const readPrefs = () =>
    (JSON.parse(fs.readFileSync(path.join(context.dataDir, 'config.json'), 'utf8')) as {
      preferences: { glassBlurPx: number }
    }).preferences
  const countPreferenceAudits = () =>
    page.evaluate(async () => {
      const result = await window.flowtask.logs.audit({ action: 'settings.preferences', limit: 100 })
      return result.items.length
    })
  try {
    await page.getByRole('heading', { name: '任务' }).waitFor()
    await context.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(1180, 720)
    })
    const before = await countPreferenceAudits()
    await page.getByTestId('nav-settings').click()
    await page.locator('#appearance').scrollIntoViewIfNeeded()
    const slider = page.getByRole('slider', { name: '模糊度' })
    await expect(slider).toBeEnabled()
    // 外观卡片可能比首屏高：直接滚动到滑杆，避免在较小 CI 屏幕上鼠标坐标落到视口外。
    await slider.scrollIntoViewIfNeeded()
    const box = (await slider.boundingBox())!
    const y = box.y + box.height / 2
    await page.mouse.move(box.x + box.width * 0.5, y)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.8, y, { steps: 8 })
    await page.waitForTimeout(120)
    const duringValue = await slider.inputValue()
    expect(Number(duringValue)).toBeGreaterThan(16)
    await expect
      .poll(() =>
        page.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue('--ft-glass-blur').trim()
        )
      )
      .toBe(`${duringValue}px`)
    expect(readPrefs().glassBlurPx).toBe(16)
    expect(await countPreferenceAudits()).toBe(before)
    await page.mouse.up()
    await expect.poll(() => readPrefs().glassBlurPx).toBe(Number(duringValue))
    await expect.poll(() => countPreferenceAudits()).toBe(before + 1)
    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
  }
})
