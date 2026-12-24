import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { expect, test } from '@playwright/test'
import { launchApp, rest } from './app-context'

function makeWritable(target: string): void {
  try {
    const stat = fs.lstatSync(target)
    if (stat.isDirectory()) {
      fs.chmodSync(target, 0o777)
      for (const entry of fs.readdirSync(target)) makeWritable(path.join(target, entry))
    } else {
      fs.chmodSync(target, 0o666)
    }
  } catch {
    // 清理兜底
  }
}

test('MCP 配置、设置、令牌轮换、日志、附件与 Git 只读关联', async () => {
  const context = await launchApp()
  const { page, app } = context
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-e2e-repo-'))
  const artifactSource = path.join(os.tmpdir(), `flowtask-e2e-artifact-${Date.now()}.txt`)
  fs.writeFileSync(artifactSource, 'e2e attachment content')
  try {
    // 1. MCP 配置独立页面，位于设置之上；两种配置片段正确
    await expect(page.getByTestId('nav-mcp')).toBeVisible()
    const mcpBox = await page.getByTestId('nav-mcp').boundingBox()
    const settingsBox = await page.getByTestId('nav-settings').boundingBox()
    expect(mcpBox).not.toBeNull()
    expect(settingsBox).not.toBeNull()
    expect(mcpBox!.y).toBeLessThan(settingsBox!.y)
    await page.getByTestId('nav-mcp').click()
    await expect(page.getByRole('heading', { name: 'MCP 配置' })).toBeVisible()
    const originalToken = context.token
    const stdioPre = page.locator('pre').filter({ hasText: 'mcpServers' })
    await expect(stdioPre).toContainText('mcp-stdio')
    await expect(stdioPre).not.toContainText(originalToken)
    await page.getByRole('tab', { name: 'Streamable HTTP 配置' }).click()
    const httpPre = page.locator('pre').filter({ hasText: 'http://127.0.0.1' })
    await expect(httpPre).toContainText(originalToken)
    await expect(httpPre).toContainText('/mcp')
    await page.getByTestId('mcp-one-click').click()
    await expect(page.getByTestId('mcp-agent-picker')).toBeVisible()
    await expect(page.getByTestId('mcp-agent-trae-cn')).toBeVisible()
    await expect(page.getByTestId('mcp-agent-dsh')).toBeVisible()
    await page.getByRole('button', { name: '完成' }).click()
    await expect(page.getByTestId('mcp-agent-picker')).toHaveCount(0)

    // 2. 设置页继续负责令牌显示；轮换后旧令牌立即失效
    await page.getByTestId('nav-settings').click()
    await expect(page.getByRole('heading', { name: '设置' })).toBeVisible()
    await expect(page.getByText('MCP 接入配置')).toHaveCount(0)
    await page.getByRole('tab', { name: 'API 令牌' }).click()
    await page.getByRole('button', { name: '显示令牌' }).click()
    await expect(page.getByText(originalToken).first()).toBeVisible()
    await page.getByRole('button', { name: '轮换令牌' }).click()
    await page.getByRole('button', { name: '确认轮换' }).click()
    await expect(page.getByText(/令牌已轮换/)).toBeVisible()
    const newToken = (
      JSON.parse(fs.readFileSync(path.join(context.dataDir, 'config.json'), 'utf8')) as {
        apiToken: string
      }
    ).apiToken
    expect(newToken).not.toBe(originalToken)
    const oldResponse = await fetch(`${context.apiBase}/api/tasks`, {
      headers: { authorization: `Bearer ${originalToken}` }
    })
    expect(oldResponse.status).toBe(401)
    const newResponse = await fetch(`${context.apiBase}/api/tasks`, {
      headers: { authorization: `Bearer ${newToken}` }
    })
    expect(newResponse.status).toBe(200)
    context.token = newToken

    // 3. 主题切换立即生效
    await page.getByRole('tab', { name: '外观' }).click()
    await page.getByRole('radio', { name: '黑色' }).click()
    await expect(page.getByText('偏好已更新')).toBeVisible()
    await expect(page.locator('html')).toHaveClass(/dark/)

    // 4. 外部调用日志与通知日志页签可打开
    await page.getByTestId('nav-logs').click()
    await expect(page.getByRole('tab', { name: '操作日志' })).toBeVisible()
    await page.getByRole('tab', { name: '外部调用' }).click()
    await expect(page.getByRole('tab', { name: '外部调用' })).toHaveAttribute('data-state', 'active')
    await page.getByRole('tab', { name: '通知日志' }).click()
    await expect(page.getByText('没有到期通知')).toBeVisible()

    // 5. 创建任务并通过 UI 上传附件
    const task = await rest<{ id: string }>(context, '/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ title: '附件与 Git 验证', acceptanceCriteria: [{ content: '功能可用' }] })
    })
    await page.getByTestId('nav-tasks').click()
    await expect(page.getByTestId('task-tree').getByText('附件与 Git 验证')).toBeVisible()
    await page.getByTestId(`task-node-${task.id}`).click()
    await expect(page.getByTestId('task-title')).toHaveText('附件与 Git 验证')
    await page.getByRole('tab', { name: '证据' }).click()
    await app.evaluate(
      ({ dialog }, filePath) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] })
      },
      artifactSource
    )
    await page.getByRole('button', { name: '上传附件' }).click()
    await expect(page.getByText('附件已上传')).toBeVisible()
    await expect(page.getByText(path.basename(artifactSource)).first()).toBeVisible()

    // 6. Git 绑定、关联提交、读取只读日志与 show --stat
    execFileSync('git', ['init', '-q'], { cwd: repoDir })
    execFileSync('git', ['config', 'user.email', 'e2e@example.com'], { cwd: repoDir })
    execFileSync('git', ['config', 'user.name', 'FlowTask E2E'], { cwd: repoDir })
    fs.writeFileSync(path.join(repoDir, 'README.md'), '# e2e\n')
    execFileSync('git', ['add', '.'], { cwd: repoDir })
    execFileSync('git', ['commit', '-q', '-m', 'e2e initial commit'], { cwd: repoDir })
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim()
    await page.getByRole('tab', { name: 'Git' }).click()
    await page.locator('#git-repo-path').fill(repoDir)
    await page.getByRole('button', { name: '绑定' }).click()
    await expect(page.getByText('Git 仓库已绑定')).toBeVisible()
    await page.getByPlaceholder('提交 sha（完整或缩写）').fill(sha)
    await page.getByRole('button', { name: '关联' }).click()
    await expect(page.getByText('提交已关联')).toBeVisible()
    await expect(page.getByText('e2e initial commit').first()).toBeVisible()
    await page.getByRole('button', { name: '读取 git log' }).click()
    await expect(page.getByText('e2e initial commit').last()).toBeVisible()
    await page.getByRole('button', { name: '详情' }).first().click()
    await expect(page.getByRole('heading', { name: '提交详情' })).toBeVisible()
    await expect(page.getByText('README.md').last()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('heading', { name: '提交详情' })).toBeHidden()
    await page.getByRole('tab', { name: '操作历史' }).click()
    await expect(page.getByText('e2e initial commit').last()).toBeVisible()
    await expect(page.getByText(path.basename(artifactSource)).last()).toBeVisible()

    expect(context.consoleErrors).toEqual([])
  } finally {
    makeWritable(repoDir)
    fs.rmSync(repoDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    fs.rmSync(artifactSource, { force: true })
    await context.close()
  }
})
