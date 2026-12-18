import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { parse as parseJsonc, type ParseError } from 'jsonc-parser'
import { parseDocument } from 'yaml'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ConfigureMcpAgentInputSchema,
  McpAgentsInputSchema
} from '@flowtask/contracts'
import type { McpTransport } from '@flowtask/contracts'
import { writeTextFileAtomic } from '../agent-files'
import { configureMcpAgent, listMcpAgents } from '../mcp-agents'
import type { McpConfigOptions } from '../mcp-config'

const YAML_JS_TAG = {
  tag: 'tag:yaml.org,2002:js',
  resolve: (value: string) => value
}

const temporaryRoots: string[] = []

afterEach(async () => {
  for (const root of temporaryRoots.splice(0)) {
    await fs.rm(root, { recursive: true, force: true })
  }
})

interface Fixture {
  root: string
  appData: string
  home: string
  traeDir: string
  traeFile: string
  dshDir: string
  dshFile: string
  env: NodeJS.ProcessEnv
  executablePath: string
  bridgePath: string
  dataDir: string
}

async function createFixture(): Promise<Fixture> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'flowtask-mcp-agents-'))
  temporaryRoots.push(root)
  const appData = path.join(root, 'AppData')
  const home = path.join(root, 'Home')
  const traeDir = path.join(appData, 'Trae CN', 'User')
  const dshDir = path.join(home, '.dsh', 'profiles', 'desktop')
  await fs.mkdir(traeDir, { recursive: true })
  await fs.mkdir(dshDir, { recursive: true })
  return {
    root,
    appData,
    home,
    traeDir,
    traeFile: path.join(traeDir, 'mcp.json'),
    dshDir,
    dshFile: path.join(dshDir, 'cordis.patch.yml'),
    env: { APPDATA: appData, USERPROFILE: home },
    executablePath: path.join(root, 'FlowTask.exe'),
    bridgePath: path.join(root, 'bridge.cjs'),
    dataDir: path.join(root, 'data')
  }
}

function options(
  fixture: Fixture,
  transport: McpTransport,
  overrides: Partial<McpConfigOptions> = {}
): McpConfigOptions {
  return {
    transport,
    token: 'test-token',
    port: 43123,
    dataDir: fixture.dataDir,
    bridgePath: fixture.bridgePath,
    executablePath: fixture.executablePath,
    ...overrides
  }
}

function parseJson(text: string): any {
  const errors: ParseError[] = []
  const value = parseJsonc(text, errors, { allowTrailingComma: true })
  expect(errors).toEqual([])
  return value
}

function parseYaml(text: string): any {
  const doc = parseDocument(text, { customTags: [YAML_JS_TAG] })
  expect(doc.errors).toEqual([])
  return doc.toJS()
}

function collectedObjects(value: unknown, predicate: (record: Record<string, unknown>) => boolean): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = []
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item)
      return
    }
    if (typeof node !== 'object' || node === null) return
    const record = node as Record<string, unknown>
    if (predicate(record)) found.push(record)
    for (const item of Object.values(record)) visit(item)
  }
  visit(value)
  return found
}

function flowTaskRows(value: unknown): Record<string, unknown>[] {
  return collectedObjects(value, (record) => record.id === 'mcp-server-flowtask')
}

function stripDshTarget(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value
      .filter(
        (item) =>
          !(
            typeof item === 'object' &&
            item !== null &&
            (item as { id?: unknown }).id === 'mcp-server-flowtask'
          )
      )
      .map((item) => stripDshTarget(item))
      .filter((item) => {
        if (typeof item !== 'object' || item === null) return true
        const record = item as Record<string, unknown>
        const keys = Object.keys(record)
        return !(
          keys.length === 1 &&
          keys[0] === 'insert' &&
          Array.isArray(record.insert) &&
          record.insert.length === 0
        )
      })
  }
  if (typeof value === 'object' && value !== null) {
    const result: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      result[key] = stripDshTarget(item)
    }
    return result
  }
  return value
}

