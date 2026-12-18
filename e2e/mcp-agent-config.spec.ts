import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp } from './app-context'

test('MCP 一键配置写入 Trae CN 与 DSH 的隔离全局配置', async () => {
  const agentRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-e2e-agents-'))
  const appData = path.join(agentRoot, 'AppData')
  const traeDir = path.join(appData, 'Trae CN', 'User')
  const dshHome = path.join(agentRoot, 'dsh')
  const dshDir = path.join(dshHome, 'profiles', 'desktop')
  fs.mkdirSync(traeDir, { recursive: true })
  fs.mkdirSync(dshDir, { recursive: true })
  const traeFile = path.join(traeDir, 'mcp.json')
  const dshFile = path.join(dshDir, 'cordis.patch.yml')

  const context = await launchApp({
    env: {
      APPDATA: appData,
      DSH_HOME: dshHome
    }
  })
  const { page } = context
  try {
    await page.getByTestId('nav-mcp').click()
    await expect(page.getByRole('heading', { name: 'MCP 配置' })).toBeVisible()
    await page.getByTestId('mcp-one-click').click()
    await expect(page.getByTestId('mcp-agent-picker')).toBeVisible()

    const traeCard = page.getByTestId('mcp-agent-trae-cn')
    const dshCard = page.getByTestId('mcp-agent-dsh')
    await expect(traeCard).toBeEnabled()
    await expect(dshCard).toBeEnabled()
    await traeCard.click()
    await expect(page.getByTestId('mcp-agent-result-trae-cn')).toContainText(
      '已写入 Trae CN 配置'
    )

    const traeConfig = JSON.parse(fs.readFileSync(traeFile, 'utf8')) as {
      mcpServers: Record<string, Record<string, unknown>>
    }
    expect(traeConfig.mcpServers.flowtask).toMatchObject({
      args: [expect.stringContaining('index.cjs')],
      env: {
        ELECTRON_RUN_AS_NODE: '1',
        FLOWTASK_CLIENT: 'flowtask-mcp-stdio'
      }
    })
    expect(traeConfig.mcpServers.flowtask?.type).toBeUndefined()

    await dshCard.click()
    await expect(page.getByTestId('mcp-agent-result-dsh')).toContainText('已写入 DSH 配置')
    const dshConfig = fs.readFileSync(dshFile, 'utf8')
    expect(dshConfig).toContain(
      'id: mcp-server-flowtask'
    )
    expect(dshConfig).toContain(
      'name: "@deepseek-ai/dsh-mcp-manager/server"'
    )
    expect(dshConfig).toContain('serverName: flowtask')
    expect(dshConfig).toContain('transport: stdio')
    expect(dshConfig).toContain('FLOWTASK_CLIENT: flowtask-mcp-stdio')
    expect(dshConfig).not.toContain('transport: http')

    await expect(page.getByTestId('mcp-agent-status-trae-cn')).toHaveText('已写入')
    await expect(page.getByTestId('mcp-agent-status-dsh')).toHaveText('已写入')
  } finally {
    await context.close()
    fs.rmSync(agentRoot, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
})
