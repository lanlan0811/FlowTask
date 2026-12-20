#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export function formatChecksumLine(hash, fileName) {
  return `${hash}  ${fileName}\n`
}

export async function computeFileSha256(filePath) {
  const hash = createHash('sha256')
  await new Promise((resolve, reject) => {
    const stream = createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', resolve)
  })
  return hash.digest('hex')
}

export async function writeChecksumFile(executablePath) {
  const resolved = path.resolve(executablePath)
  const fileName = path.basename(resolved)
  const hash = await computeFileSha256(resolved)
  const checksumPath = `${resolved}.sha256`
  const content = formatChecksumLine(hash, fileName)
  await writeFile(checksumPath, content, 'utf8')
  const written = await readFile(checksumPath, 'utf8')
  if (written !== content) {
    throw new Error('校验文件写入后复核失败')
  }
  return { checksumPath, hash, fileName }
}

async function main() {
  const [target] = process.argv.slice(2)
  if (!target) {
    console.error('用法：node scripts/release-checksum.mjs <安装包路径>')
    process.exit(1)
  }
  const result = await writeChecksumFile(target)
  console.log(`已生成 ${result.checksumPath}`)
  console.log(`SHA-256 ${result.hash}`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`生成 SHA-256 校验文件失败：${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
