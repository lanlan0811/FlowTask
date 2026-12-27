import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { desc, eq } from 'drizzle-orm'
import {
  type BindGitRepoInput,
  type GitCommit,
  type GitLogEntry,
  type GitRepo,
  type GitShowResult,
  type ListGitCommitsInput,
  type RecordGitCommitInput,
  type GitRepoLogInput,
  type GitShowInput,
  type WriteContext
} from '@flowtask/contracts'
import type { CoreContext } from '../context'
import { FlowTaskError } from '../errors'
import { gitRepos, taskGitCommits } from '../db/schema'
import { newId, normalizeIsoDate, truncate } from '../util'
import { getTaskById, getTaskOrThrow, writeAudit } from './shared'

const GIT_TIMEOUT_MS = 8000
const GIT_MAX_BUFFER = 8 * 1024 * 1024
const SHA_PATTERN = /^[0-9a-fA-F]{4,64}$/

function runGit(repoPath: string, args: string[]): Promise<string> {
  if (args.some((arg) => arg.includes('\u0000'))) {
    return Promise.reject(new FlowTaskError('VALIDATION_FAILED', 'Git 参数无效'))
  }
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      ['-C', repoPath, ...args],
      {
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: GIT_MAX_BUFFER,
        encoding: 'utf8',
        windowsHide: true,
        shell: false
      },
      (error, stdout, stderr) => {
        if (error) {
          if (error.killed || (error as NodeJS.ErrnoException & { code?: string }).code === 'ETIMEDOUT') {
            reject(new FlowTaskError('VALIDATION_FAILED', 'Git 命令执行超时'))
            return
          }
          const message = truncate(String(stderr || error.message).trim(), 500)
          reject(new FlowTaskError('VALIDATION_FAILED', `Git 命令执行失败${message ? `：${message}` : ''}`))
          return
        }
        resolve(stdout)
      }
    )
  })
}

async function resolveGitRoot(repoPath: string): Promise<string> {
  if (!path.isAbsolute(repoPath)) {
    throw new FlowTaskError('VALIDATION_FAILED', '仓库路径必须是绝对路径')
  }
  const absolute = path.resolve(repoPath)
  let stat: fs.Stats
  try {
    stat = fs.statSync(absolute)
  } catch {
    throw new FlowTaskError('VALIDATION_FAILED', '仓库路径不存在')
  }
  if (!stat.isDirectory()) {
    throw new FlowTaskError('VALIDATION_FAILED', '仓库路径不是目录')
  }
  const top = (await runGit(absolute, ['rev-parse', '--show-toplevel'])).trim()
  if (!top) throw new FlowTaskError('VALIDATION_FAILED', '路径不是有效的 Git 仓库')
  return fs.realpathSync.native(path.resolve(top))
}

function parseBranchFromDecorations(decorations: string): string | null {
  const parts = decorations
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
  for (const part of parts) {
    if (part.startsWith('HEAD -> ')) return part.slice('HEAD -> '.length)
  }
  for (const part of parts) {
    if (part.startsWith('tag:')) continue
    if (part.startsWith('origin/') || part.startsWith('upstream/')) continue
    return part
  }
  return null
}

async function currentBranch(repoPath: string): Promise<string> {
  try {
    const branch = (await runGit(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()
    return branch || 'HEAD'
  } catch {
    return 'HEAD'
  }
}

async function resolveCommit(repoPath: string, sha: string): Promise<string> {
  if (!SHA_PATTERN.test(sha)) {
    throw new FlowTaskError('VALIDATION_FAILED', 'sha 必须是十六进制提交标识')
  }
  try {
    const resolved = (
      await runGit(repoPath, ['rev-parse', '--verify', `${sha}^{commit}`])
    ).trim()
    if (!/^[0-9a-f]{40,64}$/i.test(resolved)) throw new Error('invalid resolved sha')
    return resolved
  } catch (error) {
    if (error instanceof FlowTaskError) {
      if (error.message.includes('超时')) throw error
    }
    throw new FlowTaskError('VALIDATION_FAILED', '提交不存在或不是 commit')
  }
}

interface CommitMeta {
  sha: string
  author: string
  committedAt: string
  subject: string
  decorations: string
}

async function readCommitMeta(repoPath: string, sha: string): Promise<CommitMeta> {
  const output = await runGit(repoPath, [
    'show',
    '-s',
    '--format=%H%x1f%an%x1f%aI%x1f%s%x1f%D',
    sha
  ])
  const [fullSha = '', author = '', committedAtRaw = '', subject = '', decorations = ''] = output
    .trim()
    .split('\x1f')
  const committedAt = normalizeIsoDate(committedAtRaw)
  if (!fullSha || !committedAt) {
    throw new FlowTaskError('VALIDATION_FAILED', '无法读取提交元数据')
  }
  return { sha: fullSha, author, committedAt, subject, decorations }
}

function parseNumstat(output: string): { filesChanged: number; insertions: number; deletions: number } {
  let filesChanged = 0
  let insertions = 0
  let deletions = 0
  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) continue
    const [inserted = '', deleted = ''] = line.split('\t')
    filesChanged += 1
    if (inserted !== '-') insertions += Number.parseInt(inserted, 10) || 0
    if (deleted !== '-') deletions += Number.parseInt(deleted, 10) || 0
  }
  return { filesChanged, insertions, deletions }
}

