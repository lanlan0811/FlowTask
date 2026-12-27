import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import path from 'node:path'
import {
  SKILL_DOC_ENTRY,
  SKILL_DOC_NAME,
  SKILL_ZIP_FILENAME,
  type SkillArchiveInfo,
  type SkillDocView,
  type SkillZipDownloadResult
} from '@flowtask/contracts'
import { FlowTaskError } from '@flowtask/core'
import { validateSkillTemplate } from './agent-skills'

const ZIP_LOCAL_FILE_HEADER = 0x04034b50
const ZIP_CENTRAL_DIRECTORY_HEADER = 0x02014b50
const ZIP_END_OF_CENTRAL_DIRECTORY = 0x06054b50
const ZIP_VERSION = 20
const ZIP_MADE_BY_DOS = 20
const ZIP_FLAG_UTF8 = 0x0800
const ZIP_METHOD_STORED = 0
/** 1980-01-01 00:00:00，DOS 时间格式；固定值保证同一份 Skill 的归档字节完全确定。 */
const ZIP_DOS_TIME = 0
const ZIP_DOS_DATE = 0x0021
const ZIP_MAX_FIELD = 0xffffffff

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) !== 0 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
    table[index] = value >>> 0
  }
  return table
})()

export interface SkillZipDialogOptions {
  title: string
  defaultPath: string
  filters: Array<{ name: string; extensions: string[] }>
}

export type SkillZipPathChooser = (
  options: SkillZipDialogOptions
) => Promise<{ canceled: boolean; filePath?: string }>

export interface SaveSkillZipOptions {
  defaultPath: string
  choosePath: SkillZipPathChooser
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc = (crc >>> 8) ^ CRC32_TABLE[(crc ^ byte) & 0xff]!
  }
  return (crc ^ 0xffffffff) >>> 0
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/**
 * 生成只含 flowtask/SKILL.md 的标准 ZIP（stored / UTF-8 / 固定 DOS 时间）。
 * 不引入压缩依赖，也不允许调用方指定条目路径，避免归档内出现任意文件或路径穿越。
 */
export function buildSkillZip(content: string): Buffer {
  const data = Buffer.from(content, 'utf8')
  const name = Buffer.from(SKILL_DOC_ENTRY, 'utf8')
  if (data.length > ZIP_MAX_FIELD - 256 || name.length > 0xffff) {
    throw new FlowTaskError('INTERNAL_ERROR', 'Skill 文档过大，无法生成 ZIP 归档')
  }
  const checksum = crc32(data)
  const localHeader = Buffer.alloc(30)
  localHeader.writeUInt32LE(ZIP_LOCAL_FILE_HEADER, 0)
  localHeader.writeUInt16LE(ZIP_VERSION, 4)
  localHeader.writeUInt16LE(ZIP_FLAG_UTF8, 6)
  localHeader.writeUInt16LE(ZIP_METHOD_STORED, 8)
  localHeader.writeUInt16LE(ZIP_DOS_TIME, 10)
  localHeader.writeUInt16LE(ZIP_DOS_DATE, 12)
  localHeader.writeUInt32LE(checksum, 14)
  localHeader.writeUInt32LE(data.length, 18)
  localHeader.writeUInt32LE(data.length, 22)
  localHeader.writeUInt16LE(name.length, 26)
  localHeader.writeUInt16LE(0, 28)

  const centralDirectory = Buffer.alloc(46)
  centralDirectory.writeUInt32LE(ZIP_CENTRAL_DIRECTORY_HEADER, 0)
  centralDirectory.writeUInt16LE(ZIP_MADE_BY_DOS, 4)
  centralDirectory.writeUInt16LE(ZIP_VERSION, 6)
  centralDirectory.writeUInt16LE(ZIP_FLAG_UTF8, 8)
  centralDirectory.writeUInt16LE(ZIP_METHOD_STORED, 10)
  centralDirectory.writeUInt16LE(ZIP_DOS_TIME, 12)
  centralDirectory.writeUInt16LE(ZIP_DOS_DATE, 14)
  centralDirectory.writeUInt32LE(checksum, 16)
  centralDirectory.writeUInt32LE(data.length, 20)
  centralDirectory.writeUInt32LE(data.length, 24)
  centralDirectory.writeUInt16LE(name.length, 28)
  centralDirectory.writeUInt16LE(0, 30)
  centralDirectory.writeUInt16LE(0, 32)
  centralDirectory.writeUInt16LE(0, 34)
  centralDirectory.writeUInt16LE(0, 36)
  centralDirectory.writeUInt32LE(0, 38)
  centralDirectory.writeUInt32LE(0, 42)

  const centralOffset = localHeader.length + name.length + data.length
  const centralSize = centralDirectory.length + name.length
  const end = Buffer.alloc(22)
  end.writeUInt32LE(ZIP_END_OF_CENTRAL_DIRECTORY, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(1, 8)
  end.writeUInt16LE(1, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(centralOffset, 16)
  end.writeUInt16LE(0, 20)

  return Buffer.concat([localHeader, name, data, centralDirectory, name, end])
}

function createSkillArchive(content: string): { bytes: Buffer; archive: SkillArchiveInfo } {
  const bytes = buildSkillZip(content)
  return {
    bytes,
    archive: {
      fileName: SKILL_ZIP_FILENAME,
      entryName: SKILL_DOC_ENTRY,
      sizeBytes: bytes.length,
      sha256: sha256Hex(bytes)
    }
  }
}

export function buildSkillDocView(content: string): SkillDocView {
  const metadata = validateSkillTemplate(content)
  const { archive } = createSkillArchive(content)
  return {
    name: SKILL_DOC_NAME,
    description: metadata.description,
    content,
    archive
  }
}

async function writeZipAtomically(targetPath: string, bytes: Buffer): Promise<void> {
  if (!path.isAbsolute(targetPath) || !path.basename(targetPath)) {
    throw new FlowTaskError('VALIDATION_FAILED', 'ZIP 归档保存位置无效')
  }
  const directory = path.dirname(targetPath)
  const tempPath = path.join(
    directory,
    `.${path.basename(targetPath)}.flowtask-${process.pid}-${randomBytes(6).toString('hex')}.tmp`
  )
  let handle: FileHandle | null = null
  try {
    handle = await fs.open(tempPath, 'wx', 0o600)
    await handle.writeFile(bytes)
    await handle.sync()
    await handle.close()
    handle = null
    await fs.rename(tempPath, targetPath)
  } catch {
    if (handle) await handle.close().catch(() => undefined)
    await fs.unlink(tempPath).catch(() => undefined)
    throw new FlowTaskError('INTERNAL_ERROR', '无法写入 ZIP 归档，请检查保存位置与文件权限')
  }
}

/**
 * 主进程负责弹系统保存对话框；渲染层只能请求“保存内置 Skill 的 ZIP”，不能指定路径或内容。
 */
export async function saveSkillZipWithDialog(
  content: string,
  options: SaveSkillZipOptions
): Promise<SkillZipDownloadResult> {
  validateSkillTemplate(content)
  const { bytes, archive } = createSkillArchive(content)
  const choice = await options.choosePath({
    title: '保存 FlowTask Skill 归档',
    defaultPath: options.defaultPath,
    filters: [{ name: 'ZIP 归档', extensions: ['zip'] }]
  })
  if (choice.canceled || !choice.filePath) {
    return { cancelled: true, archive: null }
  }
  await writeZipAtomically(choice.filePath, bytes)
  return { cancelled: false, archive }
}
