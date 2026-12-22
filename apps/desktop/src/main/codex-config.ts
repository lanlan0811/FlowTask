import { isDeepStrictEqual } from 'node:util'
import type { McpAgentStatus } from '@flowtask/contracts'
import { getStaticTOMLValue, parseTOML, type AST } from 'toml-eslint-parser'
import type { McpServerConnection } from './mcp-config'

const FLOWTASK_SERVER = 'flowtask'
const SERVER_PATH = ['mcp_servers', FLOWTASK_SERVER] as const

// Codex 官方配置参考中只适用于某一种传输方式的字段。切换传输方式时必须清理，
// 否则条目会同时带有 stdio 与 HTTP 的字段，Codex 启动时会拒绝整份配置。
const STDIO_FIELDS = new Set(['command', 'args', 'env', 'env_vars', 'cwd'])
const HTTP_FIELDS = new Set([
  'url',
  'auth',
  'oauth',
  'bearer_token_env_var',
  'http_headers',
  'http_headers_helper',
  'env_http_headers',
  'scopes',
  'oauth_resource'
])

const TOML_BARE_KEY = /^[A-Za-z0-9_-]+$/

export interface CodexConfigAnalysis {
  status: Exclude<McpAgentStatus, 'unavailable'>
  message?: string
  candidateText?: string
  disabled?: boolean
}

interface ParsedDocument {
  body: string
  hasBom: boolean
  eol: string
  program: AST.TOMLProgram
  value: Record<string, unknown>
}

interface EntryModel {
  shape: 'table' | 'inline'
  mainTable: AST.TOMLTable | null
  inlineKv: AST.TOMLKeyValue | null
  subTables: AST.TOMLTable[]
  fields: Map<string, AST.TOMLKeyValue>
}

interface ScanResult {
  conflict?: string
  entry: EntryModel | null
}

interface TextEdit {
  start: number
  end: number
  text: string
}

const INVALID_ENTRY_TYPE = '现有 Codex config.toml 的 mcp_servers.flowtask 不是 TOML 表，未做任何修改'
const GENERATED_FAILED = '生成的 Codex 配置校验失败，未做任何修改'
const SEMANTIC_CHANGED = 'Codex 配置校验发现无关内容发生变化，已拒绝修改'

