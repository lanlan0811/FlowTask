/**
 * v2.5.6 T01 可重复夹具：大任务树 + 10,000 条审计日志 + GIF 字节矩阵。
 *
 * 运行：node scripts/acceptance-v256/seed-fixtures.mjs [dataDir]
 * 默认写到 .dsh/evidence/v256-fixtures/（.dsh 被 git 忽略，不进入产品）。
 * 用 FlowTaskCore 正式服务建任务，再向 SQLite 直插 10,000 条审计行（带外键合法实体）。
 * 不改产品行为，可反复重建。
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'

const root = process.cwd()
const require = createRequire(import.meta.url)
const Database = require('better-sqlite3')
const { createCore } = require(path.join(root, 'packages', 'core', 'dist', 'index.cjs'))

const outDir = path.resolve(
  process.argv[2] || path.join(root, '.dsh', 'evidence', 'v256-fixtures')
)
fs.mkdirSync(outDir, { recursive: true })
const dataDir = path.join(outDir, 'data')
fs.rmSync(dataDir, { recursive: true, force: true })
fs.mkdirSync(dataDir, { recursive: true })

const started = Date.now()
const core = createCore({ dataDir, appVersion: '2.5.6-fixture' })
const ui = { source: 'ui', actor: 'fixture' }
const roots = []
const children = []
const grandchildren = []
for (let r = 0; r < 30; r += 1) {
  const rootTask = core.tasks.create(
    { title: `基线大任务树/${r + 1}`, description: 'v2.5.6 夹具（非验收数据）', priority: 'medium' },
    ui
  )
  roots.push(rootTask.id)
  for (let c = 0; c < 10; c += 1) {
    const child = core.tasks.create(
      {
        title: `子任务 ${r + 1}-${c + 1}`,
        parentId: rootTask.id,
        description: '层级 2 夹具',
        acceptanceCriteria: [{ content: '夹具标准 A' }, { content: '夹具标准 B' }]
      },
      ui
    )
    children.push(child.id)
    for (let g = 0; g < 3; g += 1) {
      const grand = core.tasks.create(
        { title: `孙任务 ${r + 1}-${c + 1}-${g + 1}`, parentId: child.id, description: '层级 3 夹具' },
        ui
      )
      grandchildren.push(grand.id)
    }
  }
}
const tasksCreated = roots.length + children.length + grandchildren.length

// 直插 10,000 条审计日志，避免用 10k 次业务写入拖慢夹具构造；时间倒序覆盖 10 天。
const dbPath = core.dbPath
core.close?.()
const db = new Database(dbPath)
const insert = db.prepare(
  'INSERT INTO audit_logs (id, entity_type, entity_id, action, source, actor, before, after, summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
)
const tx = db.transaction(() => {
  const base = Date.parse('2026-12-01T00:00:00.000Z')
  for (let i = 0; i < 10000; i += 1) {
    const ts = new Date(base + i * 1000).toISOString()
    insert.run(
      `fixture-audit-${String(i).padStart(5, '0')}`,
      'fixture',
      `fixture-${i % 500}`,
      'fixture.log',
      'ui',
      'fixture-seed',
      null,
      null,
      `大日志夹具 #${i + 1}`,
      ts
    )
  }
})
tx()
const auditCount = db.prepare('SELECT COUNT(*) AS n FROM audit_logs').get().n
const taskCount = db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n
db.close()

// GIF 矩阵：正常动画 / 静态 / 损坏 / 超限尺寸。
const gifDir = path.join(outDir, 'gifs')
fs.mkdirSync(gifDir, { recursive: true })
const animated = fs.readFileSync(
  path.join(root, 'apps', 'desktop', 'src', 'main', '__tests__', 'fixtures', 'appearance', 'animated.gif')
)
fs.writeFileSync(path.join(gifDir, 'animated.gif'), animated)
const staticGif = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  'base64'
)
fs.writeFileSync(path.join(gifDir, 'static.gif'), staticGif)
fs.writeFileSync(path.join(gifDir, 'corrupt.gif'), animated.subarray(0, Math.max(24, Math.floor(animated.length / 2))))
const oversized = Buffer.from(animated)
oversized.writeUInt16LE(6000, 6)
oversized.writeUInt16LE(6000, 8)
fs.writeFileSync(path.join(gifDir, 'oversized-dimensions.gif'), oversized)
const gifs = fs.readdirSync(gifDir).map((file) => {
  const b = fs.readFileSync(path.join(gifDir, file))
  return { file, bytes: b.length, sha256: crypto.createHash('sha256').update(b).digest('hex') }
})

const manifest = {
  createdAt: new Date().toISOString(),
  purpose: 'v2.5.6 T01 可重复夹具（大任务树 / 万级日志 / GIF 字节矩阵）',
  seedCommand: 'node scripts/acceptance-v256/seed-fixtures.mjs',
  dataDir,
  buildMs: Date.now() - started,
  counts: { tasks: taskCount, tasksCreated, roots: roots.length, children: children.length, grandchildren: grandchildren.length, auditLogs: auditCount },
  gifs,
  taskIdSamples: { root: roots[0], child: children[0], grandchild: grandchildren[0] }
}
fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2))
console.log(JSON.stringify(manifest, null, 2))
