import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AgentSkillsInputSchema,
  InstallAgentSkillInputSchema
} from '@flowtask/contracts'
import { installAgentSkill, listAgentSkills, validateSkillTemplate } from '../agent-skills'
import { configureMcpAgent } from '../mcp-agents'

const TEMPLATE_PATH = fileURLToPath(
  new URL('../../../resources/skills/flowtask/SKILL.md', import.meta.url)
)
const FLOWTASK_TOOLS = [
  'get_next_task',
  'query_tasks',
  'manage_tasks',
  'submit_acceptance',
  'manage_issues',
  'record_evidence',
  'manage_brainstorms',
  'manage_delivery_gate'
]

const temporaryRoots: string[] = []

afterEach(async () => {
  for (const root of temporaryRoots.splice(0)) {
    await fs.rm(root, { recursive: true, force: true })
  }
})

interface SkillFixture {
  root: string
  home: string
  traeRoot: string
  dshRoot: string
  codexRoot: string
  dshHomeOverride: string
  env: NodeJS.ProcessEnv
}

async function createFixture(
  options: { withTrae?: boolean; withDsh?: boolean; withCodex?: boolean } = {}
): Promise<SkillFixture> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'flowtask-agent-skill-'))
  temporaryRoots.push(root)
  const home = path.join(root, 'Home')
  const traeRoot = path.join(home, '.trae-cn')
  const dshRoot = path.join(home, '.dsh')
  const codexRoot = path.join(home, '.codex')
  const dshHomeOverride = path.join(root, 'wrong-dsh-home')
  await fs.mkdir(home, { recursive: true })
  if (options.withTrae !== false) await fs.mkdir(traeRoot, { recursive: true })
  if (options.withDsh !== false) await fs.mkdir(dshRoot, { recursive: true })
  if (options.withCodex !== false) await fs.mkdir(codexRoot, { recursive: true })
  await fs.mkdir(dshHomeOverride, { recursive: true })
  return {
    root,
    home,
    traeRoot,
    dshRoot,
    codexRoot,
    dshHomeOverride,
    env: { USERPROFILE: home, DSH_HOME: dshHomeOverride }
  }
}

async function template(): Promise<string> {
  return fs.readFile(TEMPLATE_PATH, 'utf8')
}

function paths(fixture: SkillFixture) {
  return {
    trae: path.join(fixture.traeRoot, 'skills', 'flowtask', 'SKILL.md'),
    dsh: path.join(fixture.dshRoot, 'skills', 'flowtask', 'SKILL.md'),
    codex: path.join(fixture.codexRoot, 'skills', 'flowtask', 'SKILL.md')
  }
}

