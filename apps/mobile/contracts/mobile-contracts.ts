/**
 * FlowTask Mobile 1.0.0 — /mobile/v1 唯一契约来源（M0 冻结，M2-01 落地）。
 *
 * 本文件必须是纯 TypeScript：不导入 Node 内建模块、Electron、Core、数据库或第三方运行时依赖。
 * 桌面 Gateway 通过 @flowtask/mobile-contracts 直接导入；uni-app x 工程使用逐字节镜像
 * apps/mobile/contracts/mobile-contracts.ts。修改本文件后运行 `npm run sync:mobile-contracts`，
 * 并运行 `npm run check:mobile-contracts` 校验镜像、文档与共享样例。
 *
 * 安全约束：
 * - 请求与响应对象都是严格白名单 Schema；未知字段直接拒绝，不把内部数据库字段透传给手机。
 * - 校验问题只包含路径、稳定错误码与固定文案，不回显被拒绝的原始值。
 * - 1.0.0 不提供项目、负责人、“我的任务”、Agent 在线状态、文件证据上传/下载、
 *   问题验证/关闭、任务删除/移动/依赖编辑、FCVM/Gate/Runner 控制或设备管理路由。
 */

export const MOBILE_API_VERSION = 1 as const
export const MOBILE_API_PREFIX = '/mobile/v1'
export const MOBILE_WEBSOCKET_PATH = '/mobile/v1/events'

export const MOBILE_HTTP_HEADERS = {
  authorization: 'Authorization',
  contentType: 'Content-Type',
  accept: 'Accept',
  requestId: 'X-Request-Id',
  retryAfter: 'Retry-After',
  idempotencyKey: 'Idempotency-Key',
  idempotencyReplayed: 'Idempotency-Replayed'
} as const

/** 1.0.0 冻结的协议与字段上限；M2 的 Core/Gateway 必须从同一对象读取。 */
export const MOBILE_LIMITS = {
  requestBodyBytes: 262144,
  responseBodyBytes: 1048576,
  pairingQrMaxLength: 4096,
  pairingChallengeTtlMs: 120000,
  deviceTokenTtlDays: 90,
  pairingAttemptsMax: 5,
  opaqueSecretLength: 43,
  uuidLength: 36,
  deviceNameMinLength: 1,
  deviceNameMaxLength: 80,
  appVersionMinLength: 1,
  appVersionMaxLength: 32,
  serverNameMinLength: 1,
  serverNameMaxLength: 120,
  desktopVersionMinLength: 1,
  desktopVersionMaxLength: 64,
  pageDefaultLimit: 20,
  pageMaxLimit: 50,
  cursorMaxLength: 1000,
  treeDefaultMaxDepth: 3,
  treeMaxDepth: 10,
  treeMaxNodes: 500,
  taskDetailCriteriaMax: 100,
  taskDetailChildSummariesMax: 50,
  taskDetailIssueSummariesMax: 50,
  issueDetailCriteriaMax: 100,
  issueDetailVerificationsMax: 100,
  issueVerificationResultsMax: 200,
  titleMinLength: 1,
  titleMaxLength: 500,
  descriptionMaxLength: 20000,
  progressNoteMinLength: 1,
  progressNoteMaxLength: 500,
  tagsMaxCount: 20,
  tagMinLength: 1,
  tagMaxLength: 50,
  criteriaMaxCount: 100,
  criterionContentMinLength: 1,
  criterionContentMaxLength: 4000,
  evidenceContentMinLength: 1,
  evidenceContentMaxLength: 20000,
  evidenceArtifactNameMaxLength: 255,
  evidenceArtifactMimeMaxLength: 127,
  issueVerificationNotesMaxLength: 20000,
  issueVerificationEvidenceMaxLength: 4000,
  gitCommitDefaultLimit: 50,
  gitCommitMaxLimit: 100,
  gateRunsDefaultLimit: 20,
  gateRunsMaxLimit: 50,
  gateRunDetailArrayMax: 1000,
  dashboardRecentActivityMax: 5,
  summaryMaxLength: 4000,
  actorMaxLength: 200,
  actionMaxLength: 100,
  entityIdMaxLength: 120,
  auditCursorMaxLength: 1000,
  idempotencyKeyMinLength: 16,
  idempotencyKeyMaxLength: 128,
  idempotencyResultTtlMs: 86400000
} as const

export const MOBILE_IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{16,128}$/

export const MOBILE_WS_CLOSE_CODES = {
  revokedOrExpired: 4401,
  permissionsChanged: 4403,
  gatewayShutdown: 1012,
  protocolViolation: 1008
} as const

export const MOBILE_CAPABILITY_CATALOG = [
  {
    id: 'device:read',
    category: 'inherent',
    grantable: false,
    label: '读取当前设备与连接信息',
    categoryLabel: '设备固有',
    description: '读取当前设备信息、连接状态和已授予权限。'
  },
  {
    id: 'device:revoke-self',
    category: 'inherent',
    grantable: false,
    label: '撤销当前设备访问',
    categoryLabel: '设备固有',
    description: '撤销这台设备在桌面端的访问并清除本机凭证。'
  },
  {
    id: 'dashboard:read',
    category: 'read',
    grantable: true,
    label: '读取首页与关注项',
    categoryLabel: '普通只读',
    description: '读取真实任务统计、待处理事项和最近动态摘要。'
  },
  {
    id: 'activity:read',
    category: 'read',
    grantable: true,
    label: '读取动态历史',
    categoryLabel: '普通只读',
    description: '读取任务、问题、认知会话和 Gate 的真实活动历史。'
  },
  {
    id: 'tasks:read',
    category: 'read',
    grantable: true,
    label: '读取任务列表与详情',
    categoryLabel: '普通只读',
    description: '读取根任务、任务树与任务详情。'
  },
  {
    id: 'tasks:create',
    category: 'write',
    grantable: true,
    label: '创建任务',
    categoryLabel: '写入',
    description: '在授权范围内创建根任务或子任务。'
  },
  {
    id: 'tasks:update',
    category: 'write',
    grantable: true,
    label: '更新任务',
    categoryLabel: '写入',
    description: '编辑受支持的任务字段与状态。'
  },
  {
    id: 'tasks:progress',
    category: 'write',
    grantable: true,
    label: '上报任务进度',
    categoryLabel: '写入',
    description: '为进行中的任务上报进度和进展说明。'
  },
  {
    id: 'issues:read',
    category: 'read',
    grantable: true,
    label: '读取问题列表与详情',
    categoryLabel: '普通只读',
    description: '读取问题列表与问题详情。'
  },
  {
    id: 'issues:create',
    category: 'write',
    grantable: true,
    label: '创建问题',
    categoryLabel: '写入',
    description: '创建关联到任务的问题记录。'
  },
  {
    id: 'evidence:read',
    category: 'sensitive_read',
    grantable: true,
    label: '读取证据与 Git 提交',
    categoryLabel: '敏感只读',
    description: '读取文本/链接证据、文件元数据与 Git 提交元数据。'
  },
  {
    id: 'evidence:create',
    category: 'write',
    grantable: true,
    label: '创建文本或链接证据',
    categoryLabel: '写入',
    description: '为任务新增文本或链接证据，不上传文件。'
  },
  {
    id: 'runs:read',
    category: 'sensitive_read',
    grantable: true,
    label: '读取运行与认知会话记录',
    categoryLabel: '敏感只读',
    description: '只读查看认知会话、FCVM 与真实执行记录。'
  },
  {
    id: 'gates:read',
    category: 'sensitive_read',
    grantable: true,
    label: '读取交付门禁只读信息',
    categoryLabel: '敏感只读',
    description: '只读查看 Delivery Gate 状态与运行详情。'
  },
  {
    id: 'audit:read',
    category: 'sensitive_read',
    grantable: true,
    label: '读取审计摘要历史',
    categoryLabel: '敏感只读',
    description: '只读查看脱敏后的审计摘要历史。'
  }
] as const

export type MobileCapabilityDefinition = (typeof MOBILE_CAPABILITY_CATALOG)[number]
export type MobileCapability = MobileCapabilityDefinition['id']
export type MobileCapabilityCategory = MobileCapabilityDefinition['category']

export const MOBILE_CAPABILITIES: readonly MobileCapability[] = MOBILE_CAPABILITY_CATALOG.map(
  (definition) => definition.id
)
export const INHERENT_DEVICE_PERMISSIONS: readonly MobileCapability[] = MOBILE_CAPABILITY_CATALOG.filter(
  (definition) => definition.category === 'inherent'
).map((definition) => definition.id)

export function isMobileCapability(value: unknown): value is MobileCapability {
  if (typeof value !== 'string') return false
  for (let index = 0; index < MOBILE_CAPABILITY_CATALOG.length; index += 1) {
    if (MOBILE_CAPABILITY_CATALOG[index].id === value) return true
  }
  return false
}

export function findMobileCapabilityDefinition(value: string): MobileCapabilityDefinition | null {
  for (let index = 0; index < MOBILE_CAPABILITY_CATALOG.length; index += 1) {
    if (MOBILE_CAPABILITY_CATALOG[index].id === value) return MOBILE_CAPABILITY_CATALOG[index]
  }
  return null
}

/** 严格解析响应/安全文件里的能力列表：拒绝未知、重复、越界，可选择要求包含固有能力。 */
export function parseMobileCapabilityList(
  value: unknown,
  requireInherent: boolean
): MobileCapability[] | null {
  if (!Array.isArray(value) || value.length > MOBILE_CAPABILITY_CATALOG.length) return null
  const parsed: MobileCapability[] = []
  for (let index = 0; index < value.length; index += 1) {
    const item = value[index]
    if (!isMobileCapability(item)) return null
    if (parsed.indexOf(item) >= 0) return null
    parsed.push(item)
  }
  if (
    requireInherent &&
    (parsed.indexOf('device:read') < 0 || parsed.indexOf('device:revoke-self') < 0)
  ) {
    return null
  }
  return parsed
}

/** 审批/读取旧记录时的能力归一化：自动包含固有能力，去掉未知和重复项，并按目录稳定排序。 */
export function effectiveMobileCapabilities(storedPermissions: readonly string[]): MobileCapability[] {
  const result: MobileCapability[] = []
  for (let index = 0; index < MOBILE_CAPABILITY_CATALOG.length; index += 1) {
    const definition = MOBILE_CAPABILITY_CATALOG[index]
    const inherent = definition.category === 'inherent'
    let requested = false
    for (let cursor = 0; cursor < storedPermissions.length; cursor += 1) {
      if (storedPermissions[cursor] === definition.id) {
        requested = true
        break
      }
    }
    if (inherent || requested) result.push(definition.id)
  }
  return result
}

export function hasMobileCapability(
  permissions: readonly string[],
  required: MobileCapability
): boolean {
  if (!isMobileCapability(required)) return false
  if (INHERENT_DEVICE_PERMISSIONS.indexOf(required) >= 0) return true
  return effectiveMobileCapabilities(permissions).indexOf(required) >= 0
}

export function mobileCapabilitiesSatisfied(
  permissions: readonly string[],
  required: readonly MobileCapability[]
): boolean {
  for (let index = 0; index < required.length; index += 1) {
    if (!hasMobileCapability(permissions, required[index])) return false
  }
  return true
}

export interface MobileCapabilityResolutionResult {
  ok: boolean
  value?: MobileCapability[]
  message?: string
}

/** 桌面审批选择归一化；不抛异常，由 Gateway 映射为稳定错误码。 */
export function resolveMobileGrantedCapabilities(requested: unknown): MobileCapabilityResolutionResult {
  if (requested !== undefined && !Array.isArray(requested)) {
    return { ok: false, message: '设备权限列表无效' }
  }
  const values = (requested ?? []) as unknown[]
  if (values.length > MOBILE_CAPABILITY_CATALOG.length) {
    return { ok: false, message: '设备权限列表超出冻结能力目录' }
  }
  const valid: string[] = []
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index]
    if (!isMobileCapability(value)) return { ok: false, message: '设备权限名称不在冻结能力目录中' }
    valid.push(value)
  }
  return { ok: true, value: effectiveMobileCapabilities(valid) }
}

export const MOBILE_EVENT_CAPABILITIES = {
  'task.changed': 'tasks:read',
  'issue.changed': 'issues:read',
  'evidence.changed': 'evidence:read',
  'git.changed': 'evidence:read',
  'cognitive.changed': 'runs:read',
  'delivery_gate.changed': 'gates:read',
  'dashboard.changed': 'dashboard:read',
  'activity.changed': 'activity:read'
} as const
export type MobileEventName = keyof typeof MOBILE_EVENT_CAPABILITIES
export const MOBILE_EVENT_NAMES = Object.keys(MOBILE_EVENT_CAPABILITIES) as MobileEventName[]

export type MobileEventResourceType =
  | 'task'
  | 'issue'
  | 'evidence'
  | 'git_commit'
  | 'cognitive_session'
  | 'delivery_gate'

export const MOBILE_EVENT_RESOURCE_TYPES: Record<MobileEventName, MobileEventResourceType | null> = {
  'task.changed': 'task',
  'issue.changed': 'issue',
  'evidence.changed': 'evidence',
  'git.changed': 'git_commit',
  'cognitive.changed': 'cognitive_session',
  'delivery_gate.changed': 'delivery_gate',
  'dashboard.changed': null,
  'activity.changed': null
}

export function canReceiveMobileEvent(permissions: readonly string[], eventName: string): boolean {
  let matched = false
  for (let index = 0; index < MOBILE_EVENT_NAMES.length; index += 1) {
    if (MOBILE_EVENT_NAMES[index] === eventName) {
      matched = true
      break
    }
  }
  if (!matched) return false
  return hasMobileCapability(permissions, MOBILE_EVENT_CAPABILITIES[eventName as MobileEventName])
}

export const MOBILE_ERROR_CODES = [
  'VALIDATION_ERROR',
  'UNAUTHENTICATED',
  'DEVICE_REVOKED',
  'INSUFFICIENT_PERMISSION',
  'PAIRING_REJECTED',
  'NOT_FOUND',
  'STATE_CONFLICT',
  'REVISION_CONFLICT',
  'IDEMPOTENCY_CONFLICT',
  'PAIRING_EXPIRED',
  'REQUEST_TOO_LARGE',
  'RESPONSE_TOO_LARGE',
  'RATE_LIMITED',
  'RESULT_UNCERTAIN',
  'CORE_OPERATION_FAILED',
  'HOST_UNAVAILABLE',
  'VERSION_UNSUPPORTED'
] as const
export type MobileErrorCode = (typeof MOBILE_ERROR_CODES)[number]

export const MOBILE_ERROR_STATUS_BY_CODE: Record<MobileErrorCode, number> = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  DEVICE_REVOKED: 401,
  INSUFFICIENT_PERMISSION: 403,
  PAIRING_REJECTED: 403,
  NOT_FOUND: 404,
  STATE_CONFLICT: 409,
  REVISION_CONFLICT: 409,
  IDEMPOTENCY_CONFLICT: 409,
  PAIRING_EXPIRED: 410,
  REQUEST_TOO_LARGE: 413,
  RESPONSE_TOO_LARGE: 413,
  RATE_LIMITED: 429,
  RESULT_UNCERTAIN: 504,
  CORE_OPERATION_FAILED: 500,
  HOST_UNAVAILABLE: 503,
  VERSION_UNSUPPORTED: 426
}

