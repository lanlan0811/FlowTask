import type { Stats } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { isMap, parseDocument } from 'yaml'
import type {
  AgentSkillInstallResult,
  AgentSkillStatus,
  AgentSkillView,
  McpAgentId
} from '@flowtask/contracts'
import { FlowTaskError } from '@flowtask/core'
import {
  AgentFileProblem,
  agentFileProblem,
  isExistingDirectory,
  readAgentTextFile,
  toFlowTaskError,
  writeTextFileAtomic
} from './agent-files'
import {
  AGENT_NAMES,
  AGENT_ORDER,
  resolveCodexHome,
  resolveUserProfile
} from './agent-registry'

const SKILL_NAME = 'flowtask'
const SKILL_MARKER = '<!-- managed-by: flowtask-skill -->'
const SKILL_FILE = 'SKILL.md'
const MAX_SKILL_BYTES = 1024 * 1024

const AGENT_SKILL_INFO: Record<McpAgentId, { description: string }> = {
  'trae-cn': { description: '安装到 Trae CN 的全局 skills 目录' },
  dsh: { description: '安装到用户目录 .dsh/skills 的 DSH 全局 Skill' },
  codex: {
    description: '安装到 Codex（ChatGPT）用户目录（CODEX_HOME 或 .codex）的 skills 目录'
  }
}

interface SkillTarget {
  agentRoot: string | null
  skillPath: string | null
  skillsDir: string | null
  skillDir: string | null
}

interface SkillAnalysis {
  status: AgentSkillStatus
  message?: string
  original: Buffer | null
}

export interface ValidatedSkillTemplate {
  name: string
  description: string
}

function frontmatterOf(content: string): string | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content)
  return match ? (match[1] ?? null) : null
}

export function validateSkillTemplate(content: string): ValidatedSkillTemplate {
  const frontmatter = frontmatterOf(content)
  if (!frontmatter) {
    throw new FlowTaskError('INTERNAL_ERROR', '内置 FlowTask Skill 模板缺少 frontmatter')
  }
  const doc = parseDocument(frontmatter)
  const value = doc.toJS() as unknown
  if (doc.errors.length > 0 || !isMap(doc.contents) || !value || typeof value !== 'object') {
    throw new FlowTaskError('INTERNAL_ERROR', '内置 FlowTask Skill 模板的 frontmatter 无法解析')
  }
  const record = value as Record<string, unknown>
  if (
    record.name !== SKILL_NAME ||
    typeof record.description !== 'string' ||
    record.description.trim().length === 0
  ) {
    throw new FlowTaskError('INTERNAL_ERROR', '内置 FlowTask Skill 模板缺少有效的 name 或 description')
  }
  if (!content.includes(SKILL_MARKER)) {
    throw new FlowTaskError('INTERNAL_ERROR', '内置 FlowTask Skill 模板缺少归属标记')
  }
  return { name: SKILL_NAME, description: record.description }
}

function skillTarget(agent: McpAgentId, env: NodeJS.ProcessEnv): {
  target: SkillTarget
  name: string
  description: string
} {
  const profile = resolveUserProfile(env)
  const info = AGENT_SKILL_INFO[agent]
  const name = AGENT_NAMES[agent]
  const agentRoot =
    agent === 'codex'
      ? resolveCodexHome(env)
      : profile
        ? path.join(path.resolve(profile), agent === 'trae-cn' ? '.trae-cn' : '.dsh')
        : null
  if (!agentRoot) {
    return {
      target: { agentRoot: null, skillPath: null, skillsDir: null, skillDir: null },
      name,
      description: info.description
    }
  }
  const skillsDir = path.join(agentRoot, 'skills')
  const skillDir = path.join(skillsDir, SKILL_NAME)
  return {
    target: {
      agentRoot,
      skillPath: path.join(skillDir, SKILL_FILE),
      skillsDir,
      skillDir
    },
    name,
    description: info.description
  }
}

