import fs from 'node:fs'
import path from 'node:path'
import {
  DELIVERY_BASE_CHECKS,
  DELIVERY_CHECK_DEFINITIONS,
  DELIVERY_CHECK_KEYS,
  DELIVERY_SCHEMA_VERSION,
  DeliveryPolicySchema,
  getDeliveryCheckDefinition,
  type DeliveryCheckKey,
  type DeliveryPolicy,
  type DeliveryProfile,
  type DeliveryRunnerCommand,
  type SaveDeliveryPolicyInput
} from '@flowtask/contracts'
import { FlowTaskError } from '../../errors'
import { hashJson, sha256Hex, stableStringify } from './hash'

const definitionOrder = new Map(DELIVERY_CHECK_KEYS.map((key, index) => [key, index]))

export function policyFingerprint(policy: DeliveryPolicy): string {
  return hashJson(policy)
}

export function commandFingerprint(command: DeliveryRunnerCommand): string {
  return sha256Hex(
    stableStringify({
      executable: path.normalize(command.executable),
      args: command.args,
      cwd: command.cwd,
      timeoutMs: command.timeoutMs,
      maxOutputBytes: command.maxOutputBytes
    })
  )
}

export function getCommandForCheck(
  policy: DeliveryPolicy,
  checkKey: DeliveryCheckKey
): DeliveryRunnerCommand | null {
  if (!getDeliveryCheckDefinition(checkKey).commandBacked) return null
  return policy.commands.find((command) => command.checkKey === checkKey) ?? null
}

function canonicalCheckOrder(keys: Iterable<DeliveryCheckKey>): DeliveryCheckKey[] {
  return [...new Set(keys)].sort(
    (left, right) => (definitionOrder.get(left) ?? 0) - (definitionOrder.get(right) ?? 0)
  )
}

function normalizeRelativePath(raw: string, label: string, allowDot: boolean): string {
  if (raw.includes('\0')) throw new FlowTaskError('VALIDATION_FAILED', `${label}不能包含空字符`)
  const posix = raw.replace(/\\/g, '/').trim()
  if (posix === '' || path.posix.isAbsolute(posix) || /^[a-zA-Z]:/.test(posix)) {
    throw new FlowTaskError('VALIDATION_FAILED', `${label}必须是工作区内的相对路径`)
  }
  const normalized = path.posix.normalize(posix)
  if (normalized === '..' || normalized.startsWith('../') || normalized.includes('/../')) {
    throw new FlowTaskError('VALIDATION_FAILED', `${label}不能逃逸工作区`)
  }
  if (normalized === '.' && !allowDot) {
    throw new FlowTaskError('VALIDATION_FAILED', `${label}不能为空路径`)
  }
  return normalized.replace(/\/+$/, '') || '.'
}

function normalizeSnapshotPaths(paths: string[], label: string): string[] {
  return [...new Set(paths.map((item) => normalizeRelativePath(item, label, false)))].sort()
}

export function assertPathInsideWorkspace(workspaceRoot: string, candidate: string): void {
  const root = path.resolve(workspaceRoot)
  const target = path.resolve(root, candidate)
  const relative = path.relative(root, target)
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new FlowTaskError('VALIDATION_FAILED', '路径不能逃逸绑定的工作区')
  }
}

function normalizeExecutable(raw: string): string {
  if (!path.isAbsolute(raw)) {
    throw new FlowTaskError('VALIDATION_FAILED', 'Runner 可执行文件必须是绝对路径')
  }
  const resolved = path.resolve(raw)
  let stat: fs.Stats
  try {
    stat = fs.statSync(resolved)
  } catch {
    throw new FlowTaskError('VALIDATION_FAILED', `Runner 可执行文件不存在：${resolved}`)
  }
  if (!stat.isFile()) throw new FlowTaskError('VALIDATION_FAILED', 'Runner 可执行文件不是文件')
  if (process.platform === 'win32') {
    const extension = path.extname(resolved).toLowerCase()
    if (extension !== '.exe' && extension !== '.com') {
      throw new FlowTaskError(
        'VALIDATION_FAILED',
        'Windows 下 Runner 只允许直接执行 .exe/.com，禁止 .bat/.cmd/.ps1 或依赖 shell 的入口'
      )
    }
  } else if ((stat.mode & 0o111) === 0) {
    throw new FlowTaskError('VALIDATION_FAILED', 'Runner 可执行文件没有执行权限')
  }
  return resolved
}