export const MOBILE_ERROR_DEFAULT_MESSAGES: Record<MobileErrorCode, string> = {
  VALIDATION_ERROR: '请求无效',
  UNAUTHENTICATED: '设备凭证无效或已过期',
  DEVICE_REVOKED: '设备访问已被撤销',
  INSUFFICIENT_PERMISSION: '设备权限不足',
  PAIRING_REJECTED: '配对请求已被桌面端拒绝',
  NOT_FOUND: '接口或资源不存在',
  STATE_CONFLICT: '当前状态不允许该操作',
  REVISION_CONFLICT: '数据已被其他端更新，请刷新后重试。',
  IDEMPOTENCY_CONFLICT: '相同幂等键对应了不同的请求内容',
  PAIRING_EXPIRED: '配对挑战或请求已过期，请重新生成二维码',
  REQUEST_TOO_LARGE: '请求体超过大小限制',
  RESPONSE_TOO_LARGE: '响应超过大小限制',
  RATE_LIMITED: '请求过于频繁，请稍后再试',
  RESULT_UNCERTAIN: '无法确认操作结果，请刷新核实',
  CORE_OPERATION_FAILED: '服务暂时不可用，请稍后再试',
  HOST_UNAVAILABLE: '主机服务暂不可用',
  VERSION_UNSUPPORTED: '移动接口版本不兼容，请升级后重试'
}

export function isMobileErrorCode(value: unknown): value is MobileErrorCode {
  return typeof value === 'string' && mobileErrorStatusCode(value) !== null
}

export function mobileErrorStatusCode(code: string): number | null {
  for (let index = 0; index < MOBILE_ERROR_CODES.length; index += 1) {
    if (MOBILE_ERROR_CODES[index] === code) return MOBILE_ERROR_STATUS_BY_CODE[code as MobileErrorCode]
  }
  return null
}

export const MOBILE_TASK_STATUSES = ['pending', 'in_progress', 'completed', 'cancelled'] as const
export type MobileTaskStatus = (typeof MOBILE_TASK_STATUSES)[number]
export const MOBILE_TASK_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const
export type MobileTaskPriority = (typeof MOBILE_TASK_PRIORITIES)[number]
export const MOBILE_ISSUE_STATUSES = ['open', 'in_progress', 'resolved'] as const
export type MobileIssueStatus = (typeof MOBILE_ISSUE_STATUSES)[number]
export const MOBILE_ISSUE_SEVERITIES = ['fatal', 'serious', 'normal', 'suggestion'] as const
export type MobileIssueSeverity = (typeof MOBILE_ISSUE_SEVERITIES)[number]
export const MOBILE_ACCEPTANCE_MODES = ['ai_self', 'user_spot', 'user_manual'] as const
export type MobileAcceptanceMode = (typeof MOBILE_ACCEPTANCE_MODES)[number]
export const MOBILE_CRITERION_STATUSES = ['pending', 'passed', 'rejected'] as const
export type MobileCriterionStatus = (typeof MOBILE_CRITERION_STATUSES)[number]
export const MOBILE_ISSUE_CRITERION_STATUSES = ['pending', 'passed', 'failed'] as const
export type MobileIssueCriterionStatus = (typeof MOBILE_ISSUE_CRITERION_STATUSES)[number]
export const MOBILE_EVIDENCE_KINDS = ['note', 'link', 'file'] as const
export type MobileEvidenceKind = (typeof MOBILE_EVIDENCE_KINDS)[number]
export const MOBILE_SOURCES = ['ui', 'rest', 'mcp', 'fcvm', 'mobile'] as const
export type MobileSource = (typeof MOBILE_SOURCES)[number]
export const MOBILE_ACTIVITY_CATEGORIES = [
  'task',
  'issue',
  'evidence',
  'cognitive_session',
  'delivery_gate'
] as const
export type MobileActivityCategory = (typeof MOBILE_ACTIVITY_CATEGORIES)[number]
export const MOBILE_ATTENTION_REASONS = [
  'issue_open',
  'issue_in_progress',
  'unmet_dependency',
  'manual_review_pending'
] as const
export type MobileAttentionReason = (typeof MOBILE_ATTENTION_REASONS)[number]
export const MOBILE_AUDIT_ENTITY_TYPES = [
  'task',
  'issue',
  'evidence',
  'git_commit',
  'cognitive_session',
  'cognitive_root',
  'delivery_gate',
  'delivery_gate_run',
  'delivery_gate_check',
  'delivery_gate_evidence',
  'delivery_gate_config',
  'device'
] as const
export type MobileAuditEntityType = (typeof MOBILE_AUDIT_ENTITY_TYPES)[number]
export const MOBILE_COGNITIVE_SESSION_STATUSES = [
  'created',
  'running',
  'waiting',
  'paused',
  'escalated',
  'halted',
  'completed',
  'failed',
  'superseded'
] as const
export type MobileCognitiveSessionStatus = (typeof MOBILE_COGNITIVE_SESSION_STATUSES)[number]
export const MOBILE_COGNITIVE_ORIGINS = ['manual', 'mcp-auto'] as const
export type MobileCognitiveOrigin = (typeof MOBILE_COGNITIVE_ORIGINS)[number]
export const MOBILE_COGNITIVE_CONTROLLERS = ['auto', 'user'] as const
export type MobileCognitiveController = (typeof MOBILE_COGNITIVE_CONTROLLERS)[number]
export const MOBILE_COGNITIVE_DECISIONS = [
  'continue',
  'wait',
  'retry',
  'reassess',
  'escalate',
  'halt',
  'complete'
] as const
export type MobileCognitiveDecision = (typeof MOBILE_COGNITIVE_DECISIONS)[number]
export const MOBILE_COGNITIVE_TRIGGER_KINDS = [
  'start',
  'manual',
  'event',
  'timer',
  'recovery',
  'resume',
  'reassess'
] as const
export type MobileCognitiveTriggerKind = (typeof MOBILE_COGNITIVE_TRIGGER_KINDS)[number]
export const MOBILE_COGNITIVE_INNER_STATES = [
  'idle',
  'ready',
  'executing',
  'completed',
  'feedback',
  'blocked',
  'failed'
] as const
export type MobileCognitiveInnerState = (typeof MOBILE_COGNITIVE_INNER_STATES)[number]
export const MOBILE_COGNITIVE_CYCLE_STATUSES = ['completed', 'failed'] as const
export type MobileCognitiveCycleStatus = (typeof MOBILE_COGNITIVE_CYCLE_STATUSES)[number]
export const MOBILE_DELIVERY_PROFILES = ['development', 'bugfix', 'custom'] as const
export type MobileDeliveryProfile = (typeof MOBILE_DELIVERY_PROFILES)[number]
export const MOBILE_DELIVERY_GATE_STATUSES = [
  'pending',
  'requested',
  'validating',
  'passed',
  'failed',
  'repair_required',
  'blocked',
  'stale'
] as const
export type MobileDeliveryGateStatus = (typeof MOBILE_DELIVERY_GATE_STATUSES)[number]
export const MOBILE_DELIVERY_OUTCOMES = ['passed', 'failed', 'blocked'] as const
export type MobileDeliveryOutcome = (typeof MOBILE_DELIVERY_OUTCOMES)[number]
export const MOBILE_DELIVERY_CHECK_STATUSES = [
  'pending',
  'running',
  'passed',
  'failed',
  'blocked',
  'skipped'
] as const
export type MobileDeliveryCheckStatus = (typeof MOBILE_DELIVERY_CHECK_STATUSES)[number]
export const MOBILE_DELIVERY_CHECK_KINDS = [
  'core',
  'ai_review',
  'runner',
  'regression',
  'manual'
] as const
export type MobileDeliveryCheckKind = (typeof MOBILE_DELIVERY_CHECK_KINDS)[number]
export const MOBILE_DELIVERY_EVIDENCE_TYPES = [
  'deterministic',
  'ai_review',
  'acceptance',
  'regression',
  'manual',
  'environment'
] as const
export type MobileDeliveryEvidenceType = (typeof MOBILE_DELIVERY_EVIDENCE_TYPES)[number]
export const MOBILE_DELIVERY_EXECUTION_STATUSES = [
  'running',
  'exited',
  'timed_out',
  'cancelled',
  'interrupted',
  'spawn_failed',
  'output_limit'
] as const
export type MobileDeliveryExecutionStatus = (typeof MOBILE_DELIVERY_EXECUTION_STATUSES)[number]
export const MOBILE_DELIVERY_CHECK_KEYS = [
  'task_tree',
  'acceptance_coverage',
  'issue_closure',
  'evidence_coverage',
  'requirement_coverage',
  'code_review',
  'regression_test',
  'lint',
  'typecheck',
  'unit_test',
  'integration_test',
  'e2e_test',
  'build',
  'package',
  'dependency_audit',
  'manual_review'
] as const
export type MobileDeliveryCheckKey = (typeof MOBILE_DELIVERY_CHECK_KEYS)[number]

export type MobileHttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE'

/** 以下 DTO 均为移动端安全白名单投影；不包含任何 Core 内部类型或数据库字段。 */
export interface MobilePairingQrPayload {
  host: string
  port: number
  apiVersion: 1
  serverId: string
  challengeId: string
  challengeSecret: string
  caFingerprint: string
}

export interface MobileDeviceIdentity {
  name: string
  platform: 'android'
  appVersion: string
}

export interface MobileDeviceInfo {
  id: string
  name: string
  platform: 'android'
  createdAt: string
  expiresAt: string
}

export interface MobileServerInfo {
  serverId: string
  serverName: string
  apiVersion: 1
  desktopVersion: string
}

export interface MobilePairingRequest {
  challengeId: string
  challengeSecret: string
  device: MobileDeviceIdentity
}

export interface MobilePairingCreatedResponse {
  status: 'pending_approval'
  requestId: string
  pollSecret: string
  expiresAt: string
}

export interface MobileClaimRequest {
  pollSecret: string
}

export interface MobileClaimPendingResponse {
  status: 'pending_approval'
  expiresAt: string
}

export interface MobileClaimApprovedResponse {
  status: 'approved'
  deviceId: string
  token: string
  device: MobileDeviceInfo
  permissions: MobileCapability[]
  expiresAt: string
}

export type MobileClaimResponse = MobileClaimPendingResponse | MobileClaimApprovedResponse

export interface MobileConnectionResponse {
  status: 'connected'
  serverId: string
  serverName: string
  apiVersion: 1
  desktopVersion: string
  serverTime: string
  capabilities: MobileCapability[]
}

export interface MobileDeviceResponse {
  device: MobileDeviceInfo
  permissions: MobileCapability[]
  server: MobileServerInfo
  serverTime: string
}

export interface MobileErrorDetails {
  currentRevision?: number
  retryAfterSeconds?: number
}

export interface MobileErrorResponse {
  error: {
    code: MobileErrorCode
    message: string
    requestId: string
    details?: MobileErrorDetails
  }
}

export interface MobileTaskSummary {
  id: string
  parentId: string | null
  title: string
  description: string
  status: MobileTaskStatus
  priority: MobileTaskPriority
  dueAt: string | null
  blockDeep: boolean
  position: number
  tags: string[]
  startedAt: string | null
  completedAt: string | null
  progressPercent: number | null
  progressNote: string | null
  progressUpdatedAt: string | null
  createdAt: string
  updatedAt: string
  revision: number
}

export interface MobileTaskRef {
  id: string
  title: string
  status: MobileTaskStatus
  priority: MobileTaskPriority
  revision: number
  updatedAt: string
}

export interface MobileTaskTreeNode extends MobileTaskSummary {
  children: MobileTaskTreeNode[]
}

export interface MobileTaskPage {
  items: MobileTaskSummary[]
  nextCursor: string | null
}

export interface MobileTaskTreeResponse {
  items: MobileTaskTreeNode[]
  truncated: boolean
  maxDepth: number
  maxNodes: number
}

export interface MobileCriterion {
  id: string
  content: string
  status: MobileCriterionStatus
  requireManualReview: boolean
  position: number
}

export interface MobileIssueCriterion {
  id: string
  content: string
  status: MobileIssueCriterionStatus
  position: number
}

export interface MobileIssueVerificationResult {
  criterionId: string
  result: MobileIssueCriterionStatus
  evidence?: string
}

export interface MobileIssueVerification {
  id: string
  passed: boolean
  mode: MobileAcceptanceMode
  notes: string | null
  results: MobileIssueVerificationResult[]
  source: MobileSource
  createdAt: string
}

export interface MobileIssueSummary {
  id: string
  taskId: string
  title: string
  description: string
  severity: MobileIssueSeverity
  status: MobileIssueStatus
  acceptanceMode: MobileAcceptanceMode
  revision: number
  createdAt: string
  updatedAt: string
  resolvedAt: string | null
  criteria?: MobileIssueCriterion[]
}

export interface MobileIssueDetail extends MobileIssueSummary {
  criteria: MobileIssueCriterion[]
  verifications: MobileIssueVerification[]
}

export interface MobileIssuePage {
  items: MobileIssueSummary[]
  nextCursor: string | null
}

export interface MobileTaskDetail {
  task: MobileTaskSummary
  parent: MobileTaskRef | null
  criteria: MobileCriterion[]
  childSummaries: MobileTaskRef[]
  childCount: number
  issueSummaries: MobileIssueSummary[]
  issueCount: number
}

export interface MobileCreateTaskRequest {
  title: string
  parentId?: string | null
  description?: string
  priority?: MobileTaskPriority
  dueAt?: string | null
  blockDeep?: boolean
  tags?: string[]
  expectedParentRevision?: number
}

export interface MobileUpdateTaskRequest {
  expectedRevision: number
  title?: string
  description?: string
  priority?: MobileTaskPriority
  dueAt?: string | null
  blockDeep?: boolean
  tags?: string[]
  status?: MobileTaskStatus
}

export interface MobileTaskProgressRequest {
  expectedRevision: number
  percent: number
  note: string
}

export interface MobileCreateIssueRequest {
  taskId: string
  expectedTaskRevision: number
  title: string
  description?: string
  severity?: MobileIssueSeverity
  criteria?: string[]
}

export interface MobileEvidenceArtifact {
  originalName: string
  mime: string
  size: number
  sha256: string
  createdAt: string
}

export interface MobileEvidenceItem {
  id: string
  taskId: string
  issueId: string | null
  criterionId: string | null
  kind: MobileEvidenceKind
  title: string
  content?: string
  source: MobileSource
  createdAt: string
  artifact?: MobileEvidenceArtifact
}

export interface MobileEvidencePage {
  items: MobileEvidenceItem[]
  nextCursor: string | null
}

export interface MobileCreateEvidenceRequest {
  expectedTaskRevision: number
  kind: 'note' | 'link'
  title: string
  content: string
  issueId?: string
  criterionId?: string
}

export interface MobileGitCommitItem {
  id: string
  taskId: string
  sha: string
  branch: string
  subject: string
  author: string
  committedAt: string
  filesChanged: number
  insertions: number
  deletions: number
  source: MobileSource
  createdAt: string
}

export interface MobileGitCommitListResponse {
  items: MobileGitCommitItem[]
  truncated: boolean
  limit: number
}

export interface MobileCognitiveObjective {
  title: string
  description: string
}

export interface MobileCognitiveInnerLoop {
  state: MobileCognitiveInnerState
  attempt: number
  taskId: string | null
  taskTitle: string | null
  detail: string | null
  updatedAt: string
}