describe('Agent Skill 安装', () => {
  it('内置 SKILL.md frontmatter 合法、包含归属标记和全部 8 个 FlowTask 工具', async () => {
    const content = await template()
    const parsed = validateSkillTemplate(content)
    expect(parsed.name).toBe('flowtask')
    expect(parsed.description).toContain('FlowTask')
    expect(content).toContain('<!-- managed-by: flowtask-skill -->')
    for (const tool of FLOWTASK_TOOLS) {
      expect(content).toContain(tool)
    }
    expect(content).toContain('report_progress')
    expect(content).toContain('每完成一个可验证步骤就立即再报一次')
    expect(content).toContain('禁止在提交验收前集中补写')
    expect(content).toContain('manage_delivery_gate')
    expect(content).toContain('任务级完成、请求已生成、命令已发起都不等于交付通过')
    expect(content).toContain('deterministic 证据只能由 DeliveryRunner')
    expect(content).toContain('manual_review')
    expect(content).toContain('## 调用节奏（必须）')
    expect(content).toContain('一轮只发起一个调用')
    expect(content).toContain('禁止并行工具调用、批量调用或循环轰炸')
    expect(content).toContain('CONCURRENT_CALL_REJECTED')
    expect(content).toContain('不要立即重试')
    expect(content).toContain('manage_brainstorms(action=create, title=..., seedIdea=...)')
    expect(content).toContain('只有用户已明确说出种子想法时')
    expect(content).toContain('不得凭空创建或替用户编造种子')
  })

  it('无效模板被拒绝，不写入任何 Agent 目录', async () => {
    const fixture = await createFixture()
    await expect(listAgentSkills('没有 frontmatter', fixture.env)).rejects.toMatchObject({
      code: 'INTERNAL_ERROR'
    })
    await expect(installAgentSkill('trae-cn', '没有 frontmatter', fixture.env)).rejects.toMatchObject(
      { code: 'INTERNAL_ERROR' }
    )
    await expect(fs.stat(paths(fixture).trae)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('为 Trae CN 与 DSH 写入全局 Skill，DSH 路径固定使用用户 .dsh 而非 DSH_HOME', async () => {
    const fixture = await createFixture()
    const content = await template()
    const before = await listAgentSkills(content, fixture.env)
    expect(before.agents).toHaveLength(3)
    expect(before.agents[0]).toMatchObject({
      id: 'trae-cn',
      name: 'Trae CN',
      available: true,
      status: 'not_installed',
      skillPath: paths(fixture).trae
    })
    expect(before.agents[1]).toMatchObject({
      id: 'dsh',
      name: 'DSH',
      available: true,
      status: 'not_installed',
      skillPath: paths(fixture).dsh
    })
    expect(before.agents[2]).toMatchObject({
      id: 'codex',
      name: 'Codex（ChatGPT）',
      available: true,
      status: 'not_installed',
      skillPath: paths(fixture).codex
    })
    await expect(fs.stat(path.join(fixture.traeRoot, 'skills'))).rejects.toMatchObject({
      code: 'ENOENT'
    })

    const trae = await installAgentSkill('trae-cn', content, fixture.env)
    expect(trae).toMatchObject({
      agent: 'trae-cn',
      skillPath: paths(fixture).trae
    })
    expect(trae.notice).toContain('Trae CN')
    expect(await fs.readFile(paths(fixture).trae, 'utf8')).toBe(content)

    const dsh = await installAgentSkill('dsh', content, fixture.env)
    expect(dsh).toMatchObject({
      agent: 'dsh',
      skillPath: paths(fixture).dsh
    })
    expect(dsh.notice).toContain('.dsh/skills')
    expect(await fs.readFile(paths(fixture).dsh, 'utf8')).toBe(content)
    await expect(
      fs.stat(path.join(fixture.dshHomeOverride, 'skills', 'flowtask', 'SKILL.md'))
    ).rejects.toMatchObject({ code: 'ENOENT' })

    const after = await listAgentSkills(content, fixture.env)
    expect(after.agents.map((agent) => agent.status)).toEqual([
      'installed',
      'installed',
      'not_installed'
    ])
  })

  it('用户目录缺失时不可用，且 DSH_HOME 不能替代用户 .dsh', async () => {
    const fixture = await createFixture({ withTrae: false, withDsh: false, withCodex: false })
    const content = await template()
    const listed = await listAgentSkills(content, fixture.env)
    expect(listed.agents[0]).toMatchObject({ available: false, status: 'unavailable' })
    expect(listed.agents[1]).toMatchObject({ available: false, status: 'unavailable' })
    expect(listed.agents[2]).toMatchObject({ available: false, status: 'unavailable' })
    await expect(installAgentSkill('trae-cn', content, fixture.env)).rejects.toMatchObject({
      code: 'NOT_FOUND'
    })
    await expect(installAgentSkill('dsh', content, fixture.env)).rejects.toMatchObject({
      code: 'NOT_FOUND'
    })
    await expect(installAgentSkill('codex', content, fixture.env)).rejects.toMatchObject({
      code: 'NOT_FOUND'
    })
    await expect(fs.stat(path.join(fixture.home, '.trae-cn'))).rejects.toMatchObject({
      code: 'ENOENT'
    })
    await expect(fs.stat(path.join(fixture.home, '.codex'))).rejects.toMatchObject({
      code: 'ENOENT'
    })
  })

  it('重复安装幂等；内容变化识别需要更新；更新只替换 SKILL.md 并保留其他资源', async () => {
    const fixture = await createFixture()
    const content = await template()
    await installAgentSkill('trae-cn', content, fixture.env)
    const skillDir = path.dirname(paths(fixture).trae)
    const preserved = path.join(skillDir, 'extra.txt')
    await fs.writeFile(preserved, 'keep me', 'utf8')

    const repeated = await installAgentSkill('trae-cn', content, fixture.env)
    expect(repeated.notice).toContain('无需修改')

    const outdated = `${content}\n本地旧版本内容\n`
    await fs.writeFile(paths(fixture).trae, outdated, 'utf8')
    const pending = await listAgentSkills(content, fixture.env)
    expect(pending.agents[0]?.status).toBe('outdated')
    await installAgentSkill('trae-cn', content, fixture.env)
    expect(await fs.readFile(paths(fixture).trae, 'utf8')).toBe(content)
    expect(await fs.readFile(preserved, 'utf8')).toBe('keep me')
  })

  it('空目录可安装；没有归属标记的同名 Skill 或带其他文件的目录显示冲突且不覆盖', async () => {
    const fixture = await createFixture()
    const content = await template()
    const emptyDir = path.dirname(paths(fixture).trae)
    await fs.mkdir(emptyDir, { recursive: true })
    expect((await listAgentSkills(content, fixture.env)).agents[0]?.status).toBe('not_installed')
    await installAgentSkill('trae-cn', content, fixture.env)
    expect(await fs.readFile(paths(fixture).trae, 'utf8')).toBe(content)

    const dshDir = path.dirname(paths(fixture).dsh)
    await fs.mkdir(dshDir, { recursive: true })
    const unmanaged = '---\nname: flowtask\ndescription: 用户自己的 Skill\n---\n\n自定义内容\n'
    await fs.writeFile(paths(fixture).dsh, unmanaged, 'utf8')
    const conflict = await listAgentSkills(content, fixture.env)
    expect(conflict.agents[1]?.status).toBe('conflict')
    await expect(installAgentSkill('dsh', content, fixture.env)).rejects.toMatchObject({
      code: 'STATE_CONFLICT'
    })
    expect(await fs.readFile(paths(fixture).dsh, 'utf8')).toBe(unmanaged)

    const otherFixture = await createFixture()
    const occupiedDir = path.dirname(paths(otherFixture).trae)
    await fs.mkdir(occupiedDir, { recursive: true })
    await fs.writeFile(path.join(occupiedDir, 'other.txt'), 'keep me', 'utf8')
    expect((await listAgentSkills(content, otherFixture.env)).agents[0]?.status).toBe('conflict')
    await expect(
      installAgentSkill('trae-cn', content, otherFixture.env)
    ).rejects.toMatchObject({ code: 'STATE_CONFLICT' })
    await expect(fs.stat(paths(otherFixture).trae)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await fs.readFile(path.join(occupiedDir, 'other.txt'), 'utf8')).toBe('keep me')
  })

  it('SKILL.md 是符号链接或超过大小限制时拒绝，目标文件保持不变', async () => {
    const fixture = await createFixture()
    const content = await template()
    const skillDir = path.dirname(paths(fixture).trae)
    await fs.mkdir(skillDir, { recursive: true })
    const outside = path.join(fixture.root, 'outside-skill.md')
    await fs.writeFile(outside, content, 'utf8')
    let linked = true
    try {
      await fs.symlink(outside, paths(fixture).trae, 'file')
    } catch (error) {
      const code = (error as { code?: string }).code
      if (code === 'EPERM' || code === 'EACCES') linked = false
      else throw error
    }
    if (linked) {
      expect((await listAgentSkills(content, fixture.env)).agents[0]?.status).toBe('invalid')
      await expect(installAgentSkill('trae-cn', content, fixture.env)).rejects.toMatchObject({
        code: 'STATE_CONFLICT'
      })
      expect(await fs.readFile(outside, 'utf8')).toBe(content)
    }

    const largeFixture = await createFixture()
    const largeFile = paths(largeFixture).trae
    await fs.mkdir(path.dirname(largeFile), { recursive: true })
    await fs.writeFile(largeFile, `${content}${'x'.repeat(1024 * 1024)}`, 'utf8')
    const largeList = await listAgentSkills(content, largeFixture.env)
    expect(largeList.agents[0]?.status).toBe('invalid')
    await expect(
      installAgentSkill('trae-cn', content, largeFixture.env)
    ).rejects.toMatchObject({ code: 'STATE_CONFLICT' })
    expect((await fs.stat(largeFile)).size).toBeGreaterThan(1024 * 1024)
  })

  it('skills 目录是链接时拒绝写入，不跟随链接创建文件', async () => {
    const fixture = await createFixture()
    const content = await template()
    const outside = path.join(fixture.root, 'outside-skills')
    await fs.mkdir(outside)
    let linked = true
    try {
      await fs.symlink(
        outside,
        path.join(fixture.traeRoot, 'skills'),
        process.platform === 'win32' ? 'junction' : 'dir'
      )
    } catch (error) {
      const code = (error as { code?: string }).code
      if (code === 'EPERM' || code === 'EACCES') linked = false
      else throw error
    }
    if (linked) {
      expect((await listAgentSkills(content, fixture.env)).agents[0]?.status).toBe('invalid')
      await expect(installAgentSkill('trae-cn', content, fixture.env)).rejects.toMatchObject({
        code: 'STATE_CONFLICT'
      })
      await expect(
        fs.stat(path.join(outside, 'flowtask', 'SKILL.md'))
      ).rejects.toMatchObject({ code: 'ENOENT' })
    }
  })

  it('Codex 是第三项，安装到 <codexHome>/skills/flowtask/SKILL.md，按需创建 skills 并保留 .system', async () => {
    const fixture = await createFixture()
    const content = await template()
    await expect(fs.stat(path.join(fixture.codexRoot, 'skills'))).rejects.toMatchObject({
      code: 'ENOENT'
    })
    const before = await listAgentSkills(content, fixture.env)
    expect(before.agents).toHaveLength(3)
    expect(before.agents[2]).toMatchObject({
      id: 'codex',
      name: 'Codex（ChatGPT）',
      available: true,
      status: 'not_installed',
      skillPath: paths(fixture).codex
    })

    const installed = await installAgentSkill('codex', content, fixture.env)
    expect(installed).toMatchObject({ agent: 'codex', skillPath: paths(fixture).codex })
    expect(installed.notice).toContain('Codex（ChatGPT）')
    expect(installed.notice).toContain('skills/flowtask/SKILL.md')
    expect(installed.notice).toContain('新开')
    expect(installed.notice).toContain('重启 Codex')
    expect(await fs.readFile(paths(fixture).codex, 'utf8')).toBe(content)
    expect((await listAgentSkills(content, fixture.env)).agents[2]?.status).toBe('installed')
    await expect(fs.stat(path.join(fixture.home, '.agents'))).rejects.toMatchObject({
      code: 'ENOENT'
    })

    const skillDir = path.dirname(paths(fixture).codex)
    await fs.writeFile(path.join(skillDir, 'notes.txt'), 'keep', 'utf8')
    const systemDir = path.join(fixture.codexRoot, 'skills', '.system')
    await fs.mkdir(systemDir, { recursive: true })
    await fs.writeFile(path.join(systemDir, 'builtin.md'), 'builtin stays', 'utf8')
    const repeated = await installAgentSkill('codex', content, fixture.env)
    expect(repeated.notice).toContain('无需修改')
    expect(await fs.readFile(paths(fixture).codex, 'utf8')).toBe(content)
    expect(await fs.readFile(path.join(skillDir, 'notes.txt'), 'utf8')).toBe('keep')
    expect(await fs.readFile(path.join(systemDir, 'builtin.md'), 'utf8')).toBe('builtin stays')
    expect(await fs.readdir(systemDir)).toEqual(['builtin.md'])
  })

  it('Codex Skill 重复安装幂等、旧版更新保留其他资源、未托管同名冲突不覆盖', async () => {
    const fixture = await createFixture()
    const content = await template()
    await installAgentSkill('codex', content, fixture.env)
    const repeated = await installAgentSkill('codex', content, fixture.env)
    expect(repeated.notice).toContain('无需修改')

    const skillDir = path.dirname(paths(fixture).codex)
    const preserved = path.join(skillDir, 'extra.txt')
    await fs.writeFile(preserved, 'keep me', 'utf8')
    await fs.writeFile(paths(fixture).codex, `${content}\n旧版内容\n`, 'utf8')
    const pending = await listAgentSkills(content, fixture.env)
    expect(pending.agents[2]?.status).toBe('outdated')
    await installAgentSkill('codex', content, fixture.env)
    expect(await fs.readFile(paths(fixture).codex, 'utf8')).toBe(content)
    expect(await fs.readFile(preserved, 'utf8')).toBe('keep me')

    const unmanaged = '---\nname: flowtask\ndescription: 用户自己的 Skill\n---\n\n自定义内容\n'
    await fs.writeFile(paths(fixture).codex, unmanaged, 'utf8')
    expect((await listAgentSkills(content, fixture.env)).agents[2]?.status).toBe('conflict')
    await expect(installAgentSkill('codex', content, fixture.env)).rejects.toMatchObject({
      code: 'STATE_CONFLICT'
    })
    expect(await fs.readFile(paths(fixture).codex, 'utf8')).toBe(unmanaged)

    const occupied = await createFixture()
    const occupiedDir = path.dirname(paths(occupied).codex)
    await fs.mkdir(occupiedDir, { recursive: true })
    await fs.writeFile(path.join(occupiedDir, 'other.txt'), 'keep', 'utf8')
    expect((await listAgentSkills(content, occupied.env)).agents[2]?.status).toBe('conflict')
    await expect(installAgentSkill('codex', content, occupied.env)).rejects.toMatchObject({
      code: 'STATE_CONFLICT'
    })
    await expect(fs.stat(paths(occupied).codex)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('Codex Skill 在 skills、flowtask、SKILL.md 各级为链接或文件时拒绝写入', async () => {
    const content = await template()
    const tryLink = async (
      target: string,
      linkPath: string,
      type: 'dir' | 'file'
    ): Promise<boolean> => {
      try {
        await fs.symlink(
          target,
          linkPath,
          process.platform === 'win32' && type === 'dir' ? 'junction' : type
        )
        return true
      } catch (error) {
        const code = (error as { code?: string }).code
        if (code === 'EPERM' || code === 'EACCES') return false
        throw error
      }
    }

    const skillsLinked = await createFixture()
    const outsideSkills = path.join(skillsLinked.root, 'outside-skills')
    await fs.mkdir(outsideSkills)
    if (
      await tryLink(
        outsideSkills,
        path.join(skillsLinked.codexRoot, 'skills'),
        'dir'
      )
    ) {
      expect((await listAgentSkills(content, skillsLinked.env)).agents[2]?.status).toBe('invalid')
      await expect(installAgentSkill('codex', content, skillsLinked.env)).rejects.toMatchObject({
        code: 'STATE_CONFLICT'
      })
      await expect(fs.stat(path.join(outsideSkills, 'flowtask'))).rejects.toMatchObject({
        code: 'ENOENT'
      })
    }

    const flowtaskLinked = await createFixture()
    await fs.mkdir(path.join(flowtaskLinked.codexRoot, 'skills'))
    const outsideFlowtask = path.join(flowtaskLinked.root, 'outside-flowtask')
    await fs.mkdir(outsideFlowtask)
    if (
      await tryLink(
        outsideFlowtask,
        path.join(flowtaskLinked.codexRoot, 'skills', 'flowtask'),
        'dir'
      )
    ) {
      expect((await listAgentSkills(content, flowtaskLinked.env)).agents[2]?.status).toBe('invalid')
      await expect(installAgentSkill('codex', content, flowtaskLinked.env)).rejects.toMatchObject({
        code: 'STATE_CONFLICT'
      })
      await expect(fs.stat(path.join(outsideFlowtask, 'SKILL.md'))).rejects.toMatchObject({
        code: 'ENOENT'
      })
    }

    const skillFileLinked = await createFixture()
    const fileSkillDir = path.dirname(paths(skillFileLinked).codex)
    await fs.mkdir(fileSkillDir, { recursive: true })
    const outsideFile = path.join(skillFileLinked.root, 'outside-skill.md')
    await fs.writeFile(outsideFile, 'outside', 'utf8')
    if (await tryLink(outsideFile, paths(skillFileLinked).codex, 'file')) {
      expect((await listAgentSkills(content, skillFileLinked.env)).agents[2]?.status).toBe(
        'invalid'
      )
      await expect(installAgentSkill('codex', content, skillFileLinked.env)).rejects.toMatchObject(
        { code: 'STATE_CONFLICT' }
      )
      expect(await fs.readFile(outsideFile, 'utf8')).toBe('outside')
    }

    const skillsFile = await createFixture()
    const skillsFilePath = path.join(skillsFile.codexRoot, 'skills')
    await fs.writeFile(skillsFilePath, 'not a directory', 'utf8')
    expect((await listAgentSkills(content, skillsFile.env)).agents[2]?.status).toBe('invalid')
    await expect(installAgentSkill('codex', content, skillsFile.env)).rejects.toMatchObject({
      code: 'STATE_CONFLICT'
    })
    expect(await fs.readFile(skillsFilePath, 'utf8')).toBe('not a directory')

    const flowtaskFile = await createFixture()
    const flowtaskFilePath = path.join(flowtaskFile.codexRoot, 'skills', 'flowtask')
    await fs.mkdir(path.dirname(flowtaskFilePath), { recursive: true })
    await fs.writeFile(flowtaskFilePath, 'not a directory', 'utf8')
    expect((await listAgentSkills(content, flowtaskFile.env)).agents[2]?.status).toBe('invalid')
    await expect(installAgentSkill('codex', content, flowtaskFile.env)).rejects.toMatchObject({
      code: 'STATE_CONFLICT'
    })
    expect(await fs.readFile(flowtaskFilePath, 'utf8')).toBe('not a directory')
  })

  it('CODEX_HOME 同时移动 MCP 与 Skill，默认 .codex 与 .agents/skills 均不被写入', async () => {
    const fixture = await createFixture()
    const content = await template()
    const customHome = path.join(fixture.root, 'custom-codex')
    await fs.mkdir(customHome)
    const customEnv = { ...fixture.env, CODEX_HOME: customHome }
    const customSkillPath = path.join(customHome, 'skills', 'flowtask', 'SKILL.md')

    const listed = await listAgentSkills(content, customEnv)
    expect(listed.agents[2]).toMatchObject({
      id: 'codex',
      available: true,
      status: 'not_installed',
      skillPath: customSkillPath
    })
    const installed = await installAgentSkill('codex', content, customEnv)
    expect(installed.skillPath).toBe(customSkillPath)
    expect(await fs.readFile(customSkillPath, 'utf8')).toBe(content)
    await expect(fs.stat(path.join(fixture.codexRoot, 'skills'))).rejects.toMatchObject({
      code: 'ENOENT'
    })
    await expect(fs.stat(path.join(fixture.home, '.agents'))).rejects.toMatchObject({
      code: 'ENOENT'
    })

    await configureMcpAgent(
      'codex',
      {
        transport: 'stdio',
        token: 'test-token',
        port: 43123,
        dataDir: path.join(fixture.root, 'data'),
        bridgePath: path.join(fixture.root, 'bridge.cjs'),
        executablePath: path.join(fixture.root, 'FlowTask.exe')
      },
      customEnv
    )
    const mcpText = await fs.readFile(path.join(customHome, 'config.toml'), 'utf8')
    expect(mcpText).toContain('[mcp_servers.flowtask]')
    await expect(fs.stat(path.join(fixture.codexRoot, 'config.toml'))).rejects.toMatchObject({
      code: 'ENOENT'
    })
    expect(await fs.readFile(customSkillPath, 'utf8')).toBe(content)
  })

  it('Skill 输入只接受白名单 Agent', () => {
    expect(AgentSkillsInputSchema.safeParse({}).success).toBe(true)
    expect(InstallAgentSkillInputSchema.safeParse({ agent: 'dsh' }).success).toBe(true)
    expect(InstallAgentSkillInputSchema.safeParse({ agent: 'codex' }).success).toBe(true)
    expect(InstallAgentSkillInputSchema.safeParse({ agent: 'cursor' }).success).toBe(false)
  })
})
