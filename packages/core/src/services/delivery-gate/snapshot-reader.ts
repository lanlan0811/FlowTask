import fs from 'node:fs'
import path from 'node:path'
import { hashJson, sha256Hex } from './hash'

const MAX_LINKS = 32
export const MAX_FILES = 100_000

export function isExcluded(relative: string, prefixes: string[]): boolean {
  const key = pathKey(relative)
  return prefixes.some((prefix) => {
    const value = pathKey(prefix)
    return value === '.' || key === value || key.startsWith(value + '/')
  })
}

function pathKey(value: string): string {
  return process.platform === 'win32' ? value.toLowerCase() : value
}

export class SnapshotError extends Error {}

interface Content {
  kind: 'directory' | 'file'
  sha256: string
  size: number | null
  executable: boolean
  depth: number
}

function linkError(relative: string, message: string): never {
  throw new SnapshotError('链接「' + relative.slice(0, 400) + '」' + message)
}

// 只在本次采集内共享内容。缓存同时记住最长嵌套深度，命中时仍需校验总深度。
export class SnapshotReader {
  private readonly cache = new Map<string, Content>()
  private readonly visiting = new Set<string>()
  private readonly directories = new Set<string>()

  constructor(
    private readonly root: string,
    private readonly exclude: string[],
    private readonly counted: Set<string>
  ) {}

  private relative(absolute: string): string {
    return path.relative(this.root, absolute).split(path.sep).join('/')
  }

  private checkTarget(absolute: string, link: string): void {
    const relative = this.relative(absolute)
    if (relative === '..' || relative.startsWith('../') || path.isAbsolute(relative)) {
      linkError(link, '指向工作区外，请改为工作区内的目标')
    }
    if (pathKey(relative).split('/').includes('.git') || isExcluded(relative, this.exclude)) {
      linkError(link, '目标被排除，请调整快照排除策略或移除链接')
    }
  }

  // Git 可能列出 Junction 下的文件。遇到链接就停止普通遍历，交给链接采集器。
  firstLink(absolute: string): string | null {
    let current = this.root
    for (const part of path.relative(this.root, absolute).split(path.sep)) {
      current = path.join(current, part)
      if (this.directories.has(current)) continue
      const stat = fs.lstatSync(current, { throwIfNoEntry: false })
      if (!stat) return null
      if (stat.isSymbolicLink()) return current
      if (stat.isDirectory()) this.directories.add(current)
    }
    return null
  }

  private count(absolute: string): void {
    this.counted.add(absolute)
    if (this.counted.size > MAX_FILES) throw new SnapshotError('工作区文件数超过上限 100000，请缩小快照范围')
  }

  private file(absolute: string, stat: fs.Stats): Content {
    const cached = this.cache.get(absolute)
    if (cached) return cached
    this.count(absolute)
    const bytes = fs.readFileSync(absolute)
    const result: Content = {
      kind: 'file', size: bytes.length, sha256: sha256Hex(bytes),
      executable: process.platform !== 'win32' && (stat.mode & 0o111) !== 0,
      depth: 0
    }
    this.cache.set(absolute, result)
    return result
  }

  private directory(absolute: string, link: string, depth: number): Content {
    if (this.visiting.has(absolute)) linkError(link, '存在目录循环，请移除循环引用')
    const cached = this.cache.get(absolute)
    if (cached) {
      if (depth + cached.depth > MAX_LINKS) linkError(link, '超过 32 层，请缩短链接链')
      return cached
    }
    this.visiting.add(absolute)
    let maxDepth = 0
    const children = []
    for (const name of fs.readdirSync(absolute).sort()) {
      if (pathKey(name) === '.git') continue
      const child = path.join(absolute, name)
      this.checkTarget(child, link)
      const stat = fs.lstatSync(child)
      if (stat.isSymbolicLink()) {
        const nested = this.link(child, link, depth)
        children.push({ name, ...nested })
        maxDepth = Math.max(maxDepth, nested.depth)
        continue
      }
      const real = fs.realpathSync.native(child)
      this.checkTarget(real, link)
      if (!stat.isDirectory() && !stat.isFile()) linkError(link, '目标包含不支持的文件类型，请调整链接')
      const content = stat.isDirectory() ? this.directory(real, link, depth) : this.file(real, stat)
      children.push({ name, ...content })
      maxDepth = Math.max(maxDepth, content.depth)
    }
    this.visiting.delete(absolute)
    const result: Content = {
      kind: 'directory', sha256: hashJson(children), size: null, executable: false, depth: maxDepth
    }
    this.cache.set(absolute, result)
    return result
  }

  private link(absolute: string, link: string, depth: number) {
    const hops: Array<{ path: string; target: string }> = []
    const seen = new Set<string>()
    let current = absolute
    while (true) {
      this.checkTarget(current, link)
      const stat = fs.lstatSync(current)
      if (!stat.isSymbolicLink()) break
      const state = path.resolve(current)
      if (seen.has(state)) linkError(link, '存在循环，请移除循环引用')
      seen.add(state)
      if (depth + hops.length >= MAX_LINKS) linkError(link, '超过 32 层，请缩短链接链')
      this.count(current)
      const target = fs.readlinkSync(current)
      hops.push({ path: this.relative(current), target })
      current = path.resolve(path.dirname(current), target)
    }
    const real = fs.realpathSync.native(current)
    this.checkTarget(real, link)
    const stat = fs.statSync(real)
    if (!stat.isDirectory() && !stat.isFile()) linkError(link, '目标类型不支持，请链接普通文件或目录')
    const content = stat.isDirectory()
      ? this.directory(real, link, depth + hops.length)
      : this.file(real, stat)
    return {
      kind: 'symlink' as const,
      linkTarget: hops[0]!.target,
      targetPath: this.relative(real),
      targetKind: content.kind,
      executable: content.executable,
      size: content.size,
      sha256: hashJson({ hops, content }),
      depth: hops.length + content.depth
    }
  }

  fingerprint(relative: string, absolute: string) {
    const stat = fs.lstatSync(absolute, { throwIfNoEntry: false })
    if (stat?.isSymbolicLink()) {
      try {
        return { path: relative, ...this.link(absolute, relative, 0) }
      } catch (error) {
        if (error instanceof SnapshotError) throw error
        const code = (error as NodeJS.ErrnoException).code
        linkError(relative, code === 'ENOENT' || code === 'ENOTDIR'
          ? '已断开，请恢复目标或移除链接'
          : '目标不可读取，请检查路径和访问权限')
      }
    }
    if (!stat?.isFile()) {
      return { path: relative, kind: 'missing' as const, executable: false, size: null, sha256: null }
    }
    const real = fs.realpathSync.native(absolute)
    this.checkTarget(real, relative)
    const { executable, size, sha256 } = this.file(real, stat)
    return { path: relative, kind: 'file' as const, executable, size, sha256 }
  }
}
