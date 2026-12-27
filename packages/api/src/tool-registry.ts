import { performance } from 'node:perf_hooks'
import { z } from 'zod'
import {
  AddEvidenceInputSchema,
  BindDeliveryWorkspaceInputSchema,
  BindGitRepoInputSchema,
  BrainstormIdInputSchema,
  CreateIssueInputSchema,
  CreateBrainstormInputSchema,
  CreateTaskInputSchema,
  CriterionOperationSchema,
  DeliveryGateLookupInputSchema,
  DeliveryGateRunIdInputSchema,
  FLOWTASK_MCP_BRAINSTORM_CREATE_RULE,
  FLOWTASK_MCP_SERIAL_RULE,
  ISODateTimeSchema,
  IssueIdInputSchema,
  ListBrainstormsInputSchema,
  ListIssuesInputSchema,
  ListTasksInputSchema,
  MCP_CONCURRENT_CALL_REJECTED_CODE,
  MCP_CONCURRENT_CALL_REJECTED_MESSAGE,
  ProposeNodesInputSchema,
  ReportTaskProgressInputSchema,
  SubmitDeliveryCheckResultInputSchema,
  SubmitDeliveryReviewInputSchema,
  SubmitAcceptanceInputSchema,
  TaskPrioritySchema,
  TaskStatusSchema,
  UUIDSchema,
  VerifyIssueInputSchema,
  type WriteContext
} from '@flowtask/contracts'
import type { FlowTaskCore } from '@flowtask/core'
import { FlowTaskError, isFlowTaskError } from '@flowtask/core'

export interface ToolDefinition {
  name: string
  title: string
  description: string
  inputSchema: z.ZodType
  annotations: {
    title: string
    readOnlyHint?: boolean
    destructiveHint?: boolean
    idempotentHint?: boolean
    openWorldHint?: boolean
  }
  handler: (args: any, wc: WriteContext) => unknown | Promise<unknown>
}

export interface McpToolDefinitionJson {
  name: string
  title: string
  description: string
  inputSchema: Record<string, unknown>
  annotations: ToolDefinition['annotations']
}

export interface ToolCallResult {
  content: Array<{ type: 'text'; text: string }>
  isError?: boolean
}

export interface ToolExecuteContext {
  client: string
  /** MCP 连接标识：HTTP 按会话，stdio 按桥进程；直接调用时回退到客户端标识。 */
  connectionKey?: string
}

const MAX_TOOL_RESULT_BYTES = 512 * 1024
const TOOL_TIMEOUT_MS = 30000
const activeToolConnections = new WeakMap<FlowTaskCore, Set<string>>()

function activeConnectionsFor(core: FlowTaskCore): Set<string> {
  let active = activeToolConnections.get(core)
  if (!active) {
    active = new Set<string>()
    activeToolConnections.set(core, active)
  }
  return active
}

const tagsSchema = z.array(z.string().trim().min(1).max(50)).max(20)

const GetNextTaskInput = z.object({
  rootTaskId: UUIDSchema.optional()
})

const QueryTasksInput = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('detail'), taskId: UUIDSchema }),
  z.object({
    mode: z.literal('tree'),
    rootTaskId: UUIDSchema.optional(),
    maxDepth: z.number().int().min(1).max(50).optional()
  }),
  z.object({ mode: z.literal('list'), ...ListTasksInputSchema.shape })
])

const ManageTasksInput = z.discriminatedUnion('action', [
  CreateTaskInputSchema.omit({ position: true }).extend({ action: z.literal('create') }),
  z
    .object({ action: z.literal('bind_git_repo'), ...BindGitRepoInputSchema.shape })
    .strict(),
  z.object({
    action: z.literal('update'),
    taskId: UUIDSchema,
    title: z.string().trim().min(1).max(500).optional(),
    description: z.string().max(20000).optional(),
    priority: TaskPrioritySchema.optional(),
    dueAt: ISODateTimeSchema.nullable().optional(),
    blockDeep: z.boolean().optional(),
    tags: tagsSchema.optional(),
    status: TaskStatusSchema.optional()
  }),
  z.object({
    action: z.literal('move'),
    taskId: UUIDSchema,
    parentId: UUIDSchema.nullable(),
    position: z.number().int().min(0).optional()
  }),
  z.object({
    action: z.literal('set_dependencies'),
    taskId: UUIDSchema,
    dependsOnTaskIds: z.array(UUIDSchema).max(200)
  }),
  z.object({
    action: z.literal('update_criteria'),
    taskId: UUIDSchema,
    operations: z.array(CriterionOperationSchema).min(1).max(200)
  }),
  ReportTaskProgressInputSchema.extend({
    action: z.literal('report_progress')
  })
])

