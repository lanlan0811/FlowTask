import { expect, test } from '@playwright/test'
import { launchApp } from './app-context'

test('侧栏新建任务与顶栏通知日志入口可用', async () => {
  const context = await launchApp()
  const { page } = context
  try {
    await expect(page.getByRole('heading', { name: '任务' })).toBeVisible()

    await page.getByTestId('sidebar-new-task').click()
    await expect(page.getByRole('heading', { name: '新建根任务' })).toBeVisible()
    await page.locator('#task-title').fill('从侧栏新建的任务')
    await page.getByRole('button', { name: '创建任务' }).click()
    await expect(page.getByTestId('task-title')).toHaveText('从侧栏新建的任务')

    await page.getByRole('link', { name: '通知日志' }).click()
    await expect(page.getByRole('heading', { name: '审计日志' })).toBeVisible()
    await expect(page.getByRole('tab', { name: /通知日志/ })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByText('没有到期通知')).toBeVisible()

    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
  }
})