export interface MobileCognitiveSession {
  id: string
  rootTaskId: string
  status: MobileCognitiveSessionStatus
  origin: MobileCognitiveOrigin
  controller: MobileCognitiveController
  goalEpoch: number
  objective: MobileCognitiveObjective
  revision: number
  createdAt: string
  updatedAt: string
  startedAt: string | null
  endedAt: string | null
  lastCycleAt: string | null
}

export interface MobileCognitiveSessionPage {
  items: MobileCognitiveSession[]
  nextCursor: string | null
}

export interface MobileCognitiveProgress {
  total: number
  pending: number
  inProgress: number
  completed: number
  cancelled: number
  blocked: number
  unfinished: number
  completionRatio: number
  lastActivityAt: string | null
}

export interface MobileCognitiveExecution {
  currentTaskId: string | null
  currentTaskTitle: string | null
  lastReportedAt: string
  innerLoop: MobileCognitiveInnerLoop
  retriesUsed: number
  maxRetries: number
  nextRetryAt: string | null
}

/** state 是最近上报的只读快照，不代表进程在线或存活。 */
export interface MobileCognitiveState {
  dataUpdatedAt: string
  objective: MobileCognitiveObjective
  progress: MobileCognitiveProgress
  execution: MobileCognitiveExecution
  waitReason: string | null
  waitReasonText: string | null
  requiresHuman: boolean
}

export interface MobileCognitiveSessionDetail {
  session: MobileCognitiveSession
  state: MobileCognitiveState | null
  cycleCount: number
  decisionCount: number
}

export interface MobileCognitiveCycle {
  id: string
  seq: number
  triggerKind: MobileCognitiveTriggerKind
  status: MobileCognitiveCycleStatus
  startedAt: string
  finishedAt: string
  attempt: number
  innerLoop: MobileCognitiveInnerLoop
  decision: MobileCognitiveDecision | null
  decisionReason: string | null
  verifyOk: boolean
}

export interface MobileCognitiveCyclePage {
  items: MobileCognitiveCycle[]
  nextCursor: string | null
}

export interface MobileDeliveryGateCounts {
  required: number
  total: number
  passed: number
  failed: number
  blocked: number
  pending: number
  running: number
  skipped: number
}

export interface MobileDeliveryGateRunSummary {
  id: string
  rootTaskId: string
  sessionId: string | null
  status: MobileDeliveryGateStatus
  outcome: MobileDeliveryOutcome | null
  profile: MobileDeliveryProfile
  attempt: number
  revision: number
  snapshotHash: string
  policyVersion: number
  createdAt: string
  startedAt: string | null
  completedAt: string | null
  invalidatedAt: string | null
  invalidationReason: string | null
}

export interface MobileDeliveryCheck {
  id: string
  checkKey: MobileDeliveryCheckKey
  title: string
  required: boolean
  kind: MobileDeliveryCheckKind
  status: MobileDeliveryCheckStatus
  evidenceType: MobileDeliveryEvidenceType | null
  exitCode: number | null
  startedAt: string | null
  completedAt: string | null
  summary: string | null
}

export interface MobileDeliveryGateEvidence {
  id: string
  checkId: string | null
  evidenceType: MobileDeliveryEvidenceType
  valid: boolean
  invalidatedAt: string | null
  invalidatedReason: string | null
  conclusion: string | null
  summary: string | null
}

export interface MobileDeliveryGateExecution {
  id: string
  checkId: string
  status: MobileDeliveryExecutionStatus
  exitCode: number | null
  timedOut: boolean
  cancelled: boolean
  stdoutBytes: number
  stderrBytes: number
  startedAt: string
  completedAt: string | null
  errorSummary: string | null
}

export interface MobileDeliveryGateRepair {
  id: string
  checkId: string
  description: string
  targetTaskId: string | null
  issueId: string | null
  createdAt: string
}

export interface MobileDeliveryGateRunDetail extends MobileDeliveryGateRunSummary {
  checks: MobileDeliveryCheck[]
  evidence: MobileDeliveryGateEvidence[]
  executions: MobileDeliveryGateExecution[]
  repairs: MobileDeliveryGateRepair[]
}

export interface MobileDeliveryGateOverview {
  rootTaskId: string
  rootTitle: string | null
  rootExists: boolean
  required: boolean
  enforced: boolean
  profile: MobileDeliveryProfile | null
  workspaceBound: boolean
  currentRun: MobileDeliveryGateRunSummary | null
  readiness: {
    ready: boolean
    reasons?: string[]
  }
  counts: MobileDeliveryGateCounts
  completionAllowed: boolean
  snapshotMatches: boolean
  revalidationRequired: boolean
  blockingCodes: string[]
}

export interface MobileDeliveryGateRunsResponse {
  items: MobileDeliveryGateRunSummary[]
}

export interface MobileActivityItem {
  id: string
  category: MobileActivityCategory
  action: string
  summary: string
  entityId: string
  taskId: string | null
  occurredAt: string
  source: MobileSource
}

export interface MobileActivityPage {
  items: MobileActivityItem[]
  nextCursor: string | null
}

export interface MobileAttentionItem {
  kind: 'issue' | 'task'
  id: string
  title: string
  reason: MobileAttentionReason
  taskId?: string
  severity?: MobileIssueSeverity
  status?: MobileTaskStatus | MobileIssueStatus
  updatedAt: string
}

export interface MobileAttentionPage {
  items: MobileAttentionItem[]
  nextCursor: string | null
}

export interface MobileDashboardResponse {
  generatedAt: string
  taskCounts: {
    total: number
    pending: number
    inProgress: number
    completed: number
    cancelled: number
    blockedByDependencies: number
  }
  issueCounts: {
    open: number
    inProgress: number
    severeOpen: number
  }
  attentionCount: number
  recentActivity: MobileActivityItem[]
}

export interface MobileAuditItem {
  id: string
  entityType: MobileAuditEntityType
  entityId: string
  action: string
  source: MobileSource
  actor: string
  summary: string
  createdAt: string
}

export interface MobileAuditPage {
  items: MobileAuditItem[]
  nextCursor: string | null
}

export interface MobileEventNotification {
  eventId: string
  type: MobileEventName
  resourceType: MobileEventResourceType | null
  resourceId: string | null
  occurredAt: string
}

export interface MobilePageQuery {
  limit: number
  cursor?: string
}

export interface MobileTaskListQuery extends MobilePageQuery {
  status?: MobileTaskStatus
  priority?: MobileTaskPriority
  tag?: string
  parentId?: string
  rootOnly?: boolean
  search?: string
  dueBefore?: string
}

export interface MobileTaskTreeQuery {
  rootTaskId?: string
  maxDepth: number
}

export interface MobileIssueListQuery extends MobilePageQuery {
  taskId?: string
  status?: MobileIssueStatus
  severity?: MobileIssueSeverity
}

export interface MobileGitCommitListQuery {
  limit: number
}

export interface MobileAuditQuery extends MobilePageQuery {
  entityType?: MobileAuditEntityType
  entityId?: string
}

export interface MobileCognitiveSessionsQuery extends MobilePageQuery {
  status?: MobileCognitiveSessionStatus
  rootTaskId?: string
  origin?: MobileCognitiveOrigin
  controller?: MobileCognitiveController
}

export interface MobileDeliveryGateRunsQuery {
  limit: number
}

export const MOBILE_ROUTE_AUTH_MODES = [
  'pairing_challenge',
  'pairing_poll_secret',
  'device',
  'device_websocket'
] as const
export type MobileRouteAuthMode = (typeof MOBILE_ROUTE_AUTH_MODES)[number]
export type MobileRouteIdempotency = 'none' | 'required'
export type MobileRouteRevisionMode =
  | 'none'
  | 'expectedRevision'
  | 'expectedParentRevisionWhenChild'
  | 'expectedTaskRevision'

/** 端点契约目录与 docs/mobile/api.md 的表格由漂移检查逐项比对。 */
export interface MobileRouteContract {
  method: MobileHttpMethod
  path: string
  capability: MobileCapability | null
  auth: MobileRouteAuthMode
  idempotency: MobileRouteIdempotency
  revision: MobileRouteRevisionMode
  successStatus: number | readonly number[]
  requestValidator?: string
  queryValidator: string
  responseValidator?: string
}

export type MobileValidationIssueCode =
  | 'REQUIRED'
  | 'INVALID_TYPE'
  | 'INVALID_FORMAT'
  | 'OUT_OF_RANGE'
  | 'UNKNOWN_FIELD'
  | 'TOO_MANY_ITEMS'
  | 'INVALID_VALUE'
  | 'DUPLICATE'
  | 'CONFLICT'
  | 'UNSUPPORTED_VERSION'

export interface MobileValidationIssue {
  path: string
  code: MobileValidationIssueCode
  message: string
}

export type MobileValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; issues: MobileValidationIssue[] }

export type MobileValidatorFunction<T> = (value: unknown) => MobileValidationResult<T>

// ---------------------------------------------------------------------------
// 纯 TypeScript 校验引擎（零运行时依赖，可直接被 uni-app x 镜像编译）
// ---------------------------------------------------------------------------

const MAX_VALIDATION_ISSUES = 50
const INVALID_SCHEMA_VALUE: { readonly __mobileContractInvalid: true } = {
  __mobileContractInvalid: true
}
type InvalidSchemaValue = typeof INVALID_SCHEMA_VALUE

interface InternalSchema<T> {
  parse(value: unknown, path: string, issues: MobileValidationIssue[]): T | undefined | InvalidSchemaValue
}

function isInvalidSchemaValue(value: unknown): value is InvalidSchemaValue {
  return value === INVALID_SCHEMA_VALUE
}

function addIssue(
  issues: MobileValidationIssue[],
  path: string,
  code: MobileValidationIssueCode,
  message: string
): void {
  if (issues.length >= MAX_VALIDATION_ISSUES) return
  issues.push({ path: path.length > 0 ? path : '$', code, message })
}

function joinPath(path: string, key: string): string {
  return path.length > 0 ? path + '.' + key : key
}

function joinIndexPath(path: string, index: number): string {
  return path + '[' + index.toString() + ']'
}

function isPlainObjectValue(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasOwn(value: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key)
}

function hasControlCharactersValue(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 31 || code === 127) return true
  }
  return false
}

function createSchema<T>(
  parseInternal: (value: unknown, path: string, issues: MobileValidationIssue[]) => T | undefined | InvalidSchemaValue
): InternalSchema<T> {
  return { parse: parseInternal }
}

interface StringSchemaOptions {
  min?: number
  max?: number
  trim?: boolean
  safe?: boolean
  pattern?: RegExp
}

function stringSchema(options: StringSchemaOptions = {}): InternalSchema<string> {
  return createSchema<string>((value, path, issues) => {
    if (value === undefined) {
      addIssue(issues, path, 'REQUIRED', '缺少必填字段')
      return INVALID_SCHEMA_VALUE
    }
    if (typeof value !== 'string') {
      addIssue(issues, path, 'INVALID_TYPE', '必须是字符串')
      return INVALID_SCHEMA_VALUE
    }
    const text = options.trim ? value.trim() : value
    if (options.min !== undefined && text.length < options.min) {
      addIssue(issues, path, 'OUT_OF_RANGE', '长度过短')
      return INVALID_SCHEMA_VALUE
    }
    if (options.max !== undefined && text.length > options.max) {
      addIssue(issues, path, 'OUT_OF_RANGE', '长度超限')
      return INVALID_SCHEMA_VALUE
    }
    if (options.safe && hasControlCharactersValue(text)) {
      addIssue(issues, path, 'INVALID_FORMAT', '包含不允许的控制字符')
      return INVALID_SCHEMA_VALUE
    }
    if (options.pattern && !options.pattern.test(text)) {
      addIssue(issues, path, 'INVALID_FORMAT', '格式无效')
      return INVALID_SCHEMA_VALUE
    }
    return text
  })
}

interface IntegerSchemaOptions {
  min?: number
  max?: number
}

function integerSchema(options: IntegerSchemaOptions = {}): InternalSchema<number> {
  const min = options.min === undefined ? 0 : options.min
  const max = options.max === undefined ? Number.MAX_SAFE_INTEGER : options.max
  return createSchema<number>((value, path, issues) => {
    if (value === undefined) {
      addIssue(issues, path, 'REQUIRED', '缺少必填字段')
      return INVALID_SCHEMA_VALUE
    }
    if (typeof value !== 'number') {
      addIssue(issues, path, 'INVALID_TYPE', '必须是数字')
      return INVALID_SCHEMA_VALUE
    }
    if (!Number.isSafeInteger(value)) {
      addIssue(issues, path, 'OUT_OF_RANGE', '必须是安全整数')
      return INVALID_SCHEMA_VALUE
    }
    if (value < min || value > max) {
      addIssue(issues, path, 'OUT_OF_RANGE', '数值超出范围')
      return INVALID_SCHEMA_VALUE
    }
    return value
  })
}

function numberSchema(options: { min?: number; max?: number } = {}): InternalSchema<number> {
  return createSchema<number>((value, path, issues) => {
    if (value === undefined) {
      addIssue(issues, path, 'REQUIRED', '缺少必填字段')
      return INVALID_SCHEMA_VALUE
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      addIssue(issues, path, 'INVALID_TYPE', '必须是有限数字')
      return INVALID_SCHEMA_VALUE
    }
    if ((options.min !== undefined && value < options.min) || (options.max !== undefined && value > options.max)) {
      addIssue(issues, path, 'OUT_OF_RANGE', '数值超出范围')
      return INVALID_SCHEMA_VALUE
    }
    return value
  })
}

function booleanSchema(): InternalSchema<boolean> {
  return createSchema<boolean>((value, path, issues) => {
    if (value === undefined) {
      addIssue(issues, path, 'REQUIRED', '缺少必填字段')
      return INVALID_SCHEMA_VALUE
    }
    if (typeof value !== 'boolean') {
      addIssue(issues, path, 'INVALID_TYPE', '必须是布尔值')
      return INVALID_SCHEMA_VALUE
    }
    return value
  })
}

function literalSchema<T extends string | number | boolean>(expected: T): InternalSchema<T> {
  return createSchema<T>((value, path, issues) => {
    if (value === undefined) {
      addIssue(issues, path, 'REQUIRED', '缺少必填字段')
      return INVALID_SCHEMA_VALUE
    }
    if (value !== expected) {
      addIssue(issues, path, 'INVALID_VALUE', '取值不符合契约')
      return INVALID_SCHEMA_VALUE
    }
    return expected
  })
}

function enumSchema<T extends string>(values: readonly T[]): InternalSchema<T> {
  return createSchema<T>((value, path, issues) => {
    if (value === undefined) {
      addIssue(issues, path, 'REQUIRED', '缺少必填字段')
      return INVALID_SCHEMA_VALUE
    }
    if (typeof value !== 'string') {
      addIssue(issues, path, 'INVALID_TYPE', '必须是字符串枚举值')
      return INVALID_SCHEMA_VALUE
    }
    for (let index = 0; index < values.length; index += 1) {
      if (values[index] === value) return values[index]
    }
    addIssue(issues, path, 'INVALID_VALUE', '取值不在允许的枚举内')
    return INVALID_SCHEMA_VALUE
  })
}

