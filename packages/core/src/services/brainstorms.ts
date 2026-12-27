import { and, asc, desc, eq, inArray, isNull, lt, or, sql, type SQL } from 'drizzle-orm'
import type {
  AcceptBrainstormNodeInput,
  Brainstorm,
  BrainstormDeleteResult,
  BrainstormDetail,
  BrainstormDrift,
  BrainstormGeneration,
  BrainstormGenerationOptions,
  BrainstormGenerationPreview,
  BrainstormGenerationResult,
  BrainstormMergeNodesInput,
  BrainstormMoveNodeInput,
  BrainstormNode,
  BrainstormNodeActionInput,
  BrainstormNodeType,
  BrainstormOverview,
  BrainstormReadiness,
  BrainstormReadinessIssue,
  BrainstormRound,
  BrainstormRoundLens,
  BrainstormSnapshot,
  BrainstormTraceability,
  BrainstormUndoState,
  BrainstormVersion,
  BrainstormVersionDiff,
  BrainstormVersionSummary,
  BrainstormVoteInput,
  CloseBrainstormRoundInput,
  CreateBrainstormInput,
  CreateBrainstormNodeInput,
  DeleteBrainstormInput,
  FinalizeBrainstormInput,
  ForkBrainstormInput,
  GenerateBrainstormTasksInput,
  GenerateTasksPreviewInput,
  GeneratedTaskPreview,
  ListBrainstormsInput,
  PageResult,
  ProposeNodesInput,
  ProposeNodesResult,
  RejectBrainstormNodeInput,
  StartBrainstormRoundInput,
  UpdateBrainstormInput,
  UpdateBrainstormNodeInput,
  UndoBrainstormInput,
  WriteContext
} from '@flowtask/contracts'
import { CreateBrainstormInputSchema } from '@flowtask/contracts'
import type { CoreContext } from '../context'
import { FlowTaskError } from '../errors'
import {
  acceptanceCriteria,
  acceptanceSubmissions,
  brainstormGenerationTasks,
  brainstormGenerations,
  brainstormNodes,
  brainstormRounds,
  brainstormTaskLinks,
  brainstormUndo,
  brainstormVersions,
  brainstorms,
  tasks
} from '../db/schema'
import { decodeListCursor, encodeListCursor, newId, truncate } from '../util'
import { buildTaskSnapshots, getTaskOrThrow, writeAudit, writeTaskAudit } from './shared'
import { insertTaskNode } from './task-creation'

type NodeRow = typeof brainstormNodes.$inferSelect
type StormRow = typeof brainstorms.$inferSelect
type VersionRow = typeof brainstormVersions.$inferSelect
type GenerationRow = typeof brainstormGenerations.$inferSelect
type RoundRow = typeof brainstormRounds.$inferSelect

function assertUiOnly(wc: WriteContext, message: string): void {
  if (wc.source !== 'ui') throw new FlowTaskError('FORBIDDEN', message)
}

function rowToNode(row: NodeRow): BrainstormNode {
  return {
    ...row,
    sortOrder: row.sortOrder ?? 0,
    roundId: row.roundId ?? null,
    proposalBatchId: row.proposalBatchId ?? null,
    rejectionReason: row.rejectionReason ?? null,
    voteCount: row.voteCount ?? 0,
    mergedIntoId: row.mergedIntoId ?? null,
    deletedAt: row.deletedAt ?? null
  }
}

/** Old JSON snapshots lack newly added columns; missing sortOrder uses sibling array order. */
function normalizeSnapshotNodes(snapshot: BrainstormSnapshot): BrainstormNode[] {
  const nextByParent = new Map<string, number>()
  return [...snapshot.nodes].map((raw) => {
    const node = raw as BrainstormNode & {
      sortOrder?: number
      roundId?: string | null
      proposalBatchId?: string | null
      rejectionReason?: string | null
      voteCount?: number
      mergedIntoId?: string | null
      deletedAt?: string | null
    }
    const key = node.parentId ?? '__root__'
    const fallback = nextByParent.get(key) ?? 0
    nextByParent.set(key, fallback + 1)
    return {
      ...node,
      sortOrder: typeof node.sortOrder === 'number' ? node.sortOrder : fallback,
      roundId: node.roundId ?? null,
      proposalBatchId: node.proposalBatchId ?? null,
      rejectionReason: node.rejectionReason ?? null,
      voteCount: node.voteCount ?? 0,
      mergedIntoId: node.mergedIntoId ?? null,
      deletedAt: node.deletedAt ?? null
    }
  })
}

function normalizeVersion(version: VersionRow): BrainstormVersion {
  return { ...version, snapshot: { ...version.snapshot, nodes: normalizeSnapshotNodes(version.snapshot) } }
}

/** Stable pre-order. Missing parents are treated as roots; cycles are appended once defensively. */
function orderedNodes(input: BrainstormNode[]): BrainstormNode[] {
  const children = new Map<string | null, BrainstormNode[]>()
  const ids = new Set(input.map((node) => node.id))
  for (const node of input) {
    const parent = node.parentId && ids.has(node.parentId) ? node.parentId : null
    const list = children.get(parent) ?? []
    list.push(node)
    children.set(parent, list)
  }
  for (const list of children.values()) {
    list.sort(
      (a, b) =>
        a.sortOrder - b.sortOrder ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id)
    )
  }
  const out: BrainstormNode[] = []
  const seen = new Set<string>()
  const visit = (node: BrainstormNode): void => {
    if (seen.has(node.id)) return
    seen.add(node.id)
    out.push(node)
    for (const child of children.get(node.id) ?? []) visit(child)
  }
  for (const root of children.get(null) ?? []) visit(root)
  for (const node of input) if (!seen.has(node.id)) visit(node)
  return out
}

function contentToTitle(content: string): { title: string; description: string } {
  const full = content.trim()
  const firstLine = full.split(/\r?\n/)[0]?.trim() ?? full
  if (full.length > 500 || full !== firstLine) {
    return { title: truncate(firstLine || full, 500), description: full }
  }
  return { title: full, description: '' }
}

function coverageContext(
  nodes: BrainstormNode[],
  requirementId: string,
  type: 'constraint' | 'risk'
): string[] {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const reqIds = new Set(
    nodes.filter((n) => n.status === 'accepted' && n.type === 'requirement').map((n) => n.id)
  )
  const ownerOf = (nodeId: string): string | null => {
    let parentId = byId.get(nodeId)?.parentId ?? null
    const visited = new Set<string>()
    while (parentId && !visited.has(parentId)) {
      visited.add(parentId)
      if (reqIds.has(parentId)) return parentId
      parentId = byId.get(parentId)?.parentId ?? null
    }
    return null
  }
  return nodes
    .filter((n) => n.status === 'accepted' && n.type === type && ownerOf(n.id) === requirementId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))
    .map((n) => n.content.trim())
    .filter(Boolean)
}

interface NormalizedOptions {
  adjustments: NonNullable<BrainstormGenerationOptions['adjustments']>
  includeConstraints: boolean
  includeRisks: boolean
}

function normalizeOptions(options: BrainstormGenerationOptions | undefined): NormalizedOptions {
  const seen = new Set<string>()
  const adjustments = [...(options?.adjustments ?? [])]
  for (const adjustment of adjustments) {
    if (seen.has(adjustment.nodeId)) {
      throw new FlowTaskError('VALIDATION_FAILED', '同一需求不能重复设置生成选项', {
        nodeId: adjustment.nodeId
      })
    }
    seen.add(adjustment.nodeId)
  }
  adjustments.sort((a, b) => a.nodeId.localeCompare(b.nodeId))
  return {
    adjustments,
    includeConstraints: options?.includeConstraints ?? true,
    includeRisks: options?.includeRisks ?? true
  }
}

interface PlanNode {
  nodeId: string
  title: string
  description: string
  criteria: string[]
  children: PlanNode[]
  priority: 'low' | 'medium' | 'high' | 'urgent'
  requireManualReview: boolean
  constraints: string[]
  risks: string[]
}

interface GenerationPlan {
  mode: 'existing_parent' | 'new_root'
  rootTitle: string
  parentTaskId: string | null
  tasks: PlanNode[]
  ignoredNodeCount: number
  warnings: string[]
  criteriaByRequirement: Map<string, string[]>
  acceptedRequirements: BrainstormNode[]
  nodesById: Map<string, BrainstormNode>
  snapshot: BrainstormSnapshot
}

function buildPlan(
  snapshotInput: BrainstormSnapshot,
  parentTaskId: string | null,
  optionsInput: BrainstormGenerationOptions | undefined
): GenerationPlan {
  const options = normalizeOptions(optionsInput)
  const nodes = orderedNodes(normalizeSnapshotNodes(snapshotInput).filter((n) => !n.deletedAt))
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const accepted = nodes.filter((node) => node.status === 'accepted')
  const acceptedRequirements = accepted.filter((node) => node.type === 'requirement')
  if (acceptedRequirements.length === 0) {
    throw new FlowTaskError('VALIDATION_FAILED', '版本中没有已采纳的需求节点')
  }
  const reqIds = new Set(acceptedRequirements.map((node) => node.id))
  const acceptedRequirementIds = reqIds

  const findAcceptedRequirementAncestor = (nodeId: string): string | null => {
    let current = byId.get(nodeId)?.parentId ?? null
    const visited = new Set<string>()
    while (current && !visited.has(current)) {
      visited.add(current)
      if (acceptedRequirementIds.has(current)) return current
      current = byId.get(current)?.parentId ?? null
    }
    return null
  }

  const criteriaByRequirement = new Map<string, string[]>()
  const usedAcceptanceIds = new Set<string>()
  for (const node of accepted) {
    if (node.type !== 'acceptance') continue
    const owner = findAcceptedRequirementAncestor(node.id)
    if (!owner) continue
    const content = node.content.trim()
    if (content.length > 4000) {
      throw new FlowTaskError('VALIDATION_FAILED', '验收节点内容超过 4000 个字符，无法生成验收标准', {
        nodeId: node.id
      })
    }
    const list = criteriaByRequirement.get(owner) ?? []
    list.push(content)
    criteriaByRequirement.set(owner, list)
    usedAcceptanceIds.add(node.id)
  }
  for (const [owner, list] of criteriaByRequirement) {
    if (list.length > 100) {
      throw new FlowTaskError('VALIDATION_FAILED', '一个需求最多生成 100 条验收标准', { nodeId: owner })
    }
  }

  const childrenByRequirement = new Map<string, string[]>()
  const roots: string[] = []
  for (const requirement of acceptedRequirements) {
    const parent = findAcceptedRequirementAncestor(requirement.id)
    if (parent) {
      const list = childrenByRequirement.get(parent) ?? []
      list.push(requirement.id)
      childrenByRequirement.set(parent, list)
    } else roots.push(requirement.id)
  }

  const adjustmentById = new Map(options.adjustments.map((item) => [item.nodeId, item]))
  for (const nodeId of adjustmentById.keys()) {
    if (!reqIds.has(nodeId)) {
      throw new FlowTaskError('VALIDATION_FAILED', '生成选项引用了不存在或不是已采纳需求的节点', { nodeId })
    }
  }
  const includedIds = new Set<string>()
  const excludedIds = new Set<string>()
  const buildNode = (nodeId: string, ancestorsIncluded: boolean): PlanNode | null => {
    const node = byId.get(nodeId)
    if (!node) throw new FlowTaskError('VALIDATION_FAILED', '需求节点不存在')
    const adjustment = adjustmentById.get(nodeId)
    const include = ancestorsIncluded && adjustment?.include !== false
    if (!include) {
      excludedIds.add(nodeId)
      for (const childId of childrenByRequirement.get(nodeId) ?? []) buildNode(childId, false)
      return null
    }
    const titleInfo = contentToTitle(adjustment?.title ?? node.content)
    const constraints = options.includeConstraints ? coverageContext(nodes, nodeId, 'constraint') : []
    const risks = options.includeRisks ? coverageContext(nodes, nodeId, 'risk') : []
    const suffix = [
      ...(constraints.length > 0 ? ['约束：', ...constraints.map((text) => `- ${text}`)] : []),
      ...(risks.length > 0 ? ['风险：', ...risks.map((text) => `- ${text}`)] : [])
    ].join('\n')
    const description = [titleInfo.description, suffix].filter(Boolean).join('\n\n')
    if (description.length > 20000) {
      throw new FlowTaskError('VALIDATION_FAILED', '生成的任务描述超过 20000 个字符', { nodeId })
    }
    includedIds.add(nodeId)
    return {
      nodeId,
      title: titleInfo.title,
      description,
      criteria: criteriaByRequirement.get(nodeId) ?? [],
      children: (childrenByRequirement.get(nodeId) ?? [])
        .map((childId) => buildNode(childId, true))
        .filter((child): child is PlanNode => Boolean(child)),
      priority: adjustment?.priority ?? 'medium',
      requireManualReview: adjustment?.requireManualReview ?? false,
      constraints,
      risks
    }
  }

  const tasksPlan = roots
    .map((rootId) => buildNode(rootId, true))
    .filter((node): node is PlanNode => Boolean(node))
  if (tasksPlan.length === 0) {
    throw new FlowTaskError('VALIDATION_FAILED', '所有已采纳需求都被排除，没有可生成的任务')
  }
  const warnings: string[] = []
  if (excludedIds.size > 0) warnings.push(`已跳过 ${excludedIds.size} 个需求节点及其子树`)
  const unattached = accepted.filter(
    (node) =>
      (node.type === 'constraint' || node.type === 'risk') &&
      findAcceptedRequirementAncestor(node.id) === null
  ).length
  if (unattached > 0) {
    warnings.push(`${unattached} 个已采纳约束或风险未归属到已采纳需求，不会进入任务描述`)
  }
  return {
    mode: parentTaskId ? 'existing_parent' : 'new_root',
    rootTitle: snapshotInput.brainstorm.title,
    parentTaskId,
    tasks: tasksPlan,
    ignoredNodeCount: nodes.length - acceptedRequirements.length - usedAcceptanceIds.size,
    warnings,
    criteriaByRequirement,
    acceptedRequirements,
    nodesById: byId,
    snapshot: snapshotInput
  }
}

