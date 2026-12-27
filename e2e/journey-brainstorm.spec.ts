import { expect, test } from '@playwright/test'
import { connectMcp, ensureBrainstormAsideOpen, launchApp, parseTextResult, rest } from './app-context'

test('journey 2：头脑风暴审阅、定稿、生成、追溯与来源标记', async () => {
  const context = await launchApp()
  const { page } = context
  try {
    await page.getByTestId('nav-brainstorms').click()
    await page.getByRole('heading', { name: '头脑风暴' }).first().waitFor()
    await page.getByRole('button', { name: '新建头脑风暴' }).first().click()
    await page.locator('#storm-title').fill('v2.5 流程')
    await page.locator('#storm-seed').fill('验证可信头脑风暴闭环')
    await page.getByRole('button', { name: '创建并打开画布' }).click()
    await expect(page.getByRole('heading', { name: 'v2.5 流程' })).toBeVisible()
    await page.locator('.ft-appearance-island .ts-btn--secondary').first().waitFor()
    const islandButtonStyle = await page.evaluate(() => {
      const button = document.querySelector('.ft-appearance-island .ts-btn--secondary') as HTMLElement
      const style = getComputedStyle(button)
      return {
        backgroundImage: style.backgroundImage,
        boxShadow: style.boxShadow,
        transitionProperty: style.transitionProperty
      }
    })
    expect(islandButtonStyle.backgroundImage).toBe('none')
    expect(islandButtonStyle.boxShadow).toBe('none')
    expect(islandButtonStyle.transitionProperty).not.toContain('transform')
    await ensureBrainstormAsideOpen(page)
    const stormId = page.url().match(/#\/brainstorms\/([0-9a-f-]+)/)?.[1]
    expect(stormId).toBeTruthy()

    await page.getByTestId('brainstorm-add-node').click()
    await page.locator('#brainstorm-node-content').fill('离线可用')
    await page.getByRole('button', { name: '创建节点' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()
    await page.getByTestId('brainstorm-add-node').click()
    await page.getByTestId('brainstorm-node-type').click()
    await page.getByRole('option', { name: '验收要点' }).click()
    await page.getByTestId('brainstorm-node-parent').click()
    await page.getByRole('option', { name: /离线可用/ }).click()
    await page.locator('#brainstorm-node-content').fill('断网后可读取')
    await page.getByRole('button', { name: '创建节点' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()

    const before = await rest<{ nodes: Array<{ id: string; content: string; type: string }> }>(context, `/api/brainstorms/${stormId}`)
    const requirement = before.nodes.find((node) => node.content === '离线可用')!

    await page.getByRole('tab', { name: '轮次' }).click()
    await page.locator('select[aria-label="主持模板"]').selectOption('clarify')
    await page.getByLabel('轮次标题').fill('澄清离线场景')
    await page.getByRole('button', { name: '开始本轮' }).click()
    await expect(page.getByRole('button', { name: '复制本轮提示词' })).toBeVisible()
    const withRound = await rest<{ rounds: Array<{ id: string; lens: string; prompt: string }> }>(context, `/api/brainstorms/${stormId}`)
    const round = withRound.rounds[0]!
    expect(round.lens).toBe('clarify')
    expect(round.prompt).toContain(round.id)

    const mcp = await connectMcp(context, 'e2e-v25')
    try {
      const proposed = parseTextResult<{ idMap: Record<string, string> }>(await mcp.callTool({
        name: 'manage_brainstorms',
        arguments: {
          action: 'propose_nodes',
          brainstormId: stormId,
          roundId: round.id,
          nodes: [
            { tempId: 'parent', parentId: requirement.id, type: 'idea', content: '支持离线打开' },
            { tempId: 'child', parentId: 'parent', type: 'idea', content: '离线时给出状态提示' }
          ]
        }
      }))
      const parentProposal = proposed.idMap.parent!
      await page.getByRole('tab', { name: '提议箱' }).click()
      const parentCard = page.getByTestId(`proposal-card-${parentProposal}`)
      await expect(parentCard.getByText('支持离线打开', { exact: true })).toBeVisible()
      await expect(parentCard.getByText('第 1 轮 · 澄清离线场景')).toBeVisible()
      await parentCard.getByRole('button', { name: '加一票' }).click()
      await expect(parentCard.getByText('票数 1')).toBeVisible()
      await page.getByRole('button', { name: '一键采纳子树' }).click()
      await expect(page.getByText('提议子树已采纳')).toBeVisible()
      const afterSubtree = await rest<{ nodes: Array<{ id: string; status: string }> }>(context, `/api/brainstorms/${stormId}`)
      expect(afterSubtree.nodes.find((n) => n.id === parentProposal)?.status).toBe('accepted')
      expect(afterSubtree.nodes.find((n) => n.id === proposed.idMap.child)?.status).toBe('accepted')

      await mcp.callTool({
        name: 'manage_brainstorms',
        arguments: {
          action: 'propose_nodes', brainstormId: stormId,
          nodes: [
            { tempId: 'edit', parentId: requirement.id, type: 'idea', content: '待编辑提议' },
            { tempId: 'reject', parentId: requirement.id, type: 'idea', content: '待拒绝提议' }
          ]
        }
      })
    } finally {
      await mcp.close()
    }
    const editCard = page.locator('.ft-proposal--proposed').filter({ hasText: '待编辑提议' })
    await editCard.getByRole('button', { name: '编辑后采纳' }).click()
    await page.locator('#accept-edit-content').fill('已编辑的提议')
    await page.getByRole('button', { name: '确认编辑并采纳' }).click()
    await expect(page.getByText('已编辑并采纳')).toBeVisible()
    const rejectCard = page.locator('.ft-proposal--proposed').filter({ hasText: '待拒绝提议' })
    await rejectCard.getByRole('button', { name: '拒绝', exact: true }).click()
    await page.getByLabel('拒绝原因').fill('重复方向')
    await page.getByRole('button', { name: '确认拒绝' }).click()
    await expect(page.getByText('提议已拒绝')).toBeVisible()
    const reviewed = await rest<{ nodes: Array<{ content: string; status: string; rejectionReason?: string | null }> }>(context, `/api/brainstorms/${stormId}`)
    expect(reviewed.nodes.find((n) => n.content === '已编辑的提议')).toMatchObject({ status: 'accepted' })
    expect(reviewed.nodes.find((n) => n.content === '待拒绝提议')).toMatchObject({ status: 'rejected', rejectionReason: '重复方向' })

    await page.getByTestId('brainstorm-finalize').click()
    const ack = page.getByRole('checkbox', { name: /我已阅读以上提示/ })
    if (await ack.isVisible()) await ack.check()
    await page.locator('#finalize-note').fill('v1 基线')
    await page.getByTestId('brainstorm-finalize-confirm').click()
    await expect(page.getByText(/已生成定稿版本/)).toBeVisible()
    await page.getByRole('button', { name: '查看快照' }).first().click()
    await expect(page.getByRole('heading', { name: '版本 v1 不可变快照' })).toBeVisible()
    await page.keyboard.press('Escape')

    await page.getByRole('tab', { name: '大纲' }).click()
    await page.locator('.ft-outline-main').filter({ hasText: '离线可用' }).click()
    await page.locator('#brainstorm-node-content').fill('离线可用（修订）')
    await page.getByRole('button', { name: '保存节点' }).click()
    await expect(page.getByTestId('brainstorm-drift')).toContainText('草稿已偏离 v1')

    await page.getByRole('tab', { name: '版本' }).click()
    await page.locator('summary').filter({ hasText: '逐需求调整' }).click()
    await page.locator(`select[aria-label="优先级 ${requirement.id}"]`).selectOption('high')
    await page.getByTestId('generate-preview').click()
    await expect(page.getByTestId('generate-tasks')).toBeVisible()
    await page.getByTestId('generate-tasks').click()
    await expect(page.getByText(/已生成 \d+ 个任务/)).toBeVisible()
    const generatedDetail = await rest<{ generations: Array<{ id: string; rootTaskIds: string[]; createdTaskIds: string[] }> }>(context, `/api/brainstorms/${stormId}`)
    const generation = generatedDetail.generations.at(-1)!
    const requirementTaskId = generation.createdTaskIds[1]!
    const taskDetail = await rest<{ task: { priority: string }; brainstormSources?: unknown[] }>(context, `/api/tasks/${requirementTaskId}`)
    expect(taskDetail.task.priority).toBe('high')

    await page.reload()
    await expect(page.getByRole('heading', { name: 'v2.5 流程' })).toBeVisible()
    await page.getByRole('tab', { name: '版本' }).click()
    await expect(page.getByText('生成批次与任务血缘')).toBeVisible()
    await expect(page.getByRole('link', { name: '打开生成的任务' }).first()).toBeVisible()
    await page.evaluate((id) => { window.location.hash = `#/tasks/${id}` }, requirementTaskId)
    await expect(page.getByTestId('task-brainstorm-sources')).toBeVisible()
    expect(page.url()).toContain(`/tasks/${requirementTaskId}`)
    await page.getByTestId('task-brainstorm-sources').getByRole('link').first().click()
    await expect(page.getByRole('heading', { name: 'v2.5 流程' })).toBeVisible()
    await page.getByRole('tab', { name: '追溯' }).click()
    await expect(page.getByText(/关联任务/)).toBeVisible()
    await page.getByRole('tab', { name: '大纲' }).click()
    await page.getByLabel('搜索节点内容').fill('离线可用（修订）')
    await expect(page.getByText(/显示 1 \/ \d+/)).toBeVisible()
    await page.getByRole('button', { name: '清除筛选' }).click()

    await test.step('已归档整条从画布删除，任务来源保留并标记已删除', async () => {
      await page.getByRole('button', { name: '归档', exact: true }).click()
      await expect(page.getByRole('button', { name: '恢复', exact: true })).toBeVisible()
      await page.getByTestId('brainstorm-delete').click()
      const confirm = page.getByRole('alertdialog')
      await expect(confirm).toBeVisible()
      await expect(confirm).toContainText('界面不提供恢复')
      await page.getByRole('button', { name: '确认删除' }).click()
      await expect(page).toHaveURL(/#\/brainstorms$/)
      await expect(page.locator('.ft-storm')).toHaveCount(0)
      await expect(page.getByRole('button', { name: /^全部 0$/ })).toBeVisible()

      await page.evaluate((id) => { window.location.hash = `#/tasks/${id}` }, requirementTaskId)
      await expect(page.getByTestId('task-brainstorm-sources')).toBeVisible()
      await expect(page.getByTestId('task-brainstorm-source-deleted')).toContainText('v2.5 流程')
      await expect(page.getByTestId('task-brainstorm-source-deleted')).toContainText('已删除')
      await expect(page.getByTestId('task-brainstorm-sources').getByRole('link')).toHaveCount(0)

      await page.evaluate((id) => { window.location.hash = `#/brainstorms/${id}` }, stormId)
      await expect(page.getByText('头脑风暴不存在或已删除')).toBeVisible()
      await page.getByRole('button', { name: '返回头脑风暴列表' }).click()
      await expect(page).toHaveURL(/#\/brainstorms$/)
      await expect(page.getByText('还没有头脑风暴')).toBeVisible()
    })

    await test.step('进行中整条从列表删除，刷新后不复活', async () => {
      await test.step('外部 AI 经 MCP 按用户种子新建后实时出现在列表', async () => {
        const mcp = await connectMcp(context, 'e2e-brainstorm-create')
        try {
          const created = parseTextResult<{
            brainstorm: { id: string; title: string; seedIdea: string; stage: string; status: string }
            nodes: Array<{ content: string; status: string; source: string }>
          }>(await mcp.callTool({
            name: 'manage_brainstorms',
            arguments: {
              action: 'create',
              title: '外部新建议程',
              seedIdea: '用户希望把会议记录自动整理成可追踪任务'
            }
          }))
          expect(created.brainstorm).toMatchObject({
            title: '外部新建议程',
            stage: 'idea',
            status: 'active'
          })
          expect(created.nodes).toEqual([
            expect.objectContaining({
              content: '用户希望把会议记录自动整理成可追踪任务',
              status: 'accepted',
              source: 'user'
            })
          ])
          const card = page.locator('.ft-storm').filter({ hasText: '外部新建议程' })
          await expect(card).toBeVisible()
          await page.getByTestId(`storm-delete-${created.brainstorm.id}`).click()
          await expect(page.getByRole('alertdialog')).toBeVisible()
          await page.getByRole('button', { name: '确认删除' }).click()
          await expect(card).toHaveCount(0)
        } finally {
          await mcp.close()
        }
      })

      await page.getByRole('button', { name: '新建头脑风暴' }).first().click()
      await page.locator('#storm-title').fill('进行中待删')
      await page.locator('#storm-seed').fill('进行中种子')
      await page.getByRole('button', { name: '创建并打开画布' }).click()
      await expect(page.getByRole('heading', { name: '进行中待删' })).toBeVisible()
      const activeStormId = page.url().match(/#\/brainstorms\/([0-9a-f-]+)/)?.[1]
      expect(activeStormId).toBeTruthy()
      await page.getByRole('button', { name: '返回头脑风暴' }).click()
      await expect(page).toHaveURL(/#\/brainstorms$/)
      await page.getByTestId(`storm-delete-${activeStormId}`).click()
      await expect(page.getByRole('alertdialog')).toBeVisible()
      await page.getByRole('button', { name: '确认删除' }).click()
      await expect(page.locator('.ft-storm')).toHaveCount(0)
      await expect(page.getByRole('button', { name: /^全部 0$/ })).toBeVisible()
      await page.reload()
      await expect(page.getByRole('heading', { name: '头脑风暴' }).first()).toBeVisible()
      await expect(page.locator('.ft-storm')).toHaveCount(0)
      await expect(page.getByText('还没有头脑风暴')).toBeVisible()
    })

    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
  }
})