function nullableSchema<T>(inner: InternalSchema<T>): InternalSchema<T | null> {
  return createSchema<T | null>((value, path, issues) => {
    if (value === null) return null
    if (value === undefined) {
      addIssue(issues, path, 'REQUIRED', '缺少必填字段')
      return INVALID_SCHEMA_VALUE
    }
    return inner.parse(value, path, issues)
  })
}

function optionalSchema<T>(inner: InternalSchema<T>): InternalSchema<T | undefined> {
  return createSchema<T | undefined>((value, path, issues) => {
    if (value === undefined) return undefined
    return inner.parse(value, path, issues)
  })
}

function withDefaultSchema<T>(inner: InternalSchema<T>, defaultValue: T): InternalSchema<T> {
  return createSchema<T>((value, path, issues) => {
    if (value === undefined) return defaultValue
    const parsed = inner.parse(value, path, issues)
    return parsed
  })
}

interface ArraySchemaOptions {
  min?: number
  max?: number
}

function arraySchema<T>(item: InternalSchema<T>, options: ArraySchemaOptions = {}): InternalSchema<T[]> {
  const max = options.max === undefined ? 1000 : options.max
  return createSchema<T[]>((value, path, issues) => {
    if (value === undefined) {
      addIssue(issues, path, 'REQUIRED', '缺少必填字段')
      return INVALID_SCHEMA_VALUE
    }
    if (!Array.isArray(value)) {
      addIssue(issues, path, 'INVALID_TYPE', '必须是数组')
      return INVALID_SCHEMA_VALUE
    }
    if (options.min !== undefined && value.length < options.min) {
      addIssue(issues, path, 'OUT_OF_RANGE', '数组元素不足')
      return INVALID_SCHEMA_VALUE
    }
    if (value.length > max) {
      addIssue(issues, path, 'TOO_MANY_ITEMS', '数组元素超过上限')
      return INVALID_SCHEMA_VALUE
    }
    const result: T[] = []
    let valid = true
    for (let index = 0; index < value.length; index += 1) {
      const parsed = item.parse(value[index], joinIndexPath(path, index), issues)
      if (parsed === INVALID_SCHEMA_VALUE) {
        valid = false
      } else {
        result.push(parsed as T)
      }
    }
    return valid ? result : INVALID_SCHEMA_VALUE
  })
}

function objectSchema(
  fields: Record<string, InternalSchema<any>>
): InternalSchema<Record<string, unknown>> {
  const fieldNames = Object.keys(fields)
  return createSchema<Record<string, unknown>>((value, path, issues) => {
    if (value === undefined) {
      addIssue(issues, path, 'REQUIRED', '缺少必填对象')
      return INVALID_SCHEMA_VALUE
    }
    if (!isPlainObjectValue(value)) {
      addIssue(issues, path, 'INVALID_TYPE', '必须是对象')
      return INVALID_SCHEMA_VALUE
    }
    let valid = true
    const keys = Object.keys(value)
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index]
      if (fieldNames.indexOf(key) < 0) {
        addIssue(issues, joinPath(path, key), 'UNKNOWN_FIELD', '不支持的字段')
        valid = false
      }
    }
    const result: Record<string, unknown> = {}
    for (let index = 0; index < fieldNames.length; index += 1) {
      const name = fieldNames[index]
      const raw = hasOwn(value, name) ? value[name] : undefined
      const parsed = fields[name].parse(raw, joinPath(path, name), issues)
      if (parsed === INVALID_SCHEMA_VALUE) {
        valid = false
      } else if (parsed !== undefined) {
        result[name] = parsed
      }
    }
    return valid ? result : INVALID_SCHEMA_VALUE
  })
}

function objectOf<T>(fields: Record<string, InternalSchema<any>>): InternalSchema<T> {
  return objectSchema(fields) as unknown as InternalSchema<T>
}

function checkedSchema<T>(
  base: InternalSchema<T>,
  check: (value: T, issues: MobileValidationIssue[], path: string) => void
): InternalSchema<T> {
  return createSchema<T>((value, path, issues) => {
    const before = issues.length
    const parsed = base.parse(value, path, issues)
    if (parsed === INVALID_SCHEMA_VALUE) return INVALID_SCHEMA_VALUE
    if (issues.length > before) return INVALID_SCHEMA_VALUE
    check(parsed as T, issues, path)
    return issues.length > before ? INVALID_SCHEMA_VALUE : parsed
  })
}

function runSchema<T>(schema: InternalSchema<T>, value: unknown): MobileValidationResult<T> {
  const issues: MobileValidationIssue[] = []
  try {
    const parsed = schema.parse(value, '', issues)
    if (parsed === INVALID_SCHEMA_VALUE) {
      if (issues.length === 0) addIssue(issues, '', 'INVALID_VALUE', '数据不符合契约')
      return { ok: false, issues }
    }
    if (issues.length > 0) return { ok: false, issues }
    return { ok: true, value: parsed as T }
  } catch (_error) {
    return {
      ok: false,
      issues: [{ path: '$', code: 'INVALID_VALUE', message: '数据无法校验' }]
    }
  }
}

function validatorFrom<T>(schema: InternalSchema<T>): MobileValidatorFunction<T> {
  return (value: unknown): MobileValidationResult<T> => runSchema(schema, value)
}

// ---------------------------------------------------------------------------
// 基础值格式（与 M0/M1 真实验证一致；手机业务层的 validation.ts 委托到这些函数）
// ---------------------------------------------------------------------------

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const OPAQUE_SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/
const FINGERPRINT_PATTERN = /^sha256:[0-9a-f]{64}$/
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/
const APP_VERSION_PATTERN = /^[A-Za-z0-9._+-]+$/
const HASH_PATTERN = /^[a-f0-9]{64}$/
const ACTION_PATTERN = /^[a-z][a-z0-9._-]{0,99}$/
const ENTITY_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/
const REQUEST_ID_PATTERN = /^req_[A-Za-z0-9_-]{1,96}$/

export function isMobilePlainObject(value: unknown): value is Record<string, unknown> {
  return isPlainObjectValue(value)
}

export function hasMobileControlCharacters(value: string): boolean {
  return hasControlCharactersValue(value)
}

export function isMobileUuid(value: unknown): value is string {
  return typeof value === 'string' && value.length === MOBILE_LIMITS.uuidLength && UUID_PATTERN.test(value)
}

export function isMobileOpaqueSecret(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length === MOBILE_LIMITS.opaqueSecretLength &&
    OPAQUE_SECRET_PATTERN.test(value)
  )
}

export function isMobileFingerprint(value: unknown): value is string {
  return typeof value === 'string' && value.length === 71 && FINGERPRINT_PATTERN.test(value)
}

export function isMobileIsoDateTime(value: unknown): value is string {
  if (typeof value !== 'string' || value.length < 20 || value.length > 40) return false
  if (!ISO_DATE_PATTERN.test(value)) return false
  return Number.isFinite(Date.parse(value))
}

export function isMobileSafeText(value: unknown, minLength: number, maxLength: number): value is string {
  if (typeof value !== 'string' || value.length < minLength || value.length > maxLength) return false
  return !hasControlCharactersValue(value)
}

export function isMobilePrivateIPv4(value: unknown): value is string {
  if (typeof value !== 'string' || value.length < 7 || value.length > 15) return false
  const parts = value.split('.')
  if (parts.length !== 4) return false
  const octets: number[] = []
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index]
    if (part.length < 1 || part.length > 3) return false
    if (part.length > 1 && part.charAt(0) === '0') return false
    let parsed = 0
    for (let cursor = 0; cursor < part.length; cursor += 1) {
      const code = part.charCodeAt(cursor)
      if (code < 48 || code > 57) return false
      parsed = parsed * 10 + (code - 48)
    }
    if (parsed > 255) return false
    octets.push(parsed)
  }
  const first = octets[0]
  const second = octets[1]
  return (
    first === 10 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
  )
}

export function normalizeMobileDeviceName(value: string): string {
  let cleaned = ''
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 31 || code === 127) continue
    cleaned += value.charAt(index)
  }
  cleaned = cleaned.trim()
  return cleaned.length > MOBILE_LIMITS.deviceNameMaxLength
    ? cleaned.substring(0, MOBILE_LIMITS.deviceNameMaxLength)
    : cleaned
}

export function isValidMobileIdempotencyKey(value: unknown): value is string {
  return typeof value === 'string' && MOBILE_IDEMPOTENCY_KEY_PATTERN.test(value)
}

export function isValidMobileRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1
}

/** 版本不兼容在发起业务校验前识别，供客户端给出升级提示而不是笼统的响应损坏。 */
export function isUnsupportedMobileApiVersion(
  value: unknown,
  expectedVersion: number = MOBILE_API_VERSION
): boolean {
  return (
    isPlainObjectValue(value) &&
    typeof value['apiVersion'] === 'number' &&
    Number.isInteger(value['apiVersion']) &&
    value['apiVersion'] !== expectedVersion
  )
}

// ---------------------------------------------------------------------------
// 可复用的字段与组合 Schema
// ---------------------------------------------------------------------------

const uuidValue = stringSchema({ pattern: UUID_PATTERN, max: MOBILE_LIMITS.uuidLength })
const isoDateTimeValue = createSchema<string>((value, path, issues) => {
  if (value === undefined) {
    addIssue(issues, path, 'REQUIRED', '缺少必填字段')
    return INVALID_SCHEMA_VALUE
  }
  if (typeof value !== 'string') {
    addIssue(issues, path, 'INVALID_TYPE', '必须是字符串')
    return INVALID_SCHEMA_VALUE
  }
  if (!isMobileIsoDateTime(value)) {
    addIssue(issues, path, 'INVALID_FORMAT', '必须是 UTC ISO-8601 时间')
    return INVALID_SCHEMA_VALUE
  }
  return value
})
const nullableIsoDateTimeValue = nullableSchema(isoDateTimeValue)
const opaqueCursorValue = stringSchema({
  min: 1,
  max: MOBILE_LIMITS.cursorMaxLength,
  safe: true,
  pattern: /^\S+$/
})
const deviceNameValue = stringSchema({
  min: MOBILE_LIMITS.deviceNameMinLength,
  max: MOBILE_LIMITS.deviceNameMaxLength,
  safe: true,
  trim: true
})
const appVersionValue = stringSchema({
  min: MOBILE_LIMITS.appVersionMinLength,
  max: MOBILE_LIMITS.appVersionMaxLength,
  safe: true,
  trim: true,
  pattern: APP_VERSION_PATTERN
})
const taskTitleValue = stringSchema({
  min: MOBILE_LIMITS.titleMinLength,
  max: MOBILE_LIMITS.titleMaxLength,
  trim: true
})
const issueTitleValue = taskTitleValue
const evidenceTitleValue = taskTitleValue
const descriptionValue = stringSchema({ min: 0, max: MOBILE_LIMITS.descriptionMaxLength })
const taskTagValue = stringSchema({
  min: MOBILE_LIMITS.tagMinLength,
  max: MOBILE_LIMITS.tagMaxLength,
  trim: true
})
const taskTagsValue = arraySchema(taskTagValue, { max: MOBILE_LIMITS.tagsMaxCount })
const criterionContentValue = stringSchema({
  min: MOBILE_LIMITS.criterionContentMinLength,
  max: MOBILE_LIMITS.criterionContentMaxLength,
  trim: true
})
const progressNoteValue = stringSchema({
  min: MOBILE_LIMITS.progressNoteMinLength,
  max: MOBILE_LIMITS.progressNoteMaxLength,
  trim: true
})
const progressNoteResponseValue = stringSchema({
  min: 0,
  max: MOBILE_LIMITS.progressNoteMaxLength
})
const revisionValue = integerSchema({ min: 1 })
const countValue = integerSchema({ min: 0 })
const positionValue = integerSchema({ min: 0 })
const exitCodeValue = nullableSchema(integerSchema({ min: -2147483648, max: 2147483647 }))
const hashValue = stringSchema({ pattern: HASH_PATTERN, max: 64 })
const actionValue = stringSchema({ pattern: ACTION_PATTERN, max: MOBILE_LIMITS.actionMaxLength })
const entityIdValue = stringSchema({
  pattern: ENTITY_ID_PATTERN,
  max: MOBILE_LIMITS.entityIdMaxLength
})
const requestIdValue = stringSchema({ pattern: REQUEST_ID_PATTERN, max: 100 })
const messageValue = stringSchema({ min: 1, max: 1000, safe: true })
const summaryValue = stringSchema({ min: 1, max: MOBILE_LIMITS.summaryMaxLength })
const secretValue = stringSchema({
  pattern: /^[A-Za-z0-9_-]{43}$/,
  max: MOBILE_LIMITS.opaqueSecretLength
})
/**
 * 客户端提交的配对秘密形状与 M1 网关一致（1–200 字符），格式错误的秘密交由
 * Gateway 认证/状态机返回 401/410 并计入限速，不能提前降级成 400 绕过防枚举语义。
 */
const submittedSecretValue = stringSchema({ min: 1, max: 200 })
const fingerprintValue = stringSchema({ pattern: FINGERPRINT_PATTERN, max: 71 })
const sha256Value = stringSchema({ pattern: HASH_PATTERN, max: 64 })
const shaValue = stringSchema({ pattern: /^[0-9a-fA-F]{4,64}$/, max: 64 })
const privateIpv4Value = createSchema<string>((value, path, issues) => {
  if (value === undefined) {
    addIssue(issues, path, 'REQUIRED', '缺少必填字段')
    return INVALID_SCHEMA_VALUE
  }
  if (typeof value !== 'string') {
    addIssue(issues, path, 'INVALID_TYPE', '必须是字符串')
    return INVALID_SCHEMA_VALUE
  }
  if (!isMobilePrivateIPv4(value)) {
    addIssue(issues, path, 'INVALID_FORMAT', '必须是私有 IPv4 地址')
    return INVALID_SCHEMA_VALUE
  }
  return value
})

export function validateMobileDeviceIdentity(value: unknown): MobileValidationResult<MobileDeviceIdentity> {
  const schema = objectOf<MobileDeviceIdentity>({
    name: deviceNameValue,
    platform: literalSchema('android'),
    appVersion: appVersionValue
  })
  return runSchema(schema, value)
}

function capabilitiesResponseValue(): InternalSchema<MobileCapability[]> {
  return createSchema<MobileCapability[]>((value, path, issues) => {
    const parsed = arraySchema(enumSchema(MOBILE_CAPABILITIES), {
      max: MOBILE_CAPABILITY_CATALOG.length
    }).parse(value, path, issues)
    if (parsed === INVALID_SCHEMA_VALUE) return INVALID_SCHEMA_VALUE
    if (parsed === undefined) return INVALID_SCHEMA_VALUE
    const list = parseMobileCapabilityList(parsed, true)
    if (list === null) {
      addIssue(issues, path, 'INVALID_VALUE', '能力列表无效、重复或缺少固有能力')
      return INVALID_SCHEMA_VALUE
    }
    return list
  })
}

const qrPayloadSchema = objectOf<MobilePairingQrPayload>({
  host: privateIpv4Value,
  port: integerSchema({ min: 1, max: 65535 }),
  apiVersion: literalSchema(MOBILE_API_VERSION),
  serverId: uuidValue,
  challengeId: uuidValue,
  challengeSecret: secretValue,
  caFingerprint: fingerprintValue
})

export const validateMobilePairingQrPayload: MobileValidatorFunction<MobilePairingQrPayload> =
  validatorFrom(qrPayloadSchema)

