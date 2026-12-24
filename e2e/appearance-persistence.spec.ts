import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp } from './app-context'

const sampleJpg = path.resolve('apps/desktop/src/main/__tests__/fixtures/appearance/sample.jpg')

test('appearance preferences and imported files survive a restart', async () => {
  const first = await launchApp({ keepData: true })
  const firstPage = first.page
  let second: Awaited<ReturnType<typeof launchApp>> | null = null
  try {
    await firstPage.getByRole('heading', { name: '任务' }).waitFor()
    await firstPage.evaluate(async () => {
      const catalog = await window.flowtask.appearance.catalog({})
      const secondBuiltin = catalog.items.find((item) => item.name === '2')!
      await window.flowtask.settings.updatePreferences({
        theme: 'light',
        colorPalette: 'violet',
        glassEnabled: true,
        glassBlurPx: 20,
        wallpaper: { source: 'bundled', id: secondBuiltin.id }
      })
      return secondBuiltin
    })
    await expect(firstPage.locator('html')).toHaveAttribute('data-palette', 'violet')
    await first.close()
    const dataDir = first.dataDir
    const userDataDir = first.userDataDir
    second = await launchApp({ dataDir, userDataDir })
    const secondPage = second.page
    await secondPage.getByRole('heading', { name: '任务' }).waitFor()
    await expect(secondPage.locator('html')).toHaveAttribute('data-palette', 'violet')
    await expect(secondPage.locator('html')).toHaveAttribute('data-wallpaper', 'active')
    await expect
      .poll(() =>
        secondPage.getByTestId('appearance-wallpaper-image').evaluate((el) => (el as HTMLImageElement).naturalWidth)
      )
      .toBe(1672)
    await secondPage.getByTestId('nav-settings').click()
    await secondPage.locator('#appearance').scrollIntoViewIfNeeded()
    await expect(secondPage.getByRole('radio', { name: '暮紫配色' })).toBeChecked()
    await expect(secondPage.getByRole('slider', { name: '模糊度' })).toHaveValue('20')
    await expect(secondPage.getByRole('radio', { name: /^第 2 张壁纸（内置/ })).toBeChecked()
    await expect(secondPage.getByRole('radio', { name: '青岚配色' })).not.toBeChecked()
    expect(second.consoleErrors).toEqual([])
  } finally {
    await first.app.close().catch(() => undefined)
    if (second) await second.close()
  }
})

test('empty library and imported-only fallback states are actionable', async () => {
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-empty-wallpapers-'))
  const context = await launchApp({
    env: { FLOWTASK_WALLPAPER_TEST_DIR: emptyDir }
  })
  const { page, app } = context
  try {
    await page.getByRole('heading', { name: '任务' }).waitFor()
    await page.getByTestId('nav-settings').click()
    await page.locator('#appearance').scrollIntoViewIfNeeded()
    await expect(page.getByTestId('wallpaper-empty')).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'none')
    await expect(page.getByRole('radio', { name: /^第 \d+ 张壁纸/ })).toHaveCount(0)

    await app.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] })
    }, sampleJpg)
    await page.getByTestId('wallpaper-import-button').click()
    await expect(page.getByText('图片已导入并应用')).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'active')
    const imported = await page.evaluate(async () => {
      const catalog = await window.flowtask.appearance.catalog({})
      return catalog.effective.wallpaper
    })
    expect(imported).toMatchObject({ source: 'imported', format: 'jpeg' })
    await expect(page.getByTestId('wallpaper-option-' + imported!.id)).toBeVisible()

    await page.getByTestId('wallpaper-delete-' + imported!.id).click()
    await page.getByRole('button', { name: '确认删除' }).click()
    await expect(page.getByText('已删除导入壁纸，当前不显示壁纸')).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'none')
    const prefs = await page.evaluate(() => window.flowtask.settings.get())
    expect(prefs.preferences.wallpaper).toEqual({ source: 'none' })
    await expect(page.getByTestId('wallpaper-empty')).toBeVisible()
    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
    fs.rmSync(emptyDir, { recursive: true, force: true })
  }
})

test('missing imported selection falls back with an actionable warning', async () => {
  const context = await launchApp()
  const { page, app } = context
  try {
    await page.getByRole('heading', { name: '任务' }).waitFor()
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] })
    }, sampleJpg)
    const imported = await page.evaluate(() => window.flowtask.appearance.importWallpaper({}))
    expect(imported.imported?.source).toBe('imported')
    const importedId = imported.imported!.id
    fs.rmSync(path.join(context.dataDir, 'appearance', 'imported', `${importedId}.webp`))
    await page.reload()
    await page.getByRole('heading', { name: '任务' }).waitFor()
    await page.getByTestId('nav-settings').click()
    await page.locator('#appearance').scrollIntoViewIfNeeded()
    await expect(page.getByTestId('wallpaper-fallback')).toBeVisible()
    await expect(page.getByTestId('wallpaper-fallback')).toContainText('当前临时显示默认壁纸')
    await page.getByRole('button', { name: '使用回退壁纸' }).click()
    await expect(page.getByTestId('wallpaper-fallback')).toHaveCount(0)
    const prefs = await page.evaluate(() => window.flowtask.settings.get())
    expect(prefs.preferences.wallpaper).toMatchObject({ source: 'bundled' })
    expect(prefs.preferences.wallpaper.id).not.toBeNull()
    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
  }
})