function planToPreview(plan: GenerationPlan): BrainstormGenerationPreview {
  const convert = (node: PlanNode): GeneratedTaskPreview => ({
    nodeId: node.nodeId,
    title: node.title,
    description: node.description,
    criteria: node.criteria,
    children: node.children.map(convert),
    priority: node.priority,
    requireManualReview: node.requireManualReview,
    constraints: node.constraints,
    risks: node.risks
  })
  return {
    mode: plan.mode,
    rootTitle: plan.rootTitle,
    parentTaskId: plan.parentTaskId,
    tasks: plan.tasks.map(convert),
    ignoredNodeCount: plan.ignoredNodeCount,
    warnings: plan.warnings
  }
}

function computeDrift(_storm: StormRow, versions: VersionRow[], live: BrainstormNode[]): BrainstormDrift {
  const latest = versions[0]
  if (!latest) {
    return {
      state: 'never_finalized',
      baseVersionId: null,
      baseVersionNo: null,
      added: live.length,
      removed: 0,
      modified: 0
    }
  }
  const baseNodes = normalizeSnapshotNodes(latest.snapshot).filter((n) => !n.deletedAt)
  const baseMap = new Map(baseNodes.map((node) => [node.id, node]))
  const liveMap = new Map(live.map((node) => [node.id, node]))
  let added = 0
  let removed = 0
  let modified = 0
  for (const id of liveMap.keys()) if (!baseMap.has(id)) added += 1
  for (const id of baseMap.keys()) if (!liveMap.has(id)) removed += 1
  for (const [id, node] of liveMap) {
    const before = baseMap.get(id)
    if (!before) continue
    if (
      before.type !== node.type ||
      before.content !== node.content ||
      before.status !== node.status ||
      before.parentId !== node.parentId ||
      before.sortOrder !== node.sortOrder
    ) {
      modified += 1
    }
  }
  return {
    state: added + removed + modified > 0 ? 'dirty' : 'clean',
    baseVersionId: latest.id,
    baseVersionNo: latest.versionNo,
    added,
    removed,
    modified
  }
}

function computeReadiness(live: BrainstormNode[]): BrainstormReadiness {
  const nodes = orderedNodes(live)
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const accepted = nodes.filter((n) => n.status === 'accepted')
  const requirements = accepted.filter((n) => n.type === 'requirement')
  const reqIds = new Set(requirements.map((n) => n.id))
  const ancestorRequirement = (nodeId: string): string | null => {
    let current = byId.get(nodeId)?.parentId ?? null
    const seen = new Set<string>()
    while (current && !seen.has(current)) {
      seen.add(current)
      if (reqIds.has(current)) return current
      current = byId.get(current)?.parentId ?? null
    }
    return null
  }
  const blockers: BrainstormReadinessIssue[] = []
  const warnings: BrainstormReadinessIssue[] = []
  if (requirements.length === 0) {
    blockers.push({
      code: 'NO_ACCEPTED_REQUIREMENT',
      severity: 'blocker',
      message: '至少需要一个已采纳的需求节点才能定稿',
      nodeId: null
    })
  }
  const criteriaCount = new Map<string, number>()
  for (const node of accepted) {
    if (node.type === 'acceptance') {
      const owner = ancestorRequirement(node.id)
      if (!owner) {
        warnings.push({
          code: 'ORPHAN_ACCEPTANCE',
          severity: 'warning',
          message: `验收要点「${truncate(node.content, 40)}」没有归属到已采纳需求，不会生成验收标准`,
          nodeId: node.id
        })
      } else {
        criteriaCount.set(owner, (criteriaCount.get(owner) ?? 0) + 1)
        if (node.content.trim().length > 4000) {
          blockers.push({
            code: 'ACCEPTANCE_TOO_LONG',
            severity: 'blocker',
            message: `验收要点超过 4000 字：${truncate(node.content, 30)}`,
            nodeId: node.id
          })
        }
      }
    } else if (node.type === 'constraint' || node.type === 'risk') {
      if (ancestorRequirement(node.id) === null) {
        warnings.push({
          code: 'IGNORED_ACCEPTED_NODE',
          severity: 'warning',
          message: `已采纳${node.type === 'risk' ? '风险' : '约束'}「${truncate(node.content, 40)}」未归属已采纳需求，生成时不会进入任务描述`,
          nodeId: node.id
        })
      }
    }
  }
  for (const requirement of requirements) {
    if ((criteriaCount.get(requirement.id) ?? 0) > 100) {
      blockers.push({
        code: 'TOO_MANY_CRITERIA',
        severity: 'blocker',
        message: `需求「${truncate(requirement.content, 40)}」的验收要点超过 100 条`,
        nodeId: requirement.id
      })
    }
    if ((criteriaCount.get(requirement.id) ?? 0) === 0) {
      warnings.push({
        code: 'REQUIREMENT_WITHOUT_ACCEPTANCE',
        severity: 'warning',
        message: `已采纳需求「${truncate(requirement.content, 40)}」还没有验收要点`,
        nodeId: requirement.id
      })
    }
  }
  const pending = nodes.filter((n) => n.status === 'proposed').length
  if (pending > 0) {
    warnings.push({
      code: 'PENDING_PROPOSALS',
      severity: 'warning',
      message: `还有 ${pending} 个待处理提议，定稿只冻结当前节点图，不会自动采纳它们`,
      nodeId: null
    })
  }
  if (blockers.length === 0) {
    try {
      buildPlan(
        {
          brainstorm: { id: 'readiness', title: '', seedIdea: '' },
          nodes: live,
          capturedAt: new Date(0).toISOString()
        },
        null,
        undefined
      )
    } catch (error) {
      if (error instanceof FlowTaskError) {
        const isDesc = error.message.includes('任务描述')
        blockers.push({
          code: isDesc ? 'DESCRIPTION_TOO_LONG' : 'ACCEPTANCE_TOO_LONG',
          severity: 'blocker',
          message: error.message,
          nodeId: null
        })
      }
    }
  }
  return { canFinalize: blockers.length === 0, blockers, warnings }
}

const LENS_LABEL: Record<BrainstormRoundLens, string> = {
  diverge: '发散想法',
  clarify: '澄清问题与假设',
  risk: '风险预演（事前验尸）',
  structure: '收敛成需求与验收',
  custom: '自定义轮次',
  five_whys: '五问法追根因',
  first_principles: '第一性原理',
  user_journey: '用户旅程',
  devil_advocate: '反方质疑'
}

const LENS_INSTRUCTION: Record<BrainstormRoundLens, string> = {
  diverge: '提出不同方向的想法、机会点与差异化方案，不急于收敛。',
  clarify: '找出尚未回答的问题、隐含假设与需要证据验证的点。',
  risk: '假设项目已经失败，倒推最可能的原因、约束与早期预警信号。',
  structure: '把已接受的想法收敛为可验收的需求，并补充验收要点和约束。',
  custom: '根据本轮标题与补充提示开展主持。',
  five_whys: '对核心问题连续追问原因，先给问题再给可提议的答案/需求。',
  first_principles: '拆解不可再分的事实与目标，再从基本约束重新推导方案。',
  user_journey: '按用户旅程的步骤提出痛点、期待、问题和需求。',
  devil_advocate: '从反方立场挑战现有需求与假设，指出盲点和反例。'
}

function buildRoundPrompt(
  storm: StormRow,
  roundId: string,
  lens: BrainstormRoundLens,
  title: string,
  live: BrainstormNode[]
): string {
  const accepted = live.filter((n) => n.status === 'accepted')
  const openProposals = live.filter((n) => n.status === 'proposed').length
  const reqs = accepted
    .filter((n) => n.type === 'requirement')
    .slice(0, 12)
    .map((n) => `- ${truncate(n.content.replace(/\s+/g, ' '), 120)}`)
  return [
    `你是 FlowTask 的头脑风暴主持人。本轮视角：${LENS_LABEL[lens]}（${lens}）。`,
    `轮次：第 ${title} 轮；roundId=${roundId}。`,
    `风暴标题：${storm.title}`,
    `种子想法：${storm.seedIdea}`,
    `当前阶段：${storm.stage}；已采纳需求：${accepted.filter((n) => n.type === 'requirement').length}；待处理提议：${openProposals}。`,
    reqs.length > 0 ? `当前已采纳需求摘要：\n${reqs.join('\n')}` : '当前还没有已采纳需求。',
    `主持任务：${LENS_INSTRUCTION[lens]}`,
    '使用现有 MCP：先调用 manage_brainstorms(action="get", brainstormId=...) 阅读完整节点图，避免重复；再用 manage_brainstorms(action="propose_nodes", brainstormId=..., roundId, nodes=[...]) 提议。',
    '只允许提议 proposed 节点（可用 tempId 作为同批父子引用）；不得采纳、拒绝、定稿、生成任务或投票。最多 20 条；内容要具体可审阅。给所有节点传入本轮 roundId。'
  ].join('\n\n')
}

function sourceLabelOfType(type: BrainstormNodeType): string {
  const labels: Record<BrainstormNodeType, string> = {
    idea: '想法',
    question: '问题',
    answer: '回答',
    requirement: '需求',
    acceptance: '验收要点',
    constraint: '约束',
    risk: '风险'
  }
  return labels[type]
}

export class BrainstormsService {
  constructor(private readonly ctx: CoreContext) {}

  private requireStorm(brainstormId: string): StormRow {
    const storm = this.ctx.db
      .select()
      .from(brainstorms)
      .where(and(eq(brainstorms.id, brainstormId), isNull(brainstorms.deletedAt)))
      .get()
    if (!storm) throw new FlowTaskError('NOT_FOUND', '头脑风暴不存在或已删除')
    return storm
  }

  private requireWritableStorm(brainstormId: string): StormRow {
    const storm = this.requireStorm(brainstormId)
    if (storm.status === 'archived') {
      throw new FlowTaskError('STATE_CONFLICT', '已归档的头脑风暴只读，请先恢复为进行中')
    }
    return storm
  }

  private assertExpectedRevision(storm: StormRow, expectedRevision: number | undefined): void {
    if (
      expectedRevision === undefined ||
      !Number.isInteger(expectedRevision) ||
      expectedRevision < 0 ||
      expectedRevision !== storm.revision
    ) {
      throw new FlowTaskError('STATE_CONFLICT', '头脑风暴已在其他界面更新，请刷新画布后重试', {
        code: 'BRAINSTORM_REVISION_CONFLICT',
        currentRevision: storm.revision
      })
    }
  }