async function lstatIfExists(filePath: string, label: string): Promise<Stats | null> {
  try {
    return await fs.lstat(filePath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw agentFileProblem('io', `无法读取 ${label}，请检查文件权限`)
  }
}

function unavailableMessage(agent: McpAgentId): string {
  if (agent === 'trae-cn') return '未检测到 Trae CN 的用户目录（.trae-cn）'
  if (agent === 'dsh') return '未检测到 DSH 的用户目录（.dsh）'
  return '未检测到 Codex 的用户目录（CODEX_HOME 或用户目录下的 .codex）'
}

async function analyzeSkill(
  agent: McpAgentId,
  target: SkillTarget,
  template: string,
  name: string
): Promise<SkillAnalysis> {
  if (!target.skillsDir || !target.skillDir || !target.skillPath) {
    return { status: 'unavailable', message: unavailableMessage(agent), original: null }
  }
  const skillsStats = await lstatIfExists(target.skillsDir, `${name} skills 目录`)
  if (!skillsStats) return { status: 'not_installed', original: null }
  if (skillsStats.isSymbolicLink() || !skillsStats.isDirectory()) {
    return {
      status: 'invalid',
      message: `${name} 的 skills 路径不是普通目录，已拒绝修改`,
      original: null
    }
  }
  const skillDirStats = await lstatIfExists(target.skillDir, `${name} flowtask Skill 目录`)
  if (!skillDirStats) return { status: 'not_installed', original: null }
  if (skillDirStats.isSymbolicLink() || !skillDirStats.isDirectory()) {
    return {
      status: 'invalid',
      message: `${name} 的 flowtask Skill 路径不是普通目录，已拒绝修改`,
      original: null
    }
  }
  const fileStats = await lstatIfExists(target.skillPath, `${name} flowtask Skill 文件`)
  if (!fileStats) {
    let entries: string[]
    try {
      entries = await fs.readdir(target.skillDir)
    } catch {
      return {
        status: 'invalid',
        message: `无法读取 ${name} 的 flowtask Skill 目录，请检查文件权限`,
        original: null
      }
    }
    if (entries.length === 0) return { status: 'not_installed', original: null }
    return {
      status: 'conflict',
      message: `${name} 已存在同名的 flowtask Skill 目录且其中还有其他文件，未做修改`,
      original: null
    }
  }
  if (fileStats.isSymbolicLink() || !fileStats.isFile()) {
    return {
      status: 'invalid',
      message: `${name} 的 flowtask SKILL.md 不是普通文件，已拒绝修改`,
      original: null
    }
  }
  let loaded
  try {
    loaded = await readAgentTextFile(target.skillPath, `${name} flowtask SKILL.md`, MAX_SKILL_BYTES)
  } catch (error) {
    if (error instanceof AgentFileProblem) {
      return {
        status: error.kind === 'conflict' ? 'conflict' : 'invalid',
        message: error.message,
        original: null
      }
    }
    throw error
  }
  if (!loaded.exists) return { status: 'not_installed', original: null }
  if (!loaded.text.includes(SKILL_MARKER)) {
    return {
      status: 'conflict',
      message: `${name} 已存在未由 FlowTask 管理的 flowtask Skill，未做修改`,
      original: loaded.buffer
    }
  }
  if (loaded.text === template) return { status: 'installed', original: loaded.buffer }
  return {
    status: 'outdated',
    message: `${name} 中已安装的 flowtask Skill 与当前 FlowTask 版本不一致`,
    original: loaded.buffer
  }
}

async function ensureSkillDirectory(directory: string, label: string): Promise<void> {
  const stats = await lstatIfExists(directory, label)
  if (stats) {
    if (stats.isSymbolicLink() || !stats.isDirectory()) {
      throw agentFileProblem('invalid', `${label}不是普通目录，已拒绝写入`)
    }
    return
  }
  try {
    await fs.mkdir(directory)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      throw agentFileProblem('io', `无法创建 ${label}，请检查文件权限`)
    }
    const raced = await lstatIfExists(directory, label)
    if (!raced || raced.isSymbolicLink() || !raced.isDirectory()) {
      throw agentFileProblem('invalid', `${label}在安装期间变成了链接或文件，已拒绝写入`)
    }
  }
}

