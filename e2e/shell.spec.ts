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

test('窄窗口下长标题不撑破任务树、认知会话列表与日志操作列', async () => {
  const context = await launchApp()
  const { page } = context
  try {
    await expect(page.getByRole('heading', { name: '任务' })).toBeVisible()
    await context.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(1366, 705)
    })
    await page.evaluate(async () => {
      const api = (window as unknown as {
        flowtask: {
          tasks: { create: (input: Record<string, unknown>) => Promise<{ id: string }> }
          cognitive: { create: (input: { rootTaskId: string }) => Promise<unknown> }
        }
      }).flowtask
      const first = await api.tasks.create({
        title: '实现 FCVM 简程循环认知虚拟机（Phase 1-4）',
        priority: 'urgent',
        blockDeep: true
      })
      for (const title of [
        'Phase 1：认知状态基础（契约/六张表/迁移）',
        'Phase 2：双环最小闭环（外环五阶段/内环九态）',
        'Phase 3：风险与受控限制（停滞/重试/升级）',
        'Phase 4：可观测性与认知页面（IPC/UI/文档）',
        '文档与最终验收（FCVM 文档/回归/构建）',
        '严格验收 FCVM 实现（RFC §10）'
      ]) {
        await api.tasks.create({ parentId: first.id, title })
      }
      const second = await api.tasks.create({
        title: '桌面端自动更新：GitHub / GitCode 双源与网络探测',
        priority: 'high'
      })
      for (const title of [
        '自动更新核心：双源探测、版本选择、下载校验与回退',
        '自动更新接入：IPC 契约、主进程调度、设置页与更新弹窗',
        '发布流程：SHA-256 校验文件与 GitCode Release 同步',
        '文档同步与严格验收（lint/typecheck/测试/构建）'
      ]) {
        await api.tasks.create({ parentId: second.id, title })
      }
      await api.cognitive.create({ rootTaskId: first.id })
      await api.cognitive.create({ rootTaskId: second.id })
    })

    await page.getByTestId('nav-tasks').click()
    await expect(
      page.getByTestId('task-tree').getByText('实现 FCVM 简程循环认知虚拟机（Phase 1-4）', { exact: true })
    ).toBeVisible()
    const treeOverflow = await page.locator('.ft-tree-scroll').evaluate((element) => ({
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth
    }))
    expect(treeOverflow.scrollWidth).toBeLessThanOrEqual(treeOverflow.clientWidth)

    await page.getByTestId('nav-cognitive').click()
    await expect(page.locator('.ft-session').first()).toBeVisible()
    const sessionOverflow = await page.locator('.ft-session-list').evaluate((element) => ({
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth
    }))
    expect(sessionOverflow.scrollWidth).toBeLessThanOrEqual(sessionOverflow.clientWidth)

    await page.getByTestId('nav-templates').click()
    await expect(page.locator('.ft-stepnum').first()).toBeVisible()
    const stepStyle = await page.locator('.ft-stepnum').first().evaluate((element) => {
      const style = getComputedStyle(element)
      return { display: style.display, marginTop: style.marginTop }
    })
    expect(stepStyle.display).not.toBe('block')
    expect(stepStyle.marginTop).toBe('0px')

    await page.getByTestId('nav-logs').click()
    await expect(page.locator('.ft-logtable')).toBeVisible()
    const tableOverflow = await page.locator('.ft-tablewrap').evaluate((element) => ({
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth
    }))
    expect(tableOverflow.scrollWidth).toBeLessThanOrEqual(tableOverflow.clientWidth)
    const actionRowHeights = await page.locator('.ft-tableactions').evaluateAll((elements) =>
      elements.map((element) => element.getBoundingClientRect().height)
    )
    expect(actionRowHeights.length).toBeGreaterThan(0)
    for (const height of actionRowHeights) expect(height).toBeLessThan(40)

    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
  }
})
