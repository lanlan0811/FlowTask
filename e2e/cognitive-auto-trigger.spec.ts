import fs from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { connectMcp, launchApp, parseTextResult, rest, type AppContext } from './app-context'

interface SessionSummary {
  id: string
  rootTaskId: string
  status: string
  origin: 'manual' | 'mcp-auto'
  controller: 'auto' | 'user'
  goalEpoch: number
  triggerTool: string | null
  triggerClient: string | null
}

interface WindowBridge {
  flowtask: {
    cognitive: {
      list: (input: { limit?: number }) => Promise<{ items: SessionSummary[] }>
    }
  }
}

async function listSessions(page: Page): Promise<SessionSummary[]> {
  return page.evaluate(async () => {
    const bridge = (window as unknown as WindowBridge).flowtask
    const result = await bridge.cognitive.list({ limit: 100 })
    return result.items
  })
}

function readTriggerPreference(context: AppContext): unknown {
  const config = JSON.parse(
    fs.readFileSync(path.join(context.dataDir, 'config.json'), 'utf8')
  ) as { preferences?: Record<string, unknown> }
  return config.preferences?.fcvmAutoTriggerOnMcp
}

test('FCVM 自动触发 V2：设置、显式授权、接管/交还、重新启用与诊断', async () => {
  const context = await launchApp()
  const { page } = context
  const mcp = await connectMcp(context, 'e2e-auto-mcp')
  try {
    // 全局开关默认开启、带说明，切换后即时持久化
    await page.getByTestId('nav-settings').click()
    await expect(page.getByRole('heading', { name: '设置' })).toBeVisible()
    await page.getByRole('tab', { name: 'FCVM 自动触发' }).click()
    const toggle = page.getByRole('switch', {
      name: 'AI 通过 MCP 操作任务时自动触发 FCVM'
    })
    await expect(toggle).toBeChecked()
    await toggle.click()
    await expect(toggle).not.toBeChecked()
    await expect.poll(() => readTriggerPreference(context)).toBe(false)

    const disabledTask = parseTextResult<{ id: string }>(
      await mcp.callTool({
        name: 'manage_tasks',
        arguments: { action: 'create', title: 'E2E 关闭开关时不触发' }
      })
    )
    await expect
      .poll(async () => (await listSessions(page)).filter((s) => s.rootTaskId === disabledTask.id).length)
      .toBe(0)

    await toggle.click()
    await expect(toggle).toBeChecked()
    await expect.poll(() => readTriggerPreference(context)).toBe(true)

    // 同步只出现 created，运行时的异步工作器尽快完成首轮
    const autoRoot = parseTextResult<{ id: string }>(
      await mcp.callTool({
        name: 'manage_tasks',
        arguments: { action: 'create', title: 'E2E 自动触发根任务' }
      })
    )
    await expect
      .poll(async () =>
        (await listSessions(page))
          .filter((s) => s.rootTaskId === autoRoot.id)
          .map((s) => s.status)
      )
      .toEqual([expect.not.stringMatching(/^created$/)])
    const autoSession = (await listSessions(page)).find((s) => s.rootTaskId === autoRoot.id)!
    expect(autoSession).toMatchObject({
      origin: 'mcp-auto',
      controller: 'auto',
      goalEpoch: 1,
      triggerTool: 'task_created',
      triggerClient: 'e2e-auto-mcp'
    })

    await page.getByTestId('nav-cognitive').click()
    await expect(page.getByRole('heading', { name: '认知虚拟机' })).toBeVisible()
    const autoSessionButton = page.getByRole('button', { name: /E2E 自动触发根任务/ })
    await expect(autoSessionButton).toBeVisible({ timeout: 15_000 })
    await autoSessionButton.click()
    await expect(page.getByTestId('cognitive-session-origin')).toContainText('来源：MCP 自动触发')
    await expect(page.getByTestId('cognitive-session-origin')).toContainText('触发工具 task_created')
    await expect(page.getByTestId('cognitive-session-origin')).toContainText(
      'MCP 客户端 e2e-auto-mcp'
    )
    await expect(page.getByTestId('cognitive-root-automation')).toBeVisible()
    await expect(page.getByTestId('cognitive-root-mode')).toHaveText('自动模式')
    await expect(page.getByText('控制权：自动管理').first()).toBeVisible()

    // 普通 REST 写入不自动建会话；手动会话不被自动抢占/补启动
    const manualRoot = await rest<{ id: string }>(context, '/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ title: 'E2E 手动会话根任务' })
    })
    await expect
      .poll(async () => (await listSessions(page)).filter((s) => s.rootTaskId === manualRoot.id).length)
      .toBe(0)
    await page.getByRole('button', { name: '新建会话' }).click()
    await expect(page.getByText('选择一个顶层根任务作为目标边界')).toBeVisible()
    await page.getByRole('dialog').getByRole('combobox').click()
    await page.getByRole('option', { name: 'E2E 手动会话根任务' }).click()
    await page.getByRole('button', { name: '创建会话' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()
    const manualSession = (await listSessions(page)).find((s) => s.rootTaskId === manualRoot.id)
    expect(manualSession).toMatchObject({
      origin: 'manual',
      controller: 'user',
      goalEpoch: 1,
      status: 'created'
    })

    await mcp.callTool({
      name: 'manage_tasks',
      arguments: { action: 'update', taskId: manualRoot.id, status: 'in_progress' }
    })
    await expect
      .poll(async () =>
        (await listSessions(page))
          .filter((s) => s.rootTaskId === manualRoot.id)
          .map((s) => `${s.origin}:${s.controller}:${s.status}`)
      )
      .toEqual(['manual:user:created'])

    // 来源筛选
    await page.getByTestId('cognitive-origin-filter-mcp-auto').click()
    await expect(page.getByRole('button', { name: /E2E 自动触发根任务/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /E2E 手动会话根任务/ })).toHaveCount(0)
    await page.getByTestId('cognitive-origin-filter-manual').click()
    await expect(page.getByRole('button', { name: /E2E 手动会话根任务/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /E2E 自动触发根任务/ })).toHaveCount(0)
    await expect(page.getByTestId('cognitive-session-origin')).toContainText('来源：手动创建')
    await page.getByTestId('cognitive-origin-filter-all').click()

    // 暂停/恢复/终止后：状态本身不再等于永久关闭；需显式重新启用自动
    await page.getByRole('button', { name: /E2E 自动触发根任务/ }).first().click()
    await page.getByRole('button', { name: '暂停', exact: true }).click()
    await expect
      .poll(async () =>
        (await listSessions(page)).find((s) => s.id === autoSession.id)?.status
      )
      .toBe('paused')
    await mcp.callTool({
      name: 'manage_tasks',
      arguments: { action: 'update', taskId: autoRoot.id, title: 'E2E 自动触发根任务（暂停后更新）' }
    })
    await page.waitForTimeout(300)
    expect((await listSessions(page)).filter((s) => s.rootTaskId === autoRoot.id)).toHaveLength(1)
    await page.getByRole('button', { name: '恢复', exact: true }).click()
    await expect
      .poll(async () =>
        (await listSessions(page)).find((s) => s.id === autoSession.id)?.status
      )
      .not.toBe('paused')
    await page.getByRole('button', { name: '终止', exact: true }).click()
    await expect
      .poll(async () =>
        (await listSessions(page)).find((s) => s.id === autoSession.id)?.status
      )
      .toBe('halted')
    await mcp.callTool({
      name: 'manage_tasks',
      arguments: { action: 'update', taskId: autoRoot.id, description: '终止后继续写入' }
    })
    await page.waitForTimeout(300)
    expect((await listSessions(page)).filter((s) => s.rootTaskId === autoRoot.id)).toHaveLength(1)

    await page.getByTestId('cognitive-root-rearm').click()
    await expect(page.getByTestId('cognitive-root-mode')).toHaveText('自动模式')
    await mcp.callTool({
      name: 'manage_tasks',
      arguments: { action: 'update', taskId: autoRoot.id, description: '重新启用自动后的写入' }
    })
    await expect
      .poll(async () =>
        (await listSessions(page)).filter((s) => s.rootTaskId === autoRoot.id).length
      )
      .toBe(2)
    await expect
      .poll(async () => {
        const items = (await listSessions(page)).filter((s) => s.rootTaskId === autoRoot.id)
        return items.every((s) => s.status !== 'created')
      })
      .toBe(true)

    // 自动会话人工接管/交还 + 根级人工模式 + 诊断
    const takeoverRoot = parseTextResult<{ id: string }>(
      await mcp.callTool({
        name: 'manage_tasks',
        arguments: { action: 'create', title: 'E2E 接管根任务' }
      })
    )
    await expect
      .poll(async () =>
        (await listSessions(page)).filter((s) => s.rootTaskId === takeoverRoot.id).length
      )
      .toBe(1)
    await expect
      .poll(async () =>
        (await listSessions(page)).find((s) => s.rootTaskId === takeoverRoot.id)?.status
      )
      .not.toBe('created')
    await page.getByRole('button', { name: /E2E 接管根任务/ }).click()
    const takeoverSession = (await listSessions(page)).find(
      (s) => s.rootTaskId === takeoverRoot.id
    )!
    await page.getByTestId('cognitive-session-takeover').click()
    await expect
      .poll(async () =>
        (await listSessions(page)).find((s) => s.id === takeoverSession.id)?.controller
      )
      .toBe('user')
    await expect(page.getByText('控制权：人工控制').first()).toBeVisible()

    await mcp.callTool({
      name: 'manage_tasks',
      arguments: { action: 'update', taskId: takeoverRoot.id, title: '接管后 MCP 写入' }
    })
    await page.waitForTimeout(300)
    expect((await listSessions(page)).filter((s) => s.rootTaskId === takeoverRoot.id)).toHaveLength(1)
    await page.getByTestId('cognitive-job-filter-all').click()
    await expect(page.getByTestId('cognitive-root-automation')).toBeVisible()
    await page.getByTestId('cognitive-job-filter-skipped').click()
    await expect(
      page.locator('[data-testid="cognitive-automation-job"][data-status="skipped"]').first()
    ).toBeVisible()
    await page.getByTestId('cognitive-job-filter-all').click()

    await page.getByTestId('cognitive-session-handback').click()
    await expect
      .poll(async () =>
        (await listSessions(page)).find((s) => s.id === takeoverSession.id)?.controller
      )
      .toBe('auto')

    await page.getByTestId('cognitive-root-mode-manual').click()
    await expect(page.getByTestId('cognitive-root-mode')).toHaveText('人工模式')
    await mcp.callTool({
      name: 'manage_tasks',
      arguments: { action: 'update', taskId: takeoverRoot.id, description: '根人工模式写入' }
    })
    await page.waitForTimeout(300)
    expect((await listSessions(page)).filter((s) => s.rootTaskId === takeoverRoot.id)).toHaveLength(1)
    await page.getByTestId('cognitive-job-filter-skipped').click()
    await expect(
      page.locator('[data-testid="cognitive-automation-job"]').filter({ hasText: '任务树处于人工模式' }).first()
    ).toBeVisible()
    await page.getByTestId('cognitive-job-filter-all').click()
    await page.getByTestId('cognitive-root-mode-auto').click()
    await expect(page.getByTestId('cognitive-root-mode')).toHaveText('自动模式')

    expect(context.consoleErrors).toEqual([])
  } finally {
    await mcp.close()
    await context.close()
  }
})
