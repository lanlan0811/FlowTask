import { expect, test } from '@playwright/test'
import { connectMcp, launchApp, parseTextResult, rest } from './app-context'

test('Agent 通过 MCP 上报的进度在任务未完成时实时刷新任务详情与任务树', async () => {
  const context = await launchApp()
  const { page } = context
  try {
    await expect(page.getByRole('heading', { name: '任务' })).toBeVisible()
    const task = await rest<{ id: string }>(context, '/api/tasks', {
      method: 'POST',
      body: JSON.stringify({
        title: '实时进度任务',
        acceptanceCriteria: [{ content: '完成后通过验收' }]
      })
    })
    await rest(context, `/api/tasks/${task.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'in_progress' })
    })
    await expect(page.getByTestId(`task-node-${task.id}`)).toBeVisible()
    await page.getByTestId(`task-node-${task.id}`).click()
    await expect(page.getByTestId('task-title')).toHaveText('实时进度任务')
    await expect(page.getByTestId('task-progress-empty')).toBeVisible()

    await page.evaluate(() => {
      ;(window as Window & { __flowtaskProgressMarker?: string }).__flowtaskProgressMarker = 'keep'
    })

    const mcp = await connectMcp(context, 'e2e-mcp-progress')
    try {
      const first = await mcp.callTool({
        name: 'manage_tasks',
        arguments: {
          action: 'report_progress',
          taskId: task.id,
          percent: 25,
          note: '已完成需求梳理'
        }
      })
      expect(first.isError).not.toBe(true)
      expect(parseTextResult(first)).toMatchObject({ progressPercent: 25 })
      await expect(page.getByTestId('task-progress-percent')).toHaveText('25%')
      await expect(page.getByTestId('task-progress-note')).toHaveText('已完成需求梳理')
      await expect(page.getByTestId(`task-progress-${task.id}`)).toHaveText('25%')

      const second = await mcp.callTool({
        name: 'manage_tasks',
        arguments: {
          action: 'report_progress',
          taskId: task.id,
          percent: 60,
          note: '核心实现完成，正在运行测试'
        }
      })
      expect(second.isError).not.toBe(true)
      await expect(page.getByTestId('task-progress-percent')).toHaveText('60%')
      await expect(page.getByTestId('task-progress-note')).toHaveText('核心实现完成，正在运行测试')
      await expect(page.getByTestId(`task-progress-${task.id}`)).toHaveText('60%')
      await expect(page.getByText('进行中', { exact: true }).first()).toBeVisible()
      expect(
        await page.evaluate(
          () => (window as Window & { __flowtaskProgressMarker?: string }).__flowtaskProgressMarker
        )
      ).toBe('keep')
    } finally {
      await mcp.close()
    }

    const detail = await rest<{ criteria: Array<{ id: string }> }>(
      context,
      `/api/tasks/${task.id}`
    )
    await rest(context, `/api/tasks/${task.id}/acceptance`, {
      method: 'POST',
      body: JSON.stringify({
        passed: true,
        mode: 'ai_self',
        criteriaResults: [{ criterionId: detail.criteria[0]!.id, result: 'passed' }]
      })
    })
    await expect(page.getByTestId('task-progress-percent')).toHaveText('100%')
    await expect(page.getByTestId('task-progress-note')).toHaveText('核心实现完成，正在运行测试')
    await expect(page.getByText('已完成', { exact: true }).first()).toBeVisible()
    expect(
      await page.evaluate(
        () => (window as Window & { __flowtaskProgressMarker?: string }).__flowtaskProgressMarker
      )
    ).toBe('keep')
  } finally {
    await context.close()
  }
})
