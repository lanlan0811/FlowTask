import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const pluginDir = path.resolve(import.meta.dirname, '..')
const rootDir = path.resolve(pluginDir, '..', '..')
const pluginPackage = JSON.parse(
  fs.readFileSync(path.join(pluginDir, 'package.json'), 'utf8')
) as {
  version: string
  engines?: Record<string, string>
  peerDependencies?: Record<string, string>
  dsh?: { client?: { platform?: string; immediately?: boolean; inject?: string[] } }
}

function read(file: string): string {
  return fs.readFileSync(file, 'utf8')
}

describe('DSH Visualizer 兼容契约', () => {
  it('不声明 engines.dsh 或任何 DSH peer 版本范围', () => {
    expect(pluginPackage.engines).toBeUndefined()
    const peers = Object.keys(pluginPackage.peerDependencies ?? {}).filter(
      (name) => name === '@deepseek-ai/dsh' || name.startsWith('@deepseek-ai/dsh-')
    )
    expect(peers).toEqual([])
  })

  it('只声明 Web 动态客户端并使用空的外部 UI 包注入列表', () => {
    expect(pluginPackage.dsh?.client).toMatchObject({
      platform: 'web',
      immediately: true,
      inject: []
    })
  })

  it('Host 只读路由要求认证，Client 只使用宿主 slots 与 React', () => {
    const host = read(path.join(pluginDir, 'src', 'host.ts'))
    expect(host).toContain("export const ROUTE_AUTH = 'required' as const")
    expect(host).toContain('auth: ROUTE_AUTH')
    expect(host).toContain("export const inject = ['webServer', 'sessionQuery']")
    const client = read(path.join(pluginDir, 'src', 'client.tsx'))
    expect(client).toContain("export const inject = ['slots']")
    expect(client).not.toMatch(/from ['"]react-dom|require\(['"]react-dom/)
    expect(client).not.toMatch(/findDOMNode|unmountComponentAtNode|ReactDOM\.render/)
  })

  it('版本与 FlowTask 发布版本一致', () => {
    const root = JSON.parse(read(path.join(rootDir, 'package.json'))) as { version: string }
    expect(pluginPackage.version).toBe(root.version)
    expect(read(path.join(pluginDir, 'src', 'host.ts'))).toContain(
      `const PLUGIN_VERSION = '${root.version}'`
    )
  })
})