const pairingQrStringSchema = createSchema<MobilePairingQrPayload>((value, path, issues) => {
  if (value === undefined) {
    addIssue(issues, path, 'REQUIRED', '缺少二维码载荷')
    return INVALID_SCHEMA_VALUE
  }
  if (typeof value !== 'string') {
    addIssue(issues, path, 'INVALID_TYPE', '二维码载荷必须是字符串')
    return INVALID_SCHEMA_VALUE
  }
  if (value.length === 0 || value.length > MOBILE_LIMITS.pairingQrMaxLength) {
    addIssue(issues, path, 'OUT_OF_RANGE', '二维码载荷长度无效')
    return INVALID_SCHEMA_VALUE
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch (_error) {
    addIssue(issues, path, 'INVALID_FORMAT', '二维码载荷不是合法 JSON')
    return INVALID_SCHEMA_VALUE
  }
  if (!isPlainObjectValue(parsed)) {
    addIssue(issues, path, 'INVALID_TYPE', '二维码载荷必须是对象')
    return INVALID_SCHEMA_VALUE
  }
  if (isUnsupportedMobileApiVersion(parsed)) {
    addIssue(issues, joinPath(path, 'apiVersion'), 'UNSUPPORTED_VERSION', '移动接口版本不兼容')
    return INVALID_SCHEMA_VALUE
  }
  return qrPayloadSchema.parse(parsed, path, issues)
})

export const validateMobilePairingQrString: MobileValidatorFunction<MobilePairingQrPayload> =
  validatorFrom(pairingQrStringSchema)

export const validateMobilePairingRequest: MobileValidatorFunction<MobilePairingRequest> = validatorFrom(
  objectOf<MobilePairingRequest>({
    challengeId: uuidValue,
    challengeSecret: submittedSecretValue,
    device: objectOf<MobileDeviceIdentity>({
      name: deviceNameValue,
      platform: literalSchema('android'),
      appVersion: appVersionValue
    })
  })
)

export const validateMobilePairingCreatedResponse: MobileValidatorFunction<MobilePairingCreatedResponse> =
  validatorFrom(
    objectOf<MobilePairingCreatedResponse>({
      status: literalSchema('pending_approval'),
      requestId: uuidValue,
      pollSecret: secretValue,
      expiresAt: isoDateTimeValue
    })
  )

export const validateMobileClaimRequest: MobileValidatorFunction<MobileClaimRequest> = validatorFrom(
  objectOf<MobileClaimRequest>({ pollSecret: submittedSecretValue })
)

const deviceInfoSchema = objectOf<MobileDeviceInfo>({
  id: uuidValue,
  name: deviceNameValue,
  platform: literalSchema('android'),
  createdAt: isoDateTimeValue,
  expiresAt: isoDateTimeValue
})

const claimPendingSchema = objectOf<MobileClaimPendingResponse>({
  status: literalSchema('pending_approval'),
  expiresAt: isoDateTimeValue
})

export const validateMobileClaimPendingResponse: MobileValidatorFunction<MobileClaimPendingResponse> =
  validatorFrom(claimPendingSchema)

const claimApprovedSchema = checkedSchema(
  objectOf<MobileClaimApprovedResponse>({
    status: literalSchema('approved'),
    deviceId: uuidValue,
    token: secretValue,
    device: deviceInfoSchema,
    permissions: capabilitiesResponseValue(),
    expiresAt: isoDateTimeValue
  }),
  (value, issues, path) => {
    if (value.device.id !== value.deviceId) {
      addIssue(issues, joinPath(path, 'deviceId'), 'CONFLICT', '设备 ID 与设备信息不一致')
    }
    if (value.device.expiresAt !== value.expiresAt) {
      addIssue(issues, joinPath(path, 'expiresAt'), 'CONFLICT', '到期时间与设备信息不一致')
    }
  }
)

export const validateMobileClaimApprovedResponse: MobileValidatorFunction<MobileClaimApprovedResponse> =
  validatorFrom(claimApprovedSchema)

const claimResponseSchema = createSchema<MobileClaimResponse>((value, path, issues) => {
  if (!isPlainObjectValue(value)) {
    addIssue(issues, path, 'INVALID_TYPE', '必须是对象')
    return INVALID_SCHEMA_VALUE
  }
  if (value['status'] === 'approved') return claimApprovedSchema.parse(value, path, issues) as MobileClaimResponse
  if (value['status'] === 'pending_approval') return claimPendingSchema.parse(value, path, issues) as MobileClaimResponse
  addIssue(issues, joinPath(path, 'status'), 'INVALID_VALUE', '领取状态必须是 pending_approval 或 approved')
  return INVALID_SCHEMA_VALUE
})

export const validateMobileClaimResponse: MobileValidatorFunction<MobileClaimResponse> =
  validatorFrom(claimResponseSchema)

const serverInfoSchema = objectOf<MobileServerInfo>({
  serverId: uuidValue,
  serverName: stringSchema({
    min: MOBILE_LIMITS.serverNameMinLength,
    max: MOBILE_LIMITS.serverNameMaxLength,
    safe: true
  }),
  apiVersion: literalSchema(MOBILE_API_VERSION),
  desktopVersion: stringSchema({
    min: MOBILE_LIMITS.desktopVersionMinLength,
    max: MOBILE_LIMITS.desktopVersionMaxLength,
    safe: true
  })
})

export const validateMobileConnectionResponse: MobileValidatorFunction<MobileConnectionResponse> = validatorFrom(
  objectOf<MobileConnectionResponse>({
    status: literalSchema('connected'),
    serverId: uuidValue,
    serverName: stringSchema({
      min: MOBILE_LIMITS.serverNameMinLength,
      max: MOBILE_LIMITS.serverNameMaxLength,
      safe: true
    }),
    apiVersion: literalSchema(MOBILE_API_VERSION),
    desktopVersion: stringSchema({
      min: MOBILE_LIMITS.desktopVersionMinLength,
      max: MOBILE_LIMITS.desktopVersionMaxLength,
      safe: true
    }),
    serverTime: isoDateTimeValue,
    capabilities: capabilitiesResponseValue()
  })
)

export const validateMobileDeviceResponse: MobileValidatorFunction<MobileDeviceResponse> = validatorFrom(
  objectOf<MobileDeviceResponse>({
    device: deviceInfoSchema,
    permissions: capabilitiesResponseValue(),
    server: serverInfoSchema,
    serverTime: isoDateTimeValue
  })
)

export const validateMobileErrorResponse: MobileValidatorFunction<MobileErrorResponse> = validatorFrom(
  objectOf<MobileErrorResponse>({
    error: objectOf<MobileErrorResponse['error']>({
      code: enumSchema(MOBILE_ERROR_CODES),
      message: messageValue,
      requestId: requestIdValue,
      details: optionalSchema(
        objectOf<MobileErrorDetails>({
          currentRevision: optionalSchema(integerSchema({ min: 1 })),
          retryAfterSeconds: optionalSchema(integerSchema({ min: 1, max: 86400 }))
        })
      )
    })
  })
)

// ---------------------------------------------------------------------------
// 查询参数 Schema（原始 HTTP 查询值均为字符串，校验后返回归一化数字/布尔值）
// ---------------------------------------------------------------------------

function queryLimitSchema(defaultValue: number, maxValue: number): InternalSchema<number> {
  return withDefaultSchema(
    createSchema<number>((value, path, issues) => {
      if (typeof value !== 'string' || !/^(0|[1-9][0-9]*)$/.test(value)) {
        addIssue(issues, path, 'INVALID_FORMAT', 'limit 必须是十进制整数')
        return INVALID_SCHEMA_VALUE
      }
      const parsed = Number(value)
      if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maxValue) {
        addIssue(issues, path, 'OUT_OF_RANGE', 'limit 超出允许范围')
        return INVALID_SCHEMA_VALUE
      }
      return parsed
    }),
    defaultValue
  )
}

function queryBooleanSchema(): InternalSchema<boolean> {
  return createSchema<boolean>((value, path, issues) => {
    if (value === 'true') return true
    if (value === 'false') return false
    addIssue(issues, path, 'INVALID_VALUE', '布尔查询参数只能是 true 或 false')
    return INVALID_SCHEMA_VALUE
  })
}

function pageQueryFields(): Record<string, InternalSchema<any>> {
  return {
    limit: queryLimitSchema(MOBILE_LIMITS.pageDefaultLimit, MOBILE_LIMITS.pageMaxLimit),
    cursor: optionalSchema(opaqueCursorValue)
  }
}

const pageQuerySchema = objectOf<MobilePageQuery>(pageQueryFields())
export const validateMobilePageQuery: MobileValidatorFunction<MobilePageQuery> = validatorFrom(pageQuerySchema)

export const validateMobileEmptyQuery: MobileValidatorFunction<Record<string, never>> = validatorFrom(
  objectOf<Record<string, never>>({})
)

const taskListQuerySchema = objectOf<MobileTaskListQuery>({
  ...pageQueryFields(),
  status: optionalSchema(enumSchema(MOBILE_TASK_STATUSES)),
  priority: optionalSchema(enumSchema(MOBILE_TASK_PRIORITIES)),
  tag: optionalSchema(taskTagValue),
  parentId: optionalSchema(uuidValue),
  rootOnly: optionalSchema(queryBooleanSchema()),
  search: optionalSchema(stringSchema({ min: 0, max: 200 })),
  dueBefore: optionalSchema(isoDateTimeValue)
})
export const validateMobileTaskListQuery: MobileValidatorFunction<MobileTaskListQuery> =
  validatorFrom(taskListQuerySchema)

const taskTreeQuerySchema = objectOf<MobileTaskTreeQuery>({
  rootTaskId: optionalSchema(uuidValue),
  maxDepth: withDefaultSchema(
    createSchema<number>((value, path, issues) => {
      if (typeof value !== 'string' || !/^(0|[1-9][0-9]*)$/.test(value)) {
        addIssue(issues, path, 'INVALID_FORMAT', 'maxDepth 必须是十进制整数')
        return INVALID_SCHEMA_VALUE
      }
      const parsed = Number(value)
      if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MOBILE_LIMITS.treeMaxDepth) {
        addIssue(issues, path, 'OUT_OF_RANGE', 'maxDepth 超出允许范围')
        return INVALID_SCHEMA_VALUE
      }
      return parsed
    }),
    MOBILE_LIMITS.treeDefaultMaxDepth
  )
})
export const validateMobileTaskTreeQuery: MobileValidatorFunction<MobileTaskTreeQuery> =
  validatorFrom(taskTreeQuerySchema)

const issueListQuerySchema = objectOf<MobileIssueListQuery>({
  ...pageQueryFields(),
  taskId: optionalSchema(uuidValue),
  status: optionalSchema(enumSchema(MOBILE_ISSUE_STATUSES)),
  severity: optionalSchema(enumSchema(MOBILE_ISSUE_SEVERITIES))
})
export const validateMobileIssueListQuery: MobileValidatorFunction<MobileIssueListQuery> =
  validatorFrom(issueListQuerySchema)

const evidencePageQuerySchema = objectOf<MobilePageQuery>(pageQueryFields())
export const validateMobileEvidencePageQuery: MobileValidatorFunction<MobilePageQuery> =
  validatorFrom(evidencePageQuerySchema)

const gitCommitListQuerySchema = objectOf<MobileGitCommitListQuery>({
  limit: queryLimitSchema(MOBILE_LIMITS.gitCommitDefaultLimit, MOBILE_LIMITS.gitCommitMaxLimit)
})
export const validateMobileGitCommitListQuery: MobileValidatorFunction<MobileGitCommitListQuery> =
  validatorFrom(gitCommitListQuerySchema)

const cognitiveSessionsQuerySchema = objectOf<MobileCognitiveSessionsQuery>({
  ...pageQueryFields(),
  status: optionalSchema(enumSchema(MOBILE_COGNITIVE_SESSION_STATUSES)),
  rootTaskId: optionalSchema(uuidValue),
  origin: optionalSchema(enumSchema(MOBILE_COGNITIVE_ORIGINS)),
  controller: optionalSchema(enumSchema(MOBILE_COGNITIVE_CONTROLLERS))
})
export const validateMobileCognitiveSessionsQuery: MobileValidatorFunction<MobileCognitiveSessionsQuery> =
  validatorFrom(cognitiveSessionsQuerySchema)

const cognitiveCyclesQuerySchema = objectOf<MobilePageQuery>(pageQueryFields())
export const validateMobileCognitiveCyclesQuery: MobileValidatorFunction<MobilePageQuery> =
  validatorFrom(cognitiveCyclesQuerySchema)

const gateRunsQuerySchema = objectOf<MobileDeliveryGateRunsQuery>({
  limit: queryLimitSchema(MOBILE_LIMITS.gateRunsDefaultLimit, MOBILE_LIMITS.gateRunsMaxLimit)
})
export const validateMobileDeliveryGateRunsQuery: MobileValidatorFunction<MobileDeliveryGateRunsQuery> =
  validatorFrom(gateRunsQuerySchema)

const auditQuerySchema = objectOf<MobileAuditQuery>({
  ...pageQueryFields(),
  entityType: optionalSchema(enumSchema(MOBILE_AUDIT_ENTITY_TYPES)),
  entityId: optionalSchema(entityIdValue)
})
export const validateMobileAuditQuery: MobileValidatorFunction<MobileAuditQuery> =
  validatorFrom(auditQuerySchema)

// ---------------------------------------------------------------------------
// 任务 DTO 与写入请求
// ---------------------------------------------------------------------------

const taskSummaryFieldSchemas = {
  id: uuidValue,
  parentId: nullableSchema(uuidValue),
  title: taskTitleValue,
  description: descriptionValue,
  status: enumSchema(MOBILE_TASK_STATUSES),
  priority: enumSchema(MOBILE_TASK_PRIORITIES),
  dueAt: nullableIsoDateTimeValue,
  blockDeep: booleanSchema(),
  position: positionValue,
  tags: taskTagsValue,
  startedAt: nullableIsoDateTimeValue,
  completedAt: nullableIsoDateTimeValue,
  progressPercent: nullableSchema(integerSchema({ min: 0, max: 100 })),
  progressNote: nullableSchema(progressNoteResponseValue),
  progressUpdatedAt: nullableIsoDateTimeValue,
  createdAt: isoDateTimeValue,
  updatedAt: isoDateTimeValue,
  revision: revisionValue
}

const taskSummarySchema = objectOf<MobileTaskSummary>(taskSummaryFieldSchemas)
export const validateMobileTaskSummary: MobileValidatorFunction<MobileTaskSummary> = validatorFrom(
  taskSummarySchema
)

const taskRefSchema = objectOf<MobileTaskRef>({
  id: uuidValue,
  title: taskTitleValue,
  status: enumSchema(MOBILE_TASK_STATUSES),
  priority: enumSchema(MOBILE_TASK_PRIORITIES),
  revision: revisionValue,
  updatedAt: isoDateTimeValue
})

const taskPageSchema = objectOf<MobileTaskPage>({
  items: arraySchema(taskSummarySchema, { max: MOBILE_LIMITS.pageMaxLimit }),
  nextCursor: nullableSchema(opaqueCursorValue)
})
export const validateMobileTaskPage: MobileValidatorFunction<MobileTaskPage> = validatorFrom(taskPageSchema)

