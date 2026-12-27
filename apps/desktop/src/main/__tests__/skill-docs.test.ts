import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SKILL_DOC_ENTRY, SKILL_ZIP_FILENAME } from '@flowtask/contracts'
import { FlowTaskError } from '@flowtask/core'
import {
  buildSkillDocView,
  buildSkillZip,
  saveSkillZipWithDialog,
  type SkillZipDialogOptions
} from '../skill-docs'

const TEMPLATE_PATH = fileURLToPath(
  new URL('../../../resources/skills/flowtask/SKILL.md', import.meta.url)
)

const temporaryRoots: string[] = []

afterEach(async () => {
  for (const root of temporaryRoots.splice(0)) {
    await fs.rm(root, { recursive: true, force: true })
  }
})

async function source(): Promise<{ bytes: Buffer; text: string }> {
  const bytes = await fs.readFile(TEMPLATE_PATH)
  return { bytes, text: bytes.toString('utf8') }
}

async function tempDirectory(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'flowtask-skill-docs-'))
  temporaryRoots.push(root)
  return root
}

/** 测试侧独立实现 CRC32，不复用生产代码，避免同一个错误互相抵消。 */
function referenceCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

interface ParsedZipEntry {
  name: string
  flags: number
  method: number
  versionNeeded: number
  dosTime: number
  dosDate: number
  crc32: number
  compressedSize: number
  uncompressedSize: number
  localOffset: number
  data: Buffer
}

function parseZip(bytes: Buffer): { entries: ParsedZipEntry[]; commentLength: number } {
  const eocdSignature = Buffer.from([0x50, 0x4b, 0x05, 0x06])
  const eocdOffset = bytes.lastIndexOf(eocdSignature)
  expect(eocdOffset).toBeGreaterThanOrEqual(0)
  expect(bytes.readUInt32LE(eocdOffset)).toBe(0x06054b50)
  const totalEntries = bytes.readUInt16LE(eocdOffset + 10)
  const centralSize = bytes.readUInt32LE(eocdOffset + 12)
  const centralOffset = bytes.readUInt32LE(eocdOffset + 16)
  const commentLength = bytes.readUInt16LE(eocdOffset + 20)
  expect(eocdOffset + 22 + commentLength).toBe(bytes.length)
  expect(bytes.readUInt32LE(centralOffset)).toBe(0x02014b50)
  const entries: ParsedZipEntry[] = []
  let cursor = centralOffset
  for (let index = 0; index < totalEntries; index += 1) {
    expect(bytes.readUInt32LE(cursor)).toBe(0x02014b50)
    const flags = bytes.readUInt16LE(cursor + 8)
    const method = bytes.readUInt16LE(cursor + 10)
    const dosTime = bytes.readUInt16LE(cursor + 12)
    const dosDate = bytes.readUInt16LE(cursor + 14)
    const crc = bytes.readUInt32LE(cursor + 16)
    const compressedSize = bytes.readUInt32LE(cursor + 20)
    const uncompressedSize = bytes.readUInt32LE(cursor + 24)
    const nameLength = bytes.readUInt16LE(cursor + 28)
    const extraLength = bytes.readUInt16LE(cursor + 30)
    const commentSize = bytes.readUInt16LE(cursor + 32)
    const localOffset = bytes.readUInt32LE(cursor + 42)
    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLength)
    expect(bytes.readUInt32LE(localOffset)).toBe(0x04034b50)
    const localNameLength = bytes.readUInt16LE(localOffset + 26)
    const localExtraLength = bytes.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    const data = bytes.subarray(dataStart, dataStart + compressedSize)
    expect(bytes.readUInt16LE(localOffset + 6)).toBe(flags)
    expect(bytes.readUInt16LE(localOffset + 8)).toBe(method)
    expect(bytes.readUInt32LE(localOffset + 14)).toBe(crc)
    expect(localNameLength).toBe(nameLength)
    entries.push({
      name: nameBytes.toString('utf8'),
      flags,
      method,
      versionNeeded: bytes.readUInt16LE(cursor + 6),
      dosTime,
      dosDate,
      crc32: crc,
      compressedSize,
      uncompressedSize,
      localOffset,
      data
    })
    cursor += 46 + nameLength + extraLength + commentSize
  }
  expect(cursor).toBe(centralOffset + centralSize)
  return { entries, commentLength }
}