describe('MCP Agent 全局配置', () => {
  describe('Trae CN', () => {
    it('从无到有创建全局 mcp.json，并在写入后报告已写入', async () => {
      const fixture = await createFixture()
      const before = await listMcpAgents(options(fixture, 'stdio'), fixture.env)
      expect(before.agents[0]).toMatchObject({
        id: 'trae-cn',
        name: 'Trae CN',
        available: true,
        status: 'not_configured',
        configPath: fixture.traeFile
      })

      const result = await configureMcpAgent(
        'trae-cn',
        options(fixture, 'stdio'),
        fixture.env
      )
      expect(result).toMatchObject({
        agent: 'trae-cn',
        transport: 'stdio',
        configPath: fixture.traeFile
      })
      expect(result.notice).toContain('重启 Trae CN')

      const written = parseJson(await fs.readFile(fixture.traeFile, 'utf8'))
      expect(written).toEqual({
        mcpServers: {
          flowtask: {
            command: fixture.executablePath,
            args: [fixture.bridgePath],
            env: {
              ELECTRON_RUN_AS_NODE: '1',
              FLOWTASK_DATA_DIR: fixture.dataDir,
              FLOWTASK_CLIENT: 'flowtask-mcp-stdio'
            }
          }
        }
      })

      const after = await listMcpAgents(options(fixture, 'stdio'), fixture.env)
      expect(after.agents[0]?.status).toBe('configured')
    })

    it('保留 JSONC 注释、尾随逗号、未知字段和其他服务器，HTTP 不带 type', async () => {
      const fixture = await createFixture()
      const original = [
        '{',
        '  // keep this comment',
        '  "custom": { "keep": true },',
        '  "mcpServers": {',
        '    "other": { "command": "node", "args": ["other.js"], }, // keep other',
        '  },',
        '}',
        ''
      ].join('\n')
      await fs.writeFile(fixture.traeFile, original, 'utf8')

      await configureMcpAgent('trae-cn', options(fixture, 'http'), fixture.env)

      const output = await fs.readFile(fixture.traeFile, 'utf8')
      expect(output).toContain('// keep this comment')
      expect(output).toContain('// keep other')
      expect(output).toContain('"custom": { "keep": true }')
      expect(output).toContain('"other"')
      const value = parseJson(output)
      expect(value.mcpServers.other).toEqual({
        command: 'node',
        args: ['other.js']
      })
      expect(value.mcpServers.flowtask).toEqual({
        url: 'http://127.0.0.1:43123/mcp',
        headers: { Authorization: 'Bearer test-token' }
      })
      expect(value.mcpServers.flowtask.type).toBeUndefined()
    })

    it('只更新 flowtask，令牌变化后状态变为需要更新，重复写入不改变文件', async () => {
      const fixture = await createFixture()
      await fs.writeFile(
        fixture.traeFile,
        JSON.stringify({
          mcpServers: {
            flowtask: { command: 'old-flowtask', args: ['old.js'] },
            other: { command: 'node', args: ['server.js'] }
          }
        }),
        'utf8'
      )

      await configureMcpAgent('trae-cn', options(fixture, 'http', { token: 'token-a' }), fixture.env)
      const first = await fs.readFile(fixture.traeFile, 'utf8')
      const firstValue = parseJson(first)
      expect(firstValue.mcpServers.other).toEqual({
        command: 'node',
        args: ['server.js']
      })
      expect(firstValue.mcpServers.flowtask).toEqual({
        url: 'http://127.0.0.1:43123/mcp',
        headers: { Authorization: 'Bearer token-a' }
      })

      const changedToken = await listMcpAgents(
        options(fixture, 'http', { token: 'token-b' }),
        fixture.env
      )
      expect(changedToken.agents[0]?.status).toBe('outdated')

      const repeated = await configureMcpAgent(
        'trae-cn',
        options(fixture, 'http', { token: 'token-a' }),
        fixture.env
      )
      expect(repeated.notice).toContain('无需修改')
      expect(await fs.readFile(fixture.traeFile, 'utf8')).toBe(first)
    })

    it('空文件会生成合法配置，格式错误或结构错误时拒绝写入且保留原文件', async () => {
      const fixture = await createFixture()
      await fs.writeFile(fixture.traeFile, '', 'utf8')
      await configureMcpAgent('trae-cn', options(fixture, 'stdio'), fixture.env)
      expect(parseJson(await fs.readFile(fixture.traeFile, 'utf8')).mcpServers.flowtask.command).toBe(
        fixture.executablePath
      )

      const malformed = '{\n  "mcpServers": {\n    "flowtask": { "command": "x" }\n'
      await fs.writeFile(fixture.traeFile, malformed, 'utf8')
      const invalid = await listMcpAgents(options(fixture, 'stdio'), fixture.env)
      expect(invalid.agents[0]?.status).toBe('invalid')
      await expect(
        configureMcpAgent('trae-cn', options(fixture, 'stdio'), fixture.env)
      ).rejects.toMatchObject({ code: 'STATE_CONFLICT' })
      expect(await fs.readFile(fixture.traeFile, 'utf8')).toBe(malformed)

      const wrongShape = '{ "mcpServers": [] }'
      await fs.writeFile(fixture.traeFile, wrongShape, 'utf8')
      await expect(
        configureMcpAgent('trae-cn', options(fixture, 'stdio'), fixture.env)
      ).rejects.toMatchObject({ code: 'STATE_CONFLICT' })
      expect(await fs.readFile(fixture.traeFile, 'utf8')).toBe(wrongShape)
    })

    it('支持纯注释或纯空白文件，并保留 BOM 与 CRLF', async () => {
      const fixture = await createFixture()
      await fs.writeFile(fixture.traeFile, '// keep\n', 'utf8')
      await configureMcpAgent('trae-cn', options(fixture, 'stdio'), fixture.env)
      const fromComment = await fs.readFile(fixture.traeFile, 'utf8')
      expect(fromComment).toContain('// keep')
      expect(parseJson(fromComment).mcpServers.flowtask.command).toBe(fixture.executablePath)

      const bomFixture = await createFixture()
      await fs.writeFile(
        bomFixture.traeFile,
        '\uFEFF{\r\n  // keep\r\n  "mcpServers": {}\r\n}\r\n',
        'utf8'
      )
      await configureMcpAgent('trae-cn', options(bomFixture, 'http'), bomFixture.env)
      const output = await fs.readFile(bomFixture.traeFile, 'utf8')
      expect(output.startsWith('\uFEFF')).toBe(true)
      expect(output).toContain('// keep')
      expect(output.replace(/\r\n/g, '')).not.toContain('\n')
      expect(parseJson(output.slice(1)).mcpServers.flowtask.url).toBe(
        'http://127.0.0.1:43123/mcp'
      )

      const whitespaceFixture = await createFixture()
      await fs.writeFile(whitespaceFixture.traeFile, ' \n\t\n', 'utf8')
      await configureMcpAgent(
        'trae-cn',
        options(whitespaceFixture, 'stdio'),
        whitespaceFixture.env
      )
      expect(
        parseJson(await fs.readFile(whitespaceFixture.traeFile, 'utf8')).mcpServers.flowtask
          .command
      ).toBe(whitespaceFixture.executablePath)
    })

    it('目标路径是目录时拒绝写入，Trae 用户目录不存在时报不可用', async () => {
      const fixture = await createFixture()
      await fs.mkdir(fixture.traeFile)
      const listed = await listMcpAgents(options(fixture, 'stdio'), fixture.env)
      expect(listed.agents[0]?.status).toBe('invalid')
      await expect(
        configureMcpAgent('trae-cn', options(fixture, 'stdio'), fixture.env)
      ).rejects.toMatchObject({ code: 'STATE_CONFLICT' })

      const missingEnv = {
        ...fixture.env,
        APPDATA: path.join(fixture.root, 'missing-appdata')
      }
      const unavailable = await listMcpAgents(options(fixture, 'stdio'), missingEnv)
      expect(unavailable.agents[0]).toMatchObject({
        status: 'unavailable',
        available: false
      })
      await expect(
        configureMcpAgent('trae-cn', options(fixture, 'stdio'), missingEnv)
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    })

    it('stdio 命令路径包含空格时不写入并提示改用 HTTP', async () => {
      const fixture = await createFixture()
      const withSpace = options(fixture, 'stdio', {
        executablePath: path.join(fixture.root, 'Program Files', 'FlowTask.exe')
      })
      const listed = await listMcpAgents(withSpace, fixture.env)
      expect(listed.agents[0]?.status).toBe('not_configured')
      expect(listed.agents[0]?.message).toContain('空格')
      await expect(configureMcpAgent('trae-cn', withSpace, fixture.env)).rejects.toMatchObject({
        code: 'STATE_CONFLICT',
        message: expect.stringContaining('空格')
      })
      await expect(fs.stat(fixture.traeFile)).rejects.toMatchObject({ code: 'ENOENT' })
    })

    it('拒绝符号链接，写入前发现并发修改时中止并保留文件', async () => {
      const fixture = await createFixture()
      const target = path.join(fixture.root, 'elsewhere.json')
      await fs.writeFile(target, '{"mcpServers":{}}', 'utf8')
      let linked = true
      try {
        await fs.symlink(target, fixture.traeFile, 'file')
      } catch (error) {
        const code = (error as { code?: string }).code
        if (code === 'EPERM' || code === 'EACCES') linked = false
        else throw error
      }
      if (linked) {
        const listed = await listMcpAgents(options(fixture, 'stdio'), fixture.env)
        expect(listed.agents[0]?.status).toBe('invalid')
        await expect(
          configureMcpAgent('trae-cn', options(fixture, 'stdio'), fixture.env)
        ).rejects.toMatchObject({ code: 'STATE_CONFLICT' })
        expect(await fs.readFile(target, 'utf8')).toBe('{"mcpServers":{}}')
      }

      const concurrentFixture = await createFixture()
      await fs.writeFile(concurrentFixture.traeFile, 'original', 'utf8')
      const stale = await fs.readFile(concurrentFixture.traeFile)
      await fs.writeFile(concurrentFixture.traeFile, 'changed by another writer', 'utf8')
      await expect(
        writeTextFileAtomic(concurrentFixture.traeFile, 'next', stale)
      ).rejects.toThrow('被其他程序修改')
      expect(await fs.readFile(concurrentFixture.traeFile, 'utf8')).toBe(
        'changed by another writer'
      )
    })
  })

  describe('DSH', () => {
    const profileWithSyntax = [
      '# profile patch comment',
      '- id: ui-theme',
      '  name: "@deepseek-ai/dsh-client-ui-theme"',
      '  config:',
      '    preference: light # inline comment',
      '- id: guard',
      '  name: "@deepseek-ai/dsh-guard"',
      '  config:',
      '    enabled: !!js process.platform === "win32"',
      '    prompt: |-',
      '      Keep this block scalar.',
      '      Keep its second line.',
      ''
    ].join('\n')

    it('追加 DSH 原生服务器行，保留注释、!!js 标记、块标量和其他条目', async () => {
      const fixture = await createFixture()
      await fs.writeFile(fixture.dshFile, profileWithSyntax, 'utf8')
      const original = parseYaml(profileWithSyntax)

      const result = await configureMcpAgent('dsh', options(fixture, 'stdio'), fixture.env)
      expect(result.notice).toContain('DSH')
      const output = await fs.readFile(fixture.dshFile, 'utf8')
      expect(output).toContain('# profile patch comment')
      expect(output).toContain('preference: light # inline comment')
      expect(output).toContain('!!js process.platform === "win32"')
      expect(output).toContain('Keep this block scalar.')
      expect(output).toContain('Keep its second line.')

      const parsed = parseYaml(output)
      const rows = flowTaskRows(parsed)
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        id: 'mcp-server-flowtask',
        name: '@deepseek-ai/dsh-mcp-manager/server',
        config: {
          serverName: 'flowtask',
          transport: 'stdio',
          command: fixture.executablePath,
          args: [fixture.bridgePath],
          env: {
            ELECTRON_RUN_AS_NODE: '1',
            FLOWTASK_DATA_DIR: fixture.dataDir,
            FLOWTASK_CLIENT: 'flowtask-mcp-stdio'
          }
        }
      })
      expect(isDeepStrictEqual(stripDshTarget(parsed), stripDshTarget(original))).toBe(true)
      const listed = await listMcpAgents(options(fixture, 'stdio'), fixture.env)
      expect(listed.agents[1]?.status).toBe('configured')
    })

    it('更新已有行、清理旧传输字段与 oauth，并重新启用停用覆盖项', async () => {
      const fixture = await createFixture()
      const existing = [
        '- insert:',
        '    - id: mcp-server-flowtask',
        '      name: "@deepseek-ai/dsh-mcp-manager/server"',
        '      config:',
        '        serverName: flowtask',
        '        transport: stdio',
        '        command: old-path',
        '        args:',
        '          - old-bridge.cjs',
        '        env:',
        '          LEGACY: "1"',
        '        oauth:',
        '          credentialKey: old-key',
        '        toolLoading: on-demand # keep this option',
        '- id: mcp-server-flowtask',
        '  disabled: true',
        '- id: ui-theme',
        '  name: "@deepseek-ai/dsh-client-ui-theme"',
        '  config:',
        '    preference: light',
        ''
      ].join('\n')
      await fs.writeFile(fixture.dshFile, existing, 'utf8')
      const listedBefore = await listMcpAgents(options(fixture, 'stdio'), fixture.env)
      expect(listedBefore.agents[1]?.status).toBe('disabled')

      await configureMcpAgent('dsh', options(fixture, 'http'), fixture.env)
      const output = await fs.readFile(fixture.dshFile, 'utf8')
      const parsed = parseYaml(output)
      const rows = flowTaskRows(parsed)
      expect(rows).toHaveLength(2)
      const row = rows.find((candidate) => candidate.name === '@deepseek-ai/dsh-mcp-manager/server')
      const override = rows.find((candidate) => candidate.disabled !== undefined)
      expect(row?.config).toEqual({
        serverName: 'flowtask',
        transport: 'streamable-http',
        url: 'http://127.0.0.1:43123/mcp',
        headers: { Authorization: 'Bearer test-token' },
        toolLoading: 'on-demand'
      })
      expect(override?.disabled).toBe(false)
      expect(output).toContain('# keep this option')
      expect(output).toContain('preference: light')

      const listedAfter = await listMcpAgents(options(fixture, 'http'), fixture.env)
      expect(listedAfter.agents[1]?.status).toBe('configured')
    })

    it('支持空文件和 [] 根节点，重复配置保持幂等', async () => {
      const fixture = await createFixture()
      await fs.writeFile(fixture.dshFile, '# initial comment\n[]\n', 'utf8')
      await configureMcpAgent('dsh', options(fixture, 'stdio'), fixture.env)
      const first = await fs.readFile(fixture.dshFile, 'utf8')
      expect(first).toContain('# initial comment')
      expect(flowTaskRows(parseYaml(first))).toHaveLength(1)
      const repeated = await configureMcpAgent('dsh', options(fixture, 'stdio'), fixture.env)
      expect(repeated.notice).toContain('无需修改')
      expect(await fs.readFile(fixture.dshFile, 'utf8')).toBe(first)

      const emptyFixture = await createFixture()
      await fs.writeFile(emptyFixture.dshFile, '', 'utf8')
      await configureMcpAgent('dsh', options(emptyFixture, 'stdio'), emptyFixture.env)
      expect(
        flowTaskRows(parseYaml((await fs.readFile(emptyFixture.dshFile)).toString('utf8')))
      ).toHaveLength(1)

      const missingFixture = await createFixture()
      await configureMcpAgent('dsh', options(missingFixture, 'stdio'), missingFixture.env)
      expect(flowTaskRows(parseYaml(await fs.readFile(missingFixture.dshFile, 'utf8')))).toHaveLength(
        1
      )

      const commentFixture = await createFixture()
      await fs.writeFile(commentFixture.dshFile, '# only comment\n', 'utf8')
      await configureMcpAgent('dsh', options(commentFixture, 'stdio'), commentFixture.env)
      const fromComment = await fs.readFile(commentFixture.dshFile, 'utf8')
      expect(fromComment).toContain('# only comment')
      expect(flowTaskRows(parseYaml(fromComment))).toHaveLength(1)
    })

    it('存在同名服务器或覆盖配置时报告冲突并拒绝修改', async () => {
      const fixture = await createFixture()
      const conflicting = [
        '- insert:',
        '    - id: mcp-server-other',
        '      name: "@deepseek-ai/dsh-mcp-manager/server"',
        '      config:',
        '        serverName: flowtask',
        '        transport: stdio',
        '        command: other',
        ''
      ].join('\n')
      await fs.writeFile(fixture.dshFile, conflicting, 'utf8')
      const listed = await listMcpAgents(options(fixture, 'stdio'), fixture.env)
      expect(listed.agents[1]?.status).toBe('conflict')
      await expect(
        configureMcpAgent('dsh', options(fixture, 'stdio'), fixture.env)
      ).rejects.toMatchObject({ code: 'STATE_CONFLICT' })
      expect(await fs.readFile(fixture.dshFile, 'utf8')).toBe(conflicting)

      const managerFixture = await createFixture()
      const managerConflict = [
        '- id: mcp',
        '  config:',
        '    servers:',
        '      flowtask:',
        '        transport: stdio',
        '        command: other',
        ''
      ].join('\n')
      await fs.writeFile(managerFixture.dshFile, managerConflict, 'utf8')
      const managerListed = await listMcpAgents(
        options(managerFixture, 'stdio'),
        managerFixture.env
      )
      expect(managerListed.agents[1]?.status).toBe('conflict')
      await expect(
        configureMcpAgent('dsh', options(managerFixture, 'stdio'), managerFixture.env)
      ).rejects.toMatchObject({ code: 'STATE_CONFLICT' })
      expect(await fs.readFile(managerFixture.dshFile, 'utf8')).toBe(managerConflict)
    })

    it('非法 YAML、根节点不是列表或 profile 不存在时拒绝写入', async () => {
      const fixture = await createFixture()
      for (const content of ['- id: [broken', '{ "id": "not-a-list" }\n']) {
        await fs.writeFile(fixture.dshFile, content, 'utf8')
        const listed = await listMcpAgents(options(fixture, 'stdio'), fixture.env)
        expect(listed.agents[1]?.status).toBe('invalid')
        await expect(
          configureMcpAgent('dsh', options(fixture, 'stdio'), fixture.env)
        ).rejects.toMatchObject({ code: 'STATE_CONFLICT' })
        expect(await fs.readFile(fixture.dshFile, 'utf8')).toBe(content)
      }

      const missingEnv = {
        ...fixture.env,
        USERPROFILE: path.join(fixture.root, 'missing-home')
      }
      const listed = await listMcpAgents(options(fixture, 'stdio'), missingEnv)
      expect(listed.agents[1]).toMatchObject({ status: 'unavailable', available: false })
      await expect(
        configureMcpAgent('dsh', options(fixture, 'stdio'), missingEnv)
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    })
  })

  it('配置输入只接受白名单 Agent 与受支持的传输方式', () => {
    expect(
      ConfigureMcpAgentInputSchema.safeParse({ agent: 'trae-cn', transport: 'stdio' }).success
    ).toBe(true)
    expect(
      ConfigureMcpAgentInputSchema.safeParse({ agent: 'cursor', transport: 'stdio' }).success
    ).toBe(false)
    expect(McpAgentsInputSchema.safeParse({ transport: 'sse' }).success).toBe(false)
  })
})
