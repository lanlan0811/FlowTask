import { expect, test, type Page } from '@playwright/test'
import { connectMcp, launchApp, parseTextResult, rest } from './app-context'

function navCount(page: Page, key: 'tasks' | 'brainstorms' | 'cognitive') {
  return page.getByTestId(`nav-${key}`).locator('.ft-navcount')
}

test('侧栏任务与头脑风暴徽标只显示未结束工作，新增与收尾均实时显隐', async () => {
  const context = await launchApp()
  const { page } = context
  try {
    await expect(page.getByRole('heading', { name: '任务' })).toBeVisible()
    const taskCount = navCount(page, 'tasks')
    const stormCount = navCount(page, 'brainstorms')
    const cognitiveCount = navCount(page, 'cognitive')
    await expect(taskCount).toHaveCount(0)
    await expect(stormCount).toHaveCount(0)
    await expect(cognitiveCount).toHaveCount(0)
    await page.evaluate(() => {
      ;(window as unknown as { __flowtaskSidebarMarker?: string }).__flowtaskSidebarMarker = 'keep'
    })

    const root = await rest<{ id: string }>(context, '/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ title: '侧栏根任务' })
    })
    await expect(taskCount).toHaveText('1')
    const child = await rest<{ id: string }>(context, '/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ title: '侧栏子任务', parentId: root.id })
    })
    await expect(taskCount).toHaveText('2')

    await rest(context, `/api/tasks/${root.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'completed' })
    })
    await expect(taskCount).toHaveText('1')
    await rest(context, `/api/tasks/${child.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'completed' })
    })
    await expect(taskCount).toHaveCount(0)

    const cancelled = await rest<{ id: string }>(context, '/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ title: '将被取消的任务' })
    })
    await expect(taskCount).toHaveText('1')
    await rest(context, `/api/tasks/${cancelled.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'cancelled' })
    })
    await expect(taskCount).toHaveCount(0)

    await rest(context, `/api/tasks/${child.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'pending' })
    })
    await expect(taskCount).toHaveText('1')
    await rest(context, `/api/tasks/${child.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'completed' })
    })
    await expect(taskCount).toHaveCount(0)

    await expect(page.getByTestId('nav-brainstorms')).toBeVisible()
    await page.getByTestId('nav-brainstorms').click()
    await expect(page.getByRole('heading', { name: '头脑风暴' }).first()).toBeVisible()
    await page.getByRole('button', { name: '新建头脑风暴' }).first().click()
    await page.locator('#storm-title').fill('侧栏风暴一')
    await page.locator('#storm-seed').fill('验证有未归档风暴时才显示数字')
    await page.getByRole('button', { name: '创建并打开画布' }).click()
    await expect(page.getByRole('heading', { name: '侧栏风暴一' })).toBeVisible()
    await expect(stormCount).toHaveText('1')

    await page.getByTestId('nav-brainstorms').click()
    const firstStorm = page.locator('.ft-storm').filter({ hasText: '侧栏风暴一' })
    await firstStorm.getByRole('button', { name: '归档', exact: true }).click()
    await expect(stormCount).toHaveCount(0)
    await firstStorm.getByRole('button', { name: '恢复', exact: true }).click()
    await expect(stormCount).toHaveText('1')

    await page.getByRole('button', { name: '新建头脑风暴' }).first().click()
    await page.locator('#storm-title').fill('侧栏风暴二')
    await page.locator('#storm-seed').fill('第二条进行中的风暴')
    await page.getByRole('button', { name: '创建并打开画布' }).click()
    await expect(page.getByRole('heading', { name: '侧栏风暴二' })).toBeVisible()
    await expect(stormCount).toHaveText('2')

    await page.getByTestId('nav-brainstorms').click()
    const secondStorm = page.locator('.ft-storm').filter({ hasText: '侧栏风暴二' })
    await secondStorm.getByRole('button', { name: '归档', exact: true }).click()
    await expect(stormCount).toHaveText('1')
    await firstStorm.getByRole('button', { name: '归档', exact: true }).click()
    await expect(stormCount).toHaveCount(0)
    await firstStorm.getByRole('button', { name: '恢复', exact: true }).click()
    await expect(stormCount).toHaveText('1')
    await firstStorm.getByRole('button', { name: '归档', exact: true }).click()
    await expect(stormCount).toHaveCount(0)

    expect(
      await page.evaluate(
        () => (window as unknown as { __flowtaskSidebarMarker?: string }).__flowtaskSidebarMarker
      )
    ).toBe('keep')
    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
  }
})

test('FCVM 自动会话与手动会话的认知徽标显隐，任务验收完成后徽标消失', async () => {
  const context = await launchApp()
  const { page } = context
  const mcp = await connectMcp(context, 'e2e-sidebar-mcp')
  try {
    await expect(page.getByRole('heading', { name: '任务' })).toBeVisible()
    const taskCount = navCount(page, 'tasks')
    const cognitiveCount = navCount(page, 'cognitive')
    await expect(taskCount).toHaveCount(0)
    await expect(cognitiveCount).toHaveCount(0)
    await page.evaluate(() => {
      ;(window as unknown as { __flowtaskSidebarMarker?: string }).__flowtaskSidebarMarker = 'keep'
    })

    const created = parseTextResult<{ id: string; status: string }>(
      await mcp.callTool({
        name: 'manage_tasks',
        arguments: {
          action: 'create',
          title: 'FCVM 侧栏任务',
          acceptanceCriteria: [{ content: 'FCVM 流程可验收' }]
        }
      })
    )
    expect(created.status).toBe('pending')
    await expect(taskCount).toHaveText('1')
    await expect(cognitiveCount).toHaveText('1')

    const detail = parseTextResult<{ criteria: Array<{ id: string }> }>(
      await mcp.callTool({
        name: 'query_tasks',
        arguments: { mode: 'detail', taskId: created.id }
      })
    )
    const criterionId = detail.criteria[0]!.id
    const started = await mcp.callTool({
      name: 'manage_tasks',
      arguments: { action: 'update', taskId: created.id, status: 'in_progress' }
    })
    expect(started.isError).not.toBe(true)
    const accepted = await mcp.callTool({
      name: 'submit_acceptance',
      arguments: {
        taskId: created.id,
        passed: true,
        mode: 'ai_self',
        criteriaResults: [{ criterionId, result: 'passed', evidence: 'E2E 通过' }]
      }
    })
    expect(accepted.isError).not.toBe(true)
    await expect(taskCount).toHaveCount(0)
    await expect(cognitiveCount).toHaveText('1')

    await page.getByTestId('nav-cognitive').click()
    await expect(page.getByRole('heading', { name: '认知虚拟机' })).toBeVisible()
    const terminate = page.getByRole('button', { name: '终止', exact: true })
    await expect(terminate).toBeVisible({ timeout: 15_000 })
    await terminate.click()
    await expect(page.getByText('已终止').first()).toBeVisible({ timeout: 15_000 })
    await expect(cognitiveCount).toHaveCount(0)
    await expect(taskCount).toHaveCount(0)

    const manualRoot = await rest<{ id: string }>(context, '/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ title: '手动认知会话目标' })
    })
    await expect(taskCount).toHaveText('1')
    const manualSession = await page.evaluate(async (rootTaskId) => {
      const bridge = (window as unknown as {
        flowtask: {
          cognitive: {
            create: (input: { rootTaskId: string }) => Promise<{ session: { id: string } }>
            halt: (input: { sessionId: string; requestId: string }) => Promise<unknown>
          }
        }
      }).flowtask
      const createdDetail = await bridge.cognitive.create({ rootTaskId })
      return createdDetail.session.id
    }, manualRoot.id)
    await expect(cognitiveCount).toHaveText('1')
    await page.evaluate(async (sessionId) => {
      const bridge = (window as unknown as {
        flowtask: {
          cognitive: {
            halt: (input: { sessionId: string; requestId: string }) => Promise<unknown>
          }
        }
      }).flowtask
      await bridge.cognitive.halt({ sessionId, requestId: `e2e-sidebar-halt-${sessionId}` })
    }, manualSession)
    await expect(cognitiveCount).toHaveCount(0)
    await expect(taskCount).toHaveText('1')

    await rest(context, `/api/tasks/${manualRoot.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'cancelled' })
    })
    await expect(taskCount).toHaveCount(0)
    expect(
      await page.evaluate(
        () => (window as unknown as { __flowtaskSidebarMarker?: string }).__flowtaskSidebarMarker
      )
    ).toBe('keep')
    expect(context.consoleErrors).toEqual([])
  } finally {
    await mcp.close()
    await context.close()
  }
})
