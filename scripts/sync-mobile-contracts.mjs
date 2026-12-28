import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = path.join(root, 'packages', 'mobile-contracts', 'src', 'index.ts')
const mirrorDir = path.join(root, 'apps', 'mobile', 'contracts')
const mirror = path.join(mirrorDir, 'mobile-contracts.ts')

const canonical = fs.readFileSync(source, 'utf8').replace(/\r\n/g, '\n')
if (canonical.includes('\r')) {
  throw new Error('契约源文件包含孤立 CR，请先统一为 LF')
}
fs.mkdirSync(mirrorDir, { recursive: true })
fs.writeFileSync(mirror, canonical, 'utf8')
console.log(
  `已同步 @flowtask/mobile-contracts → apps/mobile/contracts/mobile-contracts.ts（${canonical.length} 字符）`
)