function normalizeCommand(
  command: DeliveryRunnerCommand,
  workspaceRoot: string
): DeliveryRunnerCommand {
  const definition = getDeliveryCheckDefinition(command.checkKey)
  if (!definition.commandBacked) {
    throw new FlowTaskError('VALIDATION_FAILED', `${command.checkKey} 不支持 Runner 命令`)
  }
  if (command.args.some((arg) => arg.includes('\0'))) {
    throw new FlowTaskError('VALIDATION_FAILED', 'Runner 参数不能包含空字符')
  }
  const cwd = normalizeRelativePath(command.cwd, '命令 cwd', true)
  assertPathInsideWorkspace(workspaceRoot, cwd)
  let stat: fs.Stats
  try {
    stat = fs.statSync(path.resolve(workspaceRoot, cwd))
  } catch {
    throw new FlowTaskError('VALIDATION_FAILED', `Runner cwd 不存在：${cwd}`)
  }
  if (!stat.isDirectory()) throw new FlowTaskError('VALIDATION_FAILED', 'Runner cwd 不是目录')
  return {
    checkKey: command.checkKey,
    executable: normalizeExecutable(command.executable),
    args: [...command.args],
    cwd,
    timeoutMs: command.timeoutMs,
    maxOutputBytes: command.maxOutputBytes
  }
}

export function normalizePolicyForSave(
  input: SaveDeliveryPolicyInput,
  version: number
): DeliveryPolicy {
  let workspaceRoot: string
  try {
    // native realpath 在 Windows 上会展开 8.3 短路径；JS realpath 可能保留短名，
    // 导致与 git rev-parse 返回的长路径比较时把工作区文件误判为越界。
    workspaceRoot = fs.realpathSync.native(path.resolve(input.workspaceRoot))
    if (!fs.statSync(workspaceRoot).isDirectory()) {
      throw new FlowTaskError('VALIDATION_FAILED', '工作区路径不是目录')
    }
  } catch (error) {
    if (error instanceof FlowTaskError) throw error
    throw new FlowTaskError('VALIDATION_FAILED', '工作区路径不存在或不可访问')
  }

  if (new Set(input.requiredChecks).size !== input.requiredChecks.length) {
    throw new FlowTaskError('VALIDATION_FAILED', '必检项不能重复')
  }
  if (new Set(input.optionalChecks).size !== input.optionalChecks.length) {
    throw new FlowTaskError('VALIDATION_FAILED', '选检项不能重复')
  }
  const requiredSet = new Set<DeliveryCheckKey>(input.requiredChecks)
  for (const key of input.optionalChecks) {
    if (requiredSet.has(key)) {
      throw new FlowTaskError('VALIDATION_FAILED', `检查项 ${key} 不能同时为必检和选检`)
    }
  }
  if (input.requireManualReview) requiredSet.add('manual_review')
  for (const base of DELIVERY_BASE_CHECKS) {
    if (input.profile !== 'custom' && !requiredSet.has(base)) {
      throw new FlowTaskError('VALIDATION_FAILED', `profile=${input.profile} 必须包含基础必检项 ${base}`)
    }
  }
  if (input.profile === 'bugfix' && !requiredSet.has('regression_test')) {
    throw new FlowTaskError('VALIDATION_FAILED', 'bugfix profile 必须包含 regression_test')
  }
  const requiredChecks = canonicalCheckOrder(requiredSet)
  if (requiredChecks.length === 0) {
    throw new FlowTaskError('VALIDATION_FAILED', '强制门禁至少需要一个必检项')
  }
  const optionalSet = new Set(input.optionalChecks)
  const optionalChecks = canonicalCheckOrder(optionalSet)

  const enforced = input.enforced ?? true
  if (input.profile !== 'custom' && !enforced) {
    throw new FlowTaskError('VALIDATION_FAILED', 'development/bugfix 策略必须强制启用，不能保存为关闭')
  }

  const selected = new Set([...requiredChecks, ...optionalChecks])
  const commands = input.commands.map((command) => {
    if (!selected.has(command.checkKey)) {
      throw new FlowTaskError('VALIDATION_FAILED', `命令 ${command.checkKey} 未出现在必检或选检列表中`)
    }
    return normalizeCommand(command, workspaceRoot)
  })
  commands.sort(
    (left, right) => (definitionOrder.get(left.checkKey) ?? 0) - (definitionOrder.get(right.checkKey) ?? 0)
  )

  const policy: DeliveryPolicy = {
    schemaVersion: DELIVERY_SCHEMA_VERSION,
    profile: input.profile,
    version,
    requiredChecks,
    optionalChecks,
    requireTaskAcceptance: requiredSet.has('acceptance_coverage'),
    requireIssueClosure: requiredSet.has('issue_closure'),
    requireEvidenceCoverage: requiredSet.has('evidence_coverage'),
    requireManualReview: requiredSet.has('manual_review'),
    requireCodeReview: requiredSet.has('code_review'),
    requireRegressionTest: requiredSet.has('regression_test'),
    allowUnverifiedChecks: false,
    workspaceRoot,
    snapshotIncludePaths: normalizeSnapshotPaths(input.snapshotIncludePaths, '快照包含路径'),
    snapshotExcludePaths: normalizeSnapshotPaths(input.snapshotExcludePaths, '快照排除路径'),
    commands
  }
  return DeliveryPolicySchema.parse(policy)
}