function isRecordLike(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasOwn(value: unknown, key: string): boolean {
  return isRecordLike(value) && Object.prototype.hasOwnProperty.call(value, key)
}

function ownValue(value: unknown, key: string): unknown {
  return hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined
}

function keySegmentName(node: AST.TOMLBare | AST.TOMLQuoted): string {
  return node.type === 'TOMLBare' ? node.name : node.value
}

function keyNames(key: AST.TOMLKey): string[] {
  return key.keys.map(keySegmentName)
}

function samePath(path: readonly (string | number)[], expected: readonly string[]): boolean {
  return path.length === expected.length && expected.every((part, index) => path[index] === part)
}

function pathStartsWith(path: readonly (string | number)[], prefix: readonly string[]): boolean {
  return path.length >= prefix.length && prefix.every((part, index) => path[index] === part)
}

function parseDocument(text: string): { ok: true; doc: ParsedDocument } | { ok: false; message: string } {
  const hasBom = text.charCodeAt(0) === 0xfeff
  const body = hasBom ? text.slice(1) : text
  const eol = body.includes('\r\n') ? '\r\n' : '\n'
  try {
    const program = parseTOML(body)
    const value = getStaticTOMLValue(program) as Record<string, unknown>
    return { ok: true, doc: { body, hasBom, eol, program, value } }
  } catch (error) {
    const line = (error as { lineNumber?: unknown }).lineNumber
    const suffix = typeof line === 'number' && Number.isInteger(line) && line > 0 ? `（第 ${line} 行）` : ''
    return {
      ok: false,
      message: `现有 Codex config.toml 无法解析${suffix}，未做任何修改`
    }
  }
}

function scanProgram(program: AST.TOMLProgram): ScanResult {
  const top = program.body[0]
  const tables: AST.TOMLTable[] = []
  const rootValues: AST.TOMLKeyValue[] = []
  for (const node of top.body) {
    if (node.type === 'TOMLTable') tables.push(node)
    else if (node.type === 'TOMLKeyValue') rootValues.push(node)
  }

  for (const table of tables) {
    if (table.kind === 'array' && pathStartsWith(table.resolvedKey, ['mcp_servers'])) {
      return {
        conflict: 'Codex 配置使用数组表定义 FlowTask/MCP，无法安全局部修改，未做任何修改',
        entry: null
      }
    }
  }

  const inlineCandidates: AST.TOMLKeyValue[] = []
  let conflict: string | undefined
  const inspectKeyValue = (kv: AST.TOMLKeyValue, parent: AST.TOMLTable | null): void => {
    const names = keyNames(kv.key)
    const parentPath = parent ? parent.resolvedKey : []
    const path = [...parentPath, ...names]

    if (
      parent === null &&
      names.length === 1 &&
      names[0] === 'mcp_servers' &&
      kv.value.type === 'TOMLInlineTable'
    ) {
      conflict =
        'Codex 配置中的 mcp_servers 以内联表定义，无法安全局部修改，未做任何修改'
      return
    }

    if (
      parent !== null &&
      samePath(parent.resolvedKey, ['mcp_servers']) &&
      names.length === 1 &&
      names[0] === FLOWTASK_SERVER
    ) {
      inlineCandidates.push(kv)
      return
    }

    if (pathStartsWith(path, SERVER_PATH)) {
      const withinEntry = parent !== null && pathStartsWith(parent.resolvedKey, SERVER_PATH)
      if (!withinEntry || names.length > 1) {
        conflict =
          'Codex 配置中的 FlowTask 条目使用了 dotted assignment 或其他无法安全局部修改的写法，未做任何修改'
      }
    }
  }

  for (const kv of rootValues) {
    inspectKeyValue(kv, null)
    if (conflict) return { conflict, entry: null }
  }
  for (const table of tables) {
    for (const kv of table.body) {
      inspectKeyValue(kv, table)
      if (conflict) return { conflict, entry: null }
    }
  }

  const mainTables = tables.filter((table) => samePath(table.resolvedKey, SERVER_PATH))
  const subTables = tables.filter(
    (table) =>
      pathStartsWith(table.resolvedKey, SERVER_PATH) && table.resolvedKey.length > SERVER_PATH.length
  )
  if (mainTables.length > 1 || inlineCandidates.length > 1) {
    return { conflict: 'Codex 配置中存在多个 FlowTask 条目，无法安全局部修改', entry: null }
  }
  const mainTable = mainTables[0] ?? null
  const inlineKv = inlineCandidates[0] ?? null
  if (mainTable && inlineKv) {
    return { conflict: 'Codex 配置中同时出现 FlowTask 的表与内联表定义，未做任何修改', entry: null }
  }
  if (inlineKv && subTables.length > 0) {
    return { conflict: 'Codex 配置中的 FlowTask 内联表带有子表，无法安全局部修改', entry: null }
  }
  if (!mainTable && !inlineKv && subTables.length === 0) return { entry: null }

  const fields = new Map<string, AST.TOMLKeyValue>()
  if (inlineKv) {
    if (inlineKv.value.type === 'TOMLInlineTable') {
      for (const kv of inlineKv.value.body) {
        const names = keyNames(kv.key)
        if (names.length !== 1) {
          return {
            conflict: 'Codex 配置中的 FlowTask 内联表使用了 dotted assignment，未做任何修改',
            entry: null
          }
        }
        fields.set(names[0]!, kv)
      }
    }
    return {
      entry: { shape: 'inline', mainTable: null, inlineKv, subTables: [], fields }
    }
  }
  if (mainTable) {
    for (const kv of mainTable.body) {
      fields.set(keyNames(kv.key)[0]!, kv)
    }
  }
  return { entry: { shape: 'table', mainTable, inlineKv: null, subTables, fields } }
}

function subTablesNamed(model: EntryModel, name: string): AST.TOMLTable[] {
  return model.subTables.filter(
    (table) => table.resolvedKey.length >= SERVER_PATH.length + 1 && table.resolvedKey[2] === name
  )
}

function stringArrayFromNode(node: AST.TOMLArray): string[] | null {
  const result: string[] = []
  for (const element of node.elements) {
    if (element.type !== 'TOMLValue' || element.kind !== 'string') return null
    result.push(element.value)
  }
  return result
}

function sameStringArray(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

function stringMapFromInline(node: AST.TOMLInlineTable): Map<string, string> | null {
  const values = new Map<string, string>()
  for (const kv of node.body) {
    const names = keyNames(kv.key)
    if (names.length !== 1) return null
    if (kv.value.type !== 'TOMLValue' || kv.value.kind !== 'string') return null
    values.set(names[0]!, kv.value.value)
  }
  return values
}

function stringMapFromTable(table: AST.TOMLTable): Map<string, string> | null {
  const values = new Map<string, string>()
  for (const kv of table.body) {
    const names = keyNames(kv.key)
    if (names.length !== 1) return null
    if (kv.value.type !== 'TOMLValue' || kv.value.kind !== 'string') return null
    values.set(names[0]!, kv.value.value)
  }
  return values
}

type MapFieldInspection =
  | { kind: 'absent' }
  | { kind: 'invalid'; message: string }
  | { kind: 'inline'; kv: AST.TOMLKeyValue; node: AST.TOMLInlineTable; values: Map<string, string> }
  | { kind: 'table'; table: AST.TOMLTable; values: Map<string, string> }

function inspectMapField(model: EntryModel, field: string): MapFieldInspection {
  const direct = model.fields.get(field)
  const subtables = subTablesNamed(model, field)
  if (direct && subtables.length > 0) {
    return { kind: 'invalid', message: `Codex 配置中的 FlowTask.${field} 定义重复，未做任何修改` }
  }
  if (direct) {
    if (direct.value.type !== 'TOMLInlineTable') {
      return {
        kind: 'invalid',
        message: `现有 Codex config.toml 中 FlowTask 的 ${field} 必须是 TOML 表，未做任何修改`
      }
    }
    const values = stringMapFromInline(direct.value)
    if (!values) {
      return {
        kind: 'invalid',
        message: `现有 Codex config.toml 中 FlowTask 的 ${field} 必须是字符串映射，未做任何修改`
      }
    }
    return { kind: 'inline', kv: direct, node: direct.value, values }
  }
  if (subtables.length > 0) {
    if (subtables.length !== 1) {
      return {
        kind: 'invalid',
        message: `现有 Codex config.toml 中 FlowTask 的 ${field} 子表结构无效，未做任何修改`
      }
    }
    const table = subtables[0]!
    if (table.kind !== 'standard' || table.resolvedKey.length !== SERVER_PATH.length + 1) {
      return {
        kind: 'invalid',
        message: `现有 Codex config.toml 中 FlowTask 的 ${field} 必须是字符串映射，未做任何修改`
      }
    }
    const values = stringMapFromTable(table)
    if (!values) {
      return {
        kind: 'invalid',
        message: `现有 Codex config.toml 中 FlowTask 的 ${field} 必须是字符串映射，未做任何修改`
      }
    }
    return { kind: 'table', table, values }
  }
  return { kind: 'absent' }
}

type EntryFieldInspection =
  | { ok: true; disabled: boolean; requiredMatch: boolean; leftover: boolean }
  | { ok: false; message: string }

function inspectEntryFields(model: EntryModel, connection: McpServerConnection): EntryFieldInspection {
  const stdio = connection.transport === 'stdio'

  if (subTablesNamed(model, 'enabled').length > 0) {
    return {
      ok: false,
      message: '现有 Codex config.toml 中 FlowTask 的 enabled 必须是布尔值，未做任何修改'
    }
  }
  const enabledKv = model.fields.get('enabled')
  let disabled = false
  if (enabledKv) {
    if (enabledKv.value.type !== 'TOMLValue' || enabledKv.value.kind !== 'boolean') {
      return {
        ok: false,
        message: '现有 Codex config.toml 中 FlowTask 的 enabled 必须是布尔值，未做任何修改'
      }
    }
    disabled = enabledKv.value.value === false
  }

  const otherFields = stdio ? HTTP_FIELDS : STDIO_FIELDS
  let leftover = false
  for (const name of otherFields) {
    if (model.fields.has(name) || subTablesNamed(model, name).length > 0) {
      leftover = true
      break
    }
  }

  let requiredMatch = true

  if (stdio) {
    if (subTablesNamed(model, 'command').length > 0) {
      return {
        ok: false,
        message: '现有 Codex config.toml 中 FlowTask 的 command 必须是字符串，未做任何修改'
      }
    }
    const commandKv = model.fields.get('command')
    if (!commandKv) requiredMatch = false
    else if (commandKv.value.type !== 'TOMLValue' || commandKv.value.kind !== 'string') {
      return {
        ok: false,
        message: '现有 Codex config.toml 中 FlowTask 的 command 必须是字符串，未做任何修改'
      }
    } else if (commandKv.value.value !== connection.command) requiredMatch = false

    if (subTablesNamed(model, 'args').length > 0) {
      return {
        ok: false,
        message: '现有 Codex config.toml 中 FlowTask 的 args 必须是字符串数组，未做任何修改'
      }
    }
    const argsKv = model.fields.get('args')
    if (!argsKv) requiredMatch = false
    else if (argsKv.value.type !== 'TOMLArray') {
      return {
        ok: false,
        message: '现有 Codex config.toml 中 FlowTask 的 args 必须是字符串数组，未做任何修改'
      }
    } else {
      const args = stringArrayFromNode(argsKv.value)
      if (!args) {
        return {
          ok: false,
          message: '现有 Codex config.toml 中 FlowTask 的 args 必须是字符串数组，未做任何修改'
        }
      }
      if (!sameStringArray(args, connection.args)) requiredMatch = false
    }

    const env = inspectMapField(model, 'env')
    if (env.kind === 'invalid') return { ok: false, message: env.message }
    if (env.kind === 'absent') requiredMatch = false
    else {
      for (const [key, value] of Object.entries(connection.env)) {
        if (env.values.get(key) !== value) requiredMatch = false
      }
    }
  } else {
    if (subTablesNamed(model, 'url').length > 0) {
      return {
        ok: false,
        message: '现有 Codex config.toml 中 FlowTask 的 url 必须是字符串，未做任何修改'
      }
    }
    const urlKv = model.fields.get('url')
    if (!urlKv) requiredMatch = false
    else if (urlKv.value.type !== 'TOMLValue' || urlKv.value.kind !== 'string') {
      return {
        ok: false,
        message: '现有 Codex config.toml 中 FlowTask 的 url 必须是字符串，未做任何修改'
      }
    } else if (urlKv.value.value !== connection.url) requiredMatch = false

    const headers = inspectMapField(model, 'http_headers')
    if (headers.kind === 'invalid') return { ok: false, message: headers.message }
    if (headers.kind === 'absent') requiredMatch = false
    else {
      for (const [key, value] of Object.entries(connection.headers)) {
        if (headers.values.get(key) !== value) requiredMatch = false
      }
    }
  }

  return { ok: true, disabled, requiredMatch, leftover }
}

type InspectResult =
  | { ok: false; status: 'invalid' | 'conflict'; message: string }
  | {
      ok: true
      doc: ParsedDocument
      model: EntryModel | null
      disabled: boolean
      requiredMatch: boolean
      leftover: boolean
    }

function inspectDocument(text: string, connection: McpServerConnection): InspectResult {
  const parsed = parseDocument(text)
  if (!parsed.ok) return { ok: false, status: 'invalid', message: parsed.message }
  const doc = parsed.doc
  const scan = scanProgram(doc.program)
  if (scan.conflict) return { ok: false, status: 'conflict', message: scan.conflict }

  if (hasOwn(doc.value, 'mcp_servers') && !isRecordLike(doc.value.mcp_servers)) {
    return {
      ok: false,
      status: 'invalid',
      message: '现有 Codex config.toml 的 mcp_servers 不是 TOML 表，未做任何修改'
    }
  }
  const servers = ownValue(doc.value, 'mcp_servers')
  const model = scan.entry
  if (!model) {
    if (hasOwn(servers, FLOWTASK_SERVER)) {
      return {
        ok: false,
        status: 'conflict',
        message: 'Codex 配置中的 FlowTask 条目形态无法安全识别，未做任何修改'
      }
    }
    return { ok: true, doc, model: null, disabled: false, requiredMatch: false, leftover: false }
  }
  if (!hasOwn(servers, FLOWTASK_SERVER) || !isRecordLike(ownValue(servers, FLOWTASK_SERVER))) {
    return { ok: false, status: 'invalid', message: INVALID_ENTRY_TYPE }
  }
  if (model.inlineKv && model.inlineKv.value.type !== 'TOMLInlineTable') {
    return { ok: false, status: 'invalid', message: INVALID_ENTRY_TYPE }
  }
  const inspected = inspectEntryFields(model, connection)
  if (!inspected.ok) return { ok: false, status: 'invalid', message: inspected.message }
  return {
    ok: true,
    doc,
    model,
    disabled: inspected.disabled,
    requiredMatch: inspected.requiredMatch,
    leftover: inspected.leftover
  }
}

function tomlString(value: string): string {
  let out = '"'
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    switch (code) {
      case 0x08:
        out += '\\b'
        break
      case 0x09:
        out += '\\t'
        break
      case 0x0a:
        out += '\\n'
        break
      case 0x0c:
        out += '\\f'
        break
      case 0x0d:
        out += '\\r'
        break
      case 0x22:
        out += '\\"'
        break
      case 0x5c:
        out += '\\\\'
        break
      default: {
        if (code < 0x20 || code === 0x7f) {
          out += `\\u${code.toString(16).padStart(4, '0').toUpperCase()}`
        } else if (code >= 0xd800 && code <= 0xdbff) {
          const next = value.charCodeAt(index + 1)
          if (next >= 0xdc00 && next <= 0xdfff) {
            out += value[index]! + value[index + 1]!
            index += 1
          } else {
            out += `\\u${code.toString(16).padStart(4, '0').toUpperCase()}`
          }
        } else if (code >= 0xdc00 && code <= 0xdfff) {
          out += `\\u${code.toString(16).padStart(4, '0').toUpperCase()}`
        } else {
          out += value[index]!
        }
      }
    }
  }
  return `${out}"`
}

function tomlKey(name: string): string {
  return TOML_BARE_KEY.test(name) ? name : tomlString(name)
}

function tomlStringArray(values: readonly string[]): string {
  return `[${values.map(tomlString).join(', ')}]`
}

function inlineStringMap(values: Record<string, string>): string {
  return formatInlineEntries(
    Object.entries(values).map(([key, value]) => `${tomlKey(key)} = ${tomlString(value)}`)
  )
}

function formatInlineEntries(entries: readonly string[]): string {
  return entries.length === 0 ? '{}' : `{ ${entries.join(', ')} }`
}

function mergeInlineStringMap(
  text: string,
  node: AST.TOMLInlineTable,
  required: Record<string, string>
): string {
  const entries: string[] = []
  const seen = new Set<string>()
  for (const kv of node.body) {
    const name = keyNames(kv.key)[0]!
    if (Object.prototype.hasOwnProperty.call(required, name)) {
      entries.push(`${tomlKey(name)} = ${tomlString(required[name]!)}`)
      seen.add(name)
    } else {
      entries.push(text.slice(kv.range[0], kv.range[1]))
    }
  }
  for (const [key, value] of Object.entries(required)) {
    if (!seen.has(key)) entries.push(`${tomlKey(key)} = ${tomlString(value)}`)
  }
  return formatInlineEntries(entries)
}

function lineStartIndex(text: string, index: number): number {
  const previous = text.lastIndexOf('\n', Math.max(0, index - 1))
  return previous < 0 ? 0 : previous + 1
}

function lineEndIndex(text: string, index: number): number {
  const next = text.indexOf('\n', index)
  return next < 0 ? text.length : next + 1
}

function deleteKeyValueLineEdit(text: string, kv: AST.TOMLKeyValue): TextEdit {
  return {
    start: lineStartIndex(text, kv.range[0]),
    end: lineEndIndex(text, kv.range[1]),
    text: ''
  }
}

function deleteTableBlockEdit(text: string, table: AST.TOMLTable): TextEdit {
  return {
    start: lineStartIndex(text, table.range[0]),
    end: lineEndIndex(text, table.range[1]),
    text: ''
  }
}

function insertAfterLineEdit(
  text: string,
  anchorOffset: number,
  lines: readonly string[],
  eol: string
): TextEdit {
  const index = lineEndIndex(text, anchorOffset)
  let payload = lines.map((line) => `${line}${eol}`).join('')
  if (index === text.length && index > 0 && text.charCodeAt(index - 1) !== 0x0a) {
    payload = `${eol}${payload}`
  }
  return { start: index, end: index, text: payload }
}

function insertTableLinesEdit(
  text: string,
  table: AST.TOMLTable,
  lines: readonly string[],
  eol: string
): TextEdit {
  const last = table.body[table.body.length - 1]
  const anchor = last ? last.range[1] : table.range[1]
  return insertAfterLineEdit(text, anchor, lines, eol)
}

function appendBlockEdit(text: string, lines: readonly string[], eol: string): TextEdit {
  let prefix = ''
  if (text.length > 0) {
    if (!text.endsWith('\n')) prefix += eol
    if (!/(?:\r?\n){2}$/.test(text)) prefix += eol
  }
  const block = lines.map((line) => `${line}${eol}`).join('')
  return { start: text.length, end: text.length, text: `${prefix}${block}` }
}

function applyTextEdits(source: string, edits: readonly TextEdit[]): string {
  const sorted = [...edits].sort((left, right) => left.start - right.start || left.end - right.end)
  let out = ''
  let cursor = 0
  for (const edit of sorted) {
    if (edit.start < cursor || edit.end < edit.start || edit.end > source.length) {
      throw new Error('Invalid TOML edit range')
    }
    out += source.slice(cursor, edit.start) + edit.text
    cursor = edit.end
  }
  return out + source.slice(cursor)
}

function newEntryBlock(connection: McpServerConnection): string[] {
  if (connection.transport === 'stdio') {
    return [
      '[mcp_servers.flowtask]',
      `command = ${tomlString(connection.command)}`,
      `args = ${tomlStringArray(connection.args)}`,
      `env = ${inlineStringMap(connection.env)}`
    ]
  }
  return [
    '[mcp_servers.flowtask]',
    `url = ${tomlString(connection.url)}`,
    `http_headers = ${inlineStringMap(connection.headers)}`
  ]
}

function buildTableCandidateBody(
  doc: ParsedDocument,
  model: EntryModel,
  connection: McpServerConnection
): string {
  const body = doc.body
  const eol = doc.eol
  const edits: TextEdit[] = []
  const missingMain: string[] = []
  const stdio = connection.transport === 'stdio'
  const otherFields = stdio ? HTTP_FIELDS : STDIO_FIELDS
  const canonicalizedKeys = new Set<number>()
  const canonicalizedTableKeys = new Set<number>()

  const valueAsString = (kv: AST.TOMLKeyValue): string | null =>
    kv.value.type === 'TOMLValue' && kv.value.kind === 'string' ? kv.value.value : null

  const canonicalizeKey = (kv: AST.TOMLKeyValue, canonical: string): void => {
    if (canonicalizedKeys.has(kv.key.range[0])) return
    canonicalizedKeys.add(kv.key.range[0])
    if (body.slice(kv.key.range[0], kv.key.range[1]) !== canonical) {
      edits.push({ start: kv.key.range[0], end: kv.key.range[1], text: canonical })
    }
  }

  const canonicalizeTableKey = (table: AST.TOMLTable): void => {
    if (canonicalizedTableKeys.has(table.key.range[0])) return
    canonicalizedTableKeys.add(table.key.range[0])
    const canonical = table.resolvedKey.map(String).join('.')
    if (body.slice(table.key.range[0], table.key.range[1]) !== canonical) {
      edits.push({ start: table.key.range[0], end: table.key.range[1], text: canonical })
    }
  }

  const setLiteral = (kv: AST.TOMLKeyValue, canonicalKey: string, literal: string): void => {
    canonicalizeKey(kv, canonicalKey)
    if (body.slice(kv.value.range[0], kv.value.range[1]) !== literal) {
      edits.push({ start: kv.value.range[0], end: kv.value.range[1], text: literal })
    }
  }

  const syncString = (name: string, desired: string): void => {
    const kv = model.fields.get(name)
    if (!kv) {
      missingMain.push(`${name} = ${tomlString(desired)}`)
      return
    }
    if (valueAsString(kv) === desired) return
    setLiteral(kv, name, tomlString(desired))
  }

  const syncArgs = (desired: readonly string[]): void => {
    const kv = model.fields.get('args')
    if (!kv) {
      missingMain.push(`args = ${tomlStringArray(desired)}`)
      return
    }
    const current = kv.value.type === 'TOMLArray' ? stringArrayFromNode(kv.value) : null
    if (current !== null && sameStringArray(current, desired)) return
    setLiteral(kv, 'args', tomlStringArray(desired))
  }

  const syncMap = (name: string, desired: Record<string, string>): void => {
    const inspection = inspectMapField(model, name)
    if (inspection.kind === 'absent') {
      missingMain.push(`${name} = ${inlineStringMap(desired)}`)
      return
    }
    if (inspection.kind === 'invalid') throw new Error(inspection.message)
    let allMatch = true
    for (const [key, value] of Object.entries(desired)) {
      if (inspection.values.get(key) !== value) {
        allMatch = false
        break
      }
    }
    if (allMatch) return
    if (inspection.kind === 'inline') {
      canonicalizeKey(inspection.kv, name)
      edits.push({
        start: inspection.node.range[0],
        end: inspection.node.range[1],
        text: mergeInlineStringMap(body, inspection.node, desired)
      })
      return
    }
    const table = inspection.table
    const missing: string[] = []
    for (const [key, value] of Object.entries(desired)) {
      const keyKv = table.body.find(
        (item) => keyNames(item.key).length === 1 && keyNames(item.key)[0] === key
      )
      if (!keyKv) {
        missing.push(`${tomlKey(key)} = ${tomlString(value)}`)
      } else if (valueAsString(keyKv) !== value) {
        setLiteral(keyKv, tomlKey(key), tomlString(value))
      }
    }
    if (missing.length > 0) edits.push(insertTableLinesEdit(body, table, missing, eol))
  }

  if (stdio) {
    syncString('command', connection.command)
    syncArgs(connection.args)
    syncMap('env', connection.env)
    for (const name of ['command', 'args', 'env']) {
      const kv = model.fields.get(name)
      if (kv) canonicalizeKey(kv, name)
    }
  } else {
    syncString('url', connection.url)
    syncMap('http_headers', connection.headers)
    for (const name of ['url', 'http_headers']) {
      const kv = model.fields.get(name)
      if (kv) canonicalizeKey(kv, name)
    }
  }
  if (model.mainTable) canonicalizeTableKey(model.mainTable)
  for (const name of stdio ? ['env'] : ['http_headers']) {
    const inspection = inspectMapField(model, name)
    if (inspection.kind === 'table') canonicalizeTableKey(inspection.table)
  }

  for (const name of otherFields) {
    const kv = model.fields.get(name)
    if (kv) edits.push(deleteKeyValueLineEdit(body, kv))
    for (const table of subTablesNamed(model, name)) {
      edits.push(deleteTableBlockEdit(body, table))
    }
  }

  const enabledKv = model.fields.get('enabled')
  if (
    enabledKv &&
    enabledKv.value.type === 'TOMLValue' &&
    enabledKv.value.kind === 'boolean' &&
    enabledKv.value.value === false
  ) {
    setLiteral(enabledKv, 'enabled', 'true')
  } else if (enabledKv) {
    canonicalizeKey(enabledKv, 'enabled')
  }

  if (missingMain.length > 0) {
    if (model.mainTable) {
      edits.push(insertTableLinesEdit(body, model.mainTable, missingMain, eol))
    } else {
      edits.push(
        appendBlockEdit(body, ['[mcp_servers.flowtask]', ...missingMain], eol)
      )
    }
  }
  return applyTextEdits(body, edits)
}

function buildInlineCandidateBody(
  doc: ParsedDocument,
  model: EntryModel,
  connection: McpServerConnection
): string {
  const body = doc.body
  const inlineKv = model.inlineKv!
  const node = inlineKv.value as AST.TOMLInlineTable
  const stdio = connection.transport === 'stdio'
  const otherFields = stdio ? HTTP_FIELDS : STDIO_FIELDS
  const entries: string[] = []
  const present = new Set(model.fields.keys())

  const sliceOf = (kv: AST.TOMLKeyValue): string => body.slice(kv.range[0], kv.range[1])
  const valueSliceOf = (kv: AST.TOMLKeyValue): string => body.slice(kv.value.range[0], kv.value.range[1])
  const valueAsString = (kv: AST.TOMLKeyValue): string | null =>
    kv.value.type === 'TOMLValue' && kv.value.kind === 'string' ? kv.value.value : null

  for (const kv of node.body) {
    const name = keyNames(kv.key)[0]!
    if (otherFields.has(name)) continue
    if (name === 'enabled') {
      if (
        kv.value.type === 'TOMLValue' &&
        kv.value.kind === 'boolean' &&
        kv.value.value === false
      ) {
        entries.push('enabled = true')
      } else {
        entries.push(`enabled = ${valueSliceOf(kv)}`)
      }
      continue
    }
    if (stdio && name === 'command') {
      entries.push(
        valueAsString(kv) === connection.command
          ? `command = ${valueSliceOf(kv)}`
          : `command = ${tomlString(connection.command)}`
      )
      continue
    }
    if (stdio && name === 'args') {
      const current = kv.value.type === 'TOMLArray' ? stringArrayFromNode(kv.value) : null
      entries.push(
        current !== null && sameStringArray(current, connection.args)
          ? `args = ${valueSliceOf(kv)}`
          : `args = ${tomlStringArray(connection.args)}`
      )
      continue
    }
    if (stdio && name === 'env') {
      const envNode = kv.value as AST.TOMLInlineTable
      const values = stringMapFromInline(envNode) ?? new Map<string, string>()
      const allMatch = Object.entries(connection.env).every(
        ([key, value]) => values.get(key) === value
      )
      entries.push(
        allMatch
          ? `env = ${valueSliceOf(kv)}`
          : `env = ${mergeInlineStringMap(body, envNode, connection.env)}`
      )
      continue
    }
    if (!stdio && name === 'url') {
      entries.push(
        valueAsString(kv) === connection.url
          ? `url = ${valueSliceOf(kv)}`
          : `url = ${tomlString(connection.url)}`
      )
      continue
    }
    if (!stdio && name === 'http_headers') {
      const headersNode = kv.value as AST.TOMLInlineTable
      const values = stringMapFromInline(headersNode) ?? new Map<string, string>()
      const allMatch = Object.entries(connection.headers).every(
        ([key, value]) => values.get(key) === value
      )
      entries.push(
        allMatch
          ? `http_headers = ${valueSliceOf(kv)}`
          : `http_headers = ${mergeInlineStringMap(body, headersNode, connection.headers)}`
      )
      continue
    }
    entries.push(sliceOf(kv))
  }

  if (stdio) {
    if (!present.has('command')) entries.push(`command = ${tomlString(connection.command)}`)
    if (!present.has('args')) entries.push(`args = ${tomlStringArray(connection.args)}`)
    if (!present.has('env')) entries.push(`env = ${inlineStringMap(connection.env)}`)
  } else {
    if (!present.has('url')) entries.push(`url = ${tomlString(connection.url)}`)
    if (!present.has('http_headers')) {
      entries.push(`http_headers = ${inlineStringMap(connection.headers)}`)
    }
  }

  const edits: TextEdit[] = [
    {
      start: node.range[0],
      end: node.range[1],
      text: formatInlineEntries(entries)
    }
  ]
  if (body.slice(inlineKv.key.range[0], inlineKv.key.range[1]) !== FLOWTASK_SERVER) {
    edits.push({
      start: inlineKv.key.range[0],
      end: inlineKv.key.range[1],
      text: FLOWTASK_SERVER
    })
  }
  return applyTextEdits(body, edits)
}

function snapshotValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(snapshotValue)
  if (value instanceof Date) return new Date(value.getTime())
  if (typeof value === 'object' && value !== null) {
    const result = Object.create(null) as Record<string, unknown>
    for (const key of Object.keys(value)) {
      result[key] = snapshotValue((value as Record<string, unknown>)[key])
    }
    return result
  }
  return value
}

