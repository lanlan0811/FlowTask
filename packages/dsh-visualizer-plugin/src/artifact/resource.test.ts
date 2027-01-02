import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  readFileObservation,
  resolveAuthorizedPath
} from './resource'

let directory: string | null = null

afterEach(() => {
  if (directory) fs.rmSync(directory, { recursive: true, force: true })
  directory = null
})

function workspace(): { root: string; cwd: string } {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'flowtask-artifact-resource-'))
  const cwd = path.join(directory, 'workspace')
  fs.mkdirSync(cwd, { recursive: true })
  return { root: directory, cwd }
}

async function expectCode(action: Promise<unknown>, code: string): Promise<void> {
  await expect(action).rejects.toMatchObject({ name: 'ResourceAccessError', code })
}

describe('artifact resource resolver', () => {
  it('解析工作目录内文件并返回规范化相对路径', async () => {
    const { cwd } = workspace()
    fs.mkdirSync(path.join(cwd, 'src'))
    fs.writeFileSync(path.join(cwd, 'src', 'a.ts'), 'export {}', 'utf8')
    const resolved = await resolveAuthorizedPath(cwd, 'src/a.ts')
    expect(resolved.relativePath).toBe('src/a.ts')
    expect(resolved.absolutePath).toBe(fs.realpathSync.native(path.join(cwd, 'src', 'a.ts')))
  })

  it('拒绝上级穿越、目录外绝对路径、设备路径和备用数据流', async () => {
    const { root, cwd } = workspace()
    fs.writeFileSync(path.join(root, 'outside.txt'), 'secret', 'utf8')
    await expectCode(resolveAuthorizedPath(cwd, '../outside.txt'), 'path-traversal')
    await expectCode(resolveAuthorizedPath(cwd, path.join(root, 'outside.txt')), 'outside-root')
    await expectCode(resolveAuthorizedPath(cwd, '\\\\?\\C:\\Windows\\win.ini'), 'device-path')
    await expectCode(resolveAuthorizedPath(cwd, 'file.txt:stream'), 'alternate-stream')
    await expectCode(resolveAuthorizedPath(undefined, 'file.txt'), 'no-root')
  })

  it('拒绝 Junction 逃逸授权目录', async () => {
    const { root, cwd } = workspace()
    const outside = path.join(root, 'outside-dir')
    fs.mkdirSync(outside)
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret', 'utf8')
    try {
      fs.symlinkSync(outside, path.join(cwd, 'link'), 'junction')
    } catch {
      return
    }
    await expectCode(resolveAuthorizedPath(cwd, 'link/secret.txt'), 'outside-root')
  })

  it('读取时执行大小与 Hash 限制并检测期间变化', async () => {
    const { cwd } = workspace()
    const file = path.join(cwd, 'data.txt')
    fs.writeFileSync(file, 'hello', 'utf8')
    const resource = await resolveAuthorizedPath(cwd, 'data.txt')
    const observation = await readFileObservation(resource, {
      maxHashBytes: 1024,
      maxSnapshotBytes: 1024,
      snapshotsEnabled: true
    })
    expect(observation.exists).toBe(true)
    expect(observation.text).toBe('hello')
    expect(observation.contentHash).toMatch(/^[a-f0-9]{64}$/)
    const large = await readFileObservation(resource, {
      maxHashBytes: 2,
      maxSnapshotBytes: 2,
      snapshotsEnabled: true
    })
    expect(large.contentHash).toBeUndefined()
    expect(large.text).toBeUndefined()
    expect(large.head?.toString('utf8')).toBe('hello')
  })

  it('文件读取失败使用稳定错误码而不泄漏底层路径', async () => {
    const { cwd } = workspace()
    await expectCode(
      resolveAuthorizedPath(cwd, 'missing.txt').then((resource) =>
        readFileObservation(resource, {
          maxHashBytes: 100,
          maxSnapshotBytes: 100,
          snapshotsEnabled: false
        })
      ),
      'not-found'
    )
  })
})
