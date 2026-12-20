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
  dshHomeOverride: string
  env: NodeJS.ProcessEnv
}

async function createFixture(options: { withTrae?: boolean; withDsh?: boolean } = {}): Promise<SkillFixture> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'flowtask-agent-skill-'))
  temporaryRoots.push(root)
  const home = path.join(root, 'Home')
  const traeRoot = path.join(home, '.trae-cn')
  const dshRoot = path.join(home, '.dsh')
  const dshHomeOverride = path.join(root, 'wrong-dsh-home')
  await fs.mkdir(home, { recursive: true })
  if (options.withTrae !== false) await fs.mkdir(traeRoot, { recursive: true })
  if (options.withDsh !== false) await fs.mkdir(dshRoot, { recursive: true })
  await fs.mkdir(dshHomeOverride, { recursive: true })
  return {
    root,
    home,
    traeRoot,
    dshRoot,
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
    dsh: path.join(fixture.dshRoot, 'skills', 'flowtask', 'SKILL.md')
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
    expect(before.agents).toHaveLength(2)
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
    expect(after.agents.map((agent) => agent.status)).toEqual(['installed', 'installed'])
  })

  it('用户目录缺失时不可用，且 DSH_HOME 不能替代用户 .dsh', async () => {
    const fixture = await createFixture({ withTrae: false, withDsh: false })
    const content = await template()
    const listed = await listAgentSkills(content, fixture.env)
    expect(listed.agents[0]).toMatchObject({ available: false, status: 'unavailable' })
    expect(listed.agents[1]).toMatchObject({ available: false, status: 'unavailable' })
    await expect(installAgentSkill('trae-cn', content, fixture.env)).rejects.toMatchObject({
      code: 'NOT_FOUND'
    })
    await expect(installAgentSkill('dsh', content, fixture.env)).rejects.toMatchObject({
      code: 'NOT_FOUND'
    })
    await expect(fs.stat(path.join(fixture.home, '.trae-cn'))).rejects.toMatchObject({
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

  it('Skill 输入只接受白名单 Agent', () => {
    expect(AgentSkillsInputSchema.safeParse({}).success).toBe(true)
    expect(InstallAgentSkillInputSchema.safeParse({ agent: 'dsh' }).success).toBe(true)
    expect(InstallAgentSkillInputSchema.safeParse({ agent: 'cursor' }).success).toBe(false)
  })
})
