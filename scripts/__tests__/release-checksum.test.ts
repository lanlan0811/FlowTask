import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import {
  computeFileSha256,
  formatChecksumLine,
  writeChecksumFile
} from '../release-checksum.mjs'

const tempDirs: string[] = []

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 }).catch(() => undefined)
  }
})

describe('release-checksum 脚本', () => {
  it('生成与安装包同名的 .sha256 文件，内容为 hash + 双空格 + 文件名', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flowtask-checksum-'))
    tempDirs.push(dir)
    const fileName = 'FlowTask-1.2.3-x64.exe'
    const exePath = path.join(dir, fileName)
    const bytes = Buffer.from('synthetic-installer-binary-'.repeat(128))
    await fs.writeFile(exePath, bytes)
    const expectedHash = createHash('sha256').update(bytes).digest('hex')

    expect(await computeFileSha256(exePath)).toBe(expectedHash)
    const result = await writeChecksumFile(exePath)
    expect(result.hash).toBe(expectedHash)
    expect(result.checksumPath).toBe(`${exePath}.sha256`)
    expect(await fs.readFile(result.checksumPath, 'utf8')).toBe(
      formatChecksumLine(expectedHash, fileName)
    )
    expect(formatChecksumLine(expectedHash, fileName)).toBe(`${expectedHash}  ${fileName}\n`)
  })

  it('安装包不存在时失败', async () => {
    const missing = path.join(os.tmpdir(), `flowtask-missing-${Date.now()}.exe`)
    await expect(writeChecksumFile(missing)).rejects.toThrow()
  })
})
