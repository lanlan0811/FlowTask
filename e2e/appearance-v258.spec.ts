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
