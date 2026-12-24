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

test('appearance settings panel visual and interactions', async () => {
  const context = await launchApp()
  const { page, app } = context
  const out = path.resolve('.dsh/evidence/appearance-final/settings')
  fs.mkdirSync(out, { recursive: true })
  const tempVideo = path.join(context.dataDir, 'renamed-video.png')
  fs.writeFileSync(
    tempVideo,
    Buffer.from([
      0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0, 0x6d, 0x70,
      0x34, 0x31
    ])
  )
  try {
    await page.getByRole('heading', { name: '任务' }).waitFor()
    await page.getByTestId('nav-settings').click()
    await page.getByRole('heading', { name: '设置' }).waitFor()
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 920)
    })
    await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'active')
    await page.locator('#appearance').scrollIntoViewIfNeeded()
    await page.waitForTimeout(500)
    await page.screenshot({ path: path.join(out, 'settings-1440-light.png') })

    // palette: real token change via UI
    await page.getByRole('radio', { name: '青岚配色' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-palette', 'jade')
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()))
      .toBe('#07544c')
    await expect.poll(() => readPreferences(context.dataDir).colorPalette).toBe('jade')

    // theme: dark hides wallpaper, light restores it
    await page.getByRole('combobox', { name: '主题' }).click()
    await page.getByRole('option', { name: '深色' }).click()
    await expect(page.locator('html')).toHaveClass(/dark/)
    await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'inactive')
    await expect(page.getByTestId('wallpaper-dark-hint')).toBeVisible()
    await expect(page.getByTestId('appearance-wallpaper')).toHaveCount(0)
    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(out, 'settings-1440-dark.png') })
    await page.getByRole('combobox', { name: '主题' }).click()
    await page.getByRole('option', { name: '浅色' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'active')
    await expect
      .poll(() => page.getByTestId('appearance-wallpaper-image').evaluate((el) => (el as HTMLImageElement).naturalWidth))
      .toBe(1672)

    // glass off -> opaque surfaces; on -> scaled blur
    await page.getByRole('switch', { name: '毛玻璃效果' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-glass', 'off')
    await expect(page.getByTestId('appearance-glass-plate')).toHaveCount(0)
    const opaqueCard = await page.locator('#appearance').evaluate((el) => getComputedStyle(el).backgroundColor)
    expect(opaqueCard).toBe('rgb(255, 255, 255)')
    await page.getByRole('switch', { name: '毛玻璃效果' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-glass', 'on')
    await expect(page.getByTestId('appearance-glass-plate')).toHaveCount(1)

    const slider = page.getByRole('slider', { name: '模糊度' })
    await expect(slider).toBeEnabled()
    await slider.focus()
    await slider.press('Home')
    await expect
      .poll(() => readPreferences(context.dataDir).glassBlurPx, { timeout: 30_000 })
      .toBe(0)
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ft-glass-blur').trim()))
      .toBe('0px')
    await expect(slider).toBeEnabled()
    await slider.press('End')
    await expect
      .poll(() => readPreferences(context.dataDir).glassBlurPx, { timeout: 30_000 })
      .toBe(32)
    await expect
      .poll(() => page.evaluate(() => {
        const plate = document.querySelector('.ft-glass-plate')
        return plate ? getComputedStyle(plate).backdropFilter : ''
      }))
      .toContain('blur(32px)')
    await expect(slider).toHaveAttribute('aria-valuetext', '32 像素')
    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(out, 'settings-1440-glass32.png') })

    // wallpaper selection, none, reset
    const wallpaperTwo = page.getByRole('radio', { name: /壁纸：2（内置）/ })
    await wallpaperTwo.click()
    await expect
      .poll(() => readPreferences(context.dataDir).wallpaper)
      .toMatchObject({ source: 'bundled' })
    await expect
      .poll(() => page.getByTestId('appearance-wallpaper-image').evaluate((el) => (el as HTMLImageElement).src))
      .toContain('b_')
    await expect(wallpaperTwo).toBeChecked()
    const noWallpaper = page.getByRole('radio', { name: '无壁纸' })
    await noWallpaper.click()
    await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'none')
    await expect(page.getByTestId('appearance-wallpaper')).toHaveCount(0)
    await expect
      .poll(() => readPreferences(context.dataDir).wallpaper)
      .toEqual({ source: 'none' })
    await expect(noWallpaper).toBeChecked()
    await page.getByTestId('appearance-reset').click()
    await expect
      .poll(() => readPreferences(context.dataDir))
      .toMatchObject({
        colorPalette: 'ocean',
        glassEnabled: true,
        glassBlurPx: 16,
        wallpaper: { source: 'bundled', id: null }
      })
    await expect(page.locator('html')).toHaveAttribute('data-palette', 'ocean')
    await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'active')

    // import / duplicate / cancel / error
    const sourceTwo = path.resolve('wallpaper/2.png')
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] })
    }, sourceTwo)
    await page.getByTestId('wallpaper-import-button').click()
    await expect(page.getByText('图片已导入并应用')).toBeVisible({ timeout: 30_000 })
    await expect
      .poll(() => readPreferences(context.dataDir).wallpaper)
      .toMatchObject({ source: 'imported' })
    const importedId = (readPreferences(context.dataDir).wallpaper as { id: string }).id
    await expect(page.getByTestId('wallpaper-option-' + importedId)).toBeVisible()
    await expect
      .poll(() => page.getByTestId('appearance-wallpaper-image').evaluate((el) => (el as HTMLImageElement).naturalWidth))
      .toBe(1672)

    await page.getByTestId('wallpaper-import-button').click()
    await expect(page.getByText('相同图片已存在，已切换使用')).toBeVisible({ timeout: 30_000 })

    await app.evaluate(({ dialog }) => {
      dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] })
    })
    await page.getByTestId('wallpaper-import-button').click()
    await expect(page.getByText('已取消导入')).toBeVisible({ timeout: 30_000 })
    await expect
      .poll(() => readPreferences(context.dataDir).wallpaper)
      .toMatchObject({ source: 'imported', id: importedId })

    await app.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] })
    }, tempVideo)
    await page.getByTestId('wallpaper-import-button').click()
    await expect(page.getByText('不支持视频格式，请选择图片文件')).toBeVisible({ timeout: 30_000 })
    await expect
      .poll(() => readPreferences(context.dataDir).wallpaper)
      .toMatchObject({ source: 'imported', id: importedId })

    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(out, 'settings-1440-imported.png') })

    // delete current imported wallpaper -> fallback to default built-in
    await page.getByTestId('wallpaper-delete-' + importedId).click()
    await expect(page.getByRole('alertdialog')).toBeVisible()
    await page.getByRole('button', { name: '确认删除' }).click()
    await expect(page.getByText('已删除导入壁纸并改用回退壁纸')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('wallpaper-option-' + importedId)).toHaveCount(0)
    await expect
      .poll(() => readPreferences(context.dataDir).wallpaper)
      .toEqual({ source: 'bundled', id: null })
    await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'active')

    // narrow layout
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(1180, 720)
    })
    await page.locator('#appearance').scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(out, 'settings-1180-light.png') })
    await expect(page.locator('#appearance')).toBeVisible()
    const overflow = await page.locator('#appearance').evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth
    }))
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth)
    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
  }
})
