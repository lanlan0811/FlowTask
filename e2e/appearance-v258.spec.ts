import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp } from './app-context'

test('原生主题 radio、GIF 状态、内存入口与轮换草稿', async () => {
  const context = await launchApp()
  try {
    const page = context.page
    await page.getByRole('heading', { name: '任务总览' }).waitFor()
    await page.evaluate(() => window.flowtask.settings.updatePreferences({ theme: 'light' }))
    await page.getByTestId('nav-settings').click()
    await page.getByRole('heading', { name: '设置' }).waitFor()

    const lightRadio = page.getByRole('radio', { name: '浅色' })
    await expect(lightRadio).toBeChecked()
    expect(await lightRadio.evaluate((el) => el.tagName)).toBe('INPUT')

    const gif = path.resolve(
      'apps/desktop/src/main/__tests__/fixtures/appearance/animated.gif'
    )
    await context.app.evaluate(
      ({ dialog }, filePath) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] })
      },
      gif
    )
    await page.getByTestId('wallpaper-import-button').click()
    await expect(page.getByTestId('wallpaper-gif-status')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('wallpaper-gif-status')).toContainText('播放中', {
      timeout: 30_000
    })

    await page.getByRole('radio', { name: '黑色' }).click()
    await expect(page.getByTestId('wallpaper-gif-status')).toContainText(
      '深色主题下显示静态海报'
    )
    await page.getByRole('radio', { name: '浅色' }).click()

    // Simulate a legacy 2.5.5 import: the metadata says GIF but only the
    // static poster exists (animated=false). The UI must explain re-import.
    const importedDir = path.join(context.dataDir, 'appearance', 'imported')
    const metaFiles = fs
      .readdirSync(importedDir)
      .filter((name) => name.endsWith('.json'))
    const animatedMeta = metaFiles.find((name) => {
      const meta = JSON.parse(fs.readFileSync(path.join(importedDir, name), 'utf8')) as {
        animated?: boolean
      }
      return meta.animated === true
    })
    expect(animatedMeta).toBeTruthy()
    const metaPath = path.join(importedDir, animatedMeta!)
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Record<string, unknown>
    meta.animated = false
    delete meta.frameCount
    delete meta.durationMs
    fs.writeFileSync(metaPath, JSON.stringify(meta))
    // Wait for the server scan queue to absorb the metadata edit, then reload
    // so the renderer reads a fresh catalog. Relying on a settings-update
    // invalidation can race with a catalog fetch already in flight from the
    // previous light-theme click.
    await page.evaluate(() => window.flowtask.appearance.catalog({}))
    await page.reload()
    await page.getByTestId('appearance-section').waitFor({ timeout: 30_000 })
    await expect(page.getByTestId('wallpaper-legacy-gif-hint')).toBeVisible({
      timeout: 30_000
    })

    const rotationToggle = page.getByTestId('wallpaper-rotation-toggle')
    if (!(await rotationToggle.isChecked())) await rotationToggle.click()
    const interval = page.getByTestId('wallpaper-rotation-interval')
    await expect(interval).toBeVisible()
    await interval.fill('3')
    await interval.blur()
    await expect(page.getByText('固定间隔必须是 5–10080 分钟的整数。')).toBeVisible()

    await page.getByTestId('appearance-open-memory').click()
    await expect(page.getByTestId('memory-settings-section')).toBeVisible()
    expect(page.url()).toContain('section=memory')
    await page.getByRole('tab', { name: '外观' }).click()
    await expect(page.getByTestId('wallpaper-rotation-interval')).toHaveValue('3')
  } finally {
    await context.close()
  }
})
