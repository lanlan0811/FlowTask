import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp } from './app-context'

test('appearance optimistic preview rolls back when persistence fails', async () => {
  const context = await launchApp()
  const { page } = context
  const configPath = path.join(context.dataDir, 'config.json')
  const backupPath = path.join(context.dataDir, 'config-rollback-test.json')
  try {
    await page.getByRole('heading', { name: '任务' }).waitFor()
    await page.getByTestId('nav-settings').click()
    await page.locator('#appearance').scrollIntoViewIfNeeded()
    fs.renameSync(configPath, backupPath)
    fs.mkdirSync(configPath)
    const before = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary').trim())
    await page.getByRole('radio', { name: '青岚配色' }).click()
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()))
      .toBe(before)
    await expect(page.locator('html')).toHaveAttribute('data-palette', 'ocean')
    await expect(page.getByText('操作失败，请稍后重试').first()).toBeVisible()
    await expect(page.getByRole('radio', { name: '海蓝配色' })).toBeChecked()

    const slider = page.getByRole('slider', { name: '模糊度' })
    await slider.focus()
    await slider.press('End')
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ft-glass-blur').trim()))
      .toBe('16px')
    await expect(page.getByRole('switch', { name: '毛玻璃效果' })).toBeChecked()
    expect(context.consoleErrors).toEqual([])
  } finally {
    if (fs.existsSync(configPath) && fs.lstatSync(configPath).isDirectory()) {
      fs.rmdirSync(configPath)
    }
    if (fs.existsSync(backupPath)) {
      fs.renameSync(backupPath, configPath)
    }
    await context.close()
  }
})