const ManageIssuesInput = z.discriminatedUnion('action', [
  ListIssuesInputSchema.extend({ action: z.literal('list') }),
  IssueIdInputSchema.extend({ action: z.literal('get') }),
  CreateIssueInputSchema.extend({ action: z.literal('create') }),
  VerifyIssueInputSchema.extend({ action: z.literal('verify') })
])

const RecordEvidenceInput = z.discriminatedUnion('kind', [
  AddEvidenceInputSchema.omit({ kind: true }).extend({ kind: z.literal('note') }),
  AddEvidenceInputSchema.omit({ kind: true }).extend({ kind: z.literal('link') }),
  z.object({
    kind: z.literal('git_commit'),
    taskId: UUIDSchema,
    sha: z.string().trim().min(4).max(64).regex(/^[0-9a-fA-F]+$/, 'sha 必须是十六进制字符串')
  })
])

const ManageBrainstormsInput = z.discriminatedUnion('action', [
  ListBrainstormsInputSchema.extend({ action: z.literal('list') }),
  BrainstormIdInputSchema.extend({ action: z.literal('get') }),
  CreateBrainstormInputSchema.extend({ action: z.literal('create') }),
  ProposeNodesInputSchema.extend({ action: z.literal('propose_nodes') })
])

const DeliveryGateLookupShape = {
  runId: UUIDSchema.optional(),
  rootTaskId: UUIDSchema.optional()
}

const ManageDeliveryGateInput = z.discriminatedUnion('action', [
  z
    .object({ action: z.literal('bind_workspace'), ...BindDeliveryWorkspaceInputSchema.shape })
    .strict(),
  z
    .object({ action: z.literal('get_request'), ...DeliveryGateLookupShape })
    .strict(),
  z.object({ action: z.literal('get_status'), ...DeliveryGateLookupShape }).strict(),
  z
    .object({ action: z.literal('start_validation'), ...DeliveryGateRunIdInputSchema.shape })
    .strict(),
  z
    .object({
      action: z.literal('submit_check_result'),
      ...SubmitDeliveryCheckResultInputSchema.shape
    })
    .strict(),
  z
    .object({ action: z.literal('submit_review'), ...SubmitDeliveryReviewInputSchema.shape })
    .strict()
])

function tool(
  name: string,
  title: string,
  description: string,
  inputSchema: z.ZodType,
  annotations: ToolDefinition['annotations'],
  handler: ToolDefinition['handler']
): ToolDefinition {
  return { name, title, description, inputSchema, annotations, handler }
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
const WRITE_DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }

