import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { getStaticTOMLValue, parseTOML } from 'toml-eslint-parser'
import { launchApp } from './app-context'

test('MCP 与 Skill 一键安装写入 Trae CN、DSH 与 Codex 的隔离全局配置', async () => {
  const agentRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-e2e-agents-'))
  const appData = path.join(agentRoot, 'AppData')
  const home = path.join(agentRoot, 'Home')
  const traeDir = path.join(appData, 'Trae CN', 'User')
  const dshHome = path.join(agentRoot, 'dsh')
  const dshDir = path.join(dshHome, 'profiles', 'desktop')
  const traeUserHome = path.join(home, '.trae-cn')
  const dshUserHome = path.join(home, '.dsh')
  const codexHome = path.join(home, '.codex')
  fs.mkdirSync(traeDir, { recursive: true })
  fs.mkdirSync(traeUserHome, { recursive: true })
  fs.mkdirSync(dshUserHome, { recursive: true })
  fs.mkdirSync(dshDir, { recursive: true })
  fs.mkdirSync(codexHome, { recursive: true })
  const codexSystemDir = path.join(codexHome, 'skills', '.system')
  fs.mkdirSync(codexSystemDir, { recursive: true })
  const codexSystemSentinel = path.join(codexSystemDir, 'builtin.md')
  fs.writeFileSync(codexSystemSentinel, 'builtin-skill-stays', 'utf8')
  const traeFile = path.join(traeDir, 'mcp.json')
  const dshFile = path.join(dshDir, 'cordis.patch.yml')
  const codexFile = path.join(codexHome, 'config.toml')
  const traeSkillFile = path.join(traeUserHome, 'skills', 'flowtask', 'SKILL.md')
  const dshSkillFile = path.join(dshUserHome, 'skills', 'flowtask', 'SKILL.md')
  const codexSkillFile = path.join(codexHome, 'skills', 'flowtask', 'SKILL.md')

  const context = await launchApp({
    env: {
      APPDATA: appData,
      USERPROFILE: home,
      DSH_HOME: dshHome,
      // 明确清空宿主可能存在的 CODEX_HOME，验证默认 <USERPROFILE>/.codex 路径。
      CODEX_HOME: ''
    }
  })
  const { page } = context
  try {
    await page.getByTestId('nav-mcp').click()
    await expect(page.getByRole('heading', { name: 'MCP 配置' })).toBeVisible()
    const agentOverview = page.locator('section[aria-labelledby="mcp-agents-title"]')
    await expect(agentOverview).toContainText('Codex（ChatGPT）')
    await expect(agentOverview).toContainText('3 个')
    await page.getByTestId('mcp-one-click').click()
    await expect(page.getByTestId('mcp-agent-picker')).toBeVisible()
    await expect(
      page.getByTestId('mcp-agent-picker').locator('button[data-testid^="mcp-agent-"]')
    ).toHaveCount(3)

    const traeCard = page.getByTestId('mcp-agent-trae-cn')
    const dshCard = page.getByTestId('mcp-agent-dsh')
    const codexCard = page.getByTestId('mcp-agent-codex')
    await expect(traeCard).toBeEnabled()
    await expect(dshCard).toBeEnabled()
    await expect(codexCard).toBeEnabled()
    await expect(codexCard).toContainText(codexFile)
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

    await codexCard.click()
    const codexNotice = page.getByTestId('mcp-agent-result-codex')
    await expect(codexNotice).toContainText('已写入 Codex（ChatGPT）配置')
    await expect(codexNotice).toContainText('重启 ChatGPT/Codex')
    await expect(codexNotice).toContainText(codexFile)
    const codexText = fs.readFileSync(codexFile, 'utf8')
    expect(codexText).toContain('[mcp_servers.flowtask]')
    expect(codexText).toContain('command = "')
    expect(codexText).not.toContain('mcpServers')
    const codexEntry = (getStaticTOMLValue(parseTOML(codexText)) as any).mcp_servers.flowtask
    expect(codexEntry).toMatchObject({
      args: [expect.stringContaining('index.cjs')],
      env: {
        ELECTRON_RUN_AS_NODE: '1',
        FLOWTASK_CLIENT: 'flowtask-mcp-stdio'
      }
    })
    expect(typeof codexEntry.command).toBe('string')
    expect(typeof codexEntry.env.FLOWTASK_DATA_DIR).toBe('string')
    expect(codexEntry.type).toBeUndefined()
    expect(codexEntry.headers).toBeUndefined()
    expect(codexEntry.url).toBeUndefined()
    expect(codexEntry.http_headers).toBeUndefined()

    await expect(page.getByTestId('mcp-agent-status-trae-cn')).toHaveText('已写入')
    await expect(page.getByTestId('mcp-agent-status-dsh')).toHaveText('已写入')
    await expect(page.getByTestId('mcp-agent-status-codex')).toHaveText('已写入')

    await page.getByRole('button', { name: '完成' }).click()
    await expect(page.getByTestId('agent-skill-install')).toBeVisible()
    await page.getByTestId('agent-skill-install').click()
    await expect(page.getByTestId('agent-skill-picker')).toBeVisible()
    await expect(
      page.getByTestId('agent-skill-picker').locator('button[data-testid^="agent-skill-"]')
    ).toHaveCount(3)
    const skillTraeCard = page.getByTestId('agent-skill-trae-cn')
    const skillDshCard = page.getByTestId('agent-skill-dsh')
    const skillCodexCard = page.getByTestId('agent-skill-codex')
    await expect(skillTraeCard).toBeEnabled()
    await expect(skillDshCard).toBeEnabled()
    await expect(skillCodexCard).toBeEnabled()
    await expect(skillCodexCard).toContainText(codexSkillFile)
    await skillTraeCard.click()
    await expect(page.getByTestId('agent-skill-result-trae-cn')).toContainText(
      '已安装 FlowTask Skill 到 Trae CN'
    )
    const traeSkill = fs.readFileSync(traeSkillFile, 'utf8')
    expect(traeSkill).toContain('name: flowtask')
    expect(traeSkill).toContain('<!-- managed-by: flowtask-skill -->')
    expect(traeSkill).toContain('get_next_task')

    await skillDshCard.click()
    await expect(page.getByTestId('agent-skill-result-dsh')).toContainText(
      '已安装 FlowTask Skill 到 DSH 用户目录的 .dsh/skills'
    )
    expect(fs.readFileSync(dshSkillFile, 'utf8')).toBe(traeSkill)
    expect(fs.existsSync(path.join(dshHome, 'skills', 'flowtask', 'SKILL.md'))).toBe(false)

    await skillCodexCard.click()
    const codexSkillNotice = page.getByTestId('agent-skill-result-codex')
    await expect(codexSkillNotice).toContainText('已安装 FlowTask Skill 到 Codex（ChatGPT）')
    await expect(codexSkillNotice).toContainText(codexSkillFile)
    await expect(codexSkillNotice).toContainText('新开一个 Codex 对话')
    await expect(codexSkillNotice).toContainText('重启 Codex')
    expect(fs.readFileSync(codexSkillFile, 'utf8')).toBe(traeSkill)
    expect(fs.existsSync(path.join(home, '.agents', 'skills'))).toBe(false)
    expect(fs.readFileSync(codexSystemSentinel, 'utf8')).toBe('builtin-skill-stays')
    expect(fs.readdirSync(codexSystemDir)).toEqual(['builtin.md'])

    await expect(page.getByTestId('agent-skill-status-trae-cn')).toHaveText('已安装')
    await expect(page.getByTestId('agent-skill-status-dsh')).toHaveText('已安装')
    await expect(page.getByTestId('agent-skill-status-codex')).toHaveText('已安装')
  } finally {
    await context.close()
    fs.rmSync(agentRoot, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
})
