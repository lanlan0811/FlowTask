import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
  applyEdits,
  findNodeAtLocation,
  getNodeValue,
  modify,
  parseTree,
  stripComments,
  type Node as JsoncNode,
  type ParseError
} from 'jsonc-parser'
import {
  isMap,
  isSeq,
  parseDocument,
  type Document,
  type Node as YamlNode,
  type ScalarTag,
  type YAMLMap,
  type YAMLSeq
} from 'yaml'
import type {
  McpAgentConfigureResult,
  McpAgentId,
  McpAgentStatus,
  McpAgentView
} from '@flowtask/contracts'
import { FlowTaskError } from '@flowtask/core'
import {
  buildMcpServerConnection,
  type McpConfigOptions,
  type McpServerConnection
} from './mcp-config'

const FLOWTASK_SERVER_NAME = 'flowtask'
const TRAE_USER_DIR = path.join('Trae CN', 'User')
const TRAE_CONFIG_FILE = 'mcp.json'
const DSH_PROFILE_DIR = path.join('profiles', 'desktop')
const DSH_CONFIG_FILE = 'cordis.patch.yml'
const DSH_ROW_ID = 'mcp-server-flowtask'
const DSH_SERVER_PACKAGE = '@deepseek-ai/dsh-mcp-manager/server'
const MAX_CONFIG_BYTES = 4 * 1024 * 1024
const DSH_JS_TAG: ScalarTag = {
  tag: 'tag:yaml.org,2002:js',
  resolve: (value) => value
}

interface AgentInfo {
  name: string
  description: string
}

const AGENT_INFO: Record<McpAgentId, AgentInfo> = {
  'trae-cn': {
    name: 'Trae CN',
    description: '将当前 MCP 写入 Trae CN 的全局 mcp.json'
  },
  dsh: {
    name: 'DSH',
    description: '将当前 MCP 写入 DSH 桌面端的全局配置，并显示在 Connectors 中'
  }
}

type AgentProblemKind = 'invalid' | 'conflict' | 'unavailable' | 'io'

class AgentConfigProblem extends Error {
  constructor(
    readonly kind: AgentProblemKind,
    message: string
  ) {
    super(message)
    this.name = 'AgentConfigProblem'
  }
}

interface AgentPaths {
  trae: {
    path: string
    parentDir: string
  } | null
  dsh: {
    path: string
    parentDir: string
  } | null
}

interface LoadedConfig {
  exists: boolean
  buffer: Buffer | null
  text: string
}

interface ConfigAnalysis {
  status: McpAgentStatus
  message?: string
  candidateText?: string
  disabled?: boolean
}

interface AgentPreparation {
  configPath: string | null
  parentDir: string | null
  available: boolean
  info: AgentInfo
}

interface DshRowScan {
  row: YAMLMap | null
  targetMaps: YAMLMap[]
  conflicts: string[]
}

function resolveAgentPaths(env: NodeJS.ProcessEnv): AgentPaths {
  const appData = env.APPDATA?.trim()
  const home = env.USERPROFILE?.trim() || env.HOME?.trim()
  const dshHome = env.DSH_HOME?.trim()
    ? path.resolve(env.DSH_HOME)
    : home
      ? path.join(path.resolve(home), '.dsh')
      : null
  const traeParent = appData ? path.join(path.resolve(appData), TRAE_USER_DIR) : null
  const dshParent = dshHome ? path.join(dshHome, DSH_PROFILE_DIR) : null
  return {
    trae: traeParent
      ? { path: path.join(traeParent, TRAE_CONFIG_FILE), parentDir: traeParent }
      : null,
    dsh: dshParent
      ? { path: path.join(dshParent, DSH_CONFIG_FILE), parentDir: dshParent }
      : null
  }
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  return typeof (error as { code?: unknown }).code === 'string'
    ? (error as { code: string }).code
    : undefined
}

function isMissingError(error: unknown): boolean {
  return errorCode(error) === 'ENOENT'
}