function semanticOutsideFlowtask(value: Record<string, unknown>): Record<string, unknown> {
  const root = snapshotValue(value) as Record<string, unknown>
  const servers = root.mcp_servers
  if (isRecordLike(servers)) {
    delete servers.flowtask
    if (Object.keys(servers).length === 0) delete root.mcp_servers
  }
  return root
}

function withBom(doc: ParsedDocument, body: string): string {
  return doc.hasBom ? `\uFEFF${body}` : body
}

function inspectCandidate(
  before: ParsedDocument,
  candidateText: string,
  connection: McpServerConnection
): { ok: true } | { ok: false; message: string } {
  const after = inspectDocument(candidateText, connection)
  if (!after.ok || !after.model || after.disabled || !after.requiredMatch || after.leftover) {
    return { ok: false, message: GENERATED_FAILED }
  }
  if (
    !isDeepStrictEqual(
      semanticOutsideFlowtask(before.value),
      semanticOutsideFlowtask(after.doc.value)
    )
  ) {
    return { ok: false, message: SEMANTIC_CHANGED }
  }
  return { ok: true }
}

export function analyzeCodexConfig(
  text: string,
  connection: McpServerConnection
): CodexConfigAnalysis {
  const inspected = inspectDocument(text, connection)
  if (!inspected.ok) {
    return { status: inspected.status, message: inspected.message }
  }

  const { doc, model, disabled, requiredMatch, leftover } = inspected
  if (!model) {
    const candidateBody = applyTextEdits(doc.body, [
      appendBlockEdit(doc.body, newEntryBlock(connection), doc.eol)
    ])
    const candidateText = withBom(doc, candidateBody)
    const check = inspectCandidate(doc, candidateText, connection)
    if (!check.ok) {
      return { status: 'invalid', message: check.message }
    }
    return { status: 'not_configured', candidateText }
  }

  if (requiredMatch && !leftover && !disabled) {
    return { status: 'configured', candidateText: text }
  }

  let candidateBody: string
  try {
    candidateBody =
      model.shape === 'inline'
        ? buildInlineCandidateBody(doc, model, connection)
        : buildTableCandidateBody(doc, model, connection)
  } catch {
    return { status: 'invalid', message: GENERATED_FAILED }
  }
  const candidateText = withBom(doc, candidateBody)
  const check = inspectCandidate(doc, candidateText, connection)
  if (!check.ok) {
    return { status: 'invalid', message: check.message }
  }
  return {
    status: disabled ? 'disabled' : 'outdated',
    candidateText,
    ...(disabled ? { disabled: true } : {}),
    message: disabled
      ? 'FlowTask 服务器在 Codex 中处于停用状态'
      : '现有 FlowTask 配置与当前设置不一致'
  }
}
