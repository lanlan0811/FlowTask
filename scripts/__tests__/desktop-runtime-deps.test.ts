import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import semver from 'semver'
import { afterEach, describe, expect, it } from 'vitest'
import { auditDesktopRuntimeDependencies } from '../check-desktop-runtime-deps.mjs'

const tempDirs: string[] = []

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 }).catch(() => undefined)
  }
})

async function writePackage(
  root: string,
  name: string,
  manifest: Record<string, unknown>
): Promise<void> {
  const dir = path.join(root, 'node_modules', ...name.split('/'))
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(
    path.join(dir, 'package.json'),
    `${JSON.stringify({ name, version: '1.0.0', ...manifest }, null, 2)}\n`,
    'utf8'
  )
}

async function createFixture(
  dependencies: Record<string, string>,
  packages: Array<{ name: string; manifest: Record<string, unknown> }>
): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flowtask-runtime-deps-'))
  tempDirs.push(dir)
  await fs.writeFile(
    path.join(dir, 'package.json'),
    `${JSON.stringify({ name: 'fixture-desktop', version: '1.0.0', dependencies }, null, 2)}\n`,
    'utf8'
  )
  for (const pkg of packages) {
    await writePackage(dir, pkg.name, pkg.manifest)
  }
  return dir
}

describe('桌面端生产依赖闭包检查', () => {
  it('捕获已安装但未声明为生产依赖的必需 peer', async () => {
    const dir = await createFixture(
      { parent: '1.0.0' },
      [
        { name: 'parent', manifest: { peerDependencies: { shared: '^1.0.0' } } },
        { name: 'shared', manifest: {} }
      ]
    )

    const report = auditDesktopRuntimeDependencies(dir, { semver })

    expect(report.ok).toBe(false)
    expect(report.violations).toEqual([
      expect.stringContaining('shared@1.0.0 虽已安装，但不在 electron-builder 生产依赖收集闭包中')
    ])
  })

  it('显式声明必需 peer 后允许继续检查 peer 的 peer 依赖链', async () => {
    const dir = await createFixture(
      { parent: '1.0.0', shared: '1.0.0', leaf: '2.0.0' },
      [
        { name: 'parent', manifest: { peerDependencies: { shared: '^1.0.0' } } },
        {
          name: 'shared',
          manifest: { peerDependencies: { leaf: '^2.0.0' } }
        },
        { name: 'leaf', manifest: { version: '2.0.0' } }
      ]
    )

    const report = auditDesktopRuntimeDependencies(dir, { semver })

    expect(report).toEqual({ ok: true, packageCount: 3, checkedPeerCount: 2, violations: [] })
  })

  it('忽略明确标记为可选的 peer', async () => {
    const dir = await createFixture(
      { parent: '1.0.0' },
      [
        {
          name: 'parent',
          manifest: {
            peerDependencies: { 'optional-native': '^1.0.0' },
            peerDependenciesMeta: { 'optional-native': { optional: true } }
          }
        }
      ]
    )

    const report = auditDesktopRuntimeDependencies(dir, { semver })

    expect(report).toEqual({ ok: true, packageCount: 1, checkedPeerCount: 0, violations: [] })
  })

  it('必需 peer 缺失或版本不满足时给出明确错误', async () => {
    const dir = await createFixture(
      { parent: '1.0.0', shared: '1.0.0' },
      [
        { name: 'parent', manifest: { peerDependencies: { shared: '^2.0.0', missing: '^1.0.0' } } },
        { name: 'shared', manifest: {} }
      ]
    )

    const report = auditDesktopRuntimeDependencies(dir, { semver })

    expect(report.ok).toBe(false)
    expect(report.violations).toEqual(
      expect.arrayContaining([
        expect.stringContaining('parent@1.0.0 的必需 peer 需要 shared@^2.0.0，实际解析到 1.0.0'),
        expect.stringContaining('parent@1.0.0 的必需 peer missing@^1.0.0 未安装')
      ])
    )
  })

  it('当前仓库桌面端生产依赖闭包完整', () => {
    const report = auditDesktopRuntimeDependencies(undefined, { semver })

    expect(report.violations).toEqual([])
    expect(report.ok).toBe(true)
  })
})