function parseTaskTreeNode(
  value: unknown,
  path: string,
  issues: MobileValidationIssue[],
  counter: { count: number }
): MobileTaskTreeNode | InvalidSchemaValue {
  if (!isPlainObjectValue(value)) {
    addIssue(issues, path, 'INVALID_TYPE', '任务树节点必须是对象')
    return INVALID_SCHEMA_VALUE
  }
  counter.count += 1
  if (counter.count > MOBILE_LIMITS.treeMaxNodes) {
    addIssue(issues, path, 'TOO_MANY_ITEMS', '任务树节点超过上限')
    return INVALID_SCHEMA_VALUE
  }
  const withoutChildren: Record<string, unknown> = {}
  const keys = Object.keys(value)
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index]
    if (key !== 'children') withoutChildren[key] = value[key]
  }
  const base = taskSummarySchema.parse(withoutChildren, path, issues)
  if (base === INVALID_SCHEMA_VALUE || base === undefined) return INVALID_SCHEMA_VALUE
  const childrenPath = joinPath(path, 'children')
  if (!hasOwn(value, 'children') || value['children'] === undefined) {
    addIssue(issues, childrenPath, 'REQUIRED', '缺少子节点数组')
    return INVALID_SCHEMA_VALUE
  }
  const childrenRaw = value['children']
  if (!Array.isArray(childrenRaw)) {
    addIssue(issues, childrenPath, 'INVALID_TYPE', '子节点必须是数组')
    return INVALID_SCHEMA_VALUE
  }
  const children: MobileTaskTreeNode[] = []
  for (let index = 0; index < childrenRaw.length; index += 1) {
    const child = parseTaskTreeNode(childrenRaw[index], joinIndexPath(childrenPath, index), issues, counter)
    if (isInvalidSchemaValue(child)) return INVALID_SCHEMA_VALUE
    children.push(child)
  }
  return { ...base, children }
}

const taskTreeSchema = objectOf<MobileTaskTreeResponse>({
  items: createSchema<MobileTaskTreeNode[]>((value, path, issues) => {
    if (value === undefined) {
      addIssue(issues, path, 'REQUIRED', '缺少任务树节点')
      return INVALID_SCHEMA_VALUE
    }
    if (!Array.isArray(value)) {
      addIssue(issues, path, 'INVALID_TYPE', '任务树节点必须是数组')
      return INVALID_SCHEMA_VALUE
    }
    if (value.length > MOBILE_LIMITS.treeMaxNodes) {
      addIssue(issues, path, 'TOO_MANY_ITEMS', '任务树节点超过上限')
      return INVALID_SCHEMA_VALUE
    }
    const counter = { count: 0 }
    const nodes: MobileTaskTreeNode[] = []
    for (let index = 0; index < value.length; index += 1) {
      const node = parseTaskTreeNode(value[index], joinIndexPath(path, index), issues, counter)
      if (isInvalidSchemaValue(node)) return INVALID_SCHEMA_VALUE
      nodes.push(node)
    }
    return nodes
  }),
  truncated: booleanSchema(),
  maxDepth: integerSchema({ min: 1, max: MOBILE_LIMITS.treeMaxDepth }),
  maxNodes: literalSchema(MOBILE_LIMITS.treeMaxNodes)
})
export const validateMobileTaskTreeResponse: MobileValidatorFunction<MobileTaskTreeResponse> =
  validatorFrom(taskTreeSchema)

const createTaskSchema = checkedSchema(
  objectOf<MobileCreateTaskRequest>({
    title: taskTitleValue,
    parentId: optionalSchema(nullableSchema(uuidValue)),
    description: optionalSchema(descriptionValue),
    priority: optionalSchema(enumSchema(MOBILE_TASK_PRIORITIES)),
    dueAt: optionalSchema(nullableIsoDateTimeValue),
    blockDeep: optionalSchema(booleanSchema()),
    tags: optionalSchema(taskTagsValue),
    expectedParentRevision: optionalSchema(revisionValue)
  }),
  (value, issues, path) => {
    const hasParent = typeof value.parentId === 'string' && value.parentId.length > 0
    if (hasParent && value.expectedParentRevision === undefined) {
      addIssue(
        issues,
        joinPath(path, 'expectedParentRevision'),
        'REQUIRED',
        '创建子任务必须提交期望父任务修订号'
      )
    }
    if (!hasParent && value.expectedParentRevision !== undefined) {
      addIssue(
        issues,
        joinPath(path, 'expectedParentRevision'),
        'CONFLICT',
        '根任务不允许提交 expectedParentRevision'
      )
    }
  }
)
export const validateMobileCreateTaskRequest: MobileValidatorFunction<MobileCreateTaskRequest> =
  validatorFrom(createTaskSchema)

const updateTaskSchema = checkedSchema(
  objectOf<MobileUpdateTaskRequest>({
    expectedRevision: revisionValue,
    title: optionalSchema(taskTitleValue),
    description: optionalSchema(descriptionValue),
    priority: optionalSchema(enumSchema(MOBILE_TASK_PRIORITIES)),
    dueAt: optionalSchema(nullableIsoDateTimeValue),
    blockDeep: optionalSchema(booleanSchema()),
    tags: optionalSchema(taskTagsValue),
    status: optionalSchema(enumSchema(MOBILE_TASK_STATUSES))
  }),
  (value, issues, path) => {
    if (
      value.title === undefined &&
      value.description === undefined &&
      value.priority === undefined &&
      value.dueAt === undefined &&
      value.blockDeep === undefined &&
      value.tags === undefined &&
      value.status === undefined
    ) {
      addIssue(issues, path, 'INVALID_VALUE', '至少需要修改一个字段')
    }
  }
)
export const validateMobileUpdateTaskRequest: MobileValidatorFunction<MobileUpdateTaskRequest> =
  validatorFrom(updateTaskSchema)

const taskProgressSchema = objectOf<MobileTaskProgressRequest>({
  expectedRevision: revisionValue,
  percent: integerSchema({ min: 0, max: 99 }),
  note: progressNoteValue
})
export const validateMobileTaskProgressRequest: MobileValidatorFunction<MobileTaskProgressRequest> =
  validatorFrom(taskProgressSchema)

// ---------------------------------------------------------------------------
// 问题、证据与 Git 证据 DTO
// ---------------------------------------------------------------------------

const issueCriterionSchema = objectOf<MobileIssueCriterion>({
  id: uuidValue,
  content: stringSchema({
    min: MOBILE_LIMITS.criterionContentMinLength,
    max: MOBILE_LIMITS.criterionContentMaxLength
  }),
  status: enumSchema(MOBILE_ISSUE_CRITERION_STATUSES),
  position: positionValue
})

const criterionSchema = objectOf<MobileCriterion>({
  id: uuidValue,
  content: stringSchema({
    min: MOBILE_LIMITS.criterionContentMinLength,
    max: MOBILE_LIMITS.criterionContentMaxLength
  }),
  status: enumSchema(MOBILE_CRITERION_STATUSES),
  requireManualReview: booleanSchema(),
  position: positionValue
})

const issueVerificationResultSchema = objectOf<MobileIssueVerificationResult>({
  criterionId: uuidValue,
  result: enumSchema(MOBILE_ISSUE_CRITERION_STATUSES),
  evidence: optionalSchema(
    stringSchema({ min: 0, max: MOBILE_LIMITS.issueVerificationEvidenceMaxLength })
  )
})

const issueVerificationSchema = objectOf<MobileIssueVerification>({
  id: uuidValue,
  passed: booleanSchema(),
  mode: enumSchema(MOBILE_ACCEPTANCE_MODES),
  notes: nullableSchema(
    stringSchema({ min: 0, max: MOBILE_LIMITS.issueVerificationNotesMaxLength })
  ),
  results: arraySchema(issueVerificationResultSchema, {
    max: MOBILE_LIMITS.issueVerificationResultsMax
  }),
  source: enumSchema(MOBILE_SOURCES),
  createdAt: isoDateTimeValue
})

const issueSummaryFieldSchemas = {
  id: uuidValue,
  taskId: uuidValue,
  title: issueTitleValue,
  description: descriptionValue,
  severity: enumSchema(MOBILE_ISSUE_SEVERITIES),
  status: enumSchema(MOBILE_ISSUE_STATUSES),
  acceptanceMode: enumSchema(MOBILE_ACCEPTANCE_MODES),
  revision: revisionValue,
  createdAt: isoDateTimeValue,
  updatedAt: isoDateTimeValue,
  resolvedAt: nullableIsoDateTimeValue
}

const issueSummarySchema = objectOf<MobileIssueSummary>({
  ...issueSummaryFieldSchemas,
  criteria: optionalSchema(
    arraySchema(issueCriterionSchema, { max: MOBILE_LIMITS.issueDetailCriteriaMax })
  )
})
export const validateMobileIssueSummary: MobileValidatorFunction<MobileIssueSummary> =
  validatorFrom(issueSummarySchema)

const issueDetailSchema = objectOf<MobileIssueDetail>({
  ...issueSummaryFieldSchemas,
  criteria: arraySchema(issueCriterionSchema, { max: MOBILE_LIMITS.issueDetailCriteriaMax }),
  verifications: arraySchema(issueVerificationSchema, {
    max: MOBILE_LIMITS.issueDetailVerificationsMax
  })
})
export const validateMobileIssueDetail: MobileValidatorFunction<MobileIssueDetail> =
  validatorFrom(issueDetailSchema)

const issuePageSchema = objectOf<MobileIssuePage>({
  items: arraySchema(issueSummarySchema, { max: MOBILE_LIMITS.pageMaxLimit }),
  nextCursor: nullableSchema(opaqueCursorValue)
})
export const validateMobileIssuePage: MobileValidatorFunction<MobileIssuePage> = validatorFrom(issuePageSchema)

const createIssueSchema = objectOf<MobileCreateIssueRequest>({
  taskId: uuidValue,
  expectedTaskRevision: revisionValue,
  title: issueTitleValue,
  description: optionalSchema(descriptionValue),
  severity: optionalSchema(enumSchema(MOBILE_ISSUE_SEVERITIES)),
  criteria: optionalSchema(arraySchema(criterionContentValue, { max: MOBILE_LIMITS.criteriaMaxCount }))
})
export const validateMobileCreateIssueRequest: MobileValidatorFunction<MobileCreateIssueRequest> =
  validatorFrom(createIssueSchema)

const taskDetailSchema = checkedSchema(
  objectOf<MobileTaskDetail>({
    task: taskSummarySchema,
    parent: nullableSchema(taskRefSchema),
    criteria: arraySchema(criterionSchema, { max: MOBILE_LIMITS.taskDetailCriteriaMax }),
    childSummaries: arraySchema(taskRefSchema, {
      max: MOBILE_LIMITS.taskDetailChildSummariesMax
    }),
    childCount: countValue,
    issueSummaries: arraySchema(issueSummarySchema, {
      max: MOBILE_LIMITS.taskDetailIssueSummariesMax
    }),
    issueCount: countValue
  }),
  (value, issues, path) => {
    if (value.childCount < value.childSummaries.length) {
      addIssue(issues, joinPath(path, 'childCount'), 'CONFLICT', '子任务总数不能小于返回的摘要数量')
    }
    if (value.issueCount < value.issueSummaries.length) {
      addIssue(issues, joinPath(path, 'issueCount'), 'CONFLICT', '问题总数不能小于返回的摘要数量')
    }
  }
)
export const validateMobileTaskDetail: MobileValidatorFunction<MobileTaskDetail> = validatorFrom(taskDetailSchema)

const evidenceArtifactSchema = objectOf<MobileEvidenceArtifact>({
  originalName: stringSchema({
    min: 1,
    max: MOBILE_LIMITS.evidenceArtifactNameMaxLength,
    safe: true
  }),
  mime: stringSchema({
    min: 1,
    max: MOBILE_LIMITS.evidenceArtifactMimeMaxLength,
    safe: true
  }),
  size: integerSchema({ min: 0 }),
  sha256: sha256Value,
  createdAt: isoDateTimeValue
})

const evidenceItemSchema = checkedSchema(
  objectOf<MobileEvidenceItem>({
    id: uuidValue,
    taskId: uuidValue,
    issueId: nullableSchema(uuidValue),
    criterionId: nullableSchema(uuidValue),
    kind: enumSchema(MOBILE_EVIDENCE_KINDS),
    title: evidenceTitleValue,
    content: optionalSchema(
      stringSchema({
        min: MOBILE_LIMITS.evidenceContentMinLength,
        max: MOBILE_LIMITS.evidenceContentMaxLength
      })
    ),
    source: enumSchema(MOBILE_SOURCES),
    createdAt: isoDateTimeValue,
    artifact: optionalSchema(evidenceArtifactSchema)
  }),
  (value, issues, path) => {
    if (value.kind === 'file') {
      if (value.content !== undefined) {
        addIssue(issues, joinPath(path, 'content'), 'UNKNOWN_FIELD', '文件证据不返回正文内容')
      }
      if (value.artifact === undefined) {
        addIssue(issues, joinPath(path, 'artifact'), 'REQUIRED', '文件证据缺少安全元数据')
      }
    } else {
      if (value.content === undefined) {
        addIssue(issues, joinPath(path, 'content'), 'REQUIRED', '文本或链接证据缺少内容')
      }
      if (value.artifact !== undefined) {
        addIssue(issues, joinPath(path, 'artifact'), 'UNKNOWN_FIELD', '仅文件证据允许返回文件元数据')
      }
    }
  }
)
export const validateMobileEvidenceItem: MobileValidatorFunction<MobileEvidenceItem> =
  validatorFrom(evidenceItemSchema)

const evidencePageSchema = objectOf<MobileEvidencePage>({
  items: arraySchema(evidenceItemSchema, { max: MOBILE_LIMITS.pageMaxLimit }),
  nextCursor: nullableSchema(opaqueCursorValue)
})
export const validateMobileEvidencePage: MobileValidatorFunction<MobileEvidencePage> =
  validatorFrom(evidencePageSchema)

const createEvidenceSchema = objectOf<MobileCreateEvidenceRequest>({
  expectedTaskRevision: revisionValue,
  kind: enumSchema(['note', 'link'] as const),
  title: evidenceTitleValue,
  content: stringSchema({
    min: MOBILE_LIMITS.evidenceContentMinLength,
    max: MOBILE_LIMITS.evidenceContentMaxLength,
    trim: true
  }),
  issueId: optionalSchema(uuidValue),
  criterionId: optionalSchema(uuidValue)
})
export const validateMobileCreateEvidenceRequest: MobileValidatorFunction<MobileCreateEvidenceRequest> =
  validatorFrom(createEvidenceSchema)

const gitCommitItemSchema = objectOf<MobileGitCommitItem>({
  id: uuidValue,
  taskId: uuidValue,
  sha: shaValue,
  branch: stringSchema({ min: 1, max: 255 }),
  subject: stringSchema({ min: 1, max: 2000 }),
  author: stringSchema({ min: 1, max: 255 }),
  committedAt: isoDateTimeValue,
  filesChanged: countValue,
  insertions: countValue,
  deletions: countValue,
  source: enumSchema(MOBILE_SOURCES),
  createdAt: isoDateTimeValue
})