async function isExistingDirectory(candidate: string): Promise<boolean> {
  try {
    return (await fs.stat(candidate)).isDirectory()
  } catch {
    return false
  }
}

function configProblem(kind: AgentProblemKind, message: string): AgentConfigProblem {
  return new AgentConfigProblem(kind, message)
}

function toFlowTaskError(error: unknown): FlowTaskError {
  if (error instanceof AgentConfigProblem) {
    const code =
      error.kind === 'unavailable'
        ? 'NOT_FOUND'
        : error.kind === 'io'
          ? 'INTERNAL_ERROR'
          : 'STATE_CONFLICT'
    return new FlowTaskError(code, error.message)
  }
  if (error instanceof FlowTaskError) return error
  return new FlowTaskError('INTERNAL_ERROR', 'Agent 配置操作失败，请稍后重试')
}

async function readConfigFile(filePath: string, label: string): Promise<LoadedConfig> {
  let stats
  try {
    stats = await fs.lstat(filePath)
  } catch (error) {
    if (isMissingError(error)) return { exists: false, buffer: null, text: '' }
    throw configProblem('io', `无法读取 ${label} 配置，请检查文件权限`)
  }
  if (stats.isSymbolicLink()) {
    throw configProblem('invalid', `${label} 配置是符号链接，已拒绝写入`)
  }
  if (!stats.isFile()) {
    throw configProblem('invalid', `${label} 配置路径不是普通文件`)
  }
  if (stats.size > MAX_CONFIG_BYTES) {
    throw configProblem('invalid', `${label} 配置文件过大，已拒绝修改`)
  }
  let buffer: Buffer
  try {
    buffer = await fs.readFile(filePath)
  } catch {
    throw configProblem('io', `无法读取 ${label} 配置，请检查文件权限`)
  }
  return { exists: true, buffer, text: buffer.toString('utf8') }
}

async function recheckOriginalFile(filePath: string, original: Buffer | null): Promise<void> {
  let stats
  try {
    stats = await fs.lstat(filePath)
  } catch (error) {
    if (isMissingError(error)) {
      if (original === null) return
      throw new AgentConfigProblem(
        'conflict',
        '配置文件在操作期间被其他程序删除，请重新打开选择器后重试'
      )
    }
    throw configProblem('io', '写入前无法重新读取 Agent 配置，请稍后重试')
  }
  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw configProblem('invalid', 'Agent 配置路径在操作期间变成了链接或目录，已拒绝写入')
  }
  if (original === null) {
    throw new AgentConfigProblem(
      'conflict',
      '配置文件在操作期间被其他程序创建或修改，请重新打开选择器后重试'
    )
  }
  let current: Buffer
  try {
    current = await fs.readFile(filePath)
  } catch {
    throw configProblem('io', '写入前无法重新读取 Agent 配置，请稍后重试')
  }
  if (!current.equals(original)) {
    throw new AgentConfigProblem(
      'conflict',
      '配置文件在操作期间被其他程序修改，请重新打开选择器后重试'
    )
  }
}

export async function writeConfigAtomic(
  filePath: string,
  nextText: string,
  original: Buffer | null
): Promise<void> {
  await recheckOriginalFile(filePath, original)
  const directory = path.dirname(filePath)
  const tempPath = path.join(
    directory,
    `.${path.basename(filePath)}.flowtask-${process.pid}-${randomBytes(6).toString('hex')}.tmp`
  )
  let handle: FileHandle | null = null
  try {
    handle = await fs.open(tempPath, 'wx', 0o600)
    await handle.writeFile(nextText, 'utf8')
    await handle.sync()
    await handle.close()
    handle = null
    await fs.rename(tempPath, filePath)
  } catch (error) {
    if (handle) {
      await handle.close().catch(() => undefined)
    }
    await fs.unlink(tempPath).catch(() => undefined)
    if (error instanceof AgentConfigProblem) throw error
    throw configProblem('io', '写入 Agent 配置失败，原文件未被修改，请稍后重试')
  }
}