export function createTools(core: FlowTaskCore): ToolDefinition[] {
  return [
    tool(
      'get_next_task',
      '获取下一个可执行任务',
      '按 position、依赖、blockDeep 与子树回溯规则返回下一个可执行任务及路径；不修改任务状态。若该任务树有活跃 FCVM 会话，结果会附带只读 cognitiveGuidance（最后决策、理由、等待原因、是否需要人工）；它只是建议，不是任务状态或控制命令。开始执行请调用 manage_tasks(action=update, status=in_progress)。',
      GetNextTaskInput,
      { title: '获取下一个任务', ...READ_ONLY },
      (args: z.infer<typeof GetNextTaskInput>) => {
        const next = core.tasks.next({ rootTaskId: args.rootTaskId })
        if (!next) return null
        const guidance = core.cognitive.guidanceForTask(next.task.id)
        const deliveryGate = deliveryGateGuidanceForTask(core, next.task.id)
        return {
          ...next,
          ...(guidance ? { cognitiveGuidance: guidance } : {}),
          ...(deliveryGate ? { deliveryGate } : {})
        }
      }
    ),
    tool(
      'query_tasks',
      '查询任务',
      'mode=detail 查询任务详情（验收标准、依赖、问题、证据、Git、验收历史）；mode=tree 查询任务树（可限制 rootTaskId 与 maxDepth）；mode=list 按条件筛选并游标分页。',
      QueryTasksInput,
      { title: '查询任务', ...READ_ONLY },
      async (args: z.infer<typeof QueryTasksInput>) => {
        if (args.mode === 'detail') {
          const detail = core.tasks.detail(args.taskId)
          return {
            task: detail.task,
            parent: detail.parent,
            children: detail.children,
            criteria: detail.criteria,
            dependsOn: detail.dependsOn,
            dependents: detail.dependents,
            issues: detail.issues,
            evidence: detail.evidence,
            gitRepo: detail.gitRepo,
            gitCommits: detail.gitCommits,
            acceptanceSubmissions: detail.acceptanceSubmissions
          }
        }
        if (args.mode === 'tree') {
          return core.tasks.tree({
            rootTaskId: args.rootTaskId,
            maxDepth: args.maxDepth ?? 20
          })
        }
        const { mode: _mode, ...filter } = args
        return core.tasks.list(filter)
      }
    ),
    tool(
      'manage_tasks',
      '管理任务',
      'action=create/update/move/set_dependencies/update_criteria/report_progress/bind_git_repo。bind_git_repo 只登记用户明确提供的本机绝对仓库路径，复用真实仓库根解析与祖先继承，不创建仓库、不提交、不修改工作树。执行任务时每完成一个步骤就调用 report_progress（percent 0–99、note）立即上报；不要在结束时补报。update 可修改字段与状态，状态迁移受状态机与验收/问题约束；不提供删除任务。',
      ManageTasksInput,
      { title: '管理任务', ...WRITE_DESTRUCTIVE },
      async (args: z.infer<typeof ManageTasksInput>, wc) => {
        if (args.action === 'create') {
          const { action: _action, ...input } = args
          return core.tasks.create(input, wc)
        }
        if (args.action === 'bind_git_repo') {
          return core.git.bindRepo({ taskId: args.taskId, path: args.path }, wc)
        }
        if (args.action === 'update') {
          const { action: _action, ...input } = args
          return core.tasks.update(input, wc)
        }
        if (args.action === 'report_progress') {
          const { action: _action, ...input } = args
          return core.tasks.reportProgress(input, wc)
        }
        if (args.action === 'move') {
          const { action: _action, ...input } = args
          return core.tasks.move(input, wc)
        }
        if (args.action === 'set_dependencies') {
          const detail = core.tasks.setDependencies(
            { taskId: args.taskId, dependsOnTaskIds: args.dependsOnTaskIds },
            wc
          )
          return { taskId: detail.task.id, dependsOnTaskIds: detail.dependsOn.map((task) => task.id) }
        }
        return {
          criteria: core.acceptance.mutateCriteria(
            { taskId: args.taskId, operations: args.operations },
            wc
          )
        }
      }
    ),
    tool(
      'submit_acceptance',
      '提交任务验收',
      '提交任务级验收。存在验收标准时 criteriaResults 必须覆盖每项；需人工复核的标准只能由界面标记通过；失败时可为失败标准附带 issues 草稿，未覆盖的失败标准会自动生成问题。',
      SubmitAcceptanceInputSchema,
      { title: '提交任务验收', ...WRITE },
      async (args: z.infer<typeof SubmitAcceptanceInputSchema>, wc) => core.acceptance.submit(args, wc)
    ),
    tool(
      'manage_issues',
      '管理问题',
      'action=list/get/create/verify。verify 按 user_manual/user_spot/ai_self 模式强制人工确认规则，fatal/serious 问题禁止 AI 自验。不提供编辑/删除。',
      ManageIssuesInput,
      { title: '管理问题', ...WRITE },
      async (args: z.infer<typeof ManageIssuesInput>, wc) => {
        if (args.action === 'list') {
          const { action: _action, ...input } = args
          return core.issues.list(input)
        }
        if (args.action === 'get') return core.issues.get(args.issueId)
        if (args.action === 'create') {
          const { action: _action, ...input } = args
          return core.issues.create(input, wc)
        }
        const { action: _action, ...input } = args
        return core.issues.verify(input, wc)
      }
    ),
    tool(
      'record_evidence',
      '记录证据',
      'kind=note 或 link 写任务证据，可关联 issueId/criterionId；kind=git_commit 校验提交并要求任务已绑定 Git 仓库（子树继承最近祖先绑定），记录提交元数据。文件附件只能由界面选择上传。',
      RecordEvidenceInput,
      { title: '记录证据', ...WRITE },
      async (args: z.infer<typeof RecordEvidenceInput>, wc) => {
        if (args.kind === 'git_commit') {
          return core.git.recordCommit({ taskId: args.taskId, sha: args.sha }, wc)
        }
        if (args.kind === 'note') {
          return core.evidence.add(
            {
              taskId: args.taskId,
              issueId: args.issueId,
              criterionId: args.criterionId,
              kind: 'note',
              title: args.title,
              content: args.content
            },
            wc
          )
        }
        return core.evidence.add(
          {
            taskId: args.taskId,
            issueId: args.issueId,
            criterionId: args.criterionId,
            kind: 'link',
            title: args.title,
            content: args.content
          },
          wc
        )
      }
    ),
    tool(
      'manage_brainstorms',
      '管理头脑风暴',
      `action=list 列出风暴；get 读取节点图、阶段与待处理提议；create 仅在用户已明确说出种子想法后，用 title 与 seedIdea 新建风暴；propose_nodes 批量创建 proposed 节点（可引用同批 tempId 作为父节点）。${FLOWTASK_MCP_BRAINSTORM_CREATE_RULE} ${FLOWTASK_MCP_SERIAL_RULE}`,
      ManageBrainstormsInput,
      { title: '管理头脑风暴', ...WRITE },
      async (args: z.infer<typeof ManageBrainstormsInput>, wc) => {
        if (args.action === 'list') {
          const { action: _action, ...input } = args
          return core.brainstorms.list(input)
        }
        if (args.action === 'get') return core.brainstorms.get(args.brainstormId)
        if (args.action === 'create') {
          return core.brainstorms.createFromExternal(
            { title: args.title, seedIdea: args.seedIdea },
            wc
          )
        }
        return core.brainstorms.proposeNodes(
          { brainstormId: args.brainstormId, nodes: args.nodes },
          wc
        )
      }
    ),
    tool(
      'manage_delivery_gate',
      '管理交付门禁',
      'FCVM Delivery Gate 验证协议。门禁默认自动创建并由 Core 自动开始。get_request/get_status 只读；start_validation 仅作幂等恢复入口；submit_check_result/submit_review 只提交结构化证据，由 Core evaluator 判定，不能直接设置 PASS，不能提交 deterministic/manual 证据。action=bind_workspace 仅用用户明确提供的绝对路径绑定根任务工作区，保留全部检查、命令与强制模式，绑定后由后台协调快照；不能借此关闭门禁、改命令或豁免必检项。达到完成条件后先读取业务写操作返回的 deliveryGate，再读取清单并提交证据；任务级完成不等于交付完成，只有当前有效 PASSED 且 completionAllowed=true 才能报告最终交付完成。门禁通过或用户取消后，同一完成周期不会后台自动重开，需用户桌面重新验证或真实新完成周期。',
      ManageDeliveryGateInput,
      { title: '管理交付门禁', ...WRITE },
      async (args: z.infer<typeof ManageDeliveryGateInput>, wc) => {
        if (args.action === 'bind_workspace') {
          return core.deliveryGate.bindWorkspace(
            { rootTaskId: args.rootTaskId, workspaceRoot: args.workspaceRoot },
            wc
          )
        }
        if (args.action === 'get_request') {
          const lookup = DeliveryGateLookupInputSchema.parse({
            runId: args.runId,
            rootTaskId: args.rootTaskId
          })
          const request = core.deliveryGate.getRequest(lookup)
          return request ?? { request: null, available: false }
        }
        if (args.action === 'get_status') {
          const lookup = DeliveryGateLookupInputSchema.parse({
            runId: args.runId,
            rootTaskId: args.rootTaskId
          })
          const rootTaskId = lookup.rootTaskId ?? core.deliveryGate.getRunDetail(lookup.runId!).rootTaskId
          const overview = core.deliveryGate.getOverview(rootTaskId)
          if (lookup.runId && overview.currentRun?.id !== lookup.runId) {
            throw new FlowTaskError('DELIVERY_GATE_STALE', '只能查询当前最新门禁运行状态；历史运行请查询历史记录')
          }
          return overview
        }
        if (args.action === 'start_validation') {
          return await core.deliveryGate.startValidation(args.runId, wc)
        }
        if (args.action === 'submit_check_result') {
          const { action: _action, ...input } = args
          return core.deliveryGate.submitCheckResult(input, wc)
        }
        const { action: _action, ...input } = args
        return core.deliveryGate.submitReview(input, wc)
      }
    )
  ]
}

