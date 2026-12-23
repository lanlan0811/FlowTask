import { expect, test } from '@playwright/test'
import { connectMcp, ensureBrainstormAsideOpen, launchApp, parseTextResult, rest } from './app-context'

test('桌面端完整闭环：建树、批量拆解、模板、验收问题、回滚、头脑风暴与外部 AI', async () => {
  const context = await launchApp()
  const { page } = context
  try {
    await expect(page.getByRole('heading', { name: '任务' })).toBeVisible()
    await expect(page.getByText('还没有任务').first()).toBeVisible()

    // 1. 新建根任务（带验收标准）
    await page.getByTestId('new-root-task').click()
    await page.locator('#task-title').fill('发布准备')
    await page.locator('#task-description').fill('发布前需要完成检查、文档与验收。')
    await page.getByRole('button', { name: '添加标准' }).click()
    await page.getByPlaceholder('验收标准 1').fill('发布检查通过')
    await page.getByRole('button', { name: '创建任务' }).click()
    await expect(page.getByTestId('task-title')).toHaveText('发布准备')
    const rootId = page.url().match(/#\/tasks\/([0-9a-f-]+)/)?.[1]
    expect(rootId).toBeTruthy()

    // 2. 通过右键菜单新建子任务
    await page.getByTestId(`task-node-${rootId}`).click({ button: 'right' })
    await page.getByRole('menuitem', { name: '新建子任务' }).click()
    await page.locator('#task-title').fill('编写发布说明')
    await page.getByRole('button', { name: '创建任务' }).click()
    await expect(page.getByTestId('task-title')).toHaveText('编写发布说明')

    // 3. 批量拆解到根任务下
    await page.getByTestId(`task-node-${rootId}`).click()
    await expect(page.getByTestId('task-title')).toHaveText('发布准备')
    await page.getByTestId('open-outline-dialog').click()
    await page.locator('#outline-text').fill('- 检查构建产物\n  - 核对版本号\n- 更新文档')
    await page.getByRole('button', { name: '预览' }).click()
    await expect(page.getByText('预览（3 个任务）')).toBeVisible()
    await page.getByRole('button', { name: '确认写入' }).click()
    await expect(page.getByTestId('task-tree').getByText('检查构建产物')).toBeVisible()

    // 4. 保存为模板，并在模板页应用
    await page.getByTestId(`task-node-${rootId}`).click({ button: 'right' })
    await page.getByRole('menuitem', { name: '另存为模板' }).click()
    await page.locator('#template-name').fill('发布模板')
    await page.getByRole('button', { name: '保存模板' }).click()
    await expect(page.getByText('模板已保存')).toBeVisible()
    await page.getByTestId('nav-templates').click()
    await expect(page.getByText('发布模板').first()).toBeVisible()
    await page.getByRole('button', { name: '应用模板' }).first().click()
    await page.getByTestId('template-select').click()
    await page.getByRole('option', { name: /发布模板/ }).click()
    await page.getByTestId('template-apply-submit').click()
    await expect(page.getByText(/模板已应用/)).toBeVisible()
    await page.getByTestId('nav-tasks').click()

    // 5. 外部 REST 写入后界面实时刷新
    await rest(context, '/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ title: '外部创建的根任务', description: '用于验证实时刷新' })
    })
    await expect(page.getByTestId('task-tree').getByText('外部创建的根任务')).toBeVisible()

    // 6. 验收失败自动生成问题
    await page.getByTestId(`task-node-${rootId}`).click()
    await expect(page.getByTestId('task-title')).toHaveText('发布准备')
    const detail = await rest<{ criteria: Array<{ id: string }> }>(context, `/api/tasks/${rootId}`)
    const criterionId = detail.criteria[0]!.id
    await page.getByTestId('task-submit-acceptance').click()
    await page.getByTestId(`acceptance-result-${criterionId}`).click()
    await page.getByRole('option', { name: '未通过' }).click()
    await page.getByTestId('acceptance-submit').click()
    await expect(page.getByText(/验收未通过，已生成 1 个问题/)).toBeVisible()
    await expect(page.getByRole('dialog')).toBeHidden()

    // 7. 问题闭环：验收问题 -> 解决
    await page.getByRole('tab', { name: /^问题/ }).click()
    await expect(page.getByText('发布检查通过').last()).toBeVisible()
    await page.getByRole('button', { name: '验收问题' }).click()
    await page.getByTestId('issue-acceptance-submit').click()
    await expect(page.getByText('问题验收已通过')).toBeVisible()
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(page.getByText('已解决').last()).toBeVisible()

    // 8. 重新提交任务验收并通过
    await page.getByTestId('task-submit-acceptance').click()
    await page.getByTestId('acceptance-submit').click()
    await expect(page.getByText('任务验收已通过')).toBeVisible()
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(page.getByText('已完成', { exact: true }).first()).toBeVisible()

    // 9. 在操作日志中回滚最终任务验收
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

    // 10. 头脑风暴：用户节点 -> 外部 MCP 提议 -> 采纳 -> 定稿 -> 生成任务
    await page.getByTestId('nav-brainstorms').click()
    await page.getByRole('heading', { name: '头脑风暴' }).first().waitFor()
    await page.getByRole('button', { name: '新建头脑风暴' }).first().click()
    await page.locator('#storm-title').fill('搜索体验')
    await page.locator('#storm-seed').fill('让搜索结果更符合用户预期')
    await page.getByRole('button', { name: '创建并打开画布' }).click()
    await expect(page.getByRole('heading', { name: '搜索体验' })).toBeVisible()
    await ensureBrainstormAsideOpen(page)
    const stormId = page.url().match(/#\/brainstorms\/([0-9a-f-]+)/)?.[1]
    expect(stormId).toBeTruthy()

    await page.getByTestId('brainstorm-add-node').click()
    await page.locator('#brainstorm-node-content').fill('优化搜索排序')
    await page.getByRole('button', { name: '创建节点' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()
    await page.getByTestId('brainstorm-add-node').click()
    await page.getByTestId('brainstorm-node-type').click()
    await page.getByRole('option', { name: '验收要点' }).click()
    await page.getByTestId('brainstorm-node-parent').click()
    await page.getByRole('option', { name: /优化搜索排序/ }).click()
    await page.locator('#brainstorm-node-content').fill('相关结果优先')
    await page.getByRole('button', { name: '创建节点' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()

    const storm = await rest<{
      nodes: Array<{ id: string; content: string; type: string; status: string }>
    }>(context, `/api/brainstorms/${stormId}`)
    const requirementNode = storm.nodes.find(
      (node) => node.type === 'requirement' && node.content === '优化搜索排序'
    )
    expect(requirementNode).toBeTruthy()

    const mcp = await connectMcp(context, 'e2e-mcp-proposal')
    let proposalId = ''
    try {
      const result = await mcp.callTool({
        name: 'manage_brainstorms',
        arguments: {
          action: 'propose_nodes',
          brainstormId: stormId,
          nodes: [
            {
              tempId: 'p1',
              parentId: requirementNode!.id,
              type: 'requirement',
              content: '外部补充需求'
            }
          ]
        }
      })
      expect(result.isError).not.toBe(true)
      const parsed = parseTextResult<{ idMap: Record<string, string> }>(result)
      proposalId = parsed.idMap.p1!
    } finally {
      await mcp.close()
    }
    await expect(
      page.getByRole('tabpanel', { name: /提议箱/ }).getByText('外部补充需求')
    ).toBeVisible()
    await page.getByTestId(`proposal-accept-${proposalId}`).click()
    await expect(page.getByText('提议已采纳')).toBeVisible()
    await expect(page.getByTestId(`proposal-accept-${proposalId}`)).toBeHidden()

    await page.getByTestId('brainstorm-finalize').click()
    await expect(page.getByRole('heading', { name: '定稿头脑风暴' })).toBeVisible()
    await page.locator('#finalize-note').fill('E2E 定稿')
    const warningAck = page.getByRole('checkbox', { name: /我已阅读以上提示/ })
    if (await warningAck.isVisible()) await warningAck.check()
    await page.getByRole('button', { name: '生成定稿版本' }).click()
    await expect(page.getByText(/已生成定稿版本/)).toBeVisible()
    await page.getByRole('tab', { name: '版本' }).click()
    await page.getByTestId('generate-preview').click()
    await expect(page.getByText(/将新建根任务「搜索体验」/)).toBeVisible()
    await page.getByTestId('generate-tasks').click()
    await expect(page.getByText(/已生成 .* 个任务/)).toBeVisible()

    await page.getByTestId('nav-tasks').click()
    await expect(page.getByTestId('task-tree').getByText('搜索体验')).toBeVisible()
    await expect(page.getByTestId('task-tree').getByText('优化搜索排序')).toBeVisible()
    await expect(page.getByTestId('task-tree').getByText('外部补充需求')).toBeVisible()

    // 11. 外部 MCP 创建任务也实时进入任务树
    const mcpTask = await connectMcp(context, 'e2e-mcp-task')
    try {
      const created = await mcpTask.callTool({
        name: 'manage_tasks',
        arguments: { action: 'create', title: 'MCP 外部任务' }
      })
      expect(created.isError).not.toBe(true)
    } finally {
      await mcpTask.close()
    }
    await expect(page.getByTestId('task-tree').getByText('MCP 外部任务')).toBeVisible()

    expect(context.consoleErrors).toEqual([])
  } finally {
    await context.close()
  }
})
