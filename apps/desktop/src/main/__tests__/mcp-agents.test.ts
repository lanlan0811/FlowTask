import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { parse as parseJsonc, type ParseError } from 'jsonc-parser'
import { parseDocument } from 'yaml'
import { getStaticTOMLValue, parseTOML } from 'toml-eslint-parser'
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
  codexDir: string
  codexFile: string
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
  const codexDir = path.join(home, '.codex')
  await fs.mkdir(traeDir, { recursive: true })
  await fs.mkdir(dshDir, { recursive: true })
  await fs.mkdir(codexDir, { recursive: true })
  return {
    root,
    appData,
    home,
    traeDir,
    traeFile: path.join(traeDir, 'mcp.json'),
    dshDir,
    dshFile: path.join(dshDir, 'cordis.patch.yml'),
    codexDir,
    codexFile: path.join(codexDir, 'config.toml'),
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

function parseToml(text: string): any {
  const body = text.startsWith('\uFEFF') ? text.slice(1) : text
  return getStaticTOMLValue(parseTOML(body))
}

function flowtaskToml(text: string): any {
  return parseToml(text)?.mcp_servers?.flowtask
}

function tomlLiteral(value: string): string {
  return JSON.stringify(value)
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

  describe('Codex（ChatGPT）', () => {
    it('从无到有创建 Codex config.toml，stdio 路径含空格可直接写入并提示重启 ChatGPT/Codex', async () => {
      const fixture = await createFixture()
      const spaced = options(fixture, 'stdio', {
        executablePath: path.join(fixture.root, 'Program Files', 'FlowTask.exe')
      })
      const before = await listMcpAgents(spaced, fixture.env)
      expect(before.agents.map((agent) => agent.id)).toEqual(['trae-cn', 'dsh', 'codex'])
      expect(before.agents[2]).toMatchObject({
        id: 'codex',
        name: 'Codex（ChatGPT）',
        description: '将当前 MCP 写入 Codex（ChatGPT）用户目录的 config.toml',
        available: true,
        status: 'not_configured',
        configPath: fixture.codexFile
      })
      expect(before.agents[2]?.message).toBeUndefined()

      const result = await configureMcpAgent('codex', spaced, fixture.env)
      expect(result).toMatchObject({
        agent: 'codex',
        transport: 'stdio',
        configPath: fixture.codexFile
      })
      expect(result.notice).toContain('已写入 Codex（ChatGPT）配置')
      expect(result.notice).toContain('重启 ChatGPT/Codex')

      const text = await fs.readFile(fixture.codexFile, 'utf8')
      const entry = flowtaskToml(text)
      expect(entry).toEqual({
        command: spaced.executablePath,
        args: [fixture.bridgePath],
        env: {
          ELECTRON_RUN_AS_NODE: '1',
          FLOWTASK_DATA_DIR: fixture.dataDir,
          FLOWTASK_CLIENT: 'flowtask-mcp-stdio'
        }
      })
      expect(entry.type).toBeUndefined()
      expect(entry.headers).toBeUndefined()

      const after = await listMcpAgents(spaced, fixture.env)
      expect(after.agents[2]?.status).toBe('configured')
    })

    it('保留完整现有配置、其他服务器、注释、空行、BOM 与 CRLF', async () => {
      const fixture = await createFixture()
      const originalBody = [
        '# Codex user config',
        'model = "gpt-test"',
        'model_provider = "custom"',
        '',
        '[model_providers.custom]',
        'name = "custom"',
        'base_url = "https://example.invalid/v1"',
        '',
        '[mcp_servers.node_repl]',
        'command = "node"',
        'args = ["repl.js"]',
        '',
        '[mcp_servers.node_repl.env]',
        'NODE_OPTIONS = "--keep"',
        '',
        "[projects.'d:\\project']",
        'trust_level = "trusted"',
        ''
      ].join('\r\n')
      const original = `\uFEFF${originalBody}`
      await fs.writeFile(fixture.codexFile, original, 'utf8')

      await configureMcpAgent('codex', options(fixture, 'stdio'), fixture.env)

      const output = await fs.readFile(fixture.codexFile, 'utf8')
      expect(output.charCodeAt(0)).toBe(0xfeff)
      const body = output.slice(1)
      expect(body.replace(/\r\n/g, '')).not.toContain('\n')
      expect(body.startsWith(originalBody)).toBe(true)
      expect(body).toContain('# Codex user config')
      expect(body).toContain('args = ["repl.js"]')
      expect(body).toContain('NODE_OPTIONS = "--keep"')
      expect(flowtaskToml(output).env.FLOWTASK_DATA_DIR).toBe(fixture.dataDir)

      const expected = JSON.parse(JSON.stringify(parseToml(originalBody)))
      const actual = JSON.parse(JSON.stringify(parseToml(body)))
      delete actual.mcp_servers.flowtask
      expect(actual).toEqual(expected)
      expect(
        (await listMcpAgents(options(fixture, 'stdio'), fixture.env)).agents[2]?.status
      ).toBe('configured')
    })

    it('更新 stdio 值，端口/令牌轮换后 outdated，并支持 stdio→HTTP→stdio 清理旧传输字段', async () => {
      const fixture = await createFixture()
      await configureMcpAgent('codex', options(fixture, 'stdio'), fixture.env)
      expect((await listMcpAgents(options(fixture, 'stdio'), fixture.env)).agents[2]?.status).toBe(
        'configured'
      )

      const newDataDir = path.join(fixture.root, 'next-data')
      const newBridge = path.join(fixture.root, 'next-bridge.cjs')
      const newExe = path.join(fixture.root, 'Next FlowTask.exe')
      const stdioNext = options(fixture, 'stdio', {
        dataDir: newDataDir,
        bridgePath: newBridge,
        executablePath: newExe
      })
      expect((await listMcpAgents(stdioNext, fixture.env)).agents[2]?.status).toBe('outdated')
      await configureMcpAgent('codex', stdioNext, fixture.env)
      expect(flowtaskToml(await fs.readFile(fixture.codexFile, 'utf8'))).toEqual({
        command: newExe,
        args: [newBridge],
        env: {
          ELECTRON_RUN_AS_NODE: '1',
          FLOWTASK_DATA_DIR: newDataDir,
          FLOWTASK_CLIENT: 'flowtask-mcp-stdio'
        }
      })

      const httpA = options(fixture, 'http', { port: 43210, token: 'token-a' })
      expect((await listMcpAgents(httpA, fixture.env)).agents[2]?.status).toBe('outdated')
      await configureMcpAgent('codex', httpA, fixture.env)
      expect(flowtaskToml(await fs.readFile(fixture.codexFile, 'utf8'))).toEqual({
        url: 'http://127.0.0.1:43210/mcp',
        http_headers: { Authorization: 'Bearer token-a' }
      })
      expect((await listMcpAgents(httpA, fixture.env)).agents[2]?.status).toBe('configured')

      const httpPort = options(fixture, 'http', { port: 43211, token: 'token-a' })
      expect((await listMcpAgents(httpPort, fixture.env)).agents[2]?.status).toBe('outdated')
      await configureMcpAgent('codex', httpPort, fixture.env)
      expect(flowtaskToml(await fs.readFile(fixture.codexFile, 'utf8'))).toEqual({
        url: 'http://127.0.0.1:43211/mcp',
        http_headers: { Authorization: 'Bearer token-a' }
      })

      const httpB = options(fixture, 'http', { port: 43211, token: 'token-b' })
      expect((await listMcpAgents(httpB, fixture.env)).agents[2]?.status).toBe('outdated')
      await configureMcpAgent('codex', httpB, fixture.env)
      expect(flowtaskToml(await fs.readFile(fixture.codexFile, 'utf8')).http_headers).toEqual({
        Authorization: 'Bearer token-b'
      })
      expect((await listMcpAgents(httpB, fixture.env)).agents[2]?.status).toBe('configured')

      await configureMcpAgent('codex', stdioNext, fixture.env)
      const backToStdio = flowtaskToml(await fs.readFile(fixture.codexFile, 'utf8'))
      expect(Object.keys(backToStdio).sort()).toEqual(['args', 'command', 'env'])
      expect(backToStdio.command).toBe(newExe)
      expect(backToStdio.args).toEqual([newBridge])
      expect((await listMcpAgents(stdioNext, fixture.env)).agents[2]?.status).toBe('configured')
    })

    it('enabled=false 为 disabled，点击启用写回 true，并保留超时、工具策略、注释与额外 env 键', async () => {
      const fixture = await createFixture()
      const original = [
        '# top-level comment',
        '',
        '[mcp_servers.flowtask]',
        '# flowtask config comment',
        `command = ${tomlLiteral(fixture.executablePath)} # keep command comment`,
        `args = [${tomlLiteral(fixture.bridgePath)}]`,
        'enabled = false # keep enabled comment',
        'startup_timeout_sec = 20',
        'tool_timeout_sec = 90',
        'enabled_tools = ["get_next_task", "manage_tasks"]',
        `env = { ELECTRON_RUN_AS_NODE = "1", FLOWTASK_DATA_DIR = ${tomlLiteral(fixture.dataDir)}, FLOWTASK_CLIENT = "flowtask-mcp-stdio", KEEP_ME = "yes" }`,
        '',
        '[mcp_servers.other]',
        'command = "node"',
        'args = ["other.js"]',
        ''
      ].join('\n')
      await fs.writeFile(fixture.codexFile, original, 'utf8')
      const listed = await listMcpAgents(options(fixture, 'stdio'), fixture.env)
      expect(listed.agents[2]?.status).toBe('disabled')
      expect(listed.agents[2]?.message).toContain('停用')

      await configureMcpAgent('codex', options(fixture, 'stdio'), fixture.env)
      const output = await fs.readFile(fixture.codexFile, 'utf8')
      const entry = flowtaskToml(output)
      expect(entry.enabled).toBe(true)
      expect(entry.startup_timeout_sec).toBe(20)
      expect(entry.tool_timeout_sec).toBe(90)
      expect(entry.enabled_tools).toEqual(['get_next_task', 'manage_tasks'])
      expect(entry.env.KEEP_ME).toBe('yes')
      expect(output).toContain('# top-level comment')
      expect(output).toContain('# flowtask config comment')
      expect(output).toContain('# keep command comment')
      expect(output).toContain('# keep enabled comment')
      expect((await listMcpAgents(options(fixture, 'stdio'), fixture.env)).agents[2]?.status).toBe(
        'configured'
      )

      const nextData = path.join(fixture.root, 'disabled-and-outdated')
      const staleDisabled = output
        .replace('enabled = true', 'enabled = false')
        .replace(tomlLiteral(fixture.dataDir), tomlLiteral(nextData))
      await fs.writeFile(fixture.codexFile, staleDisabled, 'utf8')
      const nextOptions = options(fixture, 'stdio', { dataDir: nextData })
      expect((await listMcpAgents(nextOptions, fixture.env)).agents[2]?.status).toBe('disabled')
      await configureMcpAgent('codex', nextOptions, fixture.env)
      const repaired = flowtaskToml(await fs.readFile(fixture.codexFile, 'utf8'))
      expect(repaired.enabled).toBe(true)
      expect(repaired.env.FLOWTASK_DATA_DIR).toBe(nextData)
      expect(repaired.env.KEEP_ME).toBe('yes')
    })

    it('支持 [mcp_servers] 下 flowtask 内联表形态并保留自定义选项与其他服务器', async () => {
      const fixture = await createFixture()
      const inline = (dataDir: string) =>
        `{ command = ${tomlLiteral(fixture.executablePath)}, args = [${tomlLiteral(fixture.bridgePath)}], enabled = true, startup_timeout_sec = 30, env = { ELECTRON_RUN_AS_NODE = "1", FLOWTASK_DATA_DIR = ${tomlLiteral(dataDir)}, FLOWTASK_CLIENT = "flowtask-mcp-stdio", KEEP = "inline-extra" } }`
      const original = [
        '# keep inline comment',
        '[mcp_servers]',
        'other = { command = "node", args = ["other.js"] } # keep other',
        `flowtask = ${inline(fixture.dataDir)}`,
        ''
      ].join('\n')
      await fs.writeFile(fixture.codexFile, original, 'utf8')
      expect((await listMcpAgents(options(fixture, 'stdio'), fixture.env)).agents[2]?.status).toBe(
        'configured'
      )

      const nextData = path.join(fixture.root, 'inline-next')
      const nextOptions = options(fixture, 'stdio', { dataDir: nextData })
      expect((await listMcpAgents(nextOptions, fixture.env)).agents[2]?.status).toBe('outdated')
      await configureMcpAgent('codex', nextOptions, fixture.env)
      const updated = await fs.readFile(fixture.codexFile, 'utf8')
      const entry = flowtaskToml(updated)
      expect(entry.command).toBe(fixture.executablePath)
      expect(entry.args).toEqual([fixture.bridgePath])
      expect(entry.enabled).toBe(true)
      expect(entry.startup_timeout_sec).toBe(30)
      expect(entry.env.FLOWTASK_DATA_DIR).toBe(nextData)
      expect(entry.env.KEEP).toBe('inline-extra')
      expect(updated).toContain('# keep inline comment')
      expect(updated).toContain('other = { command = "node", args = ["other.js"] } # keep other')

      const httpInline = options(fixture, 'http', { token: 'inline-token' })
      expect((await listMcpAgents(httpInline, fixture.env)).agents[2]?.status).toBe('outdated')
      await configureMcpAgent('codex', httpInline, fixture.env)
      const httpEntry = flowtaskToml(await fs.readFile(fixture.codexFile, 'utf8'))
      expect(httpEntry).toEqual({
        enabled: true,
        startup_timeout_sec: 30,
        url: 'http://127.0.0.1:43123/mcp',
        http_headers: { Authorization: 'Bearer inline-token' }
      })

      await configureMcpAgent('codex', nextOptions, fixture.env)
      const back = flowtaskToml(await fs.readFile(fixture.codexFile, 'utf8'))
      expect(back).toEqual({
        command: fixture.executablePath,
        args: [fixture.bridgePath],
        enabled: true,
        startup_timeout_sec: 30,
        env: {
          ELECTRON_RUN_AS_NODE: '1',
          FLOWTASK_DATA_DIR: nextData,
          FLOWTASK_CLIENT: 'flowtask-mcp-stdio'
        }
      })
      expect(parseToml(await fs.readFile(fixture.codexFile, 'utf8')).mcp_servers.other).toEqual({
        command: 'node',
        args: ['other.js']
      })
    })

    it('按 TOML 解析后的键名匹配带引号的内联表，并在更新时输出规范键名', async () => {
      const fixture = await createFixture()
      const original = [
        '[mcp_servers]',
        `"flowtask" = { "command" = ${tomlLiteral(fixture.executablePath)}, "args" = [${tomlLiteral(fixture.bridgePath)}], "env" = { "ELECTRON_RUN_AS_NODE" = "1", "FLOWTASK_DATA_DIR" = ${tomlLiteral(fixture.dataDir)}, "FLOWTASK_CLIENT" = "flowtask-mcp-stdio" } }`,
        ''
      ].join('\n')
      await fs.writeFile(fixture.codexFile, original, 'utf8')
      expect((await listMcpAgents(options(fixture, 'stdio'), fixture.env)).agents[2]?.status).toBe(
        'configured'
      )

      const nextData = path.join(fixture.root, 'quoted-next')
      await configureMcpAgent('codex', options(fixture, 'stdio', { dataDir: nextData }), fixture.env)
      const output = await fs.readFile(fixture.codexFile, 'utf8')
      expect(output).toContain('flowtask = {')
      expect(output).toContain('command =')
      expect(output).not.toContain('"command" =')
      expect(flowtaskToml(output).env).toEqual({
        ELECTRON_RUN_AS_NODE: '1',
        FLOWTASK_DATA_DIR: nextData,
        FLOWTASK_CLIENT: 'flowtask-mcp-stdio'
      })
      expect((await listMcpAgents(options(fixture, 'stdio', { dataDir: nextData }), fixture.env)).agents[2]?.status).toBe(
        'configured'
      )
    })

    it('支持带引号的 [mcp_servers."flowtask"] 表头与字段名，更新时输出规范裸键名', async () => {
      const fixture = await createFixture()
      const original = [
        '[mcp_servers."flowtask"]',
        `"command" = ${tomlLiteral(fixture.executablePath)}`,
        `"args" = [${tomlLiteral(fixture.bridgePath)}]`,
        `"env" = { "ELECTRON_RUN_AS_NODE" = "1", "FLOWTASK_DATA_DIR" = ${tomlLiteral(fixture.dataDir)}, "FLOWTASK_CLIENT" = "flowtask-mcp-stdio" }`,
        ''
      ].join('\n')
      await fs.writeFile(fixture.codexFile, original, 'utf8')
      expect((await listMcpAgents(options(fixture, 'stdio'), fixture.env)).agents[2]?.status).toBe(
        'configured'
      )

      const nextData = path.join(fixture.root, 'quoted-table-next')
      const nextOptions = options(fixture, 'stdio', { dataDir: nextData })
      expect((await listMcpAgents(nextOptions, fixture.env)).agents[2]?.status).toBe('outdated')
      await configureMcpAgent('codex', nextOptions, fixture.env)
      const output = await fs.readFile(fixture.codexFile, 'utf8')
      expect(output).toContain('[mcp_servers.flowtask]')
      expect(output).toContain('command =')
      expect(output).toContain('args =')
      expect(output).not.toContain('"command" =')
      expect(flowtaskToml(output).env.FLOWTASK_DATA_DIR).toBe(nextData)
    })

    it('支持 env 子表形态，保留额外键与注释，切换到 HTTP 时清理 env 子表', async () => {
      const fixture = await createFixture()
      const original = [
        '[mcp_servers.flowtask]',
        `command = ${tomlLiteral(fixture.executablePath)}`,
        `args = [${tomlLiteral(fixture.bridgePath)}]`,
        'startup_timeout_sec = 25',
        '',
        '# env subtable comment',
        '[mcp_servers.flowtask.env]',
        'ELECTRON_RUN_AS_NODE = "1"',
        `FLOWTASK_DATA_DIR = ${tomlLiteral(fixture.dataDir)}`,
        'FLOWTASK_CLIENT = "flowtask-mcp-stdio"',
        'CUSTOM_ENV = "keep" # keep env comment',
        '',
        '[mcp_servers.other]',
        'command = "node"',
        ''
      ].join('\n')
      await fs.writeFile(fixture.codexFile, original, 'utf8')
      const before = await listMcpAgents(options(fixture, 'stdio'), fixture.env)
      expect(before.agents[2]?.status).toBe('configured')

      const nextData = path.join(fixture.root, 'subtable-next')
      const nextOptions = options(fixture, 'stdio', { dataDir: nextData })
      expect((await listMcpAgents(nextOptions, fixture.env)).agents[2]?.status).toBe('outdated')
      await configureMcpAgent('codex', nextOptions, fixture.env)
      const updated = await fs.readFile(fixture.codexFile, 'utf8')
      expect(flowtaskToml(updated).env).toEqual({
        ELECTRON_RUN_AS_NODE: '1',
        FLOWTASK_DATA_DIR: nextData,
        FLOWTASK_CLIENT: 'flowtask-mcp-stdio',
        CUSTOM_ENV: 'keep'
      })
      expect(updated).toContain('# env subtable comment')
      expect(updated).toContain('# keep env comment')
      expect(flowtaskToml(updated).startup_timeout_sec).toBe(25)

      await configureMcpAgent('codex', options(fixture, 'http', { token: 'subtable-token' }), fixture.env)
      const httpText = await fs.readFile(fixture.codexFile, 'utf8')
      expect(httpText).not.toContain('CUSTOM_ENV')
      expect(httpText).not.toContain('[mcp_servers.flowtask.env]')
      expect(flowtaskToml(httpText)).toEqual({
        startup_timeout_sec: 25,
        url: 'http://127.0.0.1:43123/mcp',
        http_headers: { Authorization: 'Bearer subtable-token' }
      })
      expect(parseToml(httpText).mcp_servers.other).toEqual({ command: 'node' })
    })

    it('支持 http_headers 子表形态，保留额外头与自定义选项，切换到 stdio 时清理', async () => {
      const fixture = await createFixture()
      const original = [
        '[mcp_servers.flowtask]',
        'url = "http://127.0.0.1:43123/mcp"',
        'tool_timeout_sec = 75',
        '',
        '[mcp_servers.flowtask.http_headers]',
        'Authorization = "Bearer test-token"',
        'X-Custom = "keep" # keep header comment',
        ''
      ].join('\n')
      await fs.writeFile(fixture.codexFile, original, 'utf8')
      expect((await listMcpAgents(options(fixture, 'http'), fixture.env)).agents[2]?.status).toBe(
        'configured'
      )

      const nextHttp = options(fixture, 'http', { token: 'rotated-token' })
      expect((await listMcpAgents(nextHttp, fixture.env)).agents[2]?.status).toBe('outdated')
      await configureMcpAgent('codex', nextHttp, fixture.env)
      const updated = await fs.readFile(fixture.codexFile, 'utf8')
      expect(flowtaskToml(updated).http_headers).toEqual({
        Authorization: 'Bearer rotated-token',
        'X-Custom': 'keep'
      })
      expect(flowtaskToml(updated).tool_timeout_sec).toBe(75)
      expect(updated).toContain('# keep header comment')

      await configureMcpAgent('codex', options(fixture, 'stdio'), fixture.env)
      const stdioText = await fs.readFile(fixture.codexFile, 'utf8')
      expect(stdioText).not.toContain('[mcp_servers.flowtask.http_headers]')
      expect(stdioText).not.toContain('X-Custom')
      const entry = flowtaskToml(stdioText)
      expect(entry.tool_timeout_sec).toBe(75)
      expect(entry.command).toBe(fixture.executablePath)
      expect(entry.url).toBeUndefined()
      expect(entry.http_headers).toBeUndefined()
      expect((await listMcpAgents(options(fixture, 'stdio'), fixture.env)).agents[2]?.status).toBe(
        'configured'
      )
    })

    it('只有 env 子表（隐式 flowtask 父表）时仍可补齐主表，并保留已有 env 与额外键', async () => {
      const fixture = await createFixture()
      const original = [
        '# implicit parent entry',
        '[mcp_servers.flowtask.env]',
        'ELECTRON_RUN_AS_NODE = "1"',
        `FLOWTASK_DATA_DIR = ${tomlLiteral(fixture.dataDir)}`,
        'FLOWTASK_CLIENT = "flowtask-mcp-stdio"',
        'EXTRA = "stay"',
        ''
      ].join('\n')
      await fs.writeFile(fixture.codexFile, original, 'utf8')
      const listed = await listMcpAgents(options(fixture, 'stdio'), fixture.env)
      expect(listed.agents[2]?.status).toBe('outdated')
      await configureMcpAgent('codex', options(fixture, 'stdio'), fixture.env)
      const output = await fs.readFile(fixture.codexFile, 'utf8')
      const entry = flowtaskToml(output)
      expect(entry.command).toBe(fixture.executablePath)
      expect(entry.args).toEqual([fixture.bridgePath])
      expect(entry.env.EXTRA).toBe('stay')
      expect(entry.env.FLOWTASK_DATA_DIR).toBe(fixture.dataDir)
      expect(output).toContain('# implicit parent entry')
      expect((await listMcpAgents(options(fixture, 'stdio'), fixture.env)).agents[2]?.status).toBe(
        'configured'
      )
    })

    it('拒绝父级内联表、散落 dotted assignment、数组表等不安全形态并保留原文件', async () => {
      const fixture = await createFixture()
      const cases = [
        'mcp_servers = { flowtask = { command = "x" } }\n',
        'mcp_servers.flowtask.command = "x"\nmcp_servers.flowtask.args = []\n',
        '[mcp_servers]\nflowtask.command = "x"\n',
        '[[mcp_servers.flowtask]]\ncommand = "x"\n',
        '[[mcp_servers]]\nname = "flowtask"\n',
        'mcp_servers = {}\n'
      ]
      for (const content of cases) {
        await fs.writeFile(fixture.codexFile, content, 'utf8')
        const listed = await listMcpAgents(options(fixture, 'stdio'), fixture.env)
        expect(listed.agents[2]?.status, content).toBe('conflict')
        expect(listed.agents[2]?.message).toBeTruthy()
        await expect(
          configureMcpAgent('codex', options(fixture, 'stdio'), fixture.env)
        ).rejects.toMatchObject({ code: 'STATE_CONFLICT' })
        expect(await fs.readFile(fixture.codexFile, 'utf8')).toBe(content)
      }
    })

    it('拒绝无效 TOML 与字段类型错误，给出 invalid 且不写入', async () => {
      const fixture = await createFixture()
      const cases: Array<{ content: string; transport: McpTransport }> = [
        { content: '[mcp_servers.flowtask\ncommand = "x"\n', transport: 'stdio' },
        { content: 'mcp_servers = "oops"\n', transport: 'stdio' },
        { content: 'mcp_servers = []\n', transport: 'stdio' },
        { content: '[mcp_servers]\nflowtask = "oops"\n', transport: 'stdio' },
        { content: '[mcp_servers.flowtask]\ncommand = 123\n', transport: 'stdio' },
        { content: '[mcp_servers.flowtask]\nargs = "not-array"\n', transport: 'stdio' },
        { content: '[mcp_servers.flowtask]\nargs = [1, 2]\n', transport: 'stdio' },
        { content: '[mcp_servers.flowtask]\nenv = "not-map"\n', transport: 'stdio' },
        { content: '[mcp_servers.flowtask]\nenv = { ELECTRON_RUN_AS_NODE = 1 }\n', transport: 'stdio' },
        { content: '[mcp_servers.flowtask]\nenabled = "false"\n', transport: 'stdio' },
        { content: '[mcp_servers.flowtask]\nurl = 5\n', transport: 'http' },
        { content: '[mcp_servers.flowtask]\nhttp_headers = "bad"\n', transport: 'http' },
        { content: '[mcp_servers.flowtask]\nhttp_headers = { Authorization = 9 }\n', transport: 'http' }
      ]
      for (const item of cases) {
        await fs.writeFile(fixture.codexFile, item.content, 'utf8')
        const listed = await listMcpAgents(options(fixture, item.transport), fixture.env)
        expect(listed.agents[2]?.status, item.content).toBe('invalid')
        expect(listed.agents[2]?.message).toBeTruthy()
        await expect(
          configureMcpAgent('codex', options(fixture, item.transport), fixture.env)
        ).rejects.toMatchObject({ code: 'STATE_CONFLICT' })
        expect(await fs.readFile(fixture.codexFile, 'utf8')).toBe(item.content)
      }
    })

    it('拒绝符号链接 config.toml，缺失 Codex 根目录时 unavailable/NOT_FOUND，CODEX_HOME 决定配置位置', async () => {
      const fixture = await createFixture()
      const target = path.join(fixture.root, 'elsewhere-codex.toml')
      await fs.writeFile(target, 'model = "keep"\n', 'utf8')
      let linked = true
      try {
        await fs.symlink(target, fixture.codexFile, 'file')
      } catch (error) {
        const code = (error as { code?: string }).code
        if (code === 'EPERM' || code === 'EACCES') linked = false
        else throw error
      }
      if (linked) {
        const listed = await listMcpAgents(options(fixture, 'stdio'), fixture.env)
        expect(listed.agents[2]?.status).toBe('invalid')
        await expect(
          configureMcpAgent('codex', options(fixture, 'stdio'), fixture.env)
        ).rejects.toMatchObject({ code: 'STATE_CONFLICT' })
        expect(await fs.readFile(target, 'utf8')).toBe('model = "keep"\n')
        await fs.unlink(fixture.codexFile)
      }

      const missingProfile = path.join(fixture.root, 'missing-home')
      const missingEnv = { ...fixture.env, USERPROFILE: missingProfile }
      const unavailable = await listMcpAgents(options(fixture, 'stdio'), missingEnv)
      expect(unavailable.agents[2]).toMatchObject({ status: 'unavailable', available: false })
      await expect(
        configureMcpAgent('codex', options(fixture, 'stdio'), missingEnv)
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(fs.stat(path.join(missingProfile, '.codex'))).rejects.toMatchObject({
        code: 'ENOENT'
      })

      const missingCodexHome = path.join(fixture.root, 'missing-codex-home')
      const missingCodexEnv = { ...fixture.env, CODEX_HOME: missingCodexHome }
      expect(
        (await listMcpAgents(options(fixture, 'stdio'), missingCodexEnv)).agents[2]
      ).toMatchObject({ status: 'unavailable', available: false })
      await expect(
        configureMcpAgent('codex', options(fixture, 'stdio'), missingCodexEnv)
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(fs.stat(missingCodexHome)).rejects.toMatchObject({ code: 'ENOENT' })

      const customHome = path.join(fixture.root, 'custom-codex')
      await fs.mkdir(customHome)
      const customEnv = {
        APPDATA: fixture.appData,
        USERPROFILE: path.join(fixture.root, 'no-user-profile'),
        CODEX_HOME: customHome
      }
      const customOptions = options(fixture, 'http', { token: 'codex-home-token' })
      const customListed = await listMcpAgents(customOptions, customEnv)
      expect(customListed.agents[2]).toMatchObject({
        available: true,
        status: 'not_configured',
        configPath: path.join(customHome, 'config.toml')
      })
      await configureMcpAgent('codex', customOptions, customEnv)
      expect(
        flowtaskToml(await fs.readFile(path.join(customHome, 'config.toml'), 'utf8'))
          .http_headers.Authorization
      ).toBe('Bearer codex-home-token')
      await expect(fs.stat(fixture.codexFile)).rejects.toMatchObject({ code: 'ENOENT' })

      const blankCodex = await listMcpAgents(options(fixture, 'stdio'), {
        ...fixture.env,
        CODEX_HOME: '   '
      })
      expect(blankCodex.agents[2]?.configPath).toBe(fixture.codexFile)
    })

    it('重复配置不重写文件（字节与修改时间不变），HTTP 令牌不出现在状态或错误文案', async () => {
      const fixture = await createFixture()
      const token = 'secret-codex-token-123'
      const opts = options(fixture, 'http', { token })
      await configureMcpAgent('codex', opts, fixture.env)
      const first = await fs.readFile(fixture.codexFile)
      const firstStat = await fs.stat(fixture.codexFile)
      await new Promise((resolve) => setTimeout(resolve, 60))
      const repeated = await configureMcpAgent('codex', opts, fixture.env)
      expect(repeated.notice).toContain('无需修改')
      expect(await fs.readFile(fixture.codexFile)).toEqual(first)
      expect((await fs.stat(fixture.codexFile)).mtimeMs).toBe(firstStat.mtimeMs)

      const listed = await listMcpAgents(opts, fixture.env)
      expect(JSON.stringify(listed)).not.toContain(token)
      expect(listed.agents[2]?.message).toBeUndefined()

      await fs.writeFile(
        fixture.codexFile,
        `# ${token}\nmcp_servers = { flowtask = { command = "x" } }\n`,
        'utf8'
      )
      const conflictListed = await listMcpAgents(opts, fixture.env)
      expect(conflictListed.agents[2]?.status).toBe('conflict')
      expect(JSON.stringify(conflictListed.agents[2])).not.toContain(token)
      let message = ''
      try {
        await configureMcpAgent('codex', opts, fixture.env)
      } catch (error) {
        message = (error as Error).message
      }
      expect(message).not.toBe('')
      expect(message).not.toContain(token)

      await fs.writeFile(fixture.codexFile, `# ${token}\n[mcp_servers.flowtask\n`, 'utf8')
      const invalidListed = await listMcpAgents(opts, fixture.env)
      expect(invalidListed.agents[2]?.status).toBe('invalid')
      expect(JSON.stringify(invalidListed.agents[2])).not.toContain(token)
    })
  })

  it('配置输入只接受白名单 Agent 与受支持的传输方式', () => {
    expect(
      ConfigureMcpAgentInputSchema.safeParse({ agent: 'trae-cn', transport: 'stdio' }).success
    ).toBe(true)
    expect(
      ConfigureMcpAgentInputSchema.safeParse({ agent: 'cursor', transport: 'stdio' }).success
    ).toBe(false)
    expect(
      ConfigureMcpAgentInputSchema.safeParse({ agent: 'codex', transport: 'stdio' }).success
    ).toBe(true)
    expect(McpAgentsInputSchema.safeParse({ transport: 'sse' }).success).toBe(false)
  })
})
