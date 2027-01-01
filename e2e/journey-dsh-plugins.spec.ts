import { expect, test } from '@playwright/test'
import { launchApp } from './app-context'

test('journey 6：DSH 插件选择、安装与返回', async () => {
  const context = await launchApp({
    env: { FLOWTASK_DSH_DESKTOP_TEST_MODE: 'missing' }
  })
  const { page } = context
  try {
    await page.getByTestId('nav-dsh-plugin').click()
    await page.getByTestId('dsh-plugin-catalog').waitFor()
    await expect(page.getByTestId('dsh-plugin-card-brainstorm')).toBeVisible()
    await expect(page.getByTestId('dsh-plugin-card-visualizer')).toBeVisible()
    await expect(page.getByTestId('dsh-plugin-card-visualizer')).toContainText('未安装')

    await page.getByTestId('dsh-plugin-open-visualizer').click()
    await page.getByTestId('dsh-plugin-detail').waitFor()
    await expect(page.getByRole('heading', { name: 'DSH Visualizer' })).toBeVisible()
    await expect(page.getByTestId('dsh-install-button')).toBeVisible()
    await page.getByTestId('dsh-install-button').click()
    await page.getByTestId('dsh-install-success').waitFor()

    await page.getByTestId('dsh-plugin-back').click()
    await page.getByTestId('dsh-plugin-catalog').waitFor()
    await expect(page.getByTestId('dsh-plugin-card-visualizer')).toContainText('已安装')
    await expect(page.getByTestId('dsh-plugin-card-brainstorm')).toContainText('已安装')
  } finally {
    await context.close()
  }
})