const gitCommitListSchema = checkedSchema(
  objectOf<MobileGitCommitListResponse>({
    items: arraySchema(gitCommitItemSchema, { max: MOBILE_LIMITS.gitCommitMaxLimit }),
    truncated: booleanSchema(),
    limit: integerSchema({ min: 1, max: MOBILE_LIMITS.gitCommitMaxLimit })
  }),
  (value, issues, path) => {
    if (value.items.length > value.limit) {
      addIssue(issues, joinPath(path, 'items'), 'TOO_MANY_ITEMS', 'Git 提交数量超过本次上限')
    }
    if (value.truncated && value.items.length !== value.limit) {
      addIssue(issues, joinPath(path, 'truncated'), 'CONFLICT', '截断标记与返回数量不一致')
    }
  }
)
export const validateMobileGitCommitListResponse: MobileValidatorFunction<MobileGitCommitListResponse> =
  validatorFrom(gitCommitListSchema)

// ---------------------------------------------------------------------------
// 运行（认知会话 / FCVM）只读 DTO
// ---------------------------------------------------------------------------

const cognitiveObjectiveSchema = objectOf<MobileCognitiveObjective>({
  title: taskTitleValue,
  description: descriptionValue
})

const cognitiveInnerLoopSchema = objectOf<MobileCognitiveInnerLoop>({
  state: enumSchema(MOBILE_COGNITIVE_INNER_STATES),
  attempt: revisionValue,
  taskId: nullableSchema(uuidValue),
  taskTitle: nullableSchema(stringSchema({ min: 0, max: MOBILE_LIMITS.titleMaxLength })),
  detail: nullableSchema(stringSchema({ min: 0, max: MOBILE_LIMITS.descriptionMaxLength })),
  updatedAt: isoDateTimeValue
})

const cognitiveSessionSchema = objectOf<MobileCognitiveSession>({
  id: uuidValue,
  rootTaskId: uuidValue,
  status: enumSchema(MOBILE_COGNITIVE_SESSION_STATUSES),
  origin: enumSchema(MOBILE_COGNITIVE_ORIGINS),
  controller: enumSchema(MOBILE_COGNITIVE_CONTROLLERS),
  goalEpoch: revisionValue,
  objective: cognitiveObjectiveSchema,
  revision: countValue,
  createdAt: isoDateTimeValue,
  updatedAt: isoDateTimeValue,
  startedAt: nullableIsoDateTimeValue,
  endedAt: nullableIsoDateTimeValue,
  lastCycleAt: nullableIsoDateTimeValue
})
export const validateMobileCognitiveSession: MobileValidatorFunction<MobileCognitiveSession> =
  validatorFrom(cognitiveSessionSchema)

const cognitiveSessionPageSchema = objectOf<MobileCognitiveSessionPage>({
  items: arraySchema(cognitiveSessionSchema, { max: MOBILE_LIMITS.pageMaxLimit }),
  nextCursor: nullableSchema(opaqueCursorValue)
})
export const validateMobileCognitiveSessionPage: MobileValidatorFunction<MobileCognitiveSessionPage> =
  validatorFrom(cognitiveSessionPageSchema)

const cognitiveProgressSchema = objectOf<MobileCognitiveProgress>({
  total: countValue,
  pending: countValue,
  inProgress: countValue,
  completed: countValue,
  cancelled: countValue,
  blocked: countValue,
  unfinished: countValue,
  completionRatio: numberSchema({ min: 0, max: 1 }),
  lastActivityAt: nullableIsoDateTimeValue
})

const cognitiveExecutionSchema = objectOf<MobileCognitiveExecution>({
  currentTaskId: nullableSchema(uuidValue),
  currentTaskTitle: nullableSchema(stringSchema({ min: 0, max: MOBILE_LIMITS.titleMaxLength })),
  lastReportedAt: isoDateTimeValue,
  innerLoop: cognitiveInnerLoopSchema,
  retriesUsed: countValue,
  maxRetries: countValue,
  nextRetryAt: nullableIsoDateTimeValue
})

const cognitiveStateSchema = objectOf<MobileCognitiveState>({
  dataUpdatedAt: isoDateTimeValue,
  objective: cognitiveObjectiveSchema,
  progress: cognitiveProgressSchema,
  execution: cognitiveExecutionSchema,
  waitReason: nullableSchema(stringSchema({ min: 0, max: 200 })),
  waitReasonText: nullableSchema(stringSchema({ min: 0, max: MOBILE_LIMITS.descriptionMaxLength })),
  requiresHuman: booleanSchema()
})

const cognitiveSessionDetailSchema = objectOf<MobileCognitiveSessionDetail>({
  session: cognitiveSessionSchema,
  state: nullableSchema(cognitiveStateSchema),
  cycleCount: countValue,
  decisionCount: countValue
})
export const validateMobileCognitiveSessionDetail: MobileValidatorFunction<MobileCognitiveSessionDetail> =
  validatorFrom(cognitiveSessionDetailSchema)

const cognitiveCycleSchema = objectOf<MobileCognitiveCycle>({
  id: uuidValue,
  seq: revisionValue,
  triggerKind: enumSchema(MOBILE_COGNITIVE_TRIGGER_KINDS),
  status: enumSchema(MOBILE_COGNITIVE_CYCLE_STATUSES),
  startedAt: isoDateTimeValue,
  finishedAt: isoDateTimeValue,
  attempt: revisionValue,
  innerLoop: cognitiveInnerLoopSchema,
  decision: nullableSchema(enumSchema(MOBILE_COGNITIVE_DECISIONS)),
  decisionReason: nullableSchema(stringSchema({ min: 0, max: MOBILE_LIMITS.descriptionMaxLength })),
  verifyOk: booleanSchema()
})

const cognitiveCyclePageSchema = objectOf<MobileCognitiveCyclePage>({
  items: arraySchema(cognitiveCycleSchema, { max: MOBILE_LIMITS.pageMaxLimit }),
  nextCursor: nullableSchema(opaqueCursorValue)
})
export const validateMobileCognitiveCyclePage: MobileValidatorFunction<MobileCognitiveCyclePage> =
  validatorFrom(cognitiveCyclePageSchema)

// ---------------------------------------------------------------------------
// Delivery Gate 只读白名单 DTO
// ---------------------------------------------------------------------------

const gateCountsSchema = objectOf<MobileDeliveryGateCounts>({
  required: countValue,
  total: countValue,
  passed: countValue,
  failed: countValue,
  blocked: countValue,
  pending: countValue,
  running: countValue,
  skipped: countValue
})

const gateRunSummaryFieldSchemas = {
  id: uuidValue,
  rootTaskId: uuidValue,
  sessionId: nullableSchema(uuidValue),
  status: enumSchema(MOBILE_DELIVERY_GATE_STATUSES),
  outcome: nullableSchema(enumSchema(MOBILE_DELIVERY_OUTCOMES)),
  profile: enumSchema(MOBILE_DELIVERY_PROFILES),
  attempt: revisionValue,
  revision: countValue,
  snapshotHash: hashValue,
  policyVersion: revisionValue,
  createdAt: isoDateTimeValue,
  startedAt: nullableIsoDateTimeValue,
  completedAt: nullableIsoDateTimeValue,
  invalidatedAt: nullableIsoDateTimeValue,
  invalidationReason: nullableSchema(stringSchema({ min: 0, max: 4000 }))
}

const gateRunSummarySchema = objectOf<MobileDeliveryGateRunSummary>(gateRunSummaryFieldSchemas)

const gateCheckSchema = objectOf<MobileDeliveryCheck>({
  id: uuidValue,
  checkKey: enumSchema(MOBILE_DELIVERY_CHECK_KEYS),
  title: stringSchema({ min: 1, max: 500 }),
  required: booleanSchema(),
  kind: enumSchema(MOBILE_DELIVERY_CHECK_KINDS),
  status: enumSchema(MOBILE_DELIVERY_CHECK_STATUSES),
  evidenceType: nullableSchema(enumSchema(MOBILE_DELIVERY_EVIDENCE_TYPES)),
  exitCode: exitCodeValue,
  startedAt: nullableIsoDateTimeValue,
  completedAt: nullableIsoDateTimeValue,
  summary: nullableSchema(stringSchema({ min: 0, max: 4000 }))
})

const gateEvidenceSchema = objectOf<MobileDeliveryGateEvidence>({
  id: uuidValue,
  checkId: nullableSchema(uuidValue),
  evidenceType: enumSchema(MOBILE_DELIVERY_EVIDENCE_TYPES),
  valid: booleanSchema(),
  invalidatedAt: nullableIsoDateTimeValue,
  invalidatedReason: nullableSchema(stringSchema({ min: 0, max: 4000 })),
  conclusion: nullableSchema(stringSchema({ min: 0, max: 4000 })),
  summary: nullableSchema(stringSchema({ min: 0, max: 4000 }))
})

const gateExecutionSchema = objectOf<MobileDeliveryGateExecution>({
  id: uuidValue,
  checkId: uuidValue,
  status: enumSchema(MOBILE_DELIVERY_EXECUTION_STATUSES),
  exitCode: exitCodeValue,
  timedOut: booleanSchema(),
  cancelled: booleanSchema(),
  stdoutBytes: countValue,
  stderrBytes: countValue,
  startedAt: isoDateTimeValue,
  completedAt: nullableIsoDateTimeValue,
  errorSummary: nullableSchema(stringSchema({ min: 0, max: 4000 }))
})

const gateRepairSchema = objectOf<MobileDeliveryGateRepair>({
  id: uuidValue,
  checkId: uuidValue,
  description: stringSchema({ min: 1, max: 4000 }),
  targetTaskId: nullableSchema(uuidValue),
  issueId: nullableSchema(uuidValue),
  createdAt: isoDateTimeValue
})

const gateRunDetailSchema = objectOf<MobileDeliveryGateRunDetail>({
  ...gateRunSummaryFieldSchemas,
  checks: arraySchema(gateCheckSchema, { max: MOBILE_LIMITS.gateRunDetailArrayMax }),
  evidence: arraySchema(gateEvidenceSchema, { max: MOBILE_LIMITS.gateRunDetailArrayMax }),
  executions: arraySchema(gateExecutionSchema, { max: MOBILE_LIMITS.gateRunDetailArrayMax }),
  repairs: arraySchema(gateRepairSchema, { max: MOBILE_LIMITS.gateRunDetailArrayMax })
})
export const validateMobileDeliveryGateRunDetail: MobileValidatorFunction<MobileDeliveryGateRunDetail> =
  validatorFrom(gateRunDetailSchema)

const gateOverviewSchema = objectOf<MobileDeliveryGateOverview>({
  rootTaskId: uuidValue,
  rootTitle: nullableSchema(stringSchema({ min: 0, max: MOBILE_LIMITS.titleMaxLength })),
  rootExists: booleanSchema(),
  required: booleanSchema(),
  enforced: booleanSchema(),
  profile: nullableSchema(enumSchema(MOBILE_DELIVERY_PROFILES)),
  workspaceBound: booleanSchema(),
  currentRun: nullableSchema(gateRunSummarySchema),
  readiness: objectOf<MobileDeliveryGateOverview['readiness']>({
    ready: booleanSchema(),
    reasons: optionalSchema(
      arraySchema(stringSchema({ min: 0, max: 1000 }), { max: 100 })
    )
  }),
  counts: gateCountsSchema,
  completionAllowed: booleanSchema(),
  snapshotMatches: booleanSchema(),
  revalidationRequired: booleanSchema(),
  blockingCodes: arraySchema(stringSchema({ min: 1, max: 200, safe: true }), { max: 100 })
})
export const validateMobileDeliveryGateOverview: MobileValidatorFunction<MobileDeliveryGateOverview> =
  validatorFrom(gateOverviewSchema)

const gateRunsResponseSchema = objectOf<MobileDeliveryGateRunsResponse>({
  items: arraySchema(gateRunSummarySchema, { max: MOBILE_LIMITS.gateRunsMaxLimit })
})
export const validateMobileDeliveryGateRunsResponse: MobileValidatorFunction<MobileDeliveryGateRunsResponse> =
  validatorFrom(gateRunsResponseSchema)

// ---------------------------------------------------------------------------
// 动态、关注项、首页、审计与事件
// ---------------------------------------------------------------------------

const activityItemSchema = objectOf<MobileActivityItem>({
  id: uuidValue,
  category: enumSchema(MOBILE_ACTIVITY_CATEGORIES),
  action: actionValue,
  summary: summaryValue,
  entityId: uuidValue,
  taskId: nullableSchema(uuidValue),
  occurredAt: isoDateTimeValue,
  source: enumSchema(MOBILE_SOURCES)
})

const activityPageSchema = objectOf<MobileActivityPage>({
  items: arraySchema(activityItemSchema, { max: MOBILE_LIMITS.pageMaxLimit }),
  nextCursor: nullableSchema(opaqueCursorValue)
})
export const validateMobileActivityPage: MobileValidatorFunction<MobileActivityPage> =
  validatorFrom(activityPageSchema)
export const validateMobileActivityQuery: MobileValidatorFunction<MobilePageQuery> =
  validatorFrom(pageQuerySchema)

const attentionStatusSchema = enumSchema([
  'pending',
  'in_progress',
  'completed',
  'cancelled',
  'open',
  'resolved'
] as const)

const attentionItemSchema = checkedSchema(
  objectOf<MobileAttentionItem>({
    kind: enumSchema(['issue', 'task'] as const),
    id: uuidValue,
    title: taskTitleValue,
    reason: enumSchema(MOBILE_ATTENTION_REASONS),
    taskId: optionalSchema(uuidValue),
    severity: optionalSchema(enumSchema(MOBILE_ISSUE_SEVERITIES)),
    status: optionalSchema(attentionStatusSchema),
    updatedAt: isoDateTimeValue
  }),
  (value, issues, path) => {
    if (value.kind === 'issue') {
      if (value.reason === 'issue_open') {
        if (value.status !== undefined && value.status !== 'open') {
          addIssue(issues, joinPath(path, 'status'), 'CONFLICT', '问题关注项状态与原因不一致')
        }
      } else if (value.reason === 'issue_in_progress') {
        if (value.status !== undefined && value.status !== 'in_progress') {
          addIssue(issues, joinPath(path, 'status'), 'CONFLICT', '问题关注项状态与原因不一致')
        }
      } else {
        addIssue(issues, joinPath(path, 'reason'), 'CONFLICT', '问题关注项原因不受支持')
      }
    } else {
      if (value.severity !== undefined) {
        addIssue(issues, joinPath(path, 'severity'), 'CONFLICT', '任务关注项不允许问题严重度')
      }
      if (value.reason !== 'unmet_dependency' && value.reason !== 'manual_review_pending') {
        addIssue(issues, joinPath(path, 'reason'), 'CONFLICT', '任务关注项原因不受支持')
      }
      if (
        value.status !== undefined &&
        value.status !== 'pending' &&
        value.status !== 'in_progress'
      ) {
        addIssue(issues, joinPath(path, 'status'), 'CONFLICT', '任务关注项状态与原因不一致')
      }
    }
  }
)

const attentionPageSchema = objectOf<MobileAttentionPage>({
  items: arraySchema(attentionItemSchema, { max: MOBILE_LIMITS.pageMaxLimit }),
  nextCursor: nullableSchema(opaqueCursorValue)
})
export const validateMobileAttentionPage: MobileValidatorFunction<MobileAttentionPage> =
  validatorFrom(attentionPageSchema)
export const validateMobileAttentionQuery: MobileValidatorFunction<MobilePageQuery> =
  validatorFrom(pageQuerySchema)