function stripBom(text: string): { bom: boolean; body: string } {
  return text.startsWith('\uFEFF') ? { bom: true, body: text.slice(1) } : { bom: false, body: text }
}

function newlineFor(text: string): string {
  return text.includes('\r\n') ? '\r\n' : '\n'
}

function withOriginalLineEndings(text: string, eol: string, bom: boolean): string {
  const normalized = text.replace(/\r?\n/g, eol)
  return `${bom ? '\uFEFF' : ''}${normalized}`
}

function jsoncNodeAt(root: JsoncNode | undefined, segments: string[]): JsoncNode | undefined {
  return root ? findNodeAtLocation(root, segments) : undefined
}

function parseJsonc(text: string): {
  tree: JsoncNode | undefined
  errors: ParseError[]
} {
  const errors: ParseError[] = []
  const tree = parseTree(text, errors, { allowTrailingComma: true })
  return { tree, errors }
}

function jsonEqual(left: unknown, right: unknown): boolean {
  return isDeepStrictEqual(
    JSON.parse(JSON.stringify(left ?? null)),
    JSON.parse(JSON.stringify(right ?? null))
  )
}

function traeEntry(connection: McpServerConnection): Record<string, unknown> {
  if (connection.transport === 'stdio') {
    return {
      command: connection.command,
      args: connection.args,
      env: connection.env
    }
  }
  return {
    url: connection.url,
    headers: connection.headers
  }
}

function validateTraeShape(
  tree: JsoncNode,
  desired: Record<string, unknown>
): { invalid?: string; hasFlowTask: boolean; configured: boolean } {
  if (tree.type !== 'object') return { invalid: '根节点必须是 JSON 对象', hasFlowTask: false, configured: false }
  const servers = jsoncNodeAt(tree, ['mcpServers'])
  if (servers && servers.type !== 'object') {
    return { invalid: 'mcpServers 必须是 JSON 对象', hasFlowTask: false, configured: false }
  }
  const flowtask = jsoncNodeAt(tree, ['mcpServers', FLOWTASK_SERVER_NAME])
  if (!flowtask) return { hasFlowTask: false, configured: false }
  return {
    hasFlowTask: true,
    configured: jsonEqual(getNodeValue(flowtask), desired)
  }
}

function analyzeTraeConfig(
  loaded: LoadedConfig,
  entry: Record<string, unknown>
): ConfigAnalysis {
  if (!loaded.exists) {
    const candidate = `${JSON.stringify({ mcpServers: { [FLOWTASK_SERVER_NAME]: entry } }, null, 2)}\n`
    return { status: 'not_configured', candidateText: candidate }
  }
  const { bom, body } = stripBom(loaded.text)
  const eol = newlineFor(body)
  const parsed = parseJsonc(body)
  const hasDocument = stripComments(body).trim() !== ''
  if (hasDocument && parsed.errors.length > 0) {
    return { status: 'invalid', message: '现有 mcp.json 无法解析，未做任何修改' }
  }
  if (!hasDocument || !parsed.tree) {
    const prefix = body.trim() === '' ? '' : `${body}${body.endsWith('\n') || body.endsWith('\r') ? '' : eol}`
    const json = JSON.stringify(
      { mcpServers: { [FLOWTASK_SERVER_NAME]: entry } },
      null,
      2
    ).replace(/\n/g, eol)
    const candidate = withOriginalLineEndings(`${prefix}${json}${eol}`, eol, bom)
    const parsedCandidate = parseJsonc(stripBom(candidate).body)
    if (parsedCandidate.errors.length > 0 || !parsedCandidate.tree) {
      return { status: 'invalid', message: '现有 mcp.json 无法安全追加配置，未做任何修改' }
    }
    const shape = validateTraeShape(parsedCandidate.tree, entry)
    if (shape.invalid || !shape.configured) {
      return { status: 'invalid', message: '现有 mcp.json 无法安全追加配置，未做任何修改' }
    }
    return {
      status: 'not_configured',
      candidateText: candidate
    }
  }
  const shape = validateTraeShape(parsed.tree, entry)
  if (shape.invalid) return { status: 'invalid', message: `现有 mcp.json 结构无效：${shape.invalid}` }
  if (shape.configured) {
    return { status: 'configured', candidateText: loaded.text }
  }
  const edits = modify(body, ['mcpServers', FLOWTASK_SERVER_NAME], entry, {
    formattingOptions: { insertSpaces: true, tabSize: 2, eol }
  })
  const candidateBody = applyEdits(body, edits)
  const candidate = `${bom ? '\uFEFF' : ''}${candidateBody}`
  const check = parseJsonc(candidateBody)
  if (check.errors.length > 0 || !check.tree) {
    return { status: 'invalid', message: '生成的 mcp.json 校验失败，未做任何修改' }
  }
  const checkShape = validateTraeShape(check.tree, entry)
  if (checkShape.invalid || !checkShape.configured) {
    return { status: 'invalid', message: '生成的 mcp.json 校验失败，未做任何修改' }
  }
  const status: McpAgentStatus = shape.hasFlowTask ? 'outdated' : 'not_configured'
  return {
    status,
    candidateText: candidate,
    message: status === 'outdated' ? '现有 FlowTask 配置与当前设置不一致' : undefined
  }
}