function psQuote(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

describe('内置 Skill 文档与确定性 ZIP', () => {
  it('文档内容与落盘 SKILL.md 逐字节一致，归档信息来自同一份内容', async () => {
    const original = await source()
    const view = buildSkillDocView(original.text)
    expect(view.name).toBe('flowtask')
    expect(view.description).toContain('FlowTask')
    expect(view.content.startsWith('---\nname: flowtask\n')).toBe(true)
    expect(view.content).toContain('<!-- managed-by: flowtask-skill -->')
    expect(Buffer.from(view.content, 'utf8').equals(original.bytes)).toBe(true)

    const zip = buildSkillZip(view.content)
    expect(view.archive).toEqual({
      fileName: SKILL_ZIP_FILENAME,
      entryName: SKILL_DOC_ENTRY,
      sizeBytes: zip.length,
      sha256: createHash('sha256').update(zip).digest('hex')
    })
    expect(view.archive.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(SKILL_ZIP_FILENAME).toBe('flowtask-skill.zip')
    expect(SKILL_DOC_ENTRY).toBe('flowtask/SKILL.md')
  })

  it('同一内容生成字节完全确定的 ZIP；只有单一条目、UTF-8 标记、固定时间、存储方式与标准 CRC32', async () => {
    const original = await source()
    const first = buildSkillZip(original.text)
    const second = buildSkillZip(original.text)
    expect(first.equals(second)).toBe(true)
    expect(createHash('sha256').update(first).digest('hex')).toBe(
      createHash('sha256').update(second).digest('hex')
    )
    expect(buildSkillZip(`${original.text}\n附加`).equals(first)).toBe(false)

    const parsed = parseZip(first)
    expect(parsed.commentLength).toBe(0)
    expect(parsed.entries).toHaveLength(1)
    const [entry] = parsed.entries
    expect(entry).toBeDefined()
    expect(entry!.name).toBe('flowtask/SKILL.md')
    expect(entry!.name.startsWith('/')).toBe(false)
    expect(entry!.name.includes('\\')).toBe(false)
    expect(entry!.name.split('/')).not.toContain('..')
    expect(entry!.name.toLowerCase().endsWith('.exe')).toBe(false)
    expect(entry!.versionNeeded).toBe(20)
    expect(entry!.flags & 0x0800).toBe(0x0800)
    expect(entry!.method).toBe(0)
    expect(entry!.dosTime).toBe(0)
    expect(entry!.dosDate).toBe(0x0021)
    expect(entry!.compressedSize).toBe(original.bytes.length)
    expect(entry!.uncompressedSize).toBe(original.bytes.length)
    expect(entry!.crc32).toBe(referenceCrc32(original.bytes))
    expect(entry!.localOffset).toBe(0)
    expect(entry!.data.equals(original.bytes)).toBe(true)
    const utf8Name = Buffer.from(entry!.name, 'utf8')
    expect(first.subarray(30, 30 + utf8Name.length).equals(utf8Name)).toBe(true)
  })

  it('无效 frontmatter 或缺少归属标记时拒绝读取并拒绝保存，不弹出保存对话框', async () => {
    expect(() => buildSkillDocView('没有 frontmatter')).toThrowError(FlowTaskError)
    expect(() => buildSkillDocView('---\nname: flowtask\n---\n\n没有归属标记')).toThrowError(
      FlowTaskError
    )
    const original = await source()
    const choosePath = vi.fn(async (_options: SkillZipDialogOptions) => ({
      canceled: false,
      filePath: path.join(os.tmpdir(), 'never-written.zip')
    }))
    await expect(
      saveSkillZipWithDialog('没有 frontmatter', {
        defaultPath: path.join(os.tmpdir(), SKILL_ZIP_FILENAME),
        choosePath
      })
    ).rejects.toMatchObject({ code: 'INTERNAL_ERROR' })
    expect(choosePath).not.toHaveBeenCalled()
    expect(buildSkillDocView(original.text).name).toBe('flowtask')
  })

  it.runIf(process.platform === 'win32')(
    'Windows 原生 Expand-Archive 可无警告解压并还原逐字节一致的 flowtask/SKILL.md',
    async () => {
      const original = await source()
      const root = await tempDirectory()
      const archivePath = path.join(root, SKILL_ZIP_FILENAME)
      const destination = path.join(root, 'expanded')
      await fs.writeFile(archivePath, buildSkillZip(original.text))
      const archiveModule = path.join(
        process.env.SystemRoot ?? 'C:\\Windows',
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'Modules',
        'Microsoft.PowerShell.Archive',
        'Microsoft.PowerShell.Archive.psd1'
      )
      // 固定使用 Windows PowerShell 自带模块，避免 CI 的 PSModulePath 误加载
      // PowerShell 7 模块后 Expand-Archive 以 0 退出却什么都不解压。
      const script = [
        "$ErrorActionPreference = 'Stop'",
        `Import-Module ${psQuote(archiveModule)} -Force`,
        `Expand-Archive -LiteralPath ${psQuote(archivePath)} -DestinationPath ${psQuote(destination)} -Force -ErrorAction Stop`
      ].join('; ')
      execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', script],
        { windowsHide: true, stdio: 'pipe', timeout: 30_000 }
      )
      expect(await fs.readdir(destination)).toEqual(['flowtask'])
      expect(await fs.readdir(path.join(destination, 'flowtask'))).toEqual(['SKILL.md'])
      const expanded = await fs.readFile(path.join(destination, 'flowtask', 'SKILL.md'))
      expect(expanded.equals(original.bytes)).toBe(true)
    }
  )
})

describe('主进程 Skill ZIP 保存', () => {
  it('使用系统保存对话框默认文件名，写入用户选择的路径，可覆盖已有文件并清理临时文件', async () => {
    const original = await source()
    const view = buildSkillDocView(original.text)
    const root = await tempDirectory()
    const target = path.join(root, '用户选择的 skill.zip')
    await fs.writeFile(target, '旧内容', 'utf8')
    const downloads = path.join(root, 'Downloads')
    const choosePath = vi.fn(async (options: SkillZipDialogOptions) => {
      expect(options.title).toContain('FlowTask Skill')
      expect(options.defaultPath).toBe(path.join(downloads, SKILL_ZIP_FILENAME))
      expect(options.filters).toEqual([{ name: 'ZIP 归档', extensions: ['zip'] }])
      return { canceled: false, filePath: target }
    })
    const result = await saveSkillZipWithDialog(original.text, {
      defaultPath: path.join(downloads, SKILL_ZIP_FILENAME),
      choosePath
    })
    expect(choosePath).toHaveBeenCalledTimes(1)
    expect(result).toEqual({ cancelled: false, archive: view.archive })
    const written = await fs.readFile(target)
    expect(written.equals(buildSkillZip(original.text))).toBe(true)
    expect(createHash('sha256').update(written).digest('hex')).toBe(view.archive.sha256)
    expect((await fs.readdir(root)).filter((name) => name.includes('.flowtask-'))).toEqual([])
  })

  it('取消保存不写文件，结果明确为 cancelled，不伪造归档信息', async () => {
    const original = await source()
    const root = await tempDirectory()
    const target = path.join(root, 'should-not-exist.zip')
    const choosePath = vi.fn(async () => ({ canceled: true, filePath: target }))
    const result = await saveSkillZipWithDialog(original.text, {
      defaultPath: path.join(root, SKILL_ZIP_FILENAME),
      choosePath
    })
    expect(result).toEqual({ cancelled: true, archive: null })
    await expect(fs.stat(target)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await fs.readdir(root)).toEqual([])
  })

  it('写入失败返回明确错误并清理临时文件，目标目录保持原样', async () => {
    const original = await source()
    const root = await tempDirectory()
    const occupiedTarget = path.join(root, 'occupied')
    await fs.mkdir(occupiedTarget)
    const result = saveSkillZipWithDialog(original.text, {
      defaultPath: path.join(root, SKILL_ZIP_FILENAME),
      choosePath: async () => ({ canceled: false, filePath: occupiedTarget })
    })
    await expect(result).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      message: '无法写入 ZIP 归档，请检查保存位置与文件权限'
    })
    expect(await fs.readdir(root)).toEqual(['occupied'])
    expect((await fs.stat(occupiedTarget)).isDirectory()).toBe(true)
  })
})
