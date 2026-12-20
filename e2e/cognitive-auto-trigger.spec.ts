import fs from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { connectMcp, launchApp, parseTextResult, rest, type AppContext } from './app-context'

interface SessionSummary {
  id: string
  rootTaskId: string
  status: string
  origin: 'manual' | 'mcp-auto'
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

test('MCP 自动触发 FCVM：开关、来源展示、手动会话与暂停/终止策略', async () => {
  const context = await launchApp()
  const { page } = context
  const mcp = await connectMcp(context, 'e2e-auto-mcp')
  try {
    // 设置开关默认开启、带说明，切换后即时持久化
    await page.getByTestId('nav-settings').click()
    await expect(page.getByRole('heading', { name: '设置' })).toBeVisible()
    const toggle = page.getByRole('switch', {
      name: 'AI 通过 MCP 操作任务时自动触发 FCVM'
    })
    await expect(toggle).toBeChecked()
    await expect(page.getByText(/自动为对应任务树创建并启动认知会话/)).toBeVisible()
    await toggle.click()
    await expect(toggle).not.toBeChecked()
    await expect.poll(() => readTriggerPreference(context)).toBe(false)

    // 关闭后 MCP 成功写操作不创建自动会话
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

    // MCP 成功写操作后自动创建会话，认知页显示来源标识与触发工具、客户端
    const autoRoot = parseTextResult<{ id: string }>(
      await mcp.callTool({
        name: 'manage_tasks',
        arguments: { action: 'create', title: 'E2E 自动触发根任务' }
      })
    )
    await expect
      .poll(async () =>
        (await listSessions(page)).filter((s) => s.rootTaskId === autoRoot.id).length
      )
      .toBe(1)
    const autoSessions = (await listSessions(page)).filter((s) => s.rootTaskId === autoRoot.id)
    expect(autoSessions[0]).toMatchObject({
      origin: 'mcp-auto',
      triggerTool: 'manage_tasks',
      triggerClient: 'e2e-auto-mcp'
    })
    expect(autoSessions[0]!.status).not.toBe('created')

    await page.getByTestId('nav-cognitive').click()
    await expect(page.getByRole('heading', { name: '认知虚拟机' })).toBeVisible()
    const autoSessionButton = page.getByRole('button', { name: /E2E 自动触发根任务/ })
    await expect(autoSessionButton).toBeVisible({ timeout: 15_000 })
    await autoSessionButton.click()
    await expect(page.getByTestId('cognitive-session-origin')).toContainText('来源：MCP 自动触发')
    await expect(page.getByTestId('cognitive-session-origin')).toContainText('触发工具 manage_tasks')
    await expect(page.getByTestId('cognitive-session-origin')).toContainText(
      'MCP 客户端 e2e-auto-mcp'
    )
    await expect(page.getByText('MCP 自动触发').first()).toBeVisible()

    // 普通 REST/UI 写入不触发；手动会话不被 MCP 自动触发抢占或启动
    const manualRoot = await rest<{ id: string }>(context, '/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ title: 'E2E 手动会话根任务' })
    })
    await expect
      .poll(async () => (await listSessions(page)).filter((s) => s.rootTaskId === manualRoot.id).length)
      .toBe(0)
    await page.getByRole('button', { name: '新建会话' }).click()
    await expect(page.getByRole('heading', { name: '新建认知会话' })).toBeVisible()
    await page.getByRole('dialog').getByRole('combobox').click()
    await page.getByRole('option', { name: 'E2E 手动会话根任务' }).click()
    await page.getByRole('button', { name: '创建会话' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()
    const manualSession = (await listSessions(page)).find(
      (s) => s.rootTaskId === manualRoot.id
    )
    expect(manualSession).toMatchObject({ origin: 'manual', status: 'created' })

    await mcp.callTool({
      name: 'manage_tasks',
      arguments: { action: 'update', taskId: manualRoot.id, status: 'in_progress' }
    })
    await expect
      .poll(async () =>
        (await listSessions(page))
          .filter((s) => s.rootTaskId === manualRoot.id)
          .map((s) => `${s.origin}:${s.status}`)
      )
      .toEqual(['manual:created'])

    // 按来源筛选
    await page.getByTestId('cognitive-origin-filter-mcp-auto').click()
    await expect(page.getByRole('button', { name: /E2E 自动触发根任务/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /E2E 手动会话根任务/ })).toHaveCount(0)
    await page.getByTestId('cognitive-origin-filter-manual').click()
    await expect(page.getByRole('button', { name: /E2E 手动会话根任务/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /E2E 自动触发根任务/ })).toHaveCount(0)
    await expect(page.getByTestId('cognitive-session-origin')).toContainText('来源：手动创建')
    await page.getByTestId('cognitive-origin-filter-all').click()

    // 暂停后后续 MCP 操作不自动恢复，也不新建；恢复后手动终止，后续 MCP 操作不再唤醒
    await page.getByRole('button', { name: /E2E 自动触发根任务/ }).click()
    await page.getByRole('button', { name: '暂停', exact: true }).click()
    await expect(page.getByText('已暂停').first()).toBeVisible()
    await expect
      .poll(async () =>
        (await listSessions(page))
          .filter((s) => s.rootTaskId === autoRoot.id)
          .map((s) => s.status)
      )
      .toEqual(['paused'])
    await mcp.callTool({
      name: 'manage_tasks',
      arguments: {
        action: 'update',
        taskId: autoRoot.id,
        title: 'E2E 自动触发根任务（暂停后更新）'
      }
    })
    await expect
      .poll(async () =>
        (await listSessions(page))
          .filter((s) => s.rootTaskId === autoRoot.id)
          .map((s) => s.status)
      )
      .toEqual(['paused'])

    await page.getByRole('button', { name: '恢复', exact: true }).click()
    await expect
      .poll(async () =>
        (await listSessions(page))
          .filter((s) => s.rootTaskId === autoRoot.id)
          .map((s) => s.status === 'paused')
      )
      .toEqual([false])
    await page.getByRole('button', { name: '终止', exact: true }).click()
    await expect(page.getByText('已终止').first()).toBeVisible()
    await expect
      .poll(async () =>
        (await listSessions(page))
          .filter((s) => s.rootTaskId === autoRoot.id)
          .map((s) => s.status)
      )
      .toEqual(['halted'])
    await mcp.callTool({
      name: 'manage_tasks',
      arguments: { action: 'update', taskId: autoRoot.id, description: '终止后继续写入' }
    })
    await expect
      .poll(async () =>
        (await listSessions(page))
          .filter((s) => s.rootTaskId === autoRoot.id)
          .map((s) => s.status)
      )
      .toEqual(['halted'])
    await expect(page.getByText('已终止').first()).toBeVisible()

    expect(context.consoleErrors).toEqual([])
  } finally {
    await mcp.close()
    await context.close()
  }
})