function dshConfig(connection: McpServerConnection): Record<string, unknown> {
  const transport = connection.transport === 'stdio' ? 'stdio' : 'streamable-http'
  const transportFields =
    connection.transport === 'stdio'
      ? { command: connection.command, args: connection.args, env: connection.env }
      : { url: connection.url, headers: connection.headers }
  return {
    serverName: FLOWTASK_SERVER_NAME,
    transport,
    ...transportFields
  }
}

function parseDshDocument(text: string): Document {
  return parseDocument(text, { customTags: [DSH_JS_TAG] })
}

function mapString(map: YAMLMap, key: string): string | undefined {
  const value = map.get(key)
  return typeof value === 'string' ? value : undefined
}

function mapConfig(map: YAMLMap): YAMLMap | undefined {
  const config = map.get('config', true)
  return isMap(config) ? config : undefined
}

function disabledValue(map: YAMLMap): boolean {
  if (!map.has('disabled')) return false
  return map.get('disabled') !== false
}

function scanDshRows(doc: Document): DshRowScan {
  const targetMaps: YAMLMap[] = []
  const targetRows: YAMLMap[] = []
  const conflicts: string[] = []
  const seen = new Set<YAMLMap>()
  const visit = (node: YamlNode | null): void => {
    if (!node) return
    if (isSeq(node)) {
      for (const item of node.items) visit(item as YamlNode)
      return
    }
    if (!isMap(node) || seen.has(node)) return
    seen.add(node)
    for (const pair of node.items) visit(pair.value as YamlNode)
    const id = mapString(node, 'id')
    const name = mapString(node, 'name')
    const config = mapConfig(node)
    const serverName = config ? mapString(config, 'serverName') : undefined
    const isTargetId = id === DSH_ROW_ID
    const isTargetName = name === DSH_SERVER_PACKAGE
    if (isTargetId) {
      targetMaps.push(node)
      if (isTargetName) targetRows.push(node)
      else if (name !== undefined) conflicts.push('同名 FlowTask 行使用了其他插件')
    }
    if (serverName === FLOWTASK_SERVER_NAME && !(isTargetId && isTargetName)) {
      conflicts.push('已存在同名 flowtask MCP 服务器')
    }
    const servers = config?.get('servers', true)
    if (isMap(servers) && servers.has(FLOWTASK_SERVER_NAME) && !isTargetId) {
      conflicts.push('DSH 的 MCP 管理器中已存在 flowtask 服务器')
    }
  }
  visit(doc.contents)
  return {
    row: targetRows.length === 1 ? targetRows[0] ?? null : null,
    targetMaps,
    conflicts: [...new Set(conflicts)].concat(targetRows.length > 1 ? ['存在多个 FlowTask 服务器行'] : [])
  }
}