export class GitService {
  constructor(
    private readonly ctx: CoreContext,
    private readonly onRepoBound?: (taskId: string) => void
  ) {}

  resolveEffectiveRepo(taskId: string): { repo: GitRepo; ownerTaskId: string } | null {
    const visited = new Set<string>()
    let currentId: string | null = taskId
    while (currentId && !visited.has(currentId)) {
      visited.add(currentId)
      const repo = this.ctx.db.select().from(gitRepos).where(eq(gitRepos.taskId, currentId)).get()
      if (repo) return { repo, ownerTaskId: currentId }
      const task = getTaskById(this.ctx, currentId)
      currentId = task?.parentId ?? null
    }
    return null
  }

  listCommits(input: ListGitCommitsInput): GitCommit[] {
    getTaskOrThrow(this.ctx, input.taskId)
    return this.ctx.db
      .select()
      .from(taskGitCommits)
      .where(eq(taskGitCommits.taskId, input.taskId))
      .orderBy(desc(taskGitCommits.committedAt), desc(taskGitCommits.id))
      .all()
  }

  async bindRepo(input: BindGitRepoInput, wc: WriteContext): Promise<GitRepo> {
    getTaskOrThrow(this.ctx, input.taskId)
    const root = await resolveGitRoot(input.path)
    return this.ctx.runWrite(() => {
      const existing = this.ctx.db
        .select()
        .from(gitRepos)
        .where(eq(gitRepos.taskId, input.taskId))
        .get()
      if (existing) {
        const existingKey =
          process.platform === 'win32' ? existing.path.toLowerCase() : existing.path
        const rootKey = process.platform === 'win32' ? root.toLowerCase() : root
        if (existingKey === rootKey) return existing
        this.ctx.db.update(gitRepos).set({ path: root }).where(eq(gitRepos.id, existing.id)).run()
        const updated = this.ctx.db.select().from(gitRepos).where(eq(gitRepos.id, existing.id)).get()
        if (!updated) throw new FlowTaskError('INTERNAL_ERROR', 'Git 仓库绑定更新失败')
        this.onRepoBound?.(input.taskId)
        writeAudit(this.ctx, {
          entityType: 'git_repo',
          entityId: updated.id,
          action: 'git.repo.bind',
          summary: `更新任务 Git 仓库为 ${root}`,
          before: existing,
          after: updated,
          wc
        })
        this.ctx.emitEvent('git.changed', 'git.repo.bind', wc.source, input.taskId, [input.taskId])
        return updated
      }
      const row: GitRepo = {
        id: newId(),
        taskId: input.taskId,
        path: root,
        createdAt: this.ctx.nowIso()
      }
      this.ctx.db.insert(gitRepos).values(row).run()
      this.onRepoBound?.(input.taskId)
      writeAudit(this.ctx, {
        entityType: 'git_repo',
        entityId: row.id,
        action: 'git.repo.bind',
        summary: `绑定任务 Git 仓库 ${root}`,
        before: null,
        after: row,
        wc
      })
      this.ctx.emitEvent('git.changed', 'git.repo.bind', wc.source, input.taskId, [input.taskId])
      return row
    })
  }

