import fs from 'node:fs'
import path from 'node:path'
import semver from 'semver'
import { describe, expect, it } from 'vitest'

const pluginDir = path.resolve(import.meta.dirname, '..')
const rootDir = path.resolve(pluginDir, '..', '..')
const pluginPackage = JSON.parse(fs.readFileSync(path.join(pluginDir, 'package.json'), 'utf8')) as {
  version: string
  engines?: { dsh?: string }
  dsh?: { client?: { platform?: string; immediately?: boolean; inject?: string[] } }
}
const dshRange = pluginPackage.engines?.dsh ?? ''

function read(file: string): string {
  return fs.readFileSync(file, 'utf8')
}

describe('DSH 三版本线兼容门禁', () => {
  it('engines.dsh 在 DSH 含预发布判定与普通 semver 下都接受三条目标版本线', () => {
    expect(typeof dshRange).toBe('string')
    for (const version of [
      '0.2.2-rc.5',
      '0.2.9',
      '0.3.0-rc.1',
      '0.3.0',
      '0.3.9',
      '0.4.0-alpha.2',
      '0.4.0-alpha.3',
      '0.4.0-rc.1',
      '0.4.0',
      '0.4.9'
    ]) {
      expect(semver.satisfies(version, dshRange, { includePrerelease: true }), `DSH matcher 应接受 ${version}`).toBe(true)
      expect(semver.satisfies(version, dshRange), `普通 semver 应接受 ${version}`).toBe(true)
    }
  })

  it('engines.dsh 拒绝过旧版本、0.4.0-alpha.1 与 0.5.0 起的未验证版本', () => {
    for (const version of ['0.2.1-rc.5', '0.2.2-rc.4', '0.4.0-alpha.1', '0.5.0-alpha.1', '0.5.0']) {
      expect(semver.satisfies(version, dshRange, { includePrerelease: true }), `DSH matcher 应拒绝 ${version}`).toBe(false)
      expect(semver.satisfies(version, dshRange), `普通 semver 应拒绝 ${version}`).toBe(false)
    }
  })

  it('只声明 Web 动态客户端并使用空的外部 UI 包注入列表', () => {
    expect(pluginPackage.dsh?.client).toMatchObject({
      platform: 'web',
      immediately: true,
      inject: []
    })
  })

  it('Host 路由显式要求 DSH 所有者认证，配对凭据仍由桥独立校验', () => {
    const host = read(path.join(pluginDir, 'src', 'host.ts'))
    expect(host).toContain("export const ROUTE_AUTH = 'required' as const")
    expect(host).toContain('auth: ROUTE_AUTH')
    expect(host).toContain("export const inject = ['webServer', 'credentials']")
    expect(host).not.toContain('requestRejection')
  })

  it('Client 只依赖宿主提供的 React/slots，不直接引入第二份 react-dom', () => {
    const client = read(path.join(pluginDir, 'src', 'client.tsx'))
    expect(client).toContain("export const inject = ['slots']")
    expect(client).not.toMatch(/from ['"]react-dom|require\(['"]react-dom/)
    expect(client).not.toMatch(/findDOMNode|unmountComponentAtNode|ReactDOM\.render/)
  })

  it('根、桌面端、全部共享包和插件的版本与 Host 声明一致', () => {
    const root = JSON.parse(read(path.join(rootDir, 'package.json'))) as { version: string }
    const workspaceFiles = [
      'apps/desktop/package.json',
      'packages/api/package.json',
      'packages/brainstorm-workbench/package.json',
      'packages/contracts/package.json',
      'packages/core/package.json',
      'packages/dsh-brainstorm-plugin/package.json',
      'packages/mcp-stdio/package.json'
    ]
    for (const file of workspaceFiles) {
      const workspace = JSON.parse(read(path.join(rootDir, file))) as { version: string }
      expect(workspace.version, file).toBe(root.version)
    }
    expect(pluginPackage.version).toBe(root.version)
    expect(read(path.join(pluginDir, 'src', 'host.ts'))).toContain(`const PLUGIN_VERSION = '${root.version}'`)
  })
})