  private requireNode(brainstormId: string, nodeId: string): NodeRow {
    const node = this.ctx.db
      .select()
      .from(brainstormNodes)
      .where(
        and(
          eq(brainstormNodes.id, nodeId),
          eq(brainstormNodes.brainstormId, brainstormId),
          isNull(brainstormNodes.deletedAt)
        )
      )
      .get()
    if (!node) throw new FlowTaskError('NOT_FOUND', '头脑风暴节点不存在')
    return node
  }

  private requireRound(brainstormId: string, roundId: string): RoundRow {
    const round = this.ctx.db
      .select()
      .from(brainstormRounds)
      .where(and(eq(brainstormRounds.id, roundId), eq(brainstormRounds.brainstormId, brainstormId)))
      .get()
    if (!round) throw new FlowTaskError('NOT_FOUND', '头脑风暴轮次不存在')
    return round
  }

  private liveRows(brainstormId: string): NodeRow[] {
    return this.ctx.db
      .select()
      .from(brainstormNodes)
      .where(and(eq(brainstormNodes.brainstormId, brainstormId), isNull(brainstormNodes.deletedAt)))
      .all()
  }

  private liveNodes(brainstormId: string): BrainstormNode[] {
    return orderedNodes(this.liveRows(brainstormId).map(rowToNode))
  }

  private allRows(brainstormId: string): NodeRow[] {
    return this.ctx.db
      .select()
      .from(brainstormNodes)
      .where(eq(brainstormNodes.brainstormId, brainstormId))
      .all()
  }

  private maxSortOrder(parentId: string | null): number {
    const rows = this.ctx.db
      .select({ value: sql<number | null>`max(${brainstormNodes.sortOrder})` })
      .from(brainstormNodes)
      .where(
        parentId === null
          ? and(isNull(brainstormNodes.parentId), isNull(brainstormNodes.deletedAt))
          : and(eq(brainstormNodes.parentId, parentId), isNull(brainstormNodes.deletedAt))
      )
      .get()
    return rows?.value === null || rows?.value === undefined ? 0 : rows.value + 1
  }

  private clearUndo(brainstormId: string): void {
    this.ctx.db.delete(brainstormUndo).where(eq(brainstormUndo.brainstormId, brainstormId)).run()
  }

  /** Full-node undo slot; current rows must exactly equal the recorded after state. */
  private recordUndo(brainstormId: string, action: string, summary: string, before: NodeRow[]): void {
    const after = this.allRows(brainstormId)
    const payload = { before, after }
    const existing = this.ctx.db
      .select()
      .from(brainstormUndo)
      .where(eq(brainstormUndo.brainstormId, brainstormId))
      .get()
    const now = this.ctx.nowIso()
    if (existing) {
      this.ctx.db
        .update(brainstormUndo)
        .set({ action, summary, payload, createdAt: now })
        .where(eq(brainstormUndo.brainstormId, brainstormId))
        .run()
    } else {
      this.ctx.db
        .insert(brainstormUndo)
        .values({ brainstormId, action, summary, payload, createdAt: now })
        .run()
    }
  }

  private undoState(brainstormId: string): BrainstormUndoState {
    const row = this.ctx.db
      .select()
      .from(brainstormUndo)
      .where(eq(brainstormUndo.brainstormId, brainstormId))
      .get()
    if (row) {
      const payload = row.payload as { after?: NodeRow[] }
      const stillMatches = Array.isArray(payload.after) && sameRows(this.allRows(brainstormId), payload.after)
      if (stillMatches) {
        return { available: true, action: row.action, summary: row.summary, createdAt: row.createdAt }
      }
    }
    return { available: false, action: null, summary: null, createdAt: null }
  }

  private touchStorm(brainstormId: string, now = this.ctx.nowIso()): void {
    this.ctx.db
      .update(brainstorms)
      .set({ updatedAt: now, revision: sql`${brainstorms.revision} + 1` })
      .where(eq(brainstorms.id, brainstormId))
      .run()
  }

  private summarizeMany(rows: StormRow[]): Brainstorm[] {
    if (rows.length === 0) return []
    const ids = rows.map((row) => row.id)
    const nodeRows = this.ctx.db
      .select({
        brainstormId: brainstormNodes.brainstormId,
        type: brainstormNodes.type,
        status: brainstormNodes.status
      })
      .from(brainstormNodes)
      .where(and(inArray(brainstormNodes.brainstormId, ids), isNull(brainstormNodes.deletedAt)))
      .all()
    const versionRows = this.ctx.db
      .select({ brainstormId: brainstormVersions.brainstormId, versionNo: brainstormVersions.versionNo })
      .from(brainstormVersions)
      .where(inArray(brainstormVersions.brainstormId, ids))
      .all()
    const nodeCount = new Map<string, number>()
    const reqCount = new Map<string, number>()
    const pending = new Map<string, number>()
    const latest = new Map<string, number>()
    for (const row of nodeRows) {
      nodeCount.set(row.brainstormId, (nodeCount.get(row.brainstormId) ?? 0) + 1)
      if (row.status === 'accepted' && row.type === 'requirement') {
        reqCount.set(row.brainstormId, (reqCount.get(row.brainstormId) ?? 0) + 1)
      }
      if (row.status === 'proposed') pending.set(row.brainstormId, (pending.get(row.brainstormId) ?? 0) + 1)
    }
    for (const row of versionRows) latest.set(row.brainstormId, Math.max(latest.get(row.brainstormId) ?? 0, row.versionNo))
    return rows.map((row) => ({
      ...row,
      nodeCount: nodeCount.get(row.id) ?? 0,
      acceptedRequirementCount: reqCount.get(row.id) ?? 0,
      pendingProposalCount: pending.get(row.id) ?? 0,
      latestVersionNo: latest.get(row.id) ?? null
    }))
  }

  private summarizeStorm(row: StormRow): Brainstorm {
    return this.summarizeMany([row])[0]!
  }

  private listGenerations(brainstormId: string): BrainstormGeneration[] {
    const versions = this.ctx.db
      .select({ id: brainstormVersions.id, versionNo: brainstormVersions.versionNo })
      .from(brainstormVersions)
      .where(eq(brainstormVersions.brainstormId, brainstormId))
      .all()
    const versionNo = new Map(versions.map((v) => [v.id, v.versionNo]))
    const rows = this.ctx.db
      .select()
      .from(brainstormGenerations)
      .where(eq(brainstormGenerations.brainstormId, brainstormId))
      .orderBy(asc(brainstormGenerations.createdAt), asc(brainstormGenerations.id))
      .all()
    return rows.map((row) => this.generationDto(row, versionNo.get(row.versionId) ?? null))
  }

  private generationDto(row: GenerationRow, versionNo: number | null): BrainstormGeneration {
    return {
      id: row.id,
      brainstormId: row.brainstormId,
      versionId: row.versionId,
      versionNo,
      parentTaskId: row.parentTaskId,
      requestKey: row.requestKey,
      options: row.options ?? {},
      rootTaskIds: row.rootTaskIds ?? [],
      createdTaskIds: row.createdTaskIds ?? [],
      createdAt: row.createdAt,
      createdBySource: row.createdBySource,
      createdByActor: row.createdByActor
    }
  }

  private listRounds(brainstormId: string): BrainstormRound[] {
    return this.ctx.db
      .select()
      .from(brainstormRounds)
      .where(eq(brainstormRounds.brainstormId, brainstormId))
      .orderBy(asc(brainstormRounds.roundNo))
      .all()
      .map((row) => ({
        id: row.id,
        brainstormId: row.brainstormId,
        roundNo: row.roundNo,
        lens: row.lens,
        title: row.title,
        prompt: row.prompt,
        createdAt: row.createdAt,
        closedAt: row.closedAt
      }))
  }

