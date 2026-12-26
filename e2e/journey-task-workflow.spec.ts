import { expect, test } from '@playwright/test'
import { connectMcp, launchApp, parseTextResult, rest } from './app-context'

test('journey 1：任务闭环、验收问题与 MCP 实时进度', async () => {
  const context = await launchApp()
  const { page } = context
  const navTaskCount = page.getByTestId('nav-tasks-count')
  try {
    let rootId = ''
    let criterionId = ''

    await test.step('新建根任务、子任务并批量拆解', async () => {
      await expect(page.getByRole('heading', { name: '任务' })).toBeVisible()
      await expect(page.getByText('还没有任务').first()).toBeVisible()
      await expect(navTaskCount).toHaveCount(0)

      await page.getByTestId('new-root-task').click()
      await page.locator('#task-title').fill('发布准备')
      await page.locator('#task-description').fill('发布前需要完成检查、文档与验收。')
      await page.getByRole('button', { name: '添加标准' }).click()
      await page.getByPlaceholder('验收标准 1').fill('发布检查通过')
      await page.getByRole('button', { name: '创建任务' }).click()
      await expect(page.getByTestId('task-title')).toHaveText('发布准备')
      await expect(navTaskCount).toHaveText('1')
      rootId = page.url().match(/#\/tasks\/([0-9a-f-]+)/)?.[1] ?? ''
      expect(rootId).toBeTruthy()

      await page.getByTestId(`task-node-${rootId}`).click({ button: 'right' })
      await page.getByRole('menuitem', { name: '新建子任务' }).click()
      await page.locator('#task-title').fill('编写发布说明')
      await page.getByRole('button', { name: '创建任务' }).click()
      await expect(page.getByTestId('task-title')).toHaveText('编写发布说明')
      await expect(navTaskCount).toHaveText('2')

      await page.getByTestId(`task-node-${rootId}`).click()
      await expect(page.getByTestId('task-title')).toHaveText('发布准备')
      await page.getByTestId('open-outline-dialog').click()
      await page.locator('#outline-text').fill('- 检查构建产物\n  - 核对版本号\n- 更新文档')
      await page.getByRole('button', { name: '预览' }).click()
      await expect(page.getByText('预览（3 个任务）')).toBeVisible()
      await page.getByRole('button', { name: '确认写入' }).click()
      await expect(page.getByTestId('task-tree').getByText('检查构建产物')).toBeVisible()
      await expect(navTaskCount).toHaveText('5')
    })

    await test.step('外部写入实时刷新并完成验收失败到问题闭环', async () => {
      await rest(context, '/api/tasks', {
        method: 'POST',
        body: JSON.stringify({ title: '外部创建的根任务', description: '用于验证实时刷新' })
      })
      await expect(page.getByTestId('task-tree').getByText('外部创建的根任务')).toBeVisible()
      await expect(navTaskCount).toHaveText('6')

      await page.getByTestId(`task-node-${rootId}`).click()
      await expect(page.getByTestId('task-title')).toHaveText('发布准备')
      const detail = await rest<{
        criteria: Array<{ id: string }>
      }>(context, `/api/tasks/${rootId}`)
      criterionId = detail.criteria[0]!.id
      await page.getByTestId('task-submit-acceptance').click()
      await page.getByTestId(`acceptance-result-${criterionId}`).click()
      await page.getByRole('option', { name: '未通过' }).click()
      await page.getByTestId('acceptance-submit').click()
      await expect(page.getByText(/验收未通过，已生成 1 个问题/)).toBeVisible()
      await expect(page.getByRole('dialog')).toBeHidden()

      await page.getByRole('tab', { name: /^问题/ }).click()
      await expect(page.getByText('发布检查通过').last()).toBeVisible()
      await page.getByRole('button', { name: '验收问题' }).click()
      await page.getByTestId('issue-acceptance-submit').click()
      await expect(page.getByText('问题验收已通过')).toBeVisible()
      await expect(page.getByRole('dialog')).toBeHidden()
      await expect(page.getByText('已解决').last()).toBeVisible()

      await page.getByTestId('task-submit-acceptance').click()
      await page.getByTestId('acceptance-submit').click()
      await expect(page.getByText('任务验收已通过')).toBeVisible()
      await expect(page.getByRole('dialog')).toBeHidden()
      await expect(page.getByText('已完成', { exact: true }).first()).toBeVisible()
      await expect(navTaskCount).toHaveText('5')

      await page.getByTestId('nav-logs').click()
      await expect(page.getByRole('heading', { name: '日志' })).toBeVisible()
      await page.getByPlaceholder('如 task.update').fill('task.acceptance.submit')
      await page.getByRole('button', { name: '筛选' }).click()
      await expect(page.getByTestId('rollback-preview').first()).toBeVisible()
      await page.getByTestId('rollback-preview').first().click()
      await expect(page.getByRole('heading', { name: '回滚预览' })).toBeVisible()
      await page.getByRole('button', { name: '回滚…' }).click()
      await page.getByRole('button', { name: '确认回滚' }).click()
      await expect(page.getByText(/回滚完成/)).toBeVisible()
      await page.getByTestId('nav-tasks').click()
      await page.getByTestId(`task-node-${rootId}`).click()
      await expect(page.getByTestId('task-title')).toHaveText('发布准备')
      await expect(page.getByText('进行中', { exact: true }).first()).toBeVisible()
      await expect(navTaskCount).toHaveText('6')
    })

    await test.step('MCP 进度实时更新详情和任务树且不丢未提交状态', async () => {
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
      await expect(navTaskCount).toHaveText('7')
      await page.getByTestId(`task-node-${task.id}`).click()
      await expect(page.getByTestId('task-title')).toHaveText('实时进度任务')
      await expect(page.getByTestId('task-progress-empty')).toBeVisible()
      await page.evaluate(() => {
        ;(window as Window & { __flowtaskProgressMarker?: string }).__flowtaskProgressMarker = 'keep'
      })

      const mcp = await connectMcp(context, 'e2e-journey-progress')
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
        expect(
          await page.evaluate(
            () => (window as Window & { __flowtaskProgressMarker?: string }).__flowtaskProgressMarker
          )
        ).toBe('keep')
      } finally {
        await mcp.close()
      }

      const detail = await rest<{
        criteria: Array<{ id: string }>
      }>(context, `/api/tasks/${task.id}`)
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
      await expect(navTaskCount).toHaveText('6')
      expect(
        await page.evaluate(
          () => (window as Window & { __flowtaskProgressMarker?: string }).__flowtaskProgressMarker
        )
      ).toBe('keep')
      await page.reload()
      await expect(page.getByTestId('task-title')).toHaveText('实时进度任务', { timeout: 30_000 })
      await expect(navTaskCount).toHaveText('6')
      await expect(page.getByText('已完成', { exact: true }).first()).toBeVisible()
    })

    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
  }
})
