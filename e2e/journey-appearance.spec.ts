import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp } from './app-context'

function readPreferences(dataDir: string): Record<string, unknown> {
  const config = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8')) as {
    preferences: Record<string, unknown>
  }
  return config.preferences
}

test('journey 3：液态外观、壁纸与模糊偏好的真实渲染和重启保持', async () => {
  const first = await launchApp({ keepData: true })
  let second: Awaited<ReturnType<typeof launchApp>> | null = null
  try {
    await test.step('默认外观与设置交互', async () => {
      const { page } = first
      await page.getByRole('heading', { name: '任务' }).waitFor()
      await expect(page.locator('html')).toHaveAttribute('data-glass', 'on')
      await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'active')
      await expect(page.getByTestId('appearance-liquid-layer')).toHaveCount(1)
      const liquid = await page.evaluate(() => {
        const layer = document.querySelector('.ft-liquid-layer') as HTMLElement
        const card = document.querySelector('.ft-card') as HTMLElement
        return {
          beforeAnimation: getComputedStyle(layer, '::before').animationName,
          cardImage: getComputedStyle(card).backgroundImage,
          cardShadow: getComputedStyle(card).boxShadow
        }
      })
      expect(liquid.beforeAnimation).toBe('ft-liquid-drift-a')
      expect(liquid.cardImage).toContain('linear-gradient')
      expect(liquid.cardShadow).toContain('inset')
      await expect
        .poll(() =>
          page
            .getByTestId('appearance-wallpaper-image')
            .evaluate((el) => (el as HTMLImageElement).naturalWidth)
        )
        .toBe(1672)
      await expect
        .poll(() =>
          page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ft-glass-blur').trim())
        )
        .toBe('16px')

      await page.getByTestId('nav-settings').click()
      await page.getByRole('heading', { name: '设置' }).waitFor()
      await page.locator('#appearance').scrollIntoViewIfNeeded()
      await page.getByRole('radio', { name: '青岚配色' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-palette', 'jade')
      await expect
        .poll(() =>
          page.evaluate(() =>
            getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()
          )
        )
        .toBe('#07544c')

      await page.getByRole('radio', { name: '黑色' }).click()
      await expect(page.locator('html')).toHaveClass(/dark/)
      await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'inactive')
      await expect(page.getByTestId('appearance-wallpaper')).toHaveCount(0)
      await page.getByRole('radio', { name: '浅色' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'active')

      await page.getByRole('switch', { name: '毛玻璃效果' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-glass', 'off')
      await expect(page.getByTestId('appearance-glass-plate')).toHaveCount(0)
      await expect(page.getByTestId('appearance-liquid-layer')).toHaveCount(0)
      await page.getByRole('switch', { name: '毛玻璃效果' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-glass', 'on')
      await expect(page.getByTestId('appearance-glass-plate')).toHaveCount(1)
      await expect(page.getByTestId('appearance-liquid-layer')).toHaveCount(1)

      const slider = page.getByRole('slider', { name: '模糊度' })
      await slider.focus()
      await slider.press('Home')
      await expect
        .poll(() => readPreferences(first.dataDir).glassBlurPx, { timeout: 30_000 })
        .toBe(0)
      await expect
        .poll(() => first.page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ft-glass-blur').trim()))
        .toBe('0px')
      await expect(slider).toBeEnabled()
      await slider.press('End')
      await expect
        .poll(() => readPreferences(first.dataDir).glassBlurPx, { timeout: 30_000 })
        .toBe(32)
      await expect
        .poll(() => first.page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ft-glass-blur').trim()))
        .toBe('32px')
      await expect
        .poll(() =>
          page.evaluate(() => {
            const plate = document.querySelector('.ft-glass-plate')
            return plate ? getComputedStyle(plate).backdropFilter : ''
          })
        )
        .toContain('blur(32px)')
      await expect(slider).toHaveAttribute('aria-valuetext', '32 像素')

      const secondWallpaper = page.getByRole('radio', { name: /^第 2 张壁纸（内置/ })
      await secondWallpaper.click()
      await expect(secondWallpaper).toBeChecked()
      await expect
        .poll(() =>
          page
            .getByTestId('appearance-wallpaper-image')
            .evaluate((el) => (el as HTMLImageElement).src)
        )
        .toContain('b_')
    })

    const { dataDir, userDataDir } = first
    await first.close()

    second = await launchApp({ dataDir, userDataDir })
    await test.step('重启后恢复设置与真实渲染', async () => {
      const page = second!.page
      await page.getByRole('heading', { name: '任务' }).waitFor()
      await expect(page.locator('html')).toHaveAttribute('data-palette', 'jade')
      await expect(page.locator('html')).toHaveAttribute('data-glass', 'on')
      await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'active')
      await expect
        .poll(() =>
          page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ft-glass-blur').trim())
        )
        .toBe('32px')
      await expect
        .poll(() =>
          page
            .getByTestId('appearance-wallpaper-image')
            .evaluate((el) => (el as HTMLImageElement).naturalWidth)
        )
        .toBe(1672)

      await page.getByTestId('nav-settings').click()
      await page.locator('#appearance').scrollIntoViewIfNeeded()
      await expect(page.getByRole('radio', { name: '青岚配色' })).toBeChecked()
      await expect(page.getByRole('slider', { name: '模糊度' })).toHaveValue('32')
      await expect(page.getByRole('radio', { name: /^第 2 张壁纸（内置/ })).toBeChecked()
      await expect(page.getByRole('radio', { name: '暮紫配色' })).not.toBeChecked()

      await page.emulateMedia({ reducedMotion: 'reduce' })
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              getComputedStyle(document.querySelector('.ft-liquid-layer')!, '::before').animationName
          )
        )
        .toBe('none')
      await page.emulateMedia({ reducedMotion: 'no-preference' })

      await page.getByRole('switch', { name: '毛玻璃效果' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-glass', 'off')
      await expect(page.getByTestId('appearance-glass-plate')).toHaveCount(0)
      await expect(page.getByTestId('appearance-liquid-layer')).toHaveCount(0)
      const opaque = await page.locator('#appearance').evaluate((el) => getComputedStyle(el).backgroundColor)
      expect(opaque).toBe('rgb(255, 255, 255)')
    })

    expect(second.consoleErrors).toEqual([])
  } finally {
    await first.app.close().catch(() => undefined)
    if (second) await second.close()
  }
})
