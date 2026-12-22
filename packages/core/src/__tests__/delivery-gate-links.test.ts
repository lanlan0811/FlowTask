import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterEach, expect, it } from 'vitest'
import { createTestCore } from './helpers'
import { createReadyRoot, makeTempDir, saveBasePolicy } from './delivery-gate-helpers'
import { captureDeliverySnapshot, snapshotHashOf } from '../services/delivery-gate/snapshot'

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

function directoryLink(target: string, link: string) {
  fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir')
}

function fixture(git = false) {
  const test = createTestCore()
  const ws = makeTempDir('flowtask-links-', { 'data/item.txt': 'v1' })
  cleanups.push(ws.cleanup, test.cleanup)
  const root = fs.realpathSync.native(ws.path)
  const file = (name: string) => path.join(root, name)
  if (git) {
    execFileSync('git', ['init', '-q'], { cwd: root })
    fs.writeFileSync(file('.gitignore'), '/data/\n')
  }
  const { core } = test
  const { rootId } = createReadyRoot(core)
  const policy = saveBasePolicy(core, rootId, root)
  const snapshot = (exclude: string[] = [], include: string[] = []) =>
    captureDeliverySnapshot(core.context, rootId, {
      ...policy, snapshotExcludePaths: exclude, snapshotIncludePaths: include
    })
  return { core, rootId, root, file, snapshot }
}

it('Git 忽略的目录经目录链接/Junction 纳入，目标内容变化使哈希变化', () => {
  const { file, snapshot } = fixture(true)
  directoryLink(file('data'), file('alias'))
  const before = snapshot()
  expect(before.workspaceAvailable).toBe(true)
  fs.writeFileSync(file('data/item.txt'), 'v2')
  const after = snapshot()
  expect(after.workspaceAvailable).toBe(true)
  expect(snapshotHashOf(after)).not.toBe(snapshotHashOf(before))
})

it('工作区外 Junction 阻断快照，不返回外部目标路径', () => {
  const { file, snapshot } = fixture()
  const outside = makeTempDir('flowtask-links-outside-')
  cleanups.push(outside.cleanup)
  directoryLink(outside.path, file('alias'))
  const failed = snapshot()
  expect(failed.workspaceAvailable).toBe(false)
  expect(failed.workspaceError).toContain('alias')
  expect(failed.workspaceError).not.toContain(path.basename(outside.path))
  expect(snapshot(['alias']).workspaceAvailable).toBe(true)
})

it('已纳入的文件符号链接绑定 Git 忽略文件的内容', ({ skip }) => {
  const { file, snapshot } = fixture(true)
  try {
    fs.symlinkSync(file('data/item.txt'), file('alias.txt'), 'file')
  } catch (error) {
    if (process.platform === 'win32' && (error as NodeJS.ErrnoException).code === 'EPERM') {
      console.warn('Windows 缺少文件符号链接权限，需在具备权限的环境补验')
      skip('Windows 缺少文件符号链接权限')
    }
    throw error
  }
  const first = snapshot()
  expect(first.workspaceAvailable).toBe(true)
  fs.writeFileSync(file('data/item.txt'), 'v2')
  expect(snapshotHashOf(snapshot())).not.toBe(snapshotHashOf(first))
  fs.unlinkSync(file('data/item.txt'))
  expect(snapshot().workspaceAvailable).toBe(false)
})

it('链接目标被显式排除、断链和循环链接都会阻断快照', () => {
  const { file, snapshot } = fixture()
  fs.mkdirSync(file('target'), { recursive: true })
  fs.writeFileSync(file('target/item.txt'), 'v1')
  directoryLink(file('target'), file('alias'))
  expect(snapshot(['target']).workspaceAvailable).toBe(false)

  fs.rmSync(file('target'), { recursive: true, force: true })
  expect(snapshot().workspaceAvailable).toBe(false)

  fs.mkdirSync(file('cycle'), { recursive: true })
  directoryLink(file('cycle'), file('cycle/self'))
  directoryLink(file('cycle'), file('alias-cycle'))
  expect(snapshot().workspaceAvailable).toBe(false)
})

it('多级链接内容变化会改变快照，重复目标在同一采集中可复用', () => {
  const { file, snapshot } = fixture()
  fs.symlinkSync('data/item.txt', file('first.txt'), 'file')
  fs.symlinkSync('first.txt', file('second.txt'), 'file')
  const before = snapshot()
  fs.writeFileSync(file('data/item.txt'), 'v2')
  const after = snapshot()
  expect(snapshotHashOf(after)).not.toBe(snapshotHashOf(before))
})

it('嵌套目录中的相对链接按链接所在目录解析', () => {
  const { file, snapshot } = fixture()
  fs.mkdirSync(file('links/nested'), { recursive: true })
  fs.symlinkSync('../../data/item.txt', file('links/nested/item.txt'), 'file')
  const before = snapshot()
  fs.writeFileSync(file('data/item.txt'), 'v2')
  expect(snapshotHashOf(snapshot())).not.toBe(snapshotHashOf(before))
})
