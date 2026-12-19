import { expect, test } from '@playwright/test'
import { launchApp, rest } from './app-context'

test('FCVM 认知会话：创建、事件驱动周期、暂停恢复与终止', async () => {
  const context = await launchApp()
  const { page } = context
  try {
    const root = await rest<{ id: string }>(context, '/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ title: '认知目标' })
    })

    await page.getByTestId('nav-cognitive').click()
    await expect(page.getByRole('heading', { name: '认知虚拟机' })).toBeVisible()
    await page.getByRole('button', { name: '新建会话' }).click()
    await expect(page.getByRole('heading', { name: '新建认知会话' })).toBeVisible()
    await page.getByRole('dialog').getByRole('combobox').click()
    await page.getByRole('option', { name: '认知目标' }).click()
    await page.getByRole('button', { name: '创建会话' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(page.getByRole('button', { name: '开始', exact: true })).toBeVisible()

    await page.getByRole('button', { name: '开始', exact: true }).click()
    await page.getByRole('tab', { name: /周期 1/ }).click()
    await expect(page.getByRole('tab', { name: /周期 1/ })).toBeVisible()
    await expect(page.getByText('运行中').first()).toBeVisible()

    await page.getByRole('tab', { name: /决策/ }).click()
    await expect(page.getByText('重试 0 次 · 第 1 次尝试').first()).toBeVisible()

    await rest(context, `/api/tasks/${root.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'in_progress' })
    })
    await expect(page.getByRole('tab', { name: /周期 2/ })).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText('继续').first()).toBeVisible()

    await page.getByRole('button', { name: '暂停', exact: true }).click()
    await expect(page.getByText('已暂停').first()).toBeVisible()
    await page.getByRole('button', { name: '恢复', exact: true }).click()
    await expect(page.getByRole('tab', { name: /周期 3/ })).toBeVisible()

    await page.getByRole('button', { name: '推进一轮', exact: true }).click()
    await expect(page.getByRole('tab', { name: /周期 4/ })).toBeVisible()

    await page.getByRole('button', { name: '终止', exact: true }).click()
    await expect(page.getByText('已终止').first()).toBeVisible()
    await expect(page.getByRole('button', { name: '推进一轮', exact: true })).toHaveCount(0)

    await page.getByRole('tab', { name: /检查点/ }).click()
    await expect(page.getByText(/revision/).first()).toBeVisible()

    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
  }
})