  list(input: ListBrainstormsInput = {}): PageResult<Brainstorm> {
    const conditions: SQL[] = [isNull(brainstorms.deletedAt)]
    if (input.status) conditions.push(eq(brainstorms.status, input.status))
    const cursor = decodeListCursor(input.cursor)
    if (cursor) {
      conditions.push(
        or(
          lt(brainstorms.updatedAt, cursor.createdAt),
          and(eq(brainstorms.updatedAt, cursor.createdAt), lt(brainstorms.id, cursor.id))
        )!
      )
    }
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 100)
    const rows = this.ctx.db
      .select()
      .from(brainstorms)
      .where(and(...conditions))
      .orderBy(desc(brainstorms.updatedAt), desc(brainstorms.id))
      .limit(limit + 1)
      .all()
    const hasMore = rows.length > limit
    const page = rows.slice(0, limit)
    const last = page[page.length - 1]
    return {
      items: this.summarizeMany(page),
      nextCursor:
        hasMore && last ? encodeListCursor({ createdAt: last.updatedAt, id: last.id }) : null
    }
  }

  counts(): { all: number; active: number; archived: number } {
    const rows = this.ctx.db
      .select({ status: brainstorms.status, count: sql<number>`count(*)` })
      .from(brainstorms)
      .where(isNull(brainstorms.deletedAt))
      .groupBy(brainstorms.status)
      .all()
    const active = rows.find((row) => row.status === 'active')?.count ?? 0
    const archived = rows.find((row) => row.status === 'archived')?.count ?? 0
    return { all: active + archived, active, archived }
  }

  get(brainstormId: string): BrainstormDetail {
    const storm = this.requireStorm(brainstormId)
    const versions = this.ctx.db
      .select()
      .from(brainstormVersions)
      .where(eq(brainstormVersions.brainstormId, brainstormId))
      .orderBy(desc(brainstormVersions.versionNo))
      .all()
      .map(normalizeVersion)
    const live = this.liveNodes(brainstormId)
    const links = this.ctx.db
      .select()
      .from(brainstormTaskLinks)
      .where(eq(brainstormTaskLinks.brainstormId, brainstormId))
      .orderBy(desc(brainstormTaskLinks.createdAt), desc(brainstormTaskLinks.id))
      .all()
    const deletedNodes = this.ctx.db
      .select()
      .from(brainstormNodes)
      .where(and(eq(brainstormNodes.brainstormId, brainstormId), sql`${brainstormNodes.deletedAt} IS NOT NULL`))
      .all()
      .map(rowToNode)
    return {
      brainstorm: this.summarizeStorm(storm),
      nodes: live,
      versions,
      links,
      rounds: this.listRounds(brainstormId),
      generations: this.listGenerations(brainstormId),
      drift: computeDrift(storm, versions, live),
      readiness: computeReadiness(live),
      undo: this.undoState(brainstormId),
      deletedNodes
    }
  }

  overview(brainstormId: string): BrainstormOverview {
    const storm = this.requireStorm(brainstormId)
    const versions = this.ctx.db
      .select()
      .from(brainstormVersions)
      .where(eq(brainstormVersions.brainstormId, brainstormId))
      .orderBy(desc(brainstormVersions.versionNo))
      .all()
    const summaries: BrainstormVersionSummary[] = versions.map((version) => ({
      id: version.id,
      brainstormId: version.brainstormId,
      versionNo: version.versionNo,
      note: version.note,
      createdAt: version.createdAt,
      nodeCount: normalizeSnapshotNodes(version.snapshot).filter((n) => !n.deletedAt).length
    }))
    const live = this.liveNodes(brainstormId)
    const links = this.ctx.db
      .select()
      .from(brainstormTaskLinks)
      .where(eq(brainstormTaskLinks.brainstormId, brainstormId))
      .orderBy(desc(brainstormTaskLinks.createdAt), desc(brainstormTaskLinks.id))
      .all()
    const deletedNodes = this.ctx.db
      .select()
      .from(brainstormNodes)
      .where(and(eq(brainstormNodes.brainstormId, brainstormId), sql`${brainstormNodes.deletedAt} IS NOT NULL`))
      .all()
      .map(rowToNode)
    return {
      brainstorm: this.summarizeStorm(storm),
      nodes: live,
      versionSummaries: summaries,
      links,
      rounds: this.listRounds(brainstormId),
      generations: this.listGenerations(brainstormId),
      drift: computeDrift(storm, versions, live),
      readiness: computeReadiness(live),
      undo: this.undoState(brainstormId),
      deletedNodes
    }
  }

  create(input: CreateBrainstormInput, wc: WriteContext): BrainstormDetail {
    assertUiOnly(wc, '头脑风暴只能由界面创建')
    return this.insertCreatedStorm(input, wc)
  }

  /**
   * 外部 AI 只能在用户已经说出种子想法后新建风暴。它不会获得采纳、定稿、
   * 归档或生成任务权限，种子根节点仍代表用户输入，审计记录真实外部来源。
   */
  createFromExternal(input: CreateBrainstormInput, wc: WriteContext): BrainstormDetail {
    if (wc.source === 'ui') {
      throw new FlowTaskError('FORBIDDEN', '外部创建入口不接受界面来源')
    }
    const parsed = CreateBrainstormInputSchema.safeParse(input)
    if (!parsed.success) {
      throw new FlowTaskError(
        'VALIDATION_FAILED',
        parsed.error.issues[0]?.message ?? '头脑风暴标题和种子想法不能为空'
      )
    }
    return this.insertCreatedStorm(parsed.data, wc)
  }

  private insertCreatedStorm(
    input: CreateBrainstormInput,
    wc: WriteContext
  ): BrainstormDetail {
    return this.ctx.runWrite(() => {
      const id = newId()
      const now = this.ctx.nowIso()
      const title = input.title.trim()
      const seedIdea = input.seedIdea.trim()
      this.ctx.db
        .insert(brainstorms)
        .values({
          id,
          title,
          seedIdea,
          stage: 'idea',
          status: 'active',
          forkedFromVersionId: null,
          createdAt: now,
          updatedAt: now,
          revision: 0
        })
        .run()
      this.ctx.db
        .insert(brainstormNodes)
        .values({
          id: newId(),
          brainstormId: id,
          parentId: null,
          type: 'idea',
          content: seedIdea,
          status: 'accepted',
          source: 'user',
          positionX: null,
          positionY: null,
          sortOrder: 0,
          roundId: null,
          proposalBatchId: null,
          rejectionReason: null,
          voteCount: 0,
          mergedIntoId: null,
          deletedAt: null,
          createdAt: now,
          updatedAt: now
        })
        .run()
      const detail = this.get(id)
      writeAudit(this.ctx, {
        entityType: 'brainstorm',
        entityId: id,
        action: 'brainstorm.create',
        summary: `新建头脑风暴「${title}」`,
        before: null,
        after: detail.brainstorm,
        wc
      })
      this.ctx.emitEvent('brainstorms.changed', 'brainstorm.create', wc.source, id)
      return detail
    })
  }

  update(input: UpdateBrainstormInput, wc: WriteContext): BrainstormDetail {
    assertUiOnly(wc, '头脑风暴只能由界面修改')
    return this.ctx.runWrite(() => {
      const storm = this.requireStorm(input.brainstormId)
      this.assertExpectedRevision(storm, input.expectedRevision)
      const isUnarchiveOnly =
        storm.status === 'archived' &&
        input.status === 'active' &&
        input.title === undefined &&
        input.seedIdea === undefined &&
        input.stage === undefined
      if (storm.status === 'archived' && !isUnarchiveOnly) {
        throw new FlowTaskError('STATE_CONFLICT', '已归档的头脑风暴只读，请先恢复为进行中')
      }
      if (
        input.title === undefined &&
        input.seedIdea === undefined &&
        input.stage === undefined &&
        input.status === undefined
      ) {
        throw new FlowTaskError('VALIDATION_FAILED', '头脑风暴更新至少需要修改一个字段')
      }
      if (input.stage === 'finalized') {
        throw new FlowTaskError('VALIDATION_FAILED', '请通过“定稿”操作生成版本并进入定稿阶段')
      }
      const before = this.summarizeStorm(storm)
      const changed: string[] = []
      if (input.title !== undefined) changed.push('标题')
      if (input.seedIdea !== undefined) changed.push('种子想法')
      if (input.stage !== undefined) changed.push('阶段')
      if (input.status !== undefined) changed.push('状态')
      const now = this.ctx.nowIso()
      this.ctx.db
        .update(brainstorms)
        .set({
          title: input.title?.trim() ?? storm.title,
          seedIdea: input.seedIdea?.trim() ?? storm.seedIdea,
          stage: input.stage ?? storm.stage,
          status: input.status ?? storm.status,
          updatedAt: now,
          revision: sql`${brainstorms.revision} + 1`
        })
        .where(eq(brainstorms.id, storm.id))
        .run()
      if (input.status !== undefined) this.clearUndo(storm.id)
      const detail = this.get(storm.id)
      writeAudit(this.ctx, {
        entityType: 'brainstorm',
        entityId: storm.id,
        action: 'brainstorm.update',
        summary: `更新头脑风暴「${storm.title}」：${changed.join('、')}`,
        before,
        after: detail.brainstorm,
        wc
      })
      this.ctx.emitEvent('brainstorms.changed', 'brainstorm.update', wc.source, storm.id)
      return detail
    })
  }

  /** Whole-storm soft delete. Available for active and archived storm, UI only. */
  deleteStorm(input: DeleteBrainstormInput, wc: WriteContext): BrainstormDeleteResult {
    assertUiOnly(wc, '只有界面可以删除头脑风暴')
    return this.ctx.runWrite(() => {
      const storm = this.requireStorm(input.brainstormId)
      this.assertExpectedRevision(storm, input.expectedRevision)
      const before = this.summarizeStorm(storm)
      const now = this.ctx.nowIso()
      const changed = this.ctx.db
        .update(brainstorms)
        .set({
          deletedAt: now,
          updatedAt: now,
          revision: sql`${brainstorms.revision} + 1`
        })
        .where(and(eq(brainstorms.id, storm.id), isNull(brainstorms.deletedAt)))
        .run()
      if (changed.changes !== 1) {
        throw new FlowTaskError('STATE_CONFLICT', '头脑风暴已在其他界面更新，请刷新后重试', {
          code: 'BRAINSTORM_REVISION_CONFLICT',
          currentRevision: storm.revision
        })
      }
      this.clearUndo(storm.id)
      writeAudit(this.ctx, {
        entityType: 'brainstorm',
        entityId: storm.id,
        action: 'brainstorm.delete',
        summary: `删除头脑风暴「${truncate(storm.title, 30)}」`,
        before,
        after: { id: storm.id, status: storm.status, deletedAt: now },
        wc
      })
      this.ctx.emitEvent('brainstorms.changed', 'brainstorm.delete', wc.source, storm.id)
      return { id: storm.id, deletedAt: now }
    })
  }

  createNode(input: CreateBrainstormNodeInput, wc: WriteContext): BrainstormNode {
    assertUiOnly(wc, '只有界面可以新建正式节点')
    return this.ctx.runWrite(() => {
      const storm = this.requireWritableStorm(input.brainstormId)
      this.assertExpectedRevision(storm, input.expectedRevision)
      const before = this.allRows(storm.id)
      if (input.parentId) {
        const parent = this.requireNode(storm.id, input.parentId)
        if (parent.status !== 'accepted') {
          throw new FlowTaskError('STATE_CONFLICT', '新节点只能挂在已采纳节点或根节点下')
        }
      }
      if (input.type === 'acceptance' && input.parentId) {
        this.assertAcceptanceLength(storm.id, input.parentId, input.content.trim())
      }
      const id = newId()
      const now = this.ctx.nowIso()
      this.ctx.db
        .insert(brainstormNodes)
        .values({
          id,
          brainstormId: storm.id,
          parentId: input.parentId ?? null,
          type: input.type,
          content: input.content.trim(),
          status: 'accepted',
          source: 'user',
          positionX: input.positionX ?? null,
          positionY: input.positionY ?? null,
          sortOrder: this.maxSortOrder(input.parentId ?? null),
          roundId: null,
          proposalBatchId: null,
          rejectionReason: null,
          voteCount: 0,
          mergedIntoId: null,
          deletedAt: null,
          createdAt: now,
          updatedAt: now
        })
        .run()
      this.touchStorm(storm.id, now)
      const node = rowToNode(this.requireNode(storm.id, id))
      writeAudit(this.ctx, {
        entityType: 'brainstorm',
        entityId: storm.id,
        action: 'brainstorm.node.create',
        summary: `新建${sourceLabelOfType(node.type)}节点`,
        before: null,
        after: node,
        wc
      })
      this.recordUndo(storm.id, 'brainstorm.node.create', `新建${sourceLabelOfType(node.type)}节点`, before)
      this.ctx.emitEvent('brainstorms.changed', 'brainstorm.node.create', wc.source, storm.id)
      return node
    })
  }

  private assertAcceptanceLength(brainstormId: string, parentId: string | null, content: string): void {
    if (content.trim().length <= 4000) return
    const all = this.liveRows(brainstormId).map(rowToNode)
    const byId = new Map(all.map((node) => [node.id, node]))
    const reqIds = new Set(
      all.filter((node) => node.status === 'accepted' && node.type === 'requirement').map((n) => n.id)
    )
    let current = parentId
    const visited = new Set<string>()
    while (current && !visited.has(current)) {
      visited.add(current)
      if (reqIds.has(current)) {
        throw new FlowTaskError('VALIDATION_FAILED', '验收要点内容超过 4000 个字符，无法归入已采纳需求', {
          nodeId: parentId
        })
      }
      current = byId.get(current)?.parentId ?? null
    }
  }

  updateNode(input: UpdateBrainstormNodeInput, wc: WriteContext): BrainstormNode {
    assertUiOnly(wc, '只有界面可以修改正式节点')
    return this.ctx.runWrite(() => {
      if (
        input.type === undefined &&
        input.content === undefined &&
        input.positionX === undefined &&
        input.positionY === undefined
      ) {
        throw new FlowTaskError('VALIDATION_FAILED', '节点更新至少需要修改一个字段')
      }
      const storm = this.requireWritableStorm(input.brainstormId)
      this.assertExpectedRevision(storm, input.expectedRevision)
      const beforeRows = this.allRows(storm.id)
      const node = this.requireNode(storm.id, input.nodeId)
      if (node.status === 'merged') {
        throw new FlowTaskError('STATE_CONFLICT', '已合并节点不可编辑')
      }
      const before = rowToNode(node)
      const formalChange = input.content !== undefined || input.type !== undefined
      const nextType = input.type ?? node.type
      const nextContent = input.content?.trim() ?? node.content
      if (nextType === 'acceptance' && node.status === 'accepted') {
        this.assertAcceptanceLength(storm.id, node.parentId, nextContent)
      }
      const now = this.ctx.nowIso()
      this.ctx.db
        .update(brainstormNodes)
        .set({
          type: nextType,
          content: nextContent,
          positionX: input.positionX !== undefined ? input.positionX : node.positionX,
          positionY: input.positionY !== undefined ? input.positionY : node.positionY,
          updatedAt: now
        })
        .where(eq(brainstormNodes.id, node.id))
        .run()
      this.touchStorm(storm.id, now)
      const after = this.requireNode(storm.id, node.id)
      writeAudit(this.ctx, {
        entityType: 'brainstorm',
        entityId: storm.id,
        action: 'brainstorm.node.update',
        summary: formalChange ? `修改节点「${truncate(node.content, 40)}」` : '调整节点位置',
        before,
        after: rowToNode(after),
        wc
      })
      if (formalChange) {
        this.recordUndo(
          storm.id,
          'brainstorm.node.update',
          `修改节点「${truncate(node.content, 30)}」`,
          beforeRows
        )
      }
      this.ctx.emitEvent('brainstorms.changed', 'brainstorm.node.update', wc.source, storm.id)
      return rowToNode(after)
    })
  }

  proposeNodes(input: ProposeNodesInput, wc: WriteContext): ProposeNodesResult {
    if (wc.source === 'ui') {
      throw new FlowTaskError('FORBIDDEN', '外部提议只能通过 MCP 或 REST 产生')
    }
    return this.ctx.runWrite(() => {
      const storm = this.requireWritableStorm(input.brainstormId)
      let roundId: string | null
      if (input.roundId) {
        const round = this.requireRound(storm.id, input.roundId)
        if (round.closedAt) throw new FlowTaskError('STATE_CONFLICT', '该头脑风暴轮次已关闭，不能再提议')
        roundId = round.id
      } else {
        const open = this.ctx.db
          .select()
          .from(brainstormRounds)
          .where(and(eq(brainstormRounds.brainstormId, storm.id), isNull(brainstormRounds.closedAt)))
          .get()
        roundId = open?.id ?? null
      }
      const existing = this.liveRows(storm.id).map(rowToNode)
      const existingById = new Map(existing.map((node) => [node.id, node]))
      const tempIds = new Set<string>()
      input.nodes.forEach((node) => {
        if (node.tempId) {
          if (tempIds.has(node.tempId) || existingById.has(node.tempId)) {
            throw new FlowTaskError('VALIDATION_FAILED', '提议节点 tempId 重复或与已有节点冲突')
          }
          tempIds.add(node.tempId)
        }
      })
      const parentIndexByIndex: Array<number | null> = []
      const existingParentIds: Array<string | null> = []
      input.nodes.forEach((node, index) => {
        if (!node.parentId) {
          parentIndexByIndex.push(null)
          existingParentIds.push(null)
          return
        }
        const tempIndex = input.nodes.findIndex(
          (candidate, candidateIndex) =>
            candidateIndex !== index && candidate.tempId === node.parentId
        )
        if (tempIndex >= 0) {
          parentIndexByIndex.push(tempIndex)
          existingParentIds.push(null)
          return
        }
        const parent = existingById.get(node.parentId)
        if (!parent) throw new FlowTaskError('VALIDATION_FAILED', '提议节点的父节点不存在', { parentId: node.parentId })
        if (parent.status === 'rejected' || parent.status === 'merged') {
          throw new FlowTaskError('STATE_CONFLICT', '不能在被拒绝或已合并的节点下继续提议')
        }
        parentIndexByIndex.push(null)
        existingParentIds.push(parent.id)
      })
      const visited = new Set<number>()
      const visiting = new Set<number>()
      const order: number[] = []
      const visit = (index: number): void => {
        if (visited.has(index)) return
        if (visiting.has(index)) throw new FlowTaskError('VALIDATION_FAILED', '同批提议节点不能形成父子环')
        visiting.add(index)
        const parentIndex = parentIndexByIndex[index]
        if (parentIndex !== null && parentIndex !== undefined) visit(parentIndex)
        visiting.delete(index)
        visited.add(index)
        order.push(index)
      }
      input.nodes.forEach((_node, index) => visit(index))

      const idMap: Record<string, string> = {}
      const newIds = new Map<number, string>()
      input.nodes.forEach((node, index) => {
        const id = newId()
        newIds.set(index, id)
        if (node.tempId) idMap[node.tempId] = id
      })
      const nextOrder = new Map<string | null, number>()
      const orderFor = (parentKey: string | null): number => {
        const cached = nextOrder.get(parentKey)
        if (cached !== undefined) return cached
        const value = this.maxSortOrder(parentKey)
        nextOrder.set(parentKey, value)
        return value
      }
      const now = this.ctx.nowIso()
      const batchId = newId()
      for (const index of order) {
        const node = input.nodes[index]
        if (!node) continue
        const parentIndex = parentIndexByIndex[index]
        const parentId =
          parentIndex !== null && parentIndex !== undefined
            ? (newIds.get(parentIndex) ?? null)
            : (existingParentIds[index] ?? null)
        const sortOrder = orderFor(parentId)
        nextOrder.set(parentId, sortOrder + 1)
        this.ctx.db
          .insert(brainstormNodes)
          .values({
            id: newIds.get(index) ?? newId(),
            brainstormId: storm.id,
            parentId,
            type: node.type,
            content: node.content.trim(),
            status: 'proposed',
            source: 'external',
            positionX: node.positionX ?? null,
            positionY: node.positionY ?? null,
            sortOrder,
            roundId,
            proposalBatchId: batchId,
            rejectionReason: null,
            voteCount: 0,
            mergedIntoId: null,
            deletedAt: null,
            createdAt: now,
            updatedAt: now
          })
          .run()
      }
      this.touchStorm(storm.id, now)
      const created = input.nodes.map((_node, index) => {
        const id = newIds.get(index)
        const row = id
          ? this.ctx.db.select().from(brainstormNodes).where(eq(brainstormNodes.id, id)).get()
          : undefined
        if (!row) throw new FlowTaskError('INTERNAL_ERROR', '提议节点写入失败')
        return rowToNode(row)
      })
      writeAudit(this.ctx, {
        entityType: 'brainstorm',
        entityId: storm.id,
        action: 'brainstorm.nodes.propose',
        summary: `外部提议 ${created.length} 个节点`,
        before: null,
        after: created,
        wc
      })
      this.ctx.emitEvent('brainstorms.changed', 'brainstorm.nodes.propose', wc.source, storm.id)
      return { nodes: created, idMap }
    })
  }

  acceptNode(input: AcceptBrainstormNodeInput, wc: WriteContext): BrainstormDetail {
    assertUiOnly(wc, '只有界面可以采纳节点')
    return this.ctx.runWrite(() => {
      const storm = this.requireWritableStorm(input.brainstormId)
      this.assertExpectedRevision(storm, input.expectedRevision)
      const beforeRows = this.allRows(storm.id)
      const node = this.requireNode(storm.id, input.nodeId)
      if (node.status !== 'proposed') throw new FlowTaskError('STATE_CONFLICT', '只有待处理的提议节点可以采纳')
      if (node.parentId) {
        const parent = this.requireNode(storm.id, node.parentId)
        if (parent.status !== 'accepted') {
          throw new FlowTaskError('STATE_CONFLICT', '父节点尚未采纳，不能采纳该提议')
        }
      }
      const nextType = input.type ?? node.type
      const nextContent = input.content?.trim() ?? node.content
      if (nextType === 'acceptance') this.assertAcceptanceLength(storm.id, node.parentId, nextContent)
      const now = this.ctx.nowIso()
      this.ctx.db
        .update(brainstormNodes)
        .set({ status: 'accepted', type: nextType, content: nextContent, updatedAt: now })
        .where(eq(brainstormNodes.id, node.id))
        .run()
      this.touchStorm(storm.id, now)
      const after = this.requireNode(storm.id, node.id)
      writeAudit(this.ctx, {
        entityType: 'brainstorm',
        entityId: storm.id,
        action: 'brainstorm.node.accept',
        summary: `采纳节点「${truncate(node.content, 40)}」`,
        before: rowToNode(node),
        after: rowToNode(after),
        wc
      })
      this.recordUndo(storm.id, 'brainstorm.node.accept', `采纳节点「${truncate(node.content, 30)}」`, beforeRows)
      this.ctx.emitEvent('brainstorms.changed', 'brainstorm.node.accept', wc.source, storm.id)
      return this.get(storm.id)
    })
  }

  acceptSubtree(input: BrainstormNodeActionInput, wc: WriteContext): BrainstormDetail {
    assertUiOnly(wc, '只有界面可以采纳提议子树')
    return this.ctx.runWrite(() => {
      const storm = this.requireWritableStorm(input.brainstormId)
      this.assertExpectedRevision(storm, input.expectedRevision)
      const beforeRows = this.allRows(storm.id)
      const root = this.requireNode(storm.id, input.nodeId)
      if (root.status !== 'proposed') throw new FlowTaskError('STATE_CONFLICT', '只有待处理的提议节点可以采纳子树')
      if (root.parentId) {
        const parent = this.requireNode(storm.id, root.parentId)
        if (parent.status !== 'accepted') throw new FlowTaskError('STATE_CONFLICT', '父节点尚未采纳，不能采纳该提议')
      }
      const all = this.liveRows(storm.id).map(rowToNode)
      const children = new Map<string, BrainstormNode[]>()
      for (const node of all) {
        if (!node.parentId) continue
        const list = children.get(node.parentId) ?? []
        list.push(node)
        children.set(node.parentId, list)
      }
      const subtree: BrainstormNode[] = []
      const stack = [rootToNode(root)]
      const visited = new Set<string>()
      while (stack.length > 0) {
        const current = stack.pop()!
        if (visited.has(current.id)) continue
        visited.add(current.id)
        if (current.status === 'proposed') subtree.push(current)
        for (const child of children.get(current.id) ?? []) stack.push(child)
      }
      subtree.sort((a, b) => (a.parentId === null ? -1 : 0) - (b.parentId === null ? -1 : 0))
      const now = this.ctx.nowIso()
      // Accept parent before descendants using depth order.
      const depth = (node: BrainstormNode): number => {
        let d = 0
        let current = all.find((n) => n.id === node.parentId)
        const seen = new Set<string>()
        while (current && !seen.has(current.id)) {
          seen.add(current.id)
          d += 1
          current = all.find((n) => n.id === current!.parentId)
        }
        return d
      }
      for (const node of [...subtree].sort((a, b) => depth(a) - depth(b))) {
        this.ctx.db
          .update(brainstormNodes)
          .set({ status: 'accepted', updatedAt: now })
          .where(eq(brainstormNodes.id, node.id))
          .run()
      }
      this.touchStorm(storm.id, now)
      writeAudit(this.ctx, {
        entityType: 'brainstorm',
        entityId: storm.id,
        action: 'brainstorm.node.accept_subtree',
        summary: `一键采纳提议子树（${subtree.length} 个节点）`,
        before: subtree.map(rowToNode),
        after: subtree.map((node) => ({ ...rowToNode(node), status: 'accepted' as const })),
        wc
      })
      this.recordUndo(storm.id, 'brainstorm.node.accept_subtree', `一键采纳 ${subtree.length} 个提议`, beforeRows)
      this.ctx.emitEvent('brainstorms.changed', 'brainstorm.node.accept_subtree', wc.source, storm.id)
      return this.get(storm.id)
    })
  }

  rejectNode(input: RejectBrainstormNodeInput, wc: WriteContext): BrainstormDetail {
    assertUiOnly(wc, '只有界面可以拒绝节点')
    return this.ctx.runWrite(() => {
      const storm = this.requireWritableStorm(input.brainstormId)
      this.assertExpectedRevision(storm, input.expectedRevision)
      const beforeRows = this.allRows(storm.id)
      const node = this.requireNode(storm.id, input.nodeId)
      if (node.status !== 'proposed') throw new FlowTaskError('STATE_CONFLICT', '只有待处理的提议节点可以拒绝')
      const all = this.liveRows(storm.id).map(rowToNode)
      const children = new Map<string, string[]>()
      for (const item of all) {
        if (!item.parentId) continue
        const list = children.get(item.parentId) ?? []
        list.push(item.id)
        children.set(item.parentId, list)
      }
      const toReject: string[] = []
      const stack = [node.id]
      while (stack.length > 0) {
        const current = stack.pop()!
        const item = all.find((candidate) => candidate.id === current)
        if (item?.status === 'proposed' && !toReject.includes(current)) toReject.push(current)
        for (const child of children.get(current) ?? []) stack.push(child)
      }
      const now = this.ctx.nowIso()
      const reason = input.reason?.trim() || null
      for (const id of toReject) {
        this.ctx.db
          .update(brainstormNodes)
          .set({ status: 'rejected', rejectionReason: reason, updatedAt: now })
          .where(eq(brainstormNodes.id, id))
          .run()
      }
      this.touchStorm(storm.id, now)
      writeAudit(this.ctx, {
        entityType: 'brainstorm',
        entityId: storm.id,
        action: 'brainstorm.node.reject',
        summary: `拒绝节点「${truncate(node.content, 40)}」${toReject.length > 1 ? `及 ${toReject.length - 1} 个提议后代` : ''}`,
        before: all.filter((n) => toReject.includes(n.id)),
        after: all
          .filter((n) => toReject.includes(n.id))
          .map((n) => ({ ...n, status: 'rejected' as const, rejectionReason: reason })),
        wc
      })
      this.recordUndo(storm.id, 'brainstorm.node.reject', `拒绝节点「${truncate(node.content, 30)}」`, beforeRows)
      this.ctx.emitEvent('brainstorms.changed', 'brainstorm.node.reject', wc.source, storm.id)
      return this.get(storm.id)
    })
  }

  startRound(input: StartBrainstormRoundInput, wc: WriteContext): BrainstormRound {
    assertUiOnly(wc, '只有界面可以开始主持轮次')
    return this.ctx.runWrite(() => {
      const storm = this.requireWritableStorm(input.brainstormId)
      this.assertExpectedRevision(storm, input.expectedRevision)
      const open = this.ctx.db
        .select()
        .from(brainstormRounds)
        .where(and(eq(brainstormRounds.brainstormId, storm.id), isNull(brainstormRounds.closedAt)))
        .get()
      if (open) throw new FlowTaskError('STATE_CONFLICT', '当前已有开放轮次，请先结束本轮')
      const max = this.ctx.db
        .select({ value: sql<number | null>`max(${brainstormRounds.roundNo})` })
        .from(brainstormRounds)
        .where(eq(brainstormRounds.brainstormId, storm.id))
        .get()?.value
      const roundNo = (max ?? 0) + 1
      const id = newId()
      const now = this.ctx.nowIso()
      const title = truncate(input.title?.trim() || LENS_LABEL[input.lens], 200)
      const prompt = input.prompt?.trim() || buildRoundPrompt(storm, id, input.lens, title, this.liveNodes(storm.id))
      this.ctx.db
        .insert(brainstormRounds)
        .values({ id, brainstormId: storm.id, roundNo, lens: input.lens, title, prompt, createdAt: now, closedAt: null })
        .run()
      this.touchStorm(storm.id, now)
      writeAudit(this.ctx, {
        entityType: 'brainstorm',
        entityId: storm.id,
        action: 'brainstorm.round.start',
        summary: `开始轮次 ${roundNo}「${title}」（${input.lens}）`,
        before: null,
        after: { id, roundNo, lens: input.lens, title },
        wc
      })
      this.ctx.emitEvent('brainstorms.changed', 'brainstorm.round.start', wc.source, storm.id)
      return {
        id,
        brainstormId: storm.id,
        roundNo,
        lens: input.lens,
        title,
        prompt,
        createdAt: now,
        closedAt: null
      }
    })
  }

  closeRound(input: CloseBrainstormRoundInput, wc: WriteContext): BrainstormRound {
    assertUiOnly(wc, '只有界面可以结束主持轮次')
    return this.ctx.runWrite(() => {
      const storm = this.requireWritableStorm(input.brainstormId)
      this.assertExpectedRevision(storm, input.expectedRevision)
      const round = this.requireRound(storm.id, input.roundId)
      if (round.closedAt) throw new FlowTaskError('STATE_CONFLICT', '该轮次已经关闭')
      const now = this.ctx.nowIso()
      this.ctx.db
        .update(brainstormRounds)
        .set({ closedAt: now })
        .where(eq(brainstormRounds.id, round.id))
        .run()
      this.touchStorm(storm.id, now)
      writeAudit(this.ctx, {
        entityType: 'brainstorm',
        entityId: storm.id,
        action: 'brainstorm.round.close',
        summary: `结束轮次 ${round.roundNo}「${round.title}」`,
        before: { closedAt: null },
        after: { closedAt: now },
        wc
      })
      this.ctx.emitEvent('brainstorms.changed', 'brainstorm.round.close', wc.source, storm.id)
      return {
        id: round.id,
        brainstormId: round.brainstormId,
        roundNo: round.roundNo,
        lens: round.lens,
        title: round.title,
        prompt: round.prompt,
        createdAt: round.createdAt,
        closedAt: now
      }
    })
  }

  finalize(input: FinalizeBrainstormInput, wc: WriteContext): BrainstormVersion {
    assertUiOnly(wc, '只有界面可以定稿')
    return this.ctx.runWrite(() => {
      const storm = this.requireWritableStorm(input.brainstormId)
      this.assertExpectedRevision(storm, input.expectedRevision)
      const nodes = this.liveNodes(storm.id)
      const readiness = computeReadiness(nodes)
      if (!readiness.canFinalize) {
        throw new FlowTaskError('VALIDATION_FAILED', readiness.blockers[0]?.message ?? '头脑风暴尚未准备好定稿', {
          blockers: readiness.blockers
        })
      }
      if (readiness.warnings.length > 0 && !input.acknowledgeWarnings) {
        throw new FlowTaskError('STATE_CONFLICT', '定稿存在需要确认的警告，请先查看准备度清单并确认', {
          code: 'BRAINSTORM_READINESS_WARNINGS',
          warnings: readiness.warnings
        })
      }
      const maxNo = this.ctx.db
        .select({ max: sql<number | null>`max(${brainstormVersions.versionNo})` })
        .from(brainstormVersions)
        .where(eq(brainstormVersions.brainstormId, storm.id))
        .get()?.max ?? 0
      const now = this.ctx.nowIso()
      const snapshot: BrainstormSnapshot = {
        brainstorm: { id: storm.id, title: storm.title, seedIdea: storm.seedIdea },
        nodes: nodes.map((node) => ({
          ...node,
          roundId: null,
          proposalBatchId: null,
          voteCount: 0,
          deletedAt: null
        })),
        capturedAt: now
      }
      const version: BrainstormVersion = {
        id: newId(),
        brainstormId: storm.id,
        versionNo: maxNo + 1,
        snapshot,
        note: input.note ?? null,
        createdAt: now
      }
      this.ctx.db.insert(brainstormVersions).values(version).run()
      this.ctx.db
        .update(brainstorms)
        .set({ stage: 'finalized', updatedAt: now, revision: sql`${brainstorms.revision} + 1` })
        .where(eq(brainstorms.id, storm.id))
        .run()
      this.clearUndo(storm.id)
      writeAudit(this.ctx, {
        entityType: 'brainstorm_version',
        entityId: version.id,
        action: 'brainstorm.finalize',
        summary: `定稿头脑风暴「${storm.title}」并生成版本 v${version.versionNo}`,
        before: null,
        after: version,
        wc
      })
      this.ctx.emitEvent('brainstorms.changed', 'brainstorm.finalize', wc.source, storm.id)
      return version
    })
  }

  fork(input: ForkBrainstormInput, wc: WriteContext): BrainstormDetail {
    assertUiOnly(wc, '只有界面可以从版本 fork')
    return this.ctx.runWrite(() => {
      const version = this.ctx.db
        .select()
        .from(brainstormVersions)
        .where(eq(brainstormVersions.id, input.versionId))
        .get()
      if (!version) throw new FlowTaskError('NOT_FOUND', '头脑风暴版本不存在')
      const sourceStorm = this.requireStorm(version.brainstormId)
      const normalized = normalizeVersion(version)
      const id = newId()
      const now = this.ctx.nowIso()
      const title = truncate(input.title?.trim() || `${normalized.snapshot.brainstorm.title}（副本）`, 500)
      this.ctx.db
        .insert(brainstorms)
        .values({
          id,
          title,
          seedIdea: normalized.snapshot.brainstorm.seedIdea,
          stage: 'structure',
          status: 'active',
          forkedFromVersionId: version.id,
          createdAt: now,
          updatedAt: now,
          revision: 0
        })
        .run()
      const sourceNodes = orderedNodes(normalized.snapshot.nodes.filter((n) => !n.deletedAt))
      const idMap = new Map(sourceNodes.map((node) => [node.id, newId()]))
      for (const node of sourceNodes) {
        const newIdValue = idMap.get(node.id)!
        this.ctx.db
          .insert(brainstormNodes)
          .values({
            id: newIdValue,
            brainstormId: id,
            parentId: node.parentId ? (idMap.get(node.parentId) ?? null) : null,
            type: node.type,
            content: node.content,
            status: node.status,
            source: node.source,
            positionX: node.positionX,
            positionY: node.positionY,
            sortOrder: node.sortOrder,
            roundId: null,
            proposalBatchId: null,
            rejectionReason: node.rejectionReason,
            voteCount: 0,
            mergedIntoId: node.mergedIntoId ? (idMap.get(node.mergedIntoId) ?? null) : null,
            deletedAt: null,
            createdAt: now,
            updatedAt: now
          })
          .run()
      }
      const detail = this.get(id)
      writeAudit(this.ctx, {
        entityType: 'brainstorm',
        entityId: id,
        action: 'brainstorm.fork',
        summary: `从版本 v${version.versionNo} fork 新头脑风暴「${title}」`,
        before: null,
        after: detail.brainstorm,
        wc
      })
      this.ctx.emitEvent('brainstorms.changed', 'brainstorm.fork', wc.source, id)
      void sourceStorm
      return detail
    })
  }

  version(versionId: string): BrainstormVersion {
    const version = this.ctx.db
      .select()
      .from(brainstormVersions)
      .where(eq(brainstormVersions.id, versionId))
      .get()
    if (!version) throw new FlowTaskError('NOT_FOUND', '头脑风暴版本不存在')
    const owner = this.ctx.db
      .select({ deletedAt: brainstorms.deletedAt })
      .from(brainstorms)
      .where(eq(brainstorms.id, version.brainstormId))
      .get()
    if (!owner || owner.deletedAt) throw new FlowTaskError('NOT_FOUND', '头脑风暴不存在或已删除')
    return normalizeVersion(version)
  }

  versionDiff(input: {
    brainstormId: string
    fromVersionId: string | null
    toVersionId: string | null
  }): BrainstormVersionDiff {
    const storm = this.requireStorm(input.brainstormId)
    if (input.fromVersionId === null && input.toVersionId === null) {
      throw new FlowTaskError('VALIDATION_FAILED', '至少选择源版本或目标草稿之一')
    }
    const loadSide = (versionId: string | null): BrainstormNode[] => {
      if (versionId === null) return this.liveNodes(storm.id)
      const version = this.version(versionId)
      if (version.brainstormId !== storm.id) {
        throw new FlowTaskError('VALIDATION_FAILED', '版本不属于当前头脑风暴')
      }
      return orderedNodes(version.snapshot.nodes.filter((n) => !n.deletedAt))
    }
    const fromNodes = loadSide(input.fromVersionId)
    const toNodes = loadSide(input.toVersionId)
    const fromMap = new Map(fromNodes.map((node) => [node.id, node]))
    const toMap = new Map(toNodes.map((node) => [node.id, node]))
    const added = toNodes.filter((node) => !fromMap.has(node.id))
    const removed = fromNodes.filter((node) => !toMap.has(node.id))
    const modified: BrainstormVersionDiff['modified'] = []
    const fields = ['content', 'type', 'status', 'parentId', 'sortOrder'] as const
    for (const node of toNodes) {
      const before = fromMap.get(node.id)
      if (!before) continue
      const changed = fields.filter((field) => before[field] !== node[field])
      if (changed.length > 0) modified.push({ nodeId: node.id, before, after: node, fields: [...changed] })
    }
    return {
      brainstormId: storm.id,
      fromVersionId: input.fromVersionId,
      toVersionId: input.toVersionId,
      added,
      removed,
      modified
    }
  }

  readiness(brainstormId: string): BrainstormReadiness {
    this.requireStorm(brainstormId)
    return computeReadiness(this.liveNodes(brainstormId))
  }

  private buildPlanForInput(input: GenerateTasksPreviewInput): GenerationPlan {
    const storm = this.requireStorm(input.brainstormId)
    const version = this.ctx.db
      .select()
      .from(brainstormVersions)
      .where(eq(brainstormVersions.id, input.versionId))
      .get()
    if (!version) throw new FlowTaskError('NOT_FOUND', '头脑风暴版本不存在')
    if (version.brainstormId !== storm.id) {
      throw new FlowTaskError('VALIDATION_FAILED', '版本不属于当前头脑风暴')
    }
    const parentTaskId = input.parentTaskId ?? null
    if (parentTaskId) getTaskOrThrow(this.ctx, parentTaskId)
    return buildPlan(version.snapshot, parentTaskId, input.options)
  }

  generatePreview(input: GenerateTasksPreviewInput): BrainstormGenerationPreview {
    return planToPreview(this.buildPlanForInput(input))
  }

  generateTasks(input: GenerateBrainstormTasksInput, wc: WriteContext): BrainstormGenerationResult {
    assertUiOnly(wc, '只有界面可以把头脑风暴生成任务')
    return this.ctx.runWrite(() => {
      const storm = this.requireWritableStorm(input.brainstormId)
      this.assertExpectedRevision(storm, input.expectedRevision)
      const requestKey = input.requestKey?.trim() || null
      const plan = this.buildPlanForInput(input)
      const normalizedOptions = normalizeOptions(input.options)
      const existingByKey = requestKey
        ? this.ctx.db
            .select()
            .from(brainstormGenerations)
            .where(
              and(
                eq(brainstormGenerations.brainstormId, storm.id),
                eq(brainstormGenerations.requestKey, requestKey)
              )
            )
            .get()
        : undefined
      if (existingByKey) {
        const sameShape =
          existingByKey.versionId === input.versionId &&
          existingByKey.parentTaskId === (input.parentTaskId ?? null) &&
          JSON.stringify(existingByKey.options ?? {}) === JSON.stringify(normalizedOptions)
        const missingTasks = existingByKey.createdTaskIds.some((id) => !getTaskByIdSafe(this.ctx, id))
        if (!sameShape) throw new FlowTaskError('VALIDATION_FAILED', 'requestKey 已用于不同的生成参数')
        if (missingTasks) {
          throw new FlowTaskError('STATE_CONFLICT', '该 requestKey 对应的任务已被删除或回滚，请重新预览并使用新的 requestKey')
        }
        const linkCount = this.ctx.db
          .select({ count: sql<number>`count(*)` })
          .from(brainstormTaskLinks)
          .where(eq(brainstormTaskLinks.generationId, existingByKey.id))
          .get()?.count ?? 0
        const versionNo =
          this.ctx.db
            .select({ no: brainstormVersions.versionNo })
            .from(brainstormVersions)
            .where(eq(brainstormVersions.id, existingByKey.versionId))
            .get()?.no ?? null
        void versionNo
        return {
          generationId: existingByKey.id,
          rootTaskIds: existingByKey.rootTaskIds,
          createdTaskIds: existingByKey.createdTaskIds,
          linkCount,
          preview: planToPreview(plan),
          reused: true
        }
      }
      if (!input.allowDuplicate) {
        const duplicate = this.ctx.db
          .select({ id: brainstormGenerations.id })
          .from(brainstormGenerations)
          .where(
            and(
              eq(brainstormGenerations.brainstormId, storm.id),
              eq(brainstormGenerations.versionId, input.versionId),
              input.parentTaskId
                ? eq(brainstormGenerations.parentTaskId, input.parentTaskId)
                : sql`${brainstormGenerations.parentTaskId} IS NULL`
            )
          )
          .get()
        if (duplicate) {
          throw new FlowTaskError('STATE_CONFLICT', '该版本已生成过任务；请复用已有批次，或确认再次生成', {
            code: 'BRAINSTORM_GENERATION_EXISTS',
            generationId: duplicate.id
          })
        }
        const legacy = this.ctx.db
          .select({ id: brainstormTaskLinks.id })
          .from(brainstormTaskLinks)
          .where(
            and(
              eq(brainstormTaskLinks.brainstormId, storm.id),
              eq(brainstormTaskLinks.versionId, input.versionId),
              isNull(brainstormTaskLinks.generationId)
            )
          )
          .get()
        if (legacy) {
          throw new FlowTaskError('STATE_CONFLICT', '该版本已有升级前的历史生成记录；确认后可再次生成', {
            code: 'BRAINSTORM_GENERATION_EXISTS',
            generationId: null
          })
        }
      }
      const generationId = newId()
      const now = this.ctx.nowIso()
      this.ctx.db
        .insert(brainstormGenerations)
        .values({
          id: generationId,
          brainstormId: storm.id,
          versionId: input.versionId,
          parentTaskId: plan.parentTaskId,
          requestKey,
          options: normalizedOptions,
          rootTaskIds: [],
          createdTaskIds: [],
          createdAt: now,
          createdBySource: wc.source,
          createdByActor: wc.actor ?? 'unknown'
        })
        .run()
      const createdTaskIds: string[] = []
      const rootTaskIds: string[] = []
      const generationTaskRows: Array<{ generationId: string; taskId: string; role: 'wrapper' | 'requirement' }> = []
      let linkCount = 0
      if (!plan.parentTaskId) {
        const wrapperId = insertTaskNode(this.ctx, null, {
          title: plan.rootTitle,
          description: '',
          priority: 'medium'
        })
        createdTaskIds.push(wrapperId)
        rootTaskIds.push(wrapperId)
        generationTaskRows.push({ generationId, taskId: wrapperId, role: 'wrapper' })
      }
      const insertPlan = (parentId: string, nodes: PlanNode[], isTop: boolean): void => {
        for (const node of nodes) {
          const taskId = insertTaskNode(this.ctx, parentId, {
            title: node.title,
            description: node.description,
            priority: node.priority,
            acceptanceCriteria: node.criteria.map((content) => ({
              content,
              requireManualReview: node.requireManualReview
            }))
          })
          createdTaskIds.push(taskId)
          if (isTop && plan.parentTaskId) rootTaskIds.push(taskId)
          generationTaskRows.push({ generationId, taskId, role: 'requirement' })
          this.ctx.db
            .insert(brainstormTaskLinks)
            .values({
              id: newId(),
              brainstormId: storm.id,
              versionId: input.versionId,
              nodeId: node.nodeId,
              taskId,
              generationId,
              createdAt: this.ctx.nowIso()
            })
            .run()
          linkCount += 1
          insertPlan(taskId, node.children, false)
        }
      }
      insertPlan(plan.parentTaskId ?? rootTaskIds[0]!, plan.tasks, true)
      this.ctx.db
        .update(brainstormGenerations)
        .set({ rootTaskIds, createdTaskIds })
        .where(eq(brainstormGenerations.id, generationId))
        .run()
      for (const row of generationTaskRows) this.ctx.db.insert(brainstormGenerationTasks).values(row).run()
      const taskAfter = buildTaskSnapshots(this.ctx, createdTaskIds)
      writeTaskAudit(this.ctx, {
        action: 'brainstorm.generate_tasks',
        entityId: createdTaskIds[0] ?? storm.id,
        summary: `从头脑风暴「${plan.rootTitle}」生成 ${createdTaskIds.length} 个任务`,
        before: [],
        after: taskAfter,
        wc
      })
      this.touchStorm(storm.id, now)
      this.clearUndo(storm.id)
      this.ctx.emitEvent('tasks.changed', 'brainstorm.generate_tasks', wc.source, storm.id, createdTaskIds)
      this.ctx.emitEvent('brainstorms.changed', 'brainstorm.generate_tasks', wc.source, storm.id)
      return {
        generationId,
        rootTaskIds,
        createdTaskIds,
        linkCount,
        preview: planToPreview(plan),
        reused: false
      }
    })
  }

  vote(input: BrainstormVoteInput, wc: WriteContext): BrainstormNode {
    assertUiOnly(wc, '只有界面可以投票')
    return this.ctx.runWrite(() => {
      const storm = this.requireWritableStorm(input.brainstormId)
      this.assertExpectedRevision(storm, input.expectedRevision)
      const node = this.requireNode(storm.id, input.nodeId)
      if (node.status !== 'proposed' && node.status !== 'accepted') {
        throw new FlowTaskError('STATE_CONFLICT', '只能对存活且待处理/已采纳的节点投票')
      }
      const next = node.voteCount + input.delta
      if (next < 0 || next > 99) throw new FlowTaskError('VALIDATION_FAILED', '票数必须在 0–99 之间')
      const now = this.ctx.nowIso()
      this.ctx.db
        .update(brainstormNodes)
        .set({ voteCount: next, updatedAt: now })
        .where(eq(brainstormNodes.id, node.id))
        .run()
      this.touchStorm(storm.id, now)
      writeAudit(this.ctx, {
        entityType: 'brainstorm',
        entityId: storm.id,
        action: 'brainstorm.node.vote',
        summary: `节点投票 ${node.voteCount} → ${next}`,
        before: { voteCount: node.voteCount },
        after: { voteCount: next },
        wc
      })
      this.ctx.emitEvent('brainstorms.changed', 'brainstorm.node.vote', wc.source, storm.id)
      return rowToNode({ ...node, voteCount: next, updatedAt: now })
    })
  }

  similarProposals(brainstormId: string): string[][] {
    this.requireStorm(brainstormId)
    const nodes = this.liveNodes(brainstormId).filter((n) => n.status === 'proposed')
    const groups: string[][] = []
    const used = new Set<string>()
    for (const node of nodes) {
      if (used.has(node.id)) continue
      const group = [node.id]
      for (const other of nodes) {
        if (other.id === node.id || used.has(other.id) || other.type !== node.type) continue
        if (proposalSimilarity(node.content, other.content) >= 0.72) {
          group.push(other.id)
          used.add(other.id)
        }
      }
      if (group.length > 1) {
        used.add(node.id)
        groups.push(group)
      }
    }
    return groups
  }

  mergeNodes(input: BrainstormMergeNodesInput, wc: WriteContext): BrainstormDetail {
    assertUiOnly(wc, '只有界面可以合并提议')
    return this.ctx.runWrite(() => {
      const storm = this.requireWritableStorm(input.brainstormId)
      this.assertExpectedRevision(storm, input.expectedRevision)
      const beforeRows = this.allRows(storm.id)
      const target = this.requireNode(storm.id, input.targetNodeId)
      if (target.status !== 'proposed') throw new FlowTaskError('STATE_CONFLICT', '合并目标必须是待处理提议')
      const sourceIds = [...new Set(input.sourceNodeIds)].filter((id) => id !== target.id)
      if (sourceIds.length === 0) throw new FlowTaskError('VALIDATION_FAILED', '至少选择一个待合并提议')
      const all = this.liveRows(storm.id).map(rowToNode)
      const byId = new Map(all.map((node) => [node.id, node]))
      const isDescendant = (candidateId: string, ancestorId: string): boolean => {
        let current = byId.get(candidateId)?.parentId ?? null
        const seen = new Set<string>()
        while (current && !seen.has(current)) {
          if (current === ancestorId) return true
          seen.add(current)
          current = byId.get(current)?.parentId ?? null
        }
        return false
      }
      if (isDescendant(target.id, sourceIds[0] ?? '') || sourceIds.some((id) => isDescendant(target.id, id))) {
        throw new FlowTaskError('VALIDATION_FAILED', '合并目标不能是来源提议的后代')
      }
      const sources: NodeRow[] = []
      for (const id of sourceIds) {
        const source = this.requireNode(storm.id, id)
        if (source.status !== 'proposed') throw new FlowTaskError('STATE_CONFLICT', '只能合并待处理提议')
        if (source.type !== target.type) throw new FlowTaskError('VALIDATION_FAILED', '只能合并同类型提议')
        sources.push(source)
      }
      const combined = input.content?.trim() || [target.content, ...sources.map((s) => s.content)].join('\n\n')
      if (combined.length > 20000) throw new FlowTaskError('VALIDATION_FAILED', '合并后的正文超过 20000 个字符')
      const now = this.ctx.nowIso()
      this.ctx.db
        .update(brainstormNodes)
        .set({ content: combined, updatedAt: now })
        .where(eq(brainstormNodes.id, target.id))
        .run()
      for (const source of sources) {
        for (const child of all.filter((n) => n.parentId === source.id && n.status === 'proposed')) {
          this.ctx.db
            .update(brainstormNodes)
            .set({ parentId: target.id, updatedAt: now })
            .where(eq(brainstormNodes.id, child.id))
            .run()
        }
        this.ctx.db
          .update(brainstormNodes)
          .set({ status: 'merged', mergedIntoId: target.id, updatedAt: now })
          .where(eq(brainstormNodes.id, source.id))
          .run()
      }
      this.touchStorm(storm.id, now)
      const detail = this.get(storm.id)
      writeAudit(this.ctx, {
        entityType: 'brainstorm',
        entityId: storm.id,
        action: 'brainstorm.node.merge',
        summary: `合并 ${sources.length} 个相似提议到「${truncate(target.content, 30)}」`,
        before: { target: rowToNode(target), sources: sources.map(rowToNode) },
        after: detail.nodes.filter((n) => [target.id, ...sources.map((s) => s.id)].includes(n.id)),
        wc
      })
      this.recordUndo(storm.id, 'brainstorm.node.merge', `合并 ${sources.length} 个相似提议`, beforeRows)
      this.ctx.emitEvent('brainstorms.changed', 'brainstorm.node.merge', wc.source, storm.id)
      return detail
    })
  }

  moveNode(input: BrainstormMoveNodeInput, wc: WriteContext): BrainstormDetail {
    assertUiOnly(wc, '只有界面可以移动节点')
    return this.ctx.runWrite(() => {
      const storm = this.requireWritableStorm(input.brainstormId)
      this.assertExpectedRevision(storm, input.expectedRevision)
      const beforeRows = this.allRows(storm.id)
      const node = this.requireNode(storm.id, input.nodeId)
      if (node.status !== 'accepted') throw new FlowTaskError('STATE_CONFLICT', '只能重挂已采纳节点')
      const all = this.liveRows(storm.id).map(rowToNode)
      const byId = new Map(all.map((n) => [n.id, n]))
      if (input.parentId) {
        const parent = this.requireNode(storm.id, input.parentId)
        if (parent.status !== 'accepted') throw new FlowTaskError('STATE_CONFLICT', '目标父节点必须是已采纳节点')
        let current: BrainstormNode | undefined = parent
        const seen = new Set<string>()
        while (current && !seen.has(current.id)) {
          if (current.id === node.id) throw new FlowTaskError('VALIDATION_FAILED', '不能把节点移动到自身或后代之下')
          seen.add(current.id)
          current = current.parentId ? byId.get(current.parentId) : undefined
        }
      }
      const oldParent = node.parentId
      const newParent = input.parentId
      const now = this.ctx.nowIso()
      const siblings = all
        .filter((n) => n.parentId === newParent && n.id !== node.id)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))
      const index = Math.min(Math.max(input.sortOrder ?? siblings.length, 0), siblings.length)
      siblings.splice(index, 0, { ...rowToNode(node), parentId: newParent })
      this.ctx.db
        .update(brainstormNodes)
        .set({ parentId: newParent, sortOrder: index, updatedAt: now })
        .where(eq(brainstormNodes.id, node.id))
        .run()
      siblings.forEach((sibling, position) => {
        if (sibling.id === node.id) return
        this.ctx.db
          .update(brainstormNodes)
          .set({ sortOrder: position, updatedAt: now })
          .where(eq(brainstormNodes.id, sibling.id))
          .run()
      })
      if (oldParent !== newParent) {
        const oldSiblings = all
          .filter((n) => n.parentId === oldParent && n.id !== node.id)
          .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))
        oldSiblings.forEach((sibling, position) => {
          this.ctx.db
            .update(brainstormNodes)
            .set({ sortOrder: position, updatedAt: now })
            .where(eq(brainstormNodes.id, sibling.id))
            .run()
        })
      }
      this.touchStorm(storm.id, now)
      writeAudit(this.ctx, {
        entityType: 'brainstorm',
        entityId: storm.id,
        action: 'brainstorm.node.move',
        summary: `移动节点「${truncate(node.content, 30)}」`,
        before: rowToNode(node),
        after: { ...rowToNode(node), parentId: newParent, sortOrder: index },
        wc
      })
      this.recordUndo(storm.id, 'brainstorm.node.move', `移动节点「${truncate(node.content, 30)}」`, beforeRows)
      this.ctx.emitEvent('brainstorms.changed', 'brainstorm.node.move', wc.source, storm.id)
      return this.get(storm.id)
    })
  }

  deleteNode(input: BrainstormNodeActionInput, wc: WriteContext): BrainstormDetail {
    assertUiOnly(wc, '只有界面可以删除节点')
    return this.ctx.runWrite(() => {
      const storm = this.requireWritableStorm(input.brainstormId)
      this.assertExpectedRevision(storm, input.expectedRevision)
      const beforeRows = this.allRows(storm.id)
      const root = this.requireNode(storm.id, input.nodeId)
      const all = this.liveRows(storm.id).map(rowToNode)
      const children = new Map<string, BrainstormNode[]>()
      for (const node of all) {
        if (!node.parentId) continue
        const list = children.get(node.parentId) ?? []
        list.push(node)
        children.set(node.parentId, list)
      }
      const subtreeIds = new Set<string>()
      const stack = [root.id]
      while (stack.length > 0) {
        const id = stack.pop()!
        if (subtreeIds.has(id)) continue
        subtreeIds.add(id)
        for (const child of children.get(id) ?? []) stack.push(child.id)
      }
      const now = this.ctx.nowIso()
      for (const id of subtreeIds) {
        this.ctx.db
          .update(brainstormNodes)
          .set({ deletedAt: now, updatedAt: now })
          .where(eq(brainstormNodes.id, id))
          .run()
      }
      this.touchStorm(storm.id, now)
      writeAudit(this.ctx, {
        entityType: 'brainstorm',
        entityId: storm.id,
        action: 'brainstorm.node.delete',
        summary: `软删除节点「${truncate(root.content, 30)}」及 ${subtreeIds.size - 1} 个后代`,
        before: all.filter((n) => subtreeIds.has(n.id)),
        after: all
          .filter((n) => subtreeIds.has(n.id))
          .map((n) => ({ ...n, deletedAt: now })),
        wc
      })
      this.recordUndo(storm.id, 'brainstorm.node.delete', `删除节点「${truncate(root.content, 30)}」及 ${subtreeIds.size - 1} 个后代`, beforeRows)
      this.ctx.emitEvent('brainstorms.changed', 'brainstorm.node.delete', wc.source, storm.id)
      return this.get(storm.id)
    })
  }

  undo(input: UndoBrainstormInput, wc: WriteContext): BrainstormDetail {
    assertUiOnly(wc, '只有界面可以撤销头脑风暴操作')
    const brainstormId = input.brainstormId
    return this.ctx.runWrite(() => {
      const storm = this.requireWritableStorm(brainstormId)
      this.assertExpectedRevision(storm, input.expectedRevision)
      const entry = this.ctx.db
        .select()
        .from(brainstormUndo)
        .where(eq(brainstormUndo.brainstormId, brainstormId))
        .get()
      if (!entry) throw new FlowTaskError('STATE_CONFLICT', '没有可撤销的头脑风暴操作')
      const payload = entry.payload as { before: NodeRow[]; after: NodeRow[] }
      const current = this.allRows(brainstormId)
      if (!sameRows(current, payload.after)) {
        throw new FlowTaskError('STATE_CONFLICT', '操作之后已有其他节点变更，无法安全撤销')
      }
      this.ctx.db.delete(brainstormNodes).where(eq(brainstormNodes.brainstormId, brainstormId)).run()
      const remaining = [...payload.before]
      let guard = remaining.length + 1
      while (remaining.length > 0 && guard-- > 0) {
        const insertable = remaining.filter((row) => {
          const parentOk = !row.parentId || !payload.before.some((p) => p.id === row.parentId) || this.ctx.db.select({ id: brainstormNodes.id }).from(brainstormNodes).where(eq(brainstormNodes.id, row.parentId)).get() !== undefined
          const mergedOk = !row.mergedIntoId || payload.before.find((p) => p.id === row.mergedIntoId) === undefined || this.ctx.db.select({ id: brainstormNodes.id }).from(brainstormNodes).where(eq(brainstormNodes.id, row.mergedIntoId)).get() !== undefined
          return parentOk && mergedOk
        })
        if (insertable.length === 0) break
        for (const row of insertable) {
          this.ctx.db.insert(brainstormNodes).values(row).run()
          remaining.splice(remaining.indexOf(row), 1)
        }
      }
      if (remaining.length > 0) throw new FlowTaskError('INTERNAL_ERROR', '撤销恢复节点顺序失败')
      const now = this.ctx.nowIso()
      this.touchStorm(brainstormId, now)
      this.ctx.db.delete(brainstormUndo).where(eq(brainstormUndo.brainstormId, brainstormId)).run()
      writeAudit(this.ctx, {
        entityType: 'brainstorm',
        entityId: brainstormId,
        action: 'brainstorm.undo',
        summary: `撤销：${entry.summary}`,
        before: entry,
        after: { undone: entry.action },
        wc
      })
      this.ctx.emitEvent('brainstorms.changed', 'brainstorm.undo', wc.source, brainstormId)
      return this.get(brainstormId)
    })
  }

  traceability(brainstormId: string): BrainstormTraceability {
    const storm = this.requireStorm(brainstormId)
    const nodesAll = this.ctx.db
      .select()
      .from(brainstormNodes)
      .where(eq(brainstormNodes.brainstormId, storm.id))
      .all()
      .map(rowToNode)
    const nodeById = new Map(nodesAll.map((n) => [n.id, n]))
    const links = this.ctx.db
      .select()
      .from(brainstormTaskLinks)
      .where(eq(brainstormTaskLinks.brainstormId, storm.id))
      .orderBy(desc(brainstormTaskLinks.createdAt), desc(brainstormTaskLinks.id))
      .all()
    const versions = this.ctx.db
      .select({ id: brainstormVersions.id, versionNo: brainstormVersions.versionNo })
      .from(brainstormVersions)
      .where(eq(brainstormVersions.brainstormId, storm.id))
      .all()
    const versionNo = new Map(versions.map((v) => [v.id, v.versionNo]))
    const requirements: BrainstormTraceability['requirements'] = []
    const nodeIds = new Set<string>()
    for (const node of nodesAll) {
      if (node.status === 'accepted' && node.type === 'requirement' && !node.deletedAt) nodeIds.add(node.id)
    }
    for (const link of links) nodeIds.add(link.nodeId)
    for (const nodeId of nodeIds) {
      const node = nodeById.get(nodeId)
      if (!node) continue
      const tasksForNode: BrainstormTraceability['requirements'][number]['tasks'] = []
      for (const link of links.filter((l) => l.nodeId === nodeId)) {
        const task = getTaskByIdSafe(this.ctx, link.taskId)
        if (!task) continue
        const criteria = this.ctx.db
          .select({ status: acceptanceCriteria.status })
          .from(acceptanceCriteria)
          .where(eq(acceptanceCriteria.taskId, task.id))
          .all()
        const latest = this.ctx.db
          .select()
          .from(acceptanceSubmissions)
          .where(eq(acceptanceSubmissions.taskId, task.id))
          .orderBy(desc(acceptanceSubmissions.createdAt), desc(acceptanceSubmissions.id))
          .get()
        tasksForNode.push({
          taskId: task.id,
          title: task.title,
          status: task.status,
          parentId: task.parentId,
          generationId: link.generationId ?? null,
          versionId: link.versionId,
          versionNo: versionNo.get(link.versionId) ?? null,
          criteriaTotal: criteria.length,
          criteriaPassed: criteria.filter((c) => c.status === 'passed').length,
          completedAt: task.completedAt ?? null,
          latestAcceptancePassed: latest ? Boolean(latest.passed) : null,
          latestAcceptanceAt: latest?.createdAt ?? null
        })
      }
      requirements.push({
        nodeId,
        title: contentToTitle(node.content).title,
        nodeStatus: node.status,
        tasks: tasksForNode
      })
    }
    const allTasks = requirements.flatMap((r) => r.tasks)
    return {
      brainstormId: storm.id,
      requirements,
      totals: {
        requirements: requirements.length,
        tasks: allTasks.length,
        completed: allTasks.filter((t) => t.status === 'completed').length
      }
    }
  }
}

