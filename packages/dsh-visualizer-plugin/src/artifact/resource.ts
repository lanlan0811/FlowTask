import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

export interface ResolvedResource {
  root: string
  absolutePath: string
  relativePath: string
}

export interface FileObservation {
  exists: boolean
  sizeBytes?: number
  contentHash?: string
  head?: Buffer
  text?: string
  snapshotTruncated?: boolean
}

export interface ReadObservationOptions {
  maxHashBytes: number
  maxSnapshotBytes: number
  snapshotsEnabled: boolean
}

export class ResourceAccessError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'ResourceAccessError'
    this.code = code
  }
}

function isWithin(root: string, target: string): boolean {
  const relative = path.relative(root, target)
  if (relative === '') return true
  if (path.isAbsolute(relative)) return false
  const parts = relative.split(path.sep)
  return parts[0] !== '..'
}

function isSensitiveRoot(root: string): boolean {
  const normalized = root.replace(/\\/g, '/').replace(/\/+$/, '') || '/'
  const lower = normalized.toLowerCase()
  if (process.platform === 'win32') {
    if (/^[a-z]:$/.test(lower)) return true
    const drive = /^([a-z]:)\/(.+)$/.exec(lower)
    if (!drive) return false
    const system = ['windows', 'program files', 'program files (x86)', 'programdata', '$recycle.bin', 'system volume information']
    return system.some((name) => drive[2] === name || drive[2]!.startsWith(`${name}/`))
  }
  const system = ['/etc', '/proc', '/sys', '/dev', '/usr', '/bin', '/sbin', '/var', '/boot', '/run']
  return lower === '/' || system.some((name) => lower === name || lower.startsWith(`${name}/`))
}

function validateRawPath(input: string): void {
  if (!input || input.includes('\u0000')) throw new ResourceAccessError('invalid-path', '路径为空或不合法')
  if (/^[\\/]{2}[?.][\\/]/.test(input)) throw new ResourceAccessError('device-path', '不允许设备路径')
  if (/^[\\/]{2}/.test(input) && !/^[a-zA-Z]:/.test(input)) {
    throw new ResourceAccessError('unc-path', '不允许 UNC 网络路径')
  }
  if (input.length > 4096) throw new ResourceAccessError('path-too-long', '路径过长')
  const withoutDrive = input.replace(/^[a-zA-Z]:/, '')
  if (withoutDrive.split(/[\\/]/).some((segment) => segment.includes(':'))) {
    throw new ResourceAccessError('alternate-stream', '不允许备用数据流路径')
  }
  if (input.split(/[\\/]/).some((segment) => segment === '..')) {
    throw new ResourceAccessError('path-traversal', '路径包含上级目录穿越')
  }
}

async function realpath(target: string): Promise<string> {
  return fs.promises.realpath(target)
}

async function resolveMissingWithinRoot(root: string, target: string): Promise<string> {
  let current = target
  const remainder: string[] = []
  for (let depth = 0; depth < 64; depth += 1) {
    try {
      const canonical = await realpath(current)
      const resolved = path.resolve(canonical, ...remainder)
      if (!isWithin(root, resolved)) {
        throw new ResourceAccessError('outside-root', '目标不在授权工作目录内')
      }
      return resolved
    } catch (error) {
      if (error instanceof ResourceAccessError) throw error
      const parent = path.dirname(current)
      if (parent === current) break
      remainder.unshift(path.basename(current))
      current = parent
    }
  }
  throw new ResourceAccessError('outside-root', '无法确认目标位于授权工作目录内')
}

export async function resolveAuthorizedPath(cwd: string | undefined, input: string): Promise<ResolvedResource> {
  if (!cwd || !cwd.trim()) throw new ResourceAccessError('no-root', 'Session 没有可用的授权工作目录')
  validateRawPath(input)
  let root: string
  try {
    root = await realpath(path.resolve(cwd))
  } catch {
    throw new ResourceAccessError('root-missing', '授权工作目录不存在或不可访问')
  }
  if (!(await fs.promises.stat(root)).isDirectory()) {
    throw new ResourceAccessError('root-not-directory', '授权工作目录不是目录')
  }
  if (isSensitiveRoot(root)) {
    throw new ResourceAccessError('sensitive-root', '授权工作目录属于系统敏感目录')
  }
  const candidate = path.resolve(root, input)
  if (!isWithin(root, candidate)) {
    throw new ResourceAccessError('outside-root', '目标不在授权工作目录内')
  }
  let canonical: string
  try {
    canonical = await realpath(candidate)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') {
      canonical = await resolveMissingWithinRoot(root, candidate)
    } else {
      throw new ResourceAccessError('resolve-failed', '无法解析目标路径')
    }
  }
  if (!isWithin(root, canonical)) {
    throw new ResourceAccessError('outside-root', '目标通过链接逃逸授权工作目录')
  }
  const relative = path.relative(root, canonical).split(path.sep).join('/')
  if (!relative || relative.startsWith('../') || relative === '..') {
    throw new ResourceAccessError('outside-root', '目标不在授权工作目录内')
  }
  return { root, absolutePath: canonical, relativePath: relative }
}

