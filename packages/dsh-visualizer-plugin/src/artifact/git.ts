import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { ArtifactIndexer } from './engine'

const execFileAsync = promisify(execFile)

export class GitAdapterError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'GitAdapterError'
    this.code = code
  }
}

export interface GitRefreshResult {
  changed: number
  recorded: number
  skipped: number
}

interface GitStatusEntry {
  path: string
  status: string
  deleted: boolean
}

function samePath(left: string, right: string): boolean {
  const a = path.resolve(left)
  const b = path.resolve(right)
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

function gitEnvironment(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : os.devNull,
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    GIT_PAGER: 'cat',
    LC_ALL: 'C'
  }
}

async function runGit(cwd: string, args: string[], timeoutMs = 5_000): Promise<string> {
  try {
    const result = await execFileAsync('git', ['--no-optional-locks', '-C', cwd, ...args], {
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
      env: gitEnvironment()
    })
    return result.stdout
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') throw new GitAdapterError('git_not_found', '未找到只读 Git 命令')
    const message = error instanceof Error ? error.message : 'Git 只读命令失败'
    if (message.toLowerCase().includes('timed out')) {
      throw new GitAdapterError('git_timeout', 'Git 只读观察超时')
    }
    if (message.toLowerCase().includes('maxbuffer')) {
      throw new GitAdapterError('git_output_too_large', 'Git 变更输出超出限制')
    }
    throw new GitAdapterError('git_failed', 'Git 只读观察失败')
  }
}

export function parseGitStatus(output: string): GitStatusEntry[] {
  const tokens = output.split('\0')
  const entries: GitStatusEntry[] = []
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] ?? ''
    if (token.length < 4) continue
    const status = token.slice(0, 2)
    const filePath = token.slice(3)
    if (!filePath) continue
    if (status.includes('R') || status.includes('C')) index += 1
    entries.push({
      path: filePath,
      status,
      deleted: status.includes('D')
    })
  }
  return entries
}

export class GitAdapter {
  private readonly indexer: ArtifactIndexer

  constructor(indexer: ArtifactIndexer) {
    this.indexer = indexer
  }

  async refresh(sessionId: string, cwd: string | undefined): Promise<GitRefreshResult> {
    if (!cwd) throw new GitAdapterError('no_root', 'Session 没有可用的授权工作目录')
    let cwdReal: string
    try {
      cwdReal = await fs.promises.realpath(cwd)
    } catch {
      throw new GitAdapterError('root_missing', '授权工作目录不可访问')
    }
    const topLevel = (await runGit(cwdReal, ['rev-parse', '--show-toplevel'])).trim()
    if (!topLevel) throw new GitAdapterError('not_git_repo', '当前工作目录不是 Git 仓库')
    let topReal: string
    try {
      topReal = await fs.promises.realpath(topLevel)
    } catch {
      throw new GitAdapterError('repo_root_unavailable', 'Git 仓库根目录不可访问')
    }
    if (!samePath(cwdReal, topReal)) {
      throw new GitAdapterError('repo_root_outside', 'Git 仓库根不在授权工作目录内，拒绝读取')
    }
    const output = await runGit(cwdReal, [
      '-c', 'core.fsmonitor=false',
      '-c', 'core.quotepath=false',
      'status', '--porcelain=v1', '-z', '--untracked-files=all', '--', '.'
    ])
    const entries = parseGitStatus(output)
    const limit = 200
    const selected = entries.slice(0, limit)
    for (const entry of selected) {
      await this.indexer.recordExternalFile(sessionId, entry.path, { cwd: cwdReal }, {
        sourceType: 'git',
        confidence: 'correlated',
        toolName: 'git:status',
        evidence: {
          gitStatus: entry.status,
          deleted: entry.deleted,
          attribution: 'none'
        }
      })
    }
    return {
      changed: entries.length,
      recorded: selected.length,
      skipped: Math.max(0, entries.length - selected.length)
    }
  }
}