function allowedTargetOverride(map: YAMLMap): boolean {
  if (map.has('config')) return false
  for (const pair of map.items) {
    const key = typeof pair.key === 'object' && pair.key !== null && 'value' in pair.key
      ? (pair.key as { value?: unknown }).value
      : undefined
    if (key !== 'id' && key !== 'name' && key !== 'disabled') return false
  }
  return true
}

function stripFlowTaskConfig(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value
      .filter((item) => !(typeof item === 'object' && item !== null && (item as { id?: unknown }).id === DSH_ROW_ID))
      .map((item) => stripFlowTaskConfig(item))
      .filter((item) => {
        if (typeof item !== 'object' || item === null) return true
        const record = item as Record<string, unknown>
        const keys = Object.keys(record)
        return !(keys.length === 1 && keys[0] === 'insert' && Array.isArray(record.insert) && record.insert.length === 0)
      })
  }
  if (typeof value === 'object' && value !== null) {
    const result: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      result[key] = stripFlowTaskConfig(item)
    }
    return result
  }
  return value
}

function applyDshRow(
  doc: Document,
  row: YAMLMap,
  connection: McpServerConnection
): void {
  const config = dshConfig(connection)
  let target = mapConfig(row)
  if (!target) {
    target = doc.createNode(config) as YAMLMap
    row.set('config', target)
  } else {
    for (const key of ['command', 'args', 'env', 'cwd', 'url', 'headers', 'oauth']) {
      target.delete(key)
    }
    for (const [key, value] of Object.entries(config)) {
      target.set(key, doc.createNode(value))
    }
  }
}