async function openRegularFile(resource: ResolvedResource): Promise<fs.promises.FileHandle> {
  let handle: fs.promises.FileHandle
  try {
    handle = await fs.promises.open(resource.absolutePath, 'r')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') throw new ResourceAccessError('not-found', '文件不存在')
    throw new ResourceAccessError('open-failed', '文件无法读取')
  }
  try {
    const before = await handle.stat({ bigint: true })
    if (!before.isFile()) throw new ResourceAccessError('not-file', '目标不是普通文件')
    const canonicalAfterOpen = await realpath(resource.absolutePath)
    if (canonicalAfterOpen !== resource.absolutePath) {
      throw new ResourceAccessError('identity-changed', '文件路径在打开后发生变化')
    }
    return handle
  } catch (error) {
    await handle.close().catch(() => undefined)
    throw error
  }
}

export async function readFileObservation(
  resource: ResolvedResource,
  options: ReadObservationOptions
): Promise<FileObservation> {
  const handle = await openRegularFile(resource)
  try {
    const before = await handle.stat({ bigint: true })
    const size = Number(before.size)
    const hashAllowed = size <= options.maxHashBytes
    const snapshotAllowed = options.snapshotsEnabled && size <= options.maxSnapshotBytes
    const headLimit = Math.max(4096, snapshotAllowed ? options.maxSnapshotBytes : 4096)
    const head = Buffer.alloc(Math.min(size, headLimit))
    if (head.length > 0) await handle.read(head, 0, head.length, 0)
    let contentHash: string | undefined
    let text: string | undefined
    if (hashAllowed) {
      const full = size === head.length ? head : Buffer.alloc(size)
      if (size !== head.length) await handle.read(full, 0, size, 0)
      contentHash = crypto.createHash('sha256').update(full).digest('hex')
      if (snapshotAllowed) {
        try {
          text = new TextDecoder('utf-8', { fatal: true }).decode(full)
        } catch {
          text = undefined
        }
      }
    }
    const after = await handle.stat({ bigint: true })
    if (after.size !== before.size || after.mtimeNs !== before.mtimeNs) {
      throw new ResourceAccessError('file-changed', '文件在读取期间发生变化')
    }
    const canonicalAfterRead = await realpath(resource.absolutePath)
    if (canonicalAfterRead !== resource.absolutePath) {
      throw new ResourceAccessError('identity-changed', '文件路径在读取期间发生变化')
    }
    return {
      exists: true,
      sizeBytes: size,
      ...(contentHash ? { contentHash } : {}),
      ...(head.length > 0 ? { head } : {}),
      ...(text !== undefined ? { text } : {}),
      ...(snapshotAllowed && text === undefined && size > 0 ? { snapshotTruncated: true } : {})
    }
  } finally {
    await handle.close().catch(() => undefined)
  }
}

export async function readCurrentFileState(
  cwd: string | undefined,
  input: string,
  options: ReadObservationOptions
): Promise<{ resource: ResolvedResource; observation: FileObservation }> {
  const resource = await resolveAuthorizedPath(cwd, input)
  try {
    const observation = await readFileObservation(resource, options)
    return { resource, observation }
  } catch (error) {
    if (error instanceof ResourceAccessError && error.code === 'not-found') {
      return { resource, observation: { exists: false } }
    }
    throw error
  }
}

export async function readBoundedBytes(
  cwd: string | undefined,
  input: string,
  maxBytes: number
): Promise<{ resource: ResolvedResource; bytes: Buffer; sizeBytes: number; truncated: boolean }> {
  const resource = await resolveAuthorizedPath(cwd, input)
  const handle = await openRegularFile(resource)
  try {
    const stat = await handle.stat({ bigint: true })
    const size = Number(stat.size)
    const length = Math.min(size, Math.max(0, maxBytes))
    const bytes = Buffer.alloc(length)
    if (length > 0) await handle.read(bytes, 0, length, 0)
    const after = await handle.stat({ bigint: true })
    if (after.size !== stat.size || after.mtimeNs !== stat.mtimeNs) {
      throw new ResourceAccessError('file-changed', '文件在读取期间发生变化')
    }
    return { resource, bytes, sizeBytes: size, truncated: size > length }
  } finally {
    await handle.close().catch(() => undefined)
  }
}