/**
 * 系统自动安装的默认门禁：任务级事实与 AI 交付审查默认强制。
 * 不在默认策略里猜测或自动执行任何项目命令；命令只能由桌面用户明确保存。
 */
export function buildAutomaticDeliveryPolicy(
  version: number,
  workspaceRoot: string | null
): DeliveryPolicy {
  const requiredChecks = canonicalCheckOrder(DELIVERY_BASE_CHECKS)
  const requiredSet = new Set(requiredChecks)
  return DeliveryPolicySchema.parse({
    schemaVersion: DELIVERY_SCHEMA_VERSION,
    profile: 'development',
    version,
    requiredChecks,
    optionalChecks: [],
    requireTaskAcceptance: requiredSet.has('acceptance_coverage'),
    requireIssueClosure: requiredSet.has('issue_closure'),
    requireEvidenceCoverage: requiredSet.has('evidence_coverage'),
    requireManualReview: false,
    requireCodeReview: requiredSet.has('code_review'),
    requireRegressionTest: false,
    allowUnverifiedChecks: false,
    workspaceRoot,
    snapshotIncludePaths: [],
    snapshotExcludePaths: [],
    commands: []
  })
}

export function isRequiredCheck(policy: DeliveryPolicy, key: DeliveryCheckKey): boolean {
  return policy.requiredChecks.includes(key)
}

export function allPolicyChecks(policy: DeliveryPolicy): DeliveryCheckKey[] {
  return canonicalCheckOrder([...policy.requiredChecks, ...policy.optionalChecks])
}

export function describePolicyTemplate(profile: DeliveryProfile): DeliveryCheckKey[] {
  const base: DeliveryCheckKey[] = [...DELIVERY_BASE_CHECKS]
  if (profile === 'bugfix') base.push('regression_test')
  return canonicalCheckOrder(base)
}

export function getPolicyDefinition(checkKey: DeliveryCheckKey) {
  return DELIVERY_CHECK_DEFINITIONS.find((item) => item.checkKey === checkKey)!
}
