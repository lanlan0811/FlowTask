import { expect, test } from '@playwright/test'
import { launchApp } from './app-context'

test('日志筛选写入地址并可恢复，时间过滤与按需详情可用', async () => {
  const context = await launchApp()
  try {
    const { page } = context
    await page.getByRole('heading', { name: '任务总览' }).waitFor()
    await page.evaluate(() => window.flowtask.tasks.create({ title: '日志筛选目标' }))
    await page.getByTestId('nav-logs').click()
    await page.getByRole('heading', { name: '审计日志' }).waitFor()

    await page.locator('#log-action').fill('task.create')
    await page.getByTestId('log-audit-apply').click()
    await expect.poll(() => page.url()).toContain('auditAction=task.create')
    await expect(page.locator('.ft-logtable tbody tr').first()).toContainText('task.create')

    await page.reload()
    await page.getByRole('heading', { name: '审计日志' }).waitFor()
    await expect(page.locator('#log-action')).toHaveValue('task.create')
    await expect(page.locator('.ft-logtable tbody tr').first()).toContainText('task.create')
    await expect.poll(() => page.url()).toContain('auditAction=task.create')

    await page.getByRole('button', { name: '查看' }).first().click()
    const dialog = page.getByTestId('audit-log-dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('操作前快照')
    await expect(dialog).toContainText('操作后快照')
    await dialog.getByRole('button', { name: '关闭' }).first().click()

    const future = await page.evaluate(() => {
      const date = new Date(Date.now() + 60 * 60_000)
      const pad = (value: number): string => String(value).padStart(2, '0')
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
    })
    await page.getByTestId('log-audit-from').fill(future)
    await page.getByTestId('log-audit-apply').click()
    await expect.poll(() => page.url()).toContain(encodeURIComponent('auditFrom'))
    await expect(page.getByText('没有操作日志')).toBeVisible()

    await page.getByRole('tab', { name: /外部调用/ }).click()
    await expect.poll(() => page.url()).toContain('tab=integrations')
    expect(page.url()).toContain('auditAction=task.create')
    await page.getByRole('tab', { name: /操作日志/ }).click()
    await expect(page.locator('#log-action')).toHaveValue('task.create')
    await expect(page.getByText('没有操作日志')).toBeVisible()
  } finally {
    await context.close()
  }
})
