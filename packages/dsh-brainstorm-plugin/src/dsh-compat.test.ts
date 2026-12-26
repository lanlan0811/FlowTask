import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const pluginDir = path.resolve(import.meta.dirname, '..')
const rootDir = path.resolve(pluginDir, '..', '..')
const pluginPackage = JSON.parse(fs.readFileSync(path.join(pluginDir, 'package.json'), 'utf8')) as {
  version: string
  engines?: Record<string, string>
  peerDependencies?: Record<string, string>
  dsh?: { client?: { platform?: string; immediately?: boolean; inject?: string[] } }
}

function read(file: string): string {
  return fs.readFileSync(file, 'utf8')
}

describe('DSH 不设版本门槛', () => {
  it('不声明 engines，也没有任何 DSH peer 版本范围', () => {
    expect(pluginPackage.engines).toBeUndefined()
    const dshPeers = Object.keys(pluginPackage.peerDependencies ?? {}).filter(
      (name) => name === '@deepseek-ai/dsh' || name.startsWith('@deepseek-ai/dsh-')
    )
    expect(dshPeers).toEqual([])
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