  async recordCommit(input: RecordGitCommitInput, wc: WriteContext): Promise<GitCommit> {
    getTaskOrThrow(this.ctx, input.taskId)
    const binding = this.resolveEffectiveRepo(input.taskId)
    if (!binding) {
      throw new FlowTaskError('VALIDATION_FAILED', '任务尚未绑定 Git 仓库（或其祖先任务未绑定）')
    }
    const repoPath = binding.repo.path
    const fullSha = await resolveCommit(repoPath, input.sha)
    const existing = this.ctx.db
      .select()
      .from(taskGitCommits)
      .where(eq(taskGitCommits.taskId, input.taskId))
      .all()
      .find((commit) => commit.sha === fullSha)
    if (existing) return existing
    const meta = await readCommitMeta(repoPath, fullSha)
    const numstat = await runGit(repoPath, ['show', '--numstat', '--format=', fullSha])
    const stats = parseNumstat(numstat)
    const branch =
      parseBranchFromDecorations(meta.decorations) ?? (await currentBranch(repoPath))
    return this.ctx.runWrite(() => {
      const duplicate = this.ctx.db
        .select()
        .from(taskGitCommits)
        .where(eq(taskGitCommits.taskId, input.taskId))
        .all()
        .find((commit) => commit.sha === fullSha)
      if (duplicate) return duplicate
      const row: GitCommit = {
        id: newId(),
        taskId: input.taskId,
        sha: fullSha,
        branch,
        subject: meta.subject,
        author: meta.author,
        committedAt: meta.committedAt,
        filesChanged: stats.filesChanged,
        insertions: stats.insertions,
        deletions: stats.deletions,
        source: wc.source,
        createdAt: this.ctx.nowIso()
      }
      this.ctx.db.insert(taskGitCommits).values(row).run()
      writeAudit(this.ctx, {
        entityType: 'git_commit',
        entityId: row.id,
        action: 'git.commit.record',
        summary: `关联 Git 提交 ${fullSha.slice(0, 8)}「${truncate(meta.subject, 80)}」`,
        before: null,
        after: row,
        wc
      })
      this.ctx.emitEvent('git.changed', 'git.commit.record', wc.source, input.taskId, [input.taskId])
      return row
    })
  }

  async repoLog(input: GitRepoLogInput): Promise<GitLogEntry[]> {
    getTaskOrThrow(this.ctx, input.taskId)
    const binding = this.resolveEffectiveRepo(input.taskId)
    if (!binding) throw new FlowTaskError('VALIDATION_FAILED', '任务尚未绑定 Git 仓库')
    const repoPath = binding.repo.path
    const limit = Math.min(Math.max(input.limit ?? 30, 1), 100)
    const format = '%x1e%H%x1f%an%x1f%aI%x1f%s%x1f%D'
    const output = await runGit(repoPath, ['log', `-n`, String(limit), `--pretty=format:${format}`, '--numstat'])
    const entries: GitLogEntry[] = []
    const records = output.split('\x1e').slice(1)
    for (const record of records) {
      const firstLineEnd = record.indexOf('\n')
      const headerLine = firstLineEnd >= 0 ? record.slice(0, firstLineEnd) : record
      const numstatText = firstLineEnd >= 0 ? record.slice(firstLineEnd + 1) : ''
      const [sha = '', author = '', committedAtRaw = '', subject = '', decorations = ''] =
        headerLine.split('\x1f')
      const committedAt = normalizeIsoDate(committedAtRaw)
      if (!sha || !committedAt) continue
      const stats = parseNumstat(numstatText)
      entries.push({
        sha,
        branch: parseBranchFromDecorations(decorations) ?? 'HEAD',
        subject,
        author,
        committedAt,
        ...stats
      })
    }
    return entries
  }

  async showCommit(input: GitShowInput): Promise<GitShowResult> {
    getTaskOrThrow(this.ctx, input.taskId)
    const binding = this.resolveEffectiveRepo(input.taskId)
    if (!binding) throw new FlowTaskError('VALIDATION_FAILED', '任务尚未绑定 Git 仓库')
    if (!SHA_PATTERN.test(input.sha)) {
      throw new FlowTaskError('VALIDATION_FAILED', 'sha 必须是十六进制提交标识')
    }
    const repoPath = binding.repo.path
    const resolved = await resolveCommit(repoPath, input.sha)
    const meta = await readCommitMeta(repoPath, resolved)
    const statOutput = await runGit(repoPath, [
      'show',
      '--stat',
      '--format=',
      resolved
    ])
    const branch =
      parseBranchFromDecorations(meta.decorations) ?? (await currentBranch(repoPath))
    return {
      sha: meta.sha,
      branch,
      subject: meta.subject,
      author: meta.author,
      committedAt: meta.committedAt,
      stat: statOutput.trimEnd()
    }
  }
}