const dashboardSchema = objectOf<MobileDashboardResponse>({
  generatedAt: isoDateTimeValue,
  taskCounts: objectOf<MobileDashboardResponse['taskCounts']>({
    total: countValue,
    pending: countValue,
    inProgress: countValue,
    completed: countValue,
    cancelled: countValue,
    blockedByDependencies: countValue
  }),
  issueCounts: objectOf<MobileDashboardResponse['issueCounts']>({
    open: countValue,
    inProgress: countValue,
    severeOpen: countValue
  }),
  attentionCount: countValue,
  recentActivity: arraySchema(activityItemSchema, {
    max: MOBILE_LIMITS.dashboardRecentActivityMax
  })
})
export const validateMobileDashboardResponse: MobileValidatorFunction<MobileDashboardResponse> =
  validatorFrom(dashboardSchema)

const auditItemSchema = objectOf<MobileAuditItem>({
  id: uuidValue,
  entityType: enumSchema(MOBILE_AUDIT_ENTITY_TYPES),
  entityId: entityIdValue,
  action: actionValue,
  source: enumSchema(MOBILE_SOURCES),
  actor: stringSchema({ min: 1, max: MOBILE_LIMITS.actorMaxLength }),
  summary: stringSchema({ min: 1, max: MOBILE_LIMITS.summaryMaxLength }),
  createdAt: isoDateTimeValue
})
export const validateMobileAuditItem: MobileValidatorFunction<MobileAuditItem> = validatorFrom(auditItemSchema)

const auditPageSchema = objectOf<MobileAuditPage>({
  items: arraySchema(auditItemSchema, { max: MOBILE_LIMITS.pageMaxLimit }),
  nextCursor: nullableSchema(opaqueCursorValue)
})
export const validateMobileAuditPage: MobileValidatorFunction<MobileAuditPage> = validatorFrom(auditPageSchema)

const eventResourceTypeValues = [
  'task',
  'issue',
  'evidence',
  'git_commit',
  'cognitive_session',
  'delivery_gate'
] as const

const eventNotificationSchema = checkedSchema(
  objectOf<MobileEventNotification>({
    eventId: uuidValue,
    type: enumSchema(MOBILE_EVENT_NAMES),
    resourceType: nullableSchema(enumSchema(eventResourceTypeValues)),
    resourceId: nullableSchema(uuidValue),
    occurredAt: isoDateTimeValue
  }),
  (value, issues, path) => {
    const expected = MOBILE_EVENT_RESOURCE_TYPES[value.type]
    if (expected === null) {
      if (value.resourceType !== null) {
        addIssue(issues, joinPath(path, 'resourceType'), 'CONFLICT', '全局失效事件不允许携带资源类型')
      }
      if (value.resourceId !== null) {
        addIssue(issues, joinPath(path, 'resourceId'), 'CONFLICT', '全局失效事件不允许携带资源标识')
      }
      return
    }
    if (value.resourceType !== expected) {
      addIssue(issues, joinPath(path, 'resourceType'), 'CONFLICT', '事件资源类型与事件名称不匹配')
    }
    if (value.resourceId === null) {
      addIssue(issues, joinPath(path, 'resourceId'), 'REQUIRED', '资源事件必须携带资源标识')
    }
  }
)
export const validateMobileEventNotification: MobileValidatorFunction<MobileEventNotification> =
  validatorFrom(eventNotificationSchema)

// ---------------------------------------------------------------------------
// 共享样例索引：桌面与手机契约测试都按名称使用同一组校验器
// ---------------------------------------------------------------------------

export const MOBILE_CONTRACT_VALIDATORS = {
  pairingQrString: validateMobilePairingQrString,
  pairingQrPayload: validateMobilePairingQrPayload,
  pairingRequest: validateMobilePairingRequest,
  pairingCreated: validateMobilePairingCreatedResponse,
  claimRequest: validateMobileClaimRequest,
  claimPending: validateMobileClaimPendingResponse,
  claimApproved: validateMobileClaimApprovedResponse,
  claimResponse: validateMobileClaimResponse,
  connection: validateMobileConnectionResponse,
  device: validateMobileDeviceResponse,
  error: validateMobileErrorResponse,
  emptyQuery: validateMobileEmptyQuery,
  pageQuery: validateMobilePageQuery,
  dashboard: validateMobileDashboardResponse,
  attentionQuery: validateMobileAttentionQuery,
  attentionPage: validateMobileAttentionPage,
  activityQuery: validateMobileActivityQuery,
  activityPage: validateMobileActivityPage,
  taskListQuery: validateMobileTaskListQuery,
  taskSummary: validateMobileTaskSummary,
  taskPage: validateMobileTaskPage,
  taskTreeQuery: validateMobileTaskTreeQuery,
  taskTree: validateMobileTaskTreeResponse,
  taskDetail: validateMobileTaskDetail,
  createTask: validateMobileCreateTaskRequest,
  updateTask: validateMobileUpdateTaskRequest,
  taskProgress: validateMobileTaskProgressRequest,
  issueQuery: validateMobileIssueListQuery,
  issueSummary: validateMobileIssueSummary,
  issuePage: validateMobileIssuePage,
  issueDetail: validateMobileIssueDetail,
  createIssue: validateMobileCreateIssueRequest,
  evidenceQuery: validateMobileEvidencePageQuery,
  evidenceItem: validateMobileEvidenceItem,
  evidencePage: validateMobileEvidencePage,
  createEvidence: validateMobileCreateEvidenceRequest,
  gitQuery: validateMobileGitCommitListQuery,
  gitCommits: validateMobileGitCommitListResponse,
  cognitiveSessionsQuery: validateMobileCognitiveSessionsQuery,
  cognitiveSession: validateMobileCognitiveSession,
  cognitiveSessionPage: validateMobileCognitiveSessionPage,
  cognitiveSessionDetail: validateMobileCognitiveSessionDetail,
  cognitiveCyclesQuery: validateMobileCognitiveCyclesQuery,
  cognitiveCyclePage: validateMobileCognitiveCyclePage,
  gateRunsQuery: validateMobileDeliveryGateRunsQuery,
  gateOverview: validateMobileDeliveryGateOverview,
  gateRuns: validateMobileDeliveryGateRunsResponse,
  gateRunDetail: validateMobileDeliveryGateRunDetail,
  auditQuery: validateMobileAuditQuery,
  auditItem: validateMobileAuditItem,
  auditPage: validateMobileAuditPage,
  eventNotification: validateMobileEventNotification
} as const

export type MobileContractValidatorName = keyof typeof MOBILE_CONTRACT_VALIDATORS

export function getMobileContractValidator(
  name: string
): MobileValidatorFunction<unknown> | null {
  if (!Object.prototype.hasOwnProperty.call(MOBILE_CONTRACT_VALIDATORS, name)) return null
  const table = MOBILE_CONTRACT_VALIDATORS as unknown as Record<string, MobileValidatorFunction<unknown>>
  return table[name] ?? null
}

/** 冻结的 /mobile/v1 REST 路由表（顺序也是路由匹配顺序：静态段必须在参数段之前）。 */
export const MOBILE_ROUTES: readonly MobileRouteContract[] = [
  {
    method: 'POST',
    path: '/pairing/requests',
    capability: null,
    auth: 'pairing_challenge',
    idempotency: 'none',
    revision: 'none',
    successStatus: 202,
    requestValidator: 'pairingRequest',
    queryValidator: 'emptyQuery',
    responseValidator: 'pairingCreated'
  },
  {
    method: 'POST',
    path: '/pairing/requests/{requestId}/claim',
    capability: null,
    auth: 'pairing_poll_secret',
    idempotency: 'none',
    revision: 'none',
    successStatus: [200, 202],
    requestValidator: 'claimRequest',
    queryValidator: 'emptyQuery',
    responseValidator: 'claimResponse'
  },
  {
    method: 'GET',
    path: '/connection',
    capability: 'device:read',
    auth: 'device',
    idempotency: 'none',
    revision: 'none',
    successStatus: 200,
    queryValidator: 'emptyQuery',
    responseValidator: 'connection'
  },
  {
    method: 'GET',
    path: '/device',
    capability: 'device:read',
    auth: 'device',
    idempotency: 'none',
    revision: 'none',
    successStatus: 200,
    queryValidator: 'emptyQuery',
    responseValidator: 'device'
  },
  {
    method: 'DELETE',
    path: '/device',
    capability: 'device:revoke-self',
    auth: 'device',
    idempotency: 'none',
    revision: 'none',
    successStatus: 204,
    queryValidator: 'emptyQuery'
  },
  {
    method: 'GET',
    path: '/dashboard',
    capability: 'dashboard:read',
    auth: 'device',
    idempotency: 'none',
    revision: 'none',
    successStatus: 200,
    queryValidator: 'emptyQuery',
    responseValidator: 'dashboard'
  },
  {
    method: 'GET',
    path: '/dashboard/attention',
    capability: 'dashboard:read',
    auth: 'device',
    idempotency: 'none',
    revision: 'none',
    successStatus: 200,
    queryValidator: 'attentionQuery',
    responseValidator: 'attentionPage'
  },
  {
    method: 'GET',
    path: '/activity',
    capability: 'activity:read',
    auth: 'device',
    idempotency: 'none',
    revision: 'none',
    successStatus: 200,
    queryValidator: 'activityQuery',
    responseValidator: 'activityPage'
  },
  {
    method: 'GET',
    path: '/tasks',
    capability: 'tasks:read',
    auth: 'device',
    idempotency: 'none',
    revision: 'none',
    successStatus: 200,
    queryValidator: 'taskListQuery',
    responseValidator: 'taskPage'
  },
  {
    method: 'GET',
    path: '/tasks/tree',
    capability: 'tasks:read',
    auth: 'device',
    idempotency: 'none',
    revision: 'none',
    successStatus: 200,
    queryValidator: 'taskTreeQuery',
    responseValidator: 'taskTree'
  },
  {
    method: 'GET',
    path: '/tasks/{id}',
    capability: 'tasks:read',
    auth: 'device',
    idempotency: 'none',
    revision: 'none',
    successStatus: 200,
    queryValidator: 'emptyQuery',
    responseValidator: 'taskDetail'
  },
  {
    method: 'POST',
    path: '/tasks',
    capability: 'tasks:create',
    auth: 'device',
    idempotency: 'required',
    revision: 'expectedParentRevisionWhenChild',
    successStatus: 201,
    requestValidator: 'createTask',
    queryValidator: 'emptyQuery',
    responseValidator: 'taskSummary'
  },
  {
    method: 'PATCH',
    path: '/tasks/{id}',
    capability: 'tasks:update',
    auth: 'device',
    idempotency: 'none',
    revision: 'expectedRevision',
    successStatus: 200,
    requestValidator: 'updateTask',
    queryValidator: 'emptyQuery',
    responseValidator: 'taskSummary'
  },
  {
    method: 'POST',
    path: '/tasks/{id}/progress',
    capability: 'tasks:progress',
    auth: 'device',
    idempotency: 'required',
    revision: 'expectedRevision',
    successStatus: 200,
    requestValidator: 'taskProgress',
    queryValidator: 'emptyQuery',
    responseValidator: 'taskSummary'
  },
  {
    method: 'GET',
    path: '/issues',
    capability: 'issues:read',
    auth: 'device',
    idempotency: 'none',
    revision: 'none',
    successStatus: 200,
    queryValidator: 'issueQuery',
    responseValidator: 'issuePage'
  },
  {
    method: 'GET',
    path: '/issues/{id}',
    capability: 'issues:read',
    auth: 'device',
    idempotency: 'none',
    revision: 'none',
    successStatus: 200,
    queryValidator: 'emptyQuery',
    responseValidator: 'issueDetail'
  },
  {
    method: 'POST',
    path: '/issues',
    capability: 'issues:create',
    auth: 'device',
    idempotency: 'required',
    revision: 'expectedTaskRevision',
    successStatus: 201,
    requestValidator: 'createIssue',
    queryValidator: 'emptyQuery',
    responseValidator: 'issueDetail'
  },
  {
    method: 'GET',
    path: '/tasks/{id}/evidence',
    capability: 'evidence:read',
    auth: 'device',
    idempotency: 'none',
    revision: 'none',
    successStatus: 200,
    queryValidator: 'evidenceQuery',
    responseValidator: 'evidencePage'
  },
  {
    method: 'POST',
    path: '/tasks/{id}/evidence',
    capability: 'evidence:create',
    auth: 'device',
    idempotency: 'required',
    revision: 'expectedTaskRevision',
    successStatus: 201,
    requestValidator: 'createEvidence',
    queryValidator: 'emptyQuery',
    responseValidator: 'evidenceItem'
  },
  {
    method: 'GET',
    path: '/tasks/{id}/git-commits',
    capability: 'evidence:read',
    auth: 'device',
    idempotency: 'none',
    revision: 'none',
    successStatus: 200,
    queryValidator: 'gitQuery',
    responseValidator: 'gitCommits'
  },
  {
    method: 'GET',
    path: '/cognitive/sessions',
    capability: 'runs:read',
    auth: 'device',
    idempotency: 'none',
    revision: 'none',
    successStatus: 200,
    queryValidator: 'cognitiveSessionsQuery',
    responseValidator: 'cognitiveSessionPage'
  },
  {
    method: 'GET',
    path: '/cognitive/sessions/{id}',
    capability: 'runs:read',
    auth: 'device',
    idempotency: 'none',
    revision: 'none',
    successStatus: 200,
    queryValidator: 'emptyQuery',
    responseValidator: 'cognitiveSessionDetail'
  },
  {
    method: 'GET',
    path: '/cognitive/sessions/{id}/cycles',
    capability: 'runs:read',
    auth: 'device',
    idempotency: 'none',
    revision: 'none',
    successStatus: 200,
    queryValidator: 'cognitiveCyclesQuery',
    responseValidator: 'cognitiveCyclePage'
  },
  {
    method: 'GET',
    path: '/tasks/{id}/delivery-gate',
    capability: 'gates:read',
    auth: 'device',
    idempotency: 'none',
    revision: 'none',
    successStatus: 200,
    queryValidator: 'emptyQuery',
    responseValidator: 'gateOverview'
  },
  {
    method: 'GET',
    path: '/tasks/{id}/delivery-gate/runs',
    capability: 'gates:read',
    auth: 'device',
    idempotency: 'none',
    revision: 'none',
    successStatus: 200,
    queryValidator: 'gateRunsQuery',
    responseValidator: 'gateRuns'
  },
  {
    method: 'GET',
    path: '/delivery-gates/runs/{runId}',
    capability: 'gates:read',
    auth: 'device',
    idempotency: 'none',
    revision: 'none',
    successStatus: 200,
    queryValidator: 'emptyQuery',
    responseValidator: 'gateRunDetail'
  },
  {
    method: 'GET',
    path: '/audit',
    capability: 'audit:read',
    auth: 'device',
    idempotency: 'none',
    revision: 'none',
    successStatus: 200,
    queryValidator: 'auditQuery',
    responseValidator: 'auditPage'
  },
  {
    method: 'GET',
    path: '/audit/{id}',
    capability: 'audit:read',
    auth: 'device',
    idempotency: 'none',
    revision: 'none',
    successStatus: 200,
    queryValidator: 'emptyQuery',
    responseValidator: 'auditItem'
  }
]

export const MOBILE_WEBSOCKET_ROUTE: MobileRouteContract = {
  method: 'GET',
  path: '/events',
  capability: null,
  auth: 'device_websocket',
  idempotency: 'none',
  revision: 'none',
  successStatus: 101,
  queryValidator: 'emptyQuery'
}
