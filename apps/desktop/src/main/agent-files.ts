import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import path from 'node:path'
import { FlowTaskError } from '@flowtask/core'

export const MAX_AGENT_FILE_BYTES = 4 * 1024 * 1024

export type AgentFileProblemKind = 'invalid' | 'conflict' | 'unavailable' | 'io'

export class AgentFileProblem extends Error {
  constructor(
    readonly kind: AgentFileProblemKind,
    message: string
  ) {
    super(message)
    this.name = 'AgentFileProblem'
  }
}

export interface LoadedTextFile {
  exists: boolean
  buffer: Buffer | null
  text: string
}

export function agentFileProblem(kind: AgentFileProblemKind, message: string): AgentFileProblem {
  return new AgentFileProblem(kind, message)
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  return typeof (error as { code?: unknown }).code === 'string'
    ? (error as { code: string }).code
    : undefined
}

function isMissingError(error: unknown): boolean {
  return errorCode(error) === 'ENOENT'
}

export async function isExistingDirectory(candidate: string): Promise<boolean> {
  try {
    return (await fs.stat(candidate)).isDirectory()
  } catch {
    return false
  }
}

export function toFlowTaskError(error: unknown): FlowTaskError {
  if (error instanceof AgentFileProblem) {
    const code =
      error.kind === 'unavailable'
        ? 'NOT_FOUND'
        : error.kind === 'io'
          ? 'INTERNAL_ERROR'
          : 'STATE_CONFLICT'
    return new FlowTaskError(code, error.message)
  }
  if (error instanceof FlowTaskError) return error
  return new FlowTaskError('INTERNAL_ERROR', 'Agent 配置操作失败，请稍后重试')
}

export async function readAgentTextFile(
  filePath: string,
  label: string,
  maxBytes = MAX_AGENT_FILE_BYTES
): Promise<LoadedTextFile> {
  let stats
  try {
    stats = await fs.lstat(filePath)
  } catch (error) {
    if (isMissingError(error)) return { exists: false, buffer: null, text: '' }
    throw agentFileProblem('io', `无法读取 ${label}，请检查文件权限`)
  }
  if (stats.isSymbolicLink()) {
    throw agentFileProblem('invalid', `${label}是符号链接，已拒绝写入`)
  }
  if (!stats.isFile()) {
    throw agentFileProblem('invalid', `${label}路径不是普通文件`)
  }
  if (stats.size > maxBytes) {
    throw agentFileProblem('invalid', `${label}过大，已拒绝修改`)
  }
  let buffer: Buffer
  try {
    buffer = await fs.readFile(filePath)
  } catch {
    throw agentFileProblem('io', `无法读取 ${label}，请检查文件权限`)
  }
  return { exists: true, buffer, text: buffer.toString('utf8') }
}

async function recheckOriginalFile(
  filePath: string,
  original: Buffer | null,
  label: string
): Promise<void> {
  let stats
  try {
    stats = await fs.lstat(filePath)
  } catch (error) {
    if (isMissingError(error)) {
      if (original === null) return
      throw new AgentFileProblem(
        'conflict',
        `${label}在操作期间被其他程序删除，请重新打开后重试`
      )
    }
    throw agentFileProblem('io', `写入前无法重新读取 ${label}，请稍后重试`)
  }
  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw agentFileProblem('invalid', `${label}路径在操作期间变成了链接或目录，已拒绝写入`)
  }
  if (original === null) {
    throw new AgentFileProblem(
      'conflict',
      `${label}在操作期间被其他程序创建或修改，请重新打开后重试`
    )
  }
  let current: Buffer
  try {
    current = await fs.readFile(filePath)
  } catch {
    throw agentFileProblem('io', `写入前无法重新读取 ${label}，请稍后重试`)
  }
  if (!current.equals(original)) {
    throw new AgentFileProblem(
      'conflict',
      `${label}在操作期间被其他程序修改，请重新打开后重试`
    )
  }
}

export async function writeTextFileAtomic(
  filePath: string,
  nextText: string,
  original: Buffer | null,
  label = '配置文件'
): Promise<void> {
  await recheckOriginalFile(filePath, original, label)
  const directory = path.dirname(filePath)
  const tempPath = path.join(
    directory,
    `.${path.basename(filePath)}.flowtask-${process.pid}-${randomBytes(6).toString('hex')}.tmp`
  )
  let handle: FileHandle | null = null
  try {
    handle = await fs.open(tempPath, 'wx', 0o600)
    await handle.writeFile(nextText, 'utf8')
    await handle.sync()
    await handle.close()
    handle = null
    await fs.rename(tempPath, filePath)
  } catch (error) {
    if (handle) {
      await handle.close().catch(() => undefined)
    }
    await fs.unlink(tempPath).catch(() => undefined)
    if (error instanceof AgentFileProblem) throw error
    throw agentFileProblem('io', `写入${label}失败，原文件未被修改，请稍后重试`)
  }
}