export function toJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { io: 'input' }) as Record<string, unknown>
  delete json.$schema
  // MCP 要求 inputSchema 顶层必须是 object；可辨识联合由 anyOf 描述分支。
  if (json.type === undefined) {
    return { type: 'object', ...json }
  }
  return json
}

export function listToolDefinitions(tools: ToolDefinition[]): McpToolDefinitionJson[] {
  return tools.map((item) => ({
    name: item.name,
    title: item.title,
    description: item.description,
    inputSchema: toJsonSchema(item.inputSchema),
    annotations: item.annotations
  }))
}

function errorResult(error: unknown): { result: ToolCallResult; code: string } {
  if (error instanceof z.ZodError) {
    return {
      code: 'VALIDATION_FAILED',
      result: {
        isError: true,
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              error: {
                code: 'VALIDATION_FAILED',
                message: '参数校验失败',
                details: error.issues.map((issue) => ({
                  path: issue.path.join('.'),
                  message: issue.message
                }))
              }
            })
          }
        ]
      }
    }
  }
  if (isFlowTaskError(error) || error instanceof FlowTaskError) {
    return {
      code: error.code,
      result: {
        isError: true,
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              error: { code: error.code, message: error.message, details: error.details }
            })
          }
        ]
      }
    }
  }
  return {
    code: 'INTERNAL_ERROR',
    result: {
      isError: true,
      content: [
        {
          type: 'text',
          text: JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: '工具执行失败' } })
        }
      ]
    }
  }
}