function buildDshAnalysis(
  loaded: LoadedConfig,
  connection: McpServerConnection
): ConfigAnalysis {
  const hasFile = loaded.exists
  const { bom, body } = stripBom(loaded.text)
  const doc = parseDshDocument(body)
  if (doc.errors.length > 0) {
    return { status: 'invalid', message: '现有 DSH 配置无法解析，未做任何修改' }
  }
  const contents = doc.contents
  if (contents !== null && !isSeq(contents)) {
    return { status: 'invalid', message: '现有 DSH 配置的根节点不是列表，未做任何修改' }
  }
  if (!contents) {
    doc.contents = doc.createNode([
      {
        insert: [
          {
            id: DSH_ROW_ID,
            name: DSH_SERVER_PACKAGE,
            config: dshConfig(connection)
          }
        ]
      }
    ]) as YAMLSeq
    return {
      status: 'not_configured',
      candidateText: withOriginalLineEndings(
        doc.toString({ lineWidth: 0 }),
        newlineFor(body),
        bom
      )
    }
  }
  const beforeDoc = parseDshDocument(body)
  const beforeValues = stripFlowTaskConfig(beforeDoc.toJS())
  const scan = scanDshRows(doc)
  if (scan.conflicts.length > 0) {
    return { status: 'conflict', message: scan.conflicts[0] }
  }
  if (!scan.row) {
    if (scan.targetMaps.length > 0) {
      return {
        status: 'conflict',
        message: 'DSH 中已有 FlowTask 相关的覆盖项，无法确认由本页管理；请先在 DSH 中清理'
      }
    }
    const seq = doc.contents
    if (!isSeq(seq)) {
      return { status: 'invalid', message: '现有 DSH 配置的根节点不是列表，未做任何修改' }
    }
    seq.flow = false
    seq.items.push(
      doc.createNode({
        insert: [
          {
            id: DSH_ROW_ID,
            name: DSH_SERVER_PACKAGE,
            config: dshConfig(connection)
          }
        ]
      }) as YamlNode
    )
  } else {
    const row = scan.row
    for (const targetMap of scan.targetMaps) {
      if (targetMap !== row && !allowedTargetOverride(targetMap)) {
        return {
          status: 'conflict',
          message: 'DSH 中已有 FlowTask 行的覆盖配置，请先在 DSH 中清理后再尝试'
        }
      }
    }
    applyDshRow(doc, row, connection)
  }
  const disabled = scan.targetMaps.some((targetMap) => disabledValue(targetMap))
  for (const targetMap of scan.targetMaps) {
    if (disabledValue(targetMap)) targetMap.set('disabled', false)
  }
  const serialized = doc.toString({ lineWidth: 0 })
  const candidateText = withOriginalLineEndings(serialized, newlineFor(body), bom)
  const candidateDoc = parseDshDocument(stripBom(candidateText).body)
  if (candidateDoc.errors.length > 0) {
    return { status: 'invalid', message: '生成的 DSH 配置校验失败，未做任何修改' }
  }
  const afterScan = scanDshRows(candidateDoc)
  if (
    afterScan.conflicts.length > 0 ||
    !afterScan.row ||
    afterScan.targetMaps.some(
      (targetMap) => targetMap !== afterScan.row && !allowedTargetOverride(targetMap)
    )
  ) {
    return { status: 'invalid', message: '生成的 DSH 配置校验失败，未做任何修改' }
  }
  const afterValues = stripFlowTaskConfig(candidateDoc.toJS())
  if (!isDeepStrictEqual(beforeValues, afterValues)) {
    return { status: 'invalid', message: 'DSH 配置校验发现无关内容发生变化，已拒绝修改' }
  }
  if (!hasFile) {
    return { status: 'not_configured', candidateText, disabled }
  }
  if (scan.row === null) {
    return { status: 'not_configured', candidateText, disabled }
  }
  if (disabled) {
    return { status: 'disabled', candidateText, message: 'FlowTask 服务器在 DSH 中处于停用状态', disabled }
  }
  const status: McpAgentStatus = candidateText === loaded.text ? 'configured' : 'outdated'
  return {
    status,
    candidateText,
    message: status === 'outdated' ? '现有 FlowTask 配置与当前设置不一致' : undefined
  }
}

function validateTraeBeforeWrite(
  connection: McpServerConnection,
  agent: McpAgentId
): void {
  if (
    agent === 'trae-cn' &&
    connection.transport === 'stdio' &&
    /\s/.test(connection.command)
  ) {
    throw configProblem(
      'invalid',
      'Trae CN 的 stdio 命令路径包含空格；请切换到 Streamable HTTP 配置后重试'
    )
  }
}

async function buildAnalysis(
  agent: McpAgentId,
  loaded: LoadedConfig,
  connection: McpServerConnection
): Promise<ConfigAnalysis> {
  if (agent === 'trae-cn') {
    return analyzeTraeConfig(loaded, traeEntry(connection))
  }
  return buildDshAnalysis(loaded, connection)
}

async function preflightAgent(
  agent: McpAgentId,
  env: NodeJS.ProcessEnv
): Promise<AgentPreparation> {
  const paths = resolveAgentPaths(env)
  const target = agent === 'trae-cn' ? paths.trae : paths.dsh
  const info = AGENT_INFO[agent]
  if (!target) {
    return { configPath: null, parentDir: null, available: false, info }
  }
  return {
    configPath: target.path,
    parentDir: target.parentDir,
    available: await isExistingDirectory(target.parentDir),
    info
  }
}

async function readAgentConfig(agent: McpAgentId, configPath: string): Promise<LoadedConfig> {
  return readConfigFile(configPath, AGENT_INFO[agent].name)
}

function unavailableMessage(agent: McpAgentId): string {
  return agent === 'trae-cn'
    ? '未检测到 Trae CN 的用户配置目录，请先安装并启动一次 Trae CN'
    : '未检测到 DSH Desktop 的用户 profile，请先安装并启动一次 DSH'
}

