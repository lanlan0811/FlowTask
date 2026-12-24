import fs from 'node:fs'
import { expect, test } from '@playwright/test'
import { launchApp } from './app-context'

test('内存与性能：默认开启、真实数据显示、立即优化与关闭后重启保持', async () => {
  const first = await launchApp({ keepData: true })
  try {
    const { page } = first
    await page.getByRole('heading', { name: '任务总览' }).waitFor()
    await page.getByTestId('nav-settings').click()
    await page.getByRole('tab', { name: '内存与性能' }).click()
    const section = page.getByTestId('memory-settings-section')
    await expect(section).toBeVisible()

    const toggle = page.getByTestId('memory-auto-optimize-switch')
    await expect(toggle).toBeChecked()
    await expect(section).toContainText('自动优化阈值')
    await expect(section).toContainText('当前应用私有内存')
    await expect(section).toContainText('尚未执行')

    const initial = await page.evaluate(() => window.flowtask.memory.status({}))
    expect(initial.autoOptimize).toBe(true)
    expect(initial.privateBytes).toBeGreaterThan(20 * 1024 * 1024)
    expect(initial.workingSetBytes).toBeGreaterThan(20 * 1024 * 1024)
    expect(initial.thresholdBytes).toBeGreaterThan(100 * 1024 * 1024)
    expect(initial.optimizationCount).toBe(0)
    // Settings 页面展示的是主进程传回的真实值（数字在两次采样间会波动，按格式断言）。
    await expect(section).toContainText(/当前应用私有内存\s*\d+ MB/)
    await expect(section).toContainText(/当前工作集\s*\d+ MB/)
    await expect(section).not.toContainText('读取中')

    await page.getByTestId('memory-optimize-now').click()
    await expect(page.getByText('内存优化已完成')).toBeVisible()
    await expect
      .poll(async () => {
        const s = await page.evaluate(() => window.flowtask.memory.status({}))
        return s.optimizationCount
      })
      .toBe(1)
    await expect(section).toContainText('（手动）')
    const after = await page.evaluate(() => window.flowtask.memory.status({}))
    expect(after.lastReason).toBe('manual')
    expect(after.lastOptimizationAt).toBeTruthy()

    await toggle.click()
    await expect(toggle).not.toBeChecked()
    await expect(page.getByText('已关闭自动内存优化')).toBeVisible()
    await expect
      .poll(async () => (await page.evaluate(() => window.flowtask.memory.status({}))).autoOptimize)
      .toBe(false)

    const dataDir = first.dataDir
    const userDataDir = first.userDataDir
    await first.close()

    const second = await launchApp({ dataDir, userDataDir, keepData: true })
    try {
      const page2 = second.page
      await page2.getByRole('heading', { name: '任务总览' }).waitFor()
      await page2.getByTestId('nav-settings').click()
      await page2.getByRole('tab', { name: '内存与性能' }).click()
      const toggle2 = page2.getByTestId('memory-auto-optimize-switch')
      await expect(toggle2).not.toBeChecked()
      const persisted = await page2.evaluate(() => window.flowtask.memory.status({}))
      expect(persisted.autoOptimize).toBe(false)

      await toggle2.click()
      await expect(toggle2).toBeChecked()
      await expect(page2.getByText('已开启自动内存优化')).toBeVisible()
      await expect
        .poll(async () => (await page2.evaluate(() => window.flowtask.memory.status({}))).autoOptimize)
        .toBe(true)
    } finally {
      await second.close()
    }
    fs.rmSync(dataDir, { recursive: true, force: true })
    fs.rmSync(userDataDir, { recursive: true, force: true })
  } finally {
    await first.close().catch(() => undefined)
  }
})

test('低内存档位：550MB 阈值、优化保留未保存输入且并发写入全部成功', async () => {
  const context = await launchApp({ env: { FLOWTASK_LOW_MEMORY_TIER: '1' } })
  try {
    const { page } = context
    await page.getByRole('heading', { name: '任务总览' }).waitFor()
    const initial = await page.evaluate(() => window.flowtask.memory.status({}))
    expect(initial.lowMemoryTier).toBe(true)
    expect(initial.thresholdBytes).toBe(550 * 1024 * 1024)
    expect(initial.autoOptimize).toBe(true)

    await page.getByTestId('nav-settings').click()
    await page.getByRole('tab', { name: '内存与性能' }).click()
    const section = page.getByTestId('memory-settings-section')
    await expect(section).toContainText('低内存档位')
    await expect(section).toContainText('550 MB')

    await page.getByTestId('nav-tasks').click()
    await page.getByTestId('sidebar-new-task').click()

    // 1. 未保存的输入：输入一个标题后触发内存优化，输入框内容必须原样保留。
    const input = page.locator('#task-title')
    await input.fill('未保存的输入不能丢')
    const result = await page.evaluate(async () => {
      // 2. 写入与优化并发：20 个 create 请求全部提交的同时立刻触发 optimize。
      const creates = Array.from({ length: 20 }, (_, i) =>
        window.flowtask.tasks.create({ title: `并发写入 ${i + 1}` })
      )
      const [created, status] = await Promise.all([
        Promise.all(creates),
        window.flowtask.memory.optimize({})
      ])
      return { created: created.length, status }
    })
    expect(result.created).toBe(20)
    expect(result.status.lastReason).toBe('manual')
    await expect(input).toHaveValue('未保存的输入不能丢')
    await expect(page.getByRole('dialog')).toBeVisible()

    const listed = await page.evaluate(() => window.flowtask.tasks.list({ limit: 100 }))
    expect(listed.items.length).toBe(20)
    expect(listed.items.every((item: { title: string }) => item.title.startsWith('并发写入'))).toBe(true)
  } finally {
    await context.close()
  }
})