export async function executeTool(
  core: FlowTaskCore,
  tools: ToolDefinition[],
  name: string,
  args: unknown,
  context: ToolExecuteContext
): Promise<ToolCallResult> {
  const startedAt = performance.now()
  const definition = tools.find((item) => item.name === name)
  if (!definition) {
    core.logs.recordIntegration({
      kind: 'mcp',
      toolOrRoute: name,
      client: context.client,
      durationMs: Math.round(performance.now() - startedAt),
      ok: false,
      errorCode: 'NOT_FOUND',
      requestSummary: JSON.stringify({ name }).slice(0, 500)
    })
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text: JSON.stringify({ error: { code: 'NOT_FOUND', message: '工具不存在' } })
        }
      ]
    }
  }

  const parsed = definition.inputSchema.safeParse(args ?? {})
  if (!parsed.success) {
    const { result, code } = errorResult(parsed.error)
    core.logs.recordIntegration({
      kind: 'mcp',
      toolOrRoute: name,
      client: context.client,
      durationMs: Math.round(performance.now() - startedAt),
      ok: false,
      errorCode: code,
      requestSummary: JSON.stringify(args ?? {}).slice(0, 1000)
    })
    return result
  }

  const activeConnections = activeConnectionsFor(core)
  const connectionKey = context.connectionKey ?? `client:${context.client}`
  if (activeConnections.has(connectionKey)) {
    core.logs.recordIntegration({
      kind: 'mcp',
      toolOrRoute: name,
      client: context.client,
      durationMs: Math.round(performance.now() - startedAt),
      ok: false,
      errorCode: MCP_CONCURRENT_CALL_REJECTED_CODE,
      requestSummary: JSON.stringify({ name, rejected: 'concurrent' }).slice(0, 500)
    })
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            error: {
              code: MCP_CONCURRENT_CALL_REJECTED_CODE,
              message: MCP_CONCURRENT_CALL_REJECTED_MESSAGE
            }
          })
        }
      ]
    }
  }
  activeConnections.add(connectionKey)
  try {
    const wc: WriteContext = {
      source: 'mcp',
      actor: context.client === 'unknown' ? 'mcp' : context.client
    }
    try {
      const outcome = await Promise.race([
        (async () => {
          const value = await Promise.resolve(definition.handler(parsed.data, wc))
          // FCVM V2：自动触发由 Core 事务 outbox + 提交后轻量注册完成；这里只保留
          // Delivery Gate 的只读回执，不再按工具名同步启动认知周期。
          const deliveryGate = deliveryGateGuidanceForMcpWrite(core, name, parsed.data, value)
          const payload =
            deliveryGate && isPlainRecord(value) ? { ...value, deliveryGate } : value
          const text = JSON.stringify(payload ?? null)
          if (Buffer.byteLength(text, 'utf8') > MAX_TOOL_RESULT_BYTES) {
            throw new FlowTaskError('RESULT_TOO_LARGE', '结果过大，请收窄查询条件或降低 maxDepth')
          }
          return { text }
        })(),
        new Promise<never>((_resolve, reject) => {
          setTimeout(
            () => reject(new FlowTaskError('INTERNAL_ERROR', '工具调用超时')),
            TOOL_TIMEOUT_MS
          ).unref()
        })
      ])
      core.logs.recordIntegration({
        kind: 'mcp',
        toolOrRoute: name,
        client: context.client,
        durationMs: Math.round(performance.now() - startedAt),
        ok: true,
        errorCode: null,
        requestSummary: JSON.stringify(parsed.data).slice(0, 1000)
      })
      return { content: [{ type: 'text', text: outcome.text }] }
    } catch (error) {
      const { result, code } = errorResult(error)
      core.logs.recordIntegration({
        kind: 'mcp',
        toolOrRoute: name,
        client: context.client,
        durationMs: Math.round(performance.now() - startedAt),
        ok: false,
        errorCode: code,
        requestSummary: JSON.stringify(parsed.data).slice(0, 1000)
      })
      return result
    }
  } finally {
    activeConnections.delete(connectionKey)
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
}