function rootToNode(node: NodeRow): BrainstormNode {
  return rowToNode(node)
}

function proposalSimilarity(a: string, b: string): number {
  const normalize = (text: string): string =>
    text.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
  const left = normalize(a)
  const right = normalize(b)
  if (!left || !right) return 0
  if (left === right) return 1
  const bigrams = (value: string): Map<string, number> => {
    const map = new Map<string, number>()
    if (value.length < 2) {
      map.set(value, 1)
      return map
    }
    for (let i = 0; i < value.length - 1; i += 1) {
      const gram = value.slice(i, i + 2)
      map.set(gram, (map.get(gram) ?? 0) + 1)
    }
    return map
  }
  const aMap = bigrams(left)
  const bMap = bigrams(right)
  let overlap = 0
  for (const [gram, countA] of aMap) overlap += Math.min(countA, bMap.get(gram) ?? 0)
  const total = [...aMap.values()].reduce((sum, n) => sum + n, 0) + [...bMap.values()].reduce((sum, n) => sum + n, 0)
  return total === 0 ? 0 : (2 * overlap) / total
}

function getTaskByIdSafe(ctx: CoreContext, taskId: string): typeof tasks.$inferSelect | undefined {
  return ctx.db.select().from(tasks).where(eq(tasks.id, taskId)).get()
}

function sameRows(a: NodeRow[], b: NodeRow[]): boolean {
  const canonical = (rows: NodeRow[]): string =>
    JSON.stringify(
      [...rows].sort((x, y) => x.id.localeCompare(y.id)).map((row) => ({ ...row }))
    )
  return canonical(a) === canonical(b)
}

// Export pure helpers for focused tests without widening the public Core surface.
export { computeDrift, computeReadiness, proposalSimilarity, buildPlan }