export async function listAgentSkills(
  template: string,
  env: NodeJS.ProcessEnv = process.env
): Promise<{ agents: AgentSkillView[] }> {
  validateSkillTemplate(template)
  const agents: AgentSkillView[] = []
  for (const agent of AGENT_ORDER) {
    const { target, name, description } = skillTarget(agent, env)
    const base: AgentSkillView = {
      id: agent,
      name,
      description,
      skillPath: target.skillPath ?? '',
      available: false,
      status: 'unavailable'
    }
    if (!target.agentRoot) {
      agents.push({ ...base, message: unavailableMessage(agent) })
      continue
    }
    if (!(await isExistingDirectory(target.agentRoot))) {
      agents.push({ ...base, message: unavailableMessage(agent) })
      continue
    }
    base.available = true
    try {
      const analysis = await analyzeSkill(agent, target, template, name)
      agents.push({
        ...base,
        status: analysis.status,
        ...(analysis.message ? { message: analysis.message } : {})
      })
    } catch (error) {
      agents.push({
        ...base,
        status: 'invalid',
        message:
          error instanceof AgentFileProblem
            ? error.message
            : `读取 ${name} 的 Skill 配置失败，请检查文件权限`
      })
    }
  }
  return { agents }
}

export async function installAgentSkill(
  agent: McpAgentId,
  template: string,
  env: NodeJS.ProcessEnv = process.env
): Promise<AgentSkillInstallResult> {
  validateSkillTemplate(template)
  const { target, name } = skillTarget(agent, env)
  const agentRoot = target.agentRoot
  if (
    !agentRoot ||
    !target.skillsDir ||
    !target.skillDir ||
    !target.skillPath ||
    !(await isExistingDirectory(agentRoot))
  ) {
    throw new FlowTaskError('NOT_FOUND', unavailableMessage(agent))
  }
  try {
    const analysis = await analyzeSkill(agent, target, template, name)
    if (
      analysis.status === 'unavailable' ||
      analysis.status === 'conflict' ||
      analysis.status === 'invalid'
    ) {
      throw agentFileProblem(
        analysis.status === 'unavailable' ? 'unavailable' : analysis.status,
        analysis.message ?? `${name} 的 Skill 状态无法确认，未做修改`
      )
    }
    if (analysis.status === 'installed') {
      return {
        agent,
        skillPath: target.skillPath,
        notice: `${name} 的 flowtask Skill 已是最新，无需修改`
      }
    }
    await ensureSkillDirectory(target.skillsDir, `${name} skills 目录`)
    await ensureSkillDirectory(target.skillDir, `${name} flowtask Skill 目录`)
    await writeTextFileAtomic(target.skillPath, template, analysis.original, 'Skill 文件')
    const notice =
      agent === 'trae-cn'
        ? '已安装 FlowTask Skill 到 Trae CN。请新开一个 Trae CN 对话；若 Skill 列表未出现，请完全退出并重启 Trae CN'
        : agent === 'dsh'
          ? '已安装 FlowTask Skill 到 DSH 用户目录的 .dsh/skills。DSH 会自动发现新 Skill；若当前对话未出现，请新开对话或重启 DSH'
          : '已安装 FlowTask Skill 到 Codex（ChatGPT）用户目录的 skills/flowtask/SKILL.md。请新开一个 Codex 对话；若 Skill 列表未出现，请完全退出并重启 Codex'
    return { agent, skillPath: target.skillPath, notice }
  } catch (error) {
    throw toFlowTaskError(error)
  }
}