function recordString(record: Record<string, unknown> | null, key: string): string | null {
  const value = record?.[key]
  return typeof value === 'string' && value.length > 0 ? value : null
}

/**
 * 把成功的 MCP 写操作映射到受影响任务。只读工具、manage_brainstorms
 * 与无法定位任务的结果返回 null，不进入 FCVM 自动编排。
 */
export function affectedTaskIdForMcpCall(
  name: string,
  args: unknown,
  result: unknown
): string | null {
  const input = asRecord(args)
  const output = asRecord(result)
  if (name === 'manage_tasks') {
    const taskId = recordString(input, 'taskId')
    if (taskId) return taskId
    if (input?.action === 'create') return recordString(output, 'id')
    return null
  }
  if (name === 'submit_acceptance' || name === 'record_evidence') {
    return recordString(input, 'taskId') ?? recordString(asRecord(output?.task), 'id')
  }
  if (name === 'manage_issues') {
    if (input?.action === 'create') return recordString(input, 'taskId')
    if (input?.action === 'verify') return recordString(output, 'taskId')
    return null
  }
  return null
}

export interface McpDeliveryGateGuidance {
  required: boolean
  enforced: boolean
  policyOrigin: 'automatic' | 'user' | null
  runId: string
  status: string
  attempt: number
  snapshotHash: string
  workspaceBound: boolean
  completionAllowed: boolean
  revalidationRequired: boolean
  autoRevalidationSuppressedReason: 'passed' | 'cancelled' | null
  blockingCodes: string[]
  nextAction: string
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function deliveryGateGuidanceForTask(
  core: FlowTaskCore,
  taskId: string
): McpDeliveryGateGuidance | null {
  // 没有 run 时不要为每次业务写都采集完整工作区快照；门禁真正出现后才生成回执。
  if (!core.deliveryGate.hasGateRunForTask(taskId)) return null
  const rootTaskId = core.deliveryGate.resolveGateRootId(taskId)
  const overview = core.deliveryGate.getOverview(rootTaskId)
  const run = overview.currentRun
  if (!run) return null
  const workspaceBound = Boolean(overview.policy?.workspaceRoot)
  const pendingManual = overview.blockingCodes.includes('manual_review_pending')
  let nextAction: string
  if (overview.completionAllowed && run.status === 'passed') {
    nextAction = '门禁当前有效 PASS；可核实 status=passed 且 completionAllowed=true 后报告交付完成。'
  } else if (!workspaceBound || overview.blockingCodes.includes('workspace_unbound')) {
    nextAction =
      '门禁已自动阻断：根任务或子树尚无唯一 Git 工作区。调用 manage_delivery_gate(action=bind_workspace, rootTaskId, workspaceRoot) 绑定用户明确提供的项目目录；不要绕过策略，绑定改变有效工作区后会生成新 attempt。'
  } else if (overview.revalidationRequired && overview.autoRevalidationSuppressedReason) {
    nextAction =
      overview.autoRevalidationSuppressedReason === 'cancelled'
        ? '本次交付验证已由用户手动取消，当前完成周期不会后台自动重开。请用户在桌面端确认并点击“重新验证”；不要自行恢复或伪造证据。'
        : '旧 PASS 因快照或策略变化已失效，当前完成周期不会后台自动重开。请用户核对当前内容后在桌面端点击“重新验证”；不要报告旧通过有效。'
  } else if (run.status === 'requested') {
    nextAction =
      '门禁请求已自动创建并排队自动开始。可立即调用 manage_delivery_gate(action=get_request, runId) 读取清单并准备证据，无需等待用户点击。'
  } else if (run.status === 'validating') {
    nextAction =
      '门禁已自动开始。调用 manage_delivery_gate(action=get_request, runId) 读取完整清单，并用 submit_review / submit_check_result 提交所需 ai_review 或 regression 报告；不要把 pending 当成通过。'
  } else if (pendingManual) {
    nextAction = '存在必须由桌面用户完成的人工审核；保持等待，不得由 AI 代审。'
  } else if (run.status === 'blocked') {
    nextAction =
      '门禁已阻断。读取 blockingCodes 与运行详情；配置/人工事项交回桌面用户处理，修复后系统会自动重新验证。'
  } else if (run.status === 'failed' || run.status === 'repair_required') {
    nextAction = '按失败检查项关联的修复任务或问题完成修复与验收；系统会在条件重新满足时创建新 attempt。'
  } else if (run.status === 'stale') {
    nextAction = '该运行已失效；不要向旧 run 提交证据。只有桌面明确重验、显式配置变更或真实的新完成周期才会生成新请求。'
  } else {
    nextAction = '读取当前请求和 get_status，按状态处理；只有当前有效 PASS 才能报告最终交付完成。'
  }
  return {
    required: overview.required,
    enforced: overview.enforced,
    policyOrigin: overview.policyOrigin,
    runId: run.id,
    status: run.status,
    attempt: run.attempt,
    snapshotHash: run.snapshotHash,
    workspaceBound,
    completionAllowed: overview.completionAllowed,
    revalidationRequired: overview.revalidationRequired,
    autoRevalidationSuppressedReason: overview.autoRevalidationSuppressedReason,
    blockingCodes: overview.blockingCodes,
    nextAction
  }
}

function deliveryGateGuidanceForMcpWrite(
  core: FlowTaskCore,
  name: string,
  args: unknown,
  result: unknown
): McpDeliveryGateGuidance | null {
  if (name === 'manage_delivery_gate') return null
  const taskId = affectedTaskIdForMcpCall(name, args, result)
  return taskId ? deliveryGateGuidanceForTask(core, taskId) : null
}