function withUnsupportedTraeMessage(
  agent: McpAgentId,
  connection: McpServerConnection,
  message: string | undefined
): string | undefined {
  if (
    agent === 'trae-cn' &&
    connection.transport === 'stdio' &&
    /\s/.test(connection.command)
  ) {
    const warning = 'Trae CN 的 stdio 命令路径包含空格，请切换到 Streamable HTTP 后配置'
    return message ? `${message}；${warning}` : warning
  }
  return message
}

function viewFor(
  agent: McpAgentId,
  preparation: AgentPreparation,
  info: AgentInfo,
  analysis: ConfigAnalysis | null
): McpAgentView {
  const base: McpAgentView = {
    id: agent,
    name: info.name,
    description: info.description,
    configPath: preparation.configPath ?? '',
    available: preparation.available,
    status: preparation.available ? analysis?.status ?? 'invalid' : 'unavailable'
  }
  const message = preparation.available ? analysis?.message : unavailableMessage(agent)
  return message ? { ...base, message } : base
}

export async function listMcpAgents(
  options: McpConfigOptions,
  env: NodeJS.ProcessEnv = process.env
): Promise<{ agents: McpAgentView[] }> {
  const connection = buildMcpServerConnection(options)
  const agents: McpAgentView[] = []
  for (const agent of ['trae-cn', 'dsh'] as const) {
    const preparation = await preflightAgent(agent, env)
    if (!preparation.available || !preparation.configPath) {
      agents.push(viewFor(agent, preparation, preparation.info, null))
      continue
    }
    try {
      const loaded = await readAgentConfig(agent, preparation.configPath)
      const analysis = await buildAnalysis(agent, loaded, connection)
      analysis.message = withUnsupportedTraeMessage(agent, connection, analysis.message)
      agents.push(viewFor(agent, preparation, preparation.info, analysis))
    } catch (error) {
      const message =
        error instanceof AgentConfigProblem
          ? error.message
          : '读取 Agent 配置失败，请检查文件权限'
      agents.push(viewFor(agent, preparation, preparation.info, { status: 'invalid', message }))
    }
  }
  return { agents }
}

export async function configureMcpAgent(
  agent: McpAgentId,
  options: McpConfigOptions,
  env: NodeJS.ProcessEnv = process.env
): Promise<McpAgentConfigureResult> {
  const connection = buildMcpServerConnection(options)
  const preparation = await preflightAgent(agent, env)
  if (!preparation.available || !preparation.configPath) {
    throw new FlowTaskError('NOT_FOUND', unavailableMessage(agent))
  }
  try {
    validateTraeBeforeWrite(connection, agent)
    const loaded = await readAgentConfig(agent, preparation.configPath)
    const analysis = await buildAnalysis(agent, loaded, connection)
    if (analysis.status === 'invalid' || analysis.status === 'conflict') {
      throw configProblem(analysis.status, analysis.message ?? 'Agent 配置无法确认，未做任何修改')
    }
    const candidate = analysis.candidateText
    if (candidate === undefined) {
      throw configProblem('invalid', '未能生成 Agent 配置，未做任何修改')
    }
    if (candidate !== loaded.text) {
      await writeConfigAtomic(preparation.configPath, candidate, loaded.buffer)
    }
    const notice =
      candidate === loaded.text
        ? `${preparation.info.name} 配置已是最新，无需修改`
        : agent === 'trae-cn'
          ? `已写入 Trae CN 配置。请完全退出并重启 Trae CN 后生效`
          : `已写入 DSH 配置。DSH 会监听 profile 配置；若 MCP 工具未出现，请重启 DSH`
    return {
      agent,
      transport: options.transport,
      configPath: preparation.configPath,
      notice
    }
  } catch (error) {
    throw toFlowTaskError(error)
  }
}
