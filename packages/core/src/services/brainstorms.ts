import { and, asc, desc, eq, lt, or, sql, type SQL } from 'drizzle-orm'
import {
  type Brainstorm,
  type BrainstormDetail,
  type BrainstormGenerationPreview,
  type BrainstormGenerationResult,
  type BrainstormNode,
  type BrainstormNodeActionInput,
  type BrainstormSnapshot,
  type BrainstormVersion,
  type CreateBrainstormInput,
  type CreateBrainstormNodeInput,
  type FinalizeBrainstormInput,
  type ForkBrainstormInput,
  type GenerateTasksPreviewInput,
  type GeneratedTaskPreview,
  type ListBrainstormsInput,
  type PageResult,
  type ProposeNodesInput,
  type ProposeNodesResult,
  type UpdateBrainstormInput,
  type UpdateBrainstormNodeInput,
  type WriteContext
} from '@flowtask/contracts'
import type { CoreContext } from '../context'
import { FlowTaskError } from '../errors'
import {
  brainstormNodes,
  brainstormTaskLinks,
  brainstormVersions,
  brainstorms
} from '../db/schema'
import { decodeListCursor, encodeListCursor, newId, truncate } from '../util'
import {
  buildTaskSnapshots,
  getTaskOrThrow,
  writeAudit,
  writeTaskAudit
} from './shared'
import { insertTaskNode } from './task-creation'

function assertUiOnly(wc: WriteContext, message: string): void {
  if (wc.source !== 'ui') {
    throw new FlowTaskError('FORBIDDEN', message)
  }
}

function rowToNode(row: typeof brainstormNodes.$inferSelect): BrainstormNode {
  return { ...row }
}

function summarizeStorm(ctx: CoreContext, row: typeof brainstorms.$inferSelect): Brainstorm {
  const nodeCount =
    ctx.db
      .select({ count: sql<number>`count(*)` })
      .from(brainstormNodes)
      .where(eq(brainstormNodes.brainstormId, row.id))
      .get()?.count ?? 0
  const acceptedRequirementCount =
    ctx.db
      .select({ count: sql<number>`count(*)` })
      .from(brainstormNodes)
      .where(
        and(
          eq(brainstormNodes.brainstormId, row.id),
          eq(brainstormNodes.type, 'requirement'),
          eq(brainstormNodes.status, 'accepted')
        )
      )
      .get()?.count ?? 0
  const pendingProposalCount =
    ctx.db
      .select({ count: sql<number>`count(*)` })
      .from(brainstormNodes)
      .where(
        and(eq(brainstormNodes.brainstormId, row.id), eq(brainstormNodes.status, 'proposed'))
      )
      .get()?.count ?? 0
  const latestVersionNo =
    ctx.db
      .select({ max: sql<number | null>`max(${brainstormVersions.versionNo})` })
      .from(brainstormVersions)
      .where(eq(brainstormVersions.brainstormId, row.id))
      .get()?.max ?? null
  return {
    ...row,
    nodeCount,
    acceptedRequirementCount,
    pendingProposalCount,
    latestVersionNo
  }
}

function toSnapshotNodes(rows: Array<typeof brainstormNodes.$inferSelect>): BrainstormNode[] {
  return [...rows]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    .map(rowToNode)
}

interface PlanNode {
  nodeId: string
  title: string
  description: string
  criteria: string[]
  children: PlanNode[]
}

interface GenerationPlan {
  mode: 'existing_parent' | 'new_root'
  rootTitle: string
  parentTaskId: string | null
  tasks: PlanNode[]
  ignoredNodeCount: number
}

function contentToTitle(content: string): { title: string; description: string } {
  const full = content.trim()
  const firstLine = full.split(/\r?\n/)[0]?.trim() ?? full
  if (full.length > 500 || full !== firstLine) {
    return { title: truncate(firstLine || full, 500), description: full }
  }
  return { title: full, description: '' }
}

function buildPlan(
  storm: typeof brainstorms.$inferSelect,
  snapshot: BrainstormSnapshot,
  parentTaskId: string | null
): GenerationPlan {
  const nodesById = new Map(snapshot.nodes.map((node) => [node.id, node]))
  const accepted = snapshot.nodes.filter((node) => node.status === 'accepted')
  const acceptedRequirements = accepted.filter((node) => node.type === 'requirement')
  if (acceptedRequirements.length === 0) {
    throw new FlowTaskError('VALIDATION_FAILED', '版本中没有已采纳的需求节点')
  }
  const acceptedRequirementIds = new Set(acceptedRequirements.map((node) => node.id))

  const findAcceptedRequirementAncestor = (nodeId: string): string | null => {
    let current = nodesById.get(nodeId)?.parentId ?? null
    const visited = new Set<string>()
    while (current && !visited.has(current)) {
      visited.add(current)
      if (acceptedRequirementIds.has(current)) return current
      current = nodesById.get(current)?.parentId ?? null
    }
    return null
  }

  const criteriaByRequirement = new Map<string, string[]>()
  let usedAcceptance = 0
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
    usedAcceptance += 1
  }

  const childrenByRequirement = new Map<string, string[]>()
  const roots: string[] = []
  for (const requirement of acceptedRequirements) {
    const parent = findAcceptedRequirementAncestor(requirement.id)
    if (parent) {
      const list = childrenByRequirement.get(parent) ?? []
      list.push(requirement.id)
      childrenByRequirement.set(parent, list)
    } else {
      roots.push(requirement.id)
    }
  }

  const buildNode = (nodeId: string, seen: Set<string>): PlanNode => {
    if (seen.has(nodeId)) {
      throw new FlowTaskError('VALIDATION_FAILED', '头脑风暴需求结构存在环')
    }
    const node = nodesById.get(nodeId)
    if (!node) throw new FlowTaskError('VALIDATION_FAILED', '需求节点不存在')
    const nextSeen = new Set(seen)
    nextSeen.add(nodeId)
    const title = contentToTitle(node.content)
    return {
      nodeId: node.id,
      title: title.title,
      description: title.description,
      criteria: criteriaByRequirement.get(nodeId) ?? [],
      children: (childrenByRequirement.get(nodeId) ?? []).map((childId) =>
        buildNode(childId, nextSeen)
      )
    }
  }

  const planTasks = roots.map((rootId) => buildNode(rootId, new Set()))
  return {
    mode: parentTaskId ? 'existing_parent' : 'new_root',
    rootTitle: storm.title,
    parentTaskId,
    tasks: planTasks,
    ignoredNodeCount: snapshot.nodes.length - acceptedRequirements.length - usedAcceptance
  }
}

function planToPreview(plan: GenerationPlan): BrainstormGenerationPreview {
  const convert = (node: PlanNode): GeneratedTaskPreview => ({
    title: node.title,
    description: node.description,
    criteria: node.criteria,
    children: node.children.map(convert)
  })
  return {
    mode: plan.mode,
    rootTitle: plan.rootTitle,
    parentTaskId: plan.parentTaskId,
    tasks: plan.tasks.map(convert),
    ignoredNodeCount: plan.ignoredNodeCount
  }
}

export class BrainstormsService {
  constructor(private readonly ctx: CoreContext) {}

  list(input: ListBrainstormsInput = {}): PageResult<Brainstorm> {
    const conditions: SQL[] = []
    if (input.status) conditions.push(eq(brainstorms.status, input.status))
    const cursor = decodeListCursor(input.cursor)
    if (cursor) {
      const condition = or(
        lt(brainstorms.createdAt, cursor.createdAt),
        and(eq(brainstorms.createdAt, cursor.createdAt), lt(brainstorms.id, cursor.id))
      )
      if (condition) conditions.push(condition)
    }
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 100)
    const rows = this.ctx.db
      .select()
      .from(brainstorms)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(brainstorms.createdAt), desc(brainstorms.id))
      .limit(limit + 1)
      .all()
    const hasMore = rows.length > limit
    const page = rows.slice(0, limit)
    const last = page[page.length - 1]
    return {
      items: page.map((row) => summarizeStorm(this.ctx, row)),
      nextCursor:
        hasMore && last
          ? encodeListCursor({ createdAt: last.createdAt, id: last.id })
          : null
    }
  }

  get(brainstormId: string): BrainstormDetail {
    const brainstorm = this.ctx.db
      .select()
      .from(brainstorms)
      .where(eq(brainstorms.id, brainstormId))
      .get()
    if (!brainstorm) throw new FlowTaskError('NOT_FOUND', '头脑风暴不存在')
    const nodes = this.ctx.db
      .select()
      .from(brainstormNodes)
      .where(eq(brainstormNodes.brainstormId, brainstormId))
      .orderBy(asc(brainstormNodes.createdAt), asc(brainstormNodes.id))
      .all()
    const versions = this.ctx.db
      .select()
      .from(brainstormVersions)
      .where(eq(brainstormVersions.brainstormId, brainstormId))
      .orderBy(desc(brainstormVersions.versionNo))
      .all()
    const links = this.ctx.db
      .select()
      .from(brainstormTaskLinks)
      .where(eq(brainstormTaskLinks.brainstormId, brainstormId))
      .orderBy(desc(brainstormTaskLinks.createdAt), desc(brainstormTaskLinks.id))
      .all()
    return {
      brainstorm: summarizeStorm(this.ctx, brainstorm),
      nodes: nodes.map(rowToNode),
      versions,
      links
    }
  }

  create(input: CreateBrainstormInput, wc: WriteContext): BrainstormDetail {
    assertUiOnly(wc, '头脑风暴只能由界面创建')
    return this.ctx.runWrite(() => {
      const id = newId()
      const now = this.ctx.nowIso()
      this.ctx.db
        .insert(brainstorms)
        .values({
          id,
          title: input.title.trim(),
          seedIdea: input.seedIdea.trim(),
          stage: 'idea',
          status: 'active',
          forkedFromVersionId: null,
          createdAt: now,
          updatedAt: now
        })
        .run()
      this.ctx.db
        .insert(brainstormNodes)
        .values({
          id: newId(),
          brainstormId: id,
          parentId: null,
          type: 'idea',
          content: input.seedIdea.trim(),
          status: 'accepted',
          source: 'user',
          positionX: null,
          positionY: null,
          createdAt: now,
          updatedAt: now
        })
        .run()
      const detail = this.get(id)
      writeAudit(this.ctx, {
        entityType: 'brainstorm',
        entityId: id,
        action: 'brainstorm.create',
        summary: `新建头脑风暴「${input.title.trim()}」`,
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
      if (
        input.title === undefined &&
        input.seedIdea === undefined &&
        input.stage === undefined &&
        input.status === undefined
      ) {
        throw new FlowTaskError('VALIDATION_FAILED', '头脑风暴更新至少需要修改一个字段')
      }
      const storm = this.ctx.db
        .select()
        .from(brainstorms)
        .where(eq(brainstorms.id, input.brainstormId))
        .get()
      if (!storm) throw new FlowTaskError('NOT_FOUND', '头脑风暴不存在')
      if (input.stage === 'finalized') {
        throw new FlowTaskError('VALIDATION_FAILED', '请通过“定稿”操作生成版本并进入定稿阶段')
      }
      const before = summarizeStorm(this.ctx, storm)
      const changed: string[] = []
      if (input.title !== undefined) changed.push('标题')
      if (input.seedIdea !== undefined) changed.push('种子想法')
      if (input.stage !== undefined) changed.push('阶段')
      if (input.status !== undefined) changed.push('状态')
      this.ctx.db
        .update(brainstorms)
        .set({
          title: input.title?.trim() ?? storm.title,
          seedIdea: input.seedIdea?.trim() ?? storm.seedIdea,
          stage: input.stage ?? storm.stage,
          status: input.status ?? storm.status,
          updatedAt: this.ctx.nowIso()
        })
        .where(eq(brainstorms.id, storm.id))
        .run()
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

  createNode(input: CreateBrainstormNodeInput, wc: WriteContext): BrainstormNode {
    assertUiOnly(wc, '只有界面可以新建正式节点')
    return this.ctx.runWrite(() => {
      const storm = this.requireStorm(input.brainstormId)
      if (input.parentId) {
        const parent = this.requireNode(storm.id, input.parentId)
        if (parent.status !== 'accepted') {
          throw new FlowTaskError('STATE_CONFLICT', '新节点只能挂在已采纳节点或根节点下')
        }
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
          createdAt: now,
          updatedAt: now
        })
        .run()
      this.afterFormalNodeMutation(storm, this.ctx.nowIso())
      const node = this.requireNode(storm.id, id)
      writeAudit(this.ctx, {
        entityType: 'brainstorm',
        entityId: storm.id,
        action: 'brainstorm.node.create',
        summary: `新建${nodeTypeLabel(input.type)}节点`,
        before: null,
        after: node,
        wc
      })
      this.ctx.emitEvent('brainstorms.changed', 'brainstorm.node.create', wc.source, storm.id)
      return node
    })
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
      const storm = this.requireStorm(input.brainstormId)
      const node = this.requireNode(storm.id, input.nodeId)
      const before = rowToNode(node)
      const formalChange = input.content !== undefined || input.type !== undefined
      const now = this.ctx.nowIso()
      this.ctx.db
        .update(brainstormNodes)
        .set({
          type: input.type ?? node.type,
          content: input.content?.trim() ?? node.content,
          positionX: input.positionX !== undefined ? input.positionX : node.positionX,
          positionY: input.positionY !== undefined ? input.positionY : node.positionY,
          updatedAt: now
        })
        .where(eq(brainstormNodes.id, node.id))
        .run()
      if (formalChange) this.afterFormalNodeMutation(storm, now)
      else {
        this.ctx.db
          .update(brainstorms)
          .set({ updatedAt: now })
          .where(eq(brainstorms.id, storm.id))
          .run()
      }
      const after = this.requireNode(storm.id, node.id)
      writeAudit(this.ctx, {
        entityType: 'brainstorm',
        entityId: storm.id,
        action: 'brainstorm.node.update',
        summary: formalChange ? `修改节点「${truncate(node.content, 40)}」` : '调整节点位置',
        before,
        after,
        wc
      })
      this.ctx.emitEvent('brainstorms.changed', 'brainstorm.node.update', wc.source, storm.id)
      return rowToNode(after)
    })
  }

  proposeNodes(input: ProposeNodesInput, wc: WriteContext): ProposeNodesResult {
    if (wc.source === 'ui') {
      throw new FlowTaskError('FORBIDDEN', '外部提议只能通过 MCP 或 REST 产生')
    }
    return this.ctx.runWrite(() => {
      const storm = this.requireStorm(input.brainstormId)
      const existing = this.ctx.db
        .select()
        .from(brainstormNodes)
        .where(eq(brainstormNodes.brainstormId, storm.id))
        .all()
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
        if (!parent) {
          throw new FlowTaskError('VALIDATION_FAILED', '提议节点的父节点不存在', {
            parentId: node.parentId
          })
        }
        if (parent.status === 'rejected') {
          throw new FlowTaskError('STATE_CONFLICT', '不能在被拒绝的节点下继续提议')
        }
        parentIndexByIndex.push(null)
        existingParentIds.push(parent.id)
      })
      const visited = new Set<number>()
      const visiting = new Set<number>()
      const order: number[] = []
      const visit = (index: number): void => {
        if (visited.has(index)) return
        if (visiting.has(index)) {
          throw new FlowTaskError('VALIDATION_FAILED', '同批提议节点不能形成父子环')
        }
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
      const now = this.ctx.nowIso()
      for (const index of order) {
        const node = input.nodes[index]
        if (!node) continue
        const parentIndex = parentIndexByIndex[index]
        const parentId =
          parentIndex !== null && parentIndex !== undefined
            ? (newIds.get(parentIndex) ?? null)
            : (existingParentIds[index] ?? null)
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
            createdAt: now,
            updatedAt: now
          })
          .run()
      }
      this.ctx.db
        .update(brainstorms)
        .set({ updatedAt: now })
        .where(eq(brainstorms.id, storm.id))
        .run()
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

  acceptNode(input: BrainstormNodeActionInput, wc: WriteContext): BrainstormDetail {
    assertUiOnly(wc, '只有界面可以采纳节点')
    return this.ctx.runWrite(() => {
      const storm = this.requireStorm(input.brainstormId)
      const node = this.requireNode(storm.id, input.nodeId)
      if (node.status !== 'proposed') {
        throw new FlowTaskError('STATE_CONFLICT', '只有待处理的提议节点可以采纳')
      }
      if (node.parentId) {
        const parent = this.requireNode(storm.id, node.parentId)
        if (parent.status !== 'accepted') {
          throw new FlowTaskError('STATE_CONFLICT', '父节点尚未采纳，不能采纳该提议')
        }
      }
      const now = this.ctx.nowIso()
      this.ctx.db
        .update(brainstormNodes)
        .set({ status: 'accepted', updatedAt: now })
        .where(eq(brainstormNodes.id, node.id))
        .run()
      this.afterFormalNodeMutation(storm, now)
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
      this.ctx.emitEvent('brainstorms.changed', 'brainstorm.node.accept', wc.source, storm.id)
      return this.get(storm.id)
    })
  }

  rejectNode(input: BrainstormNodeActionInput, wc: WriteContext): BrainstormDetail {
    assertUiOnly(wc, '只有界面可以拒绝节点')
    return this.ctx.runWrite(() => {
      const storm = this.requireStorm(input.brainstormId)
      const node = this.requireNode(storm.id, input.nodeId)
      if (node.status !== 'proposed') {
        throw new FlowTaskError('STATE_CONFLICT', '只有待处理的提议节点可以拒绝')
      }
      const all = this.ctx.db
        .select()
        .from(brainstormNodes)
        .where(eq(brainstormNodes.brainstormId, storm.id))
        .all()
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
        const current = stack.pop()
        if (!current) continue
        const item = all.find((candidate) => candidate.id === current)
        if (item?.status === 'proposed' && !toReject.includes(current)) toReject.push(current)
        for (const child of children.get(current) ?? []) stack.push(child)
      }
      const now = this.ctx.nowIso()
      const before = toReject
        .map((id) => all.find((item) => item.id === id))
        .filter((item): item is (typeof all)[number] => Boolean(item))
        .map(rowToNode)
      for (const id of toReject) {
        this.ctx.db
          .update(brainstormNodes)
          .set({ status: 'rejected', updatedAt: now })
          .where(eq(brainstormNodes.id, id))
          .run()
      }
      this.ctx.db
        .update(brainstorms)
        .set({ updatedAt: now })
        .where(eq(brainstorms.id, storm.id))
        .run()
      writeAudit(this.ctx, {
        entityType: 'brainstorm',
        entityId: storm.id,
        action: 'brainstorm.node.reject',
        summary: `拒绝节点「${truncate(node.content, 40)}」${toReject.length > 1 ? `及 ${toReject.length - 1} 个提议后代` : ''}`,
        before,
        after: toReject.map((id) => ({
          ...(all.find((item) => item.id === id) ?? node),
          status: 'rejected'
        })),
        wc
      })
      this.ctx.emitEvent('brainstorms.changed', 'brainstorm.node.reject', wc.source, storm.id)
      return this.get(storm.id)
    })
  }

  finalize(input: FinalizeBrainstormInput, wc: WriteContext): BrainstormVersion {
    assertUiOnly(wc, '只有界面可以定稿')
    return this.ctx.runWrite(() => {
      const storm = this.requireStorm(input.brainstormId)
      const nodes = this.ctx.db
        .select()
        .from(brainstormNodes)
        .where(eq(brainstormNodes.brainstormId, storm.id))
        .all()
      const acceptedRequirements = nodes.filter(
        (node) => node.status === 'accepted' && node.type === 'requirement'
      )
      if (acceptedRequirements.length === 0) {
        throw new FlowTaskError('VALIDATION_FAILED', '至少需要一个已采纳的需求节点才能定稿')
      }
      const maxNo =
        this.ctx.db
          .select({ max: sql<number | null>`max(${brainstormVersions.versionNo})` })
          .from(brainstormVersions)
          .where(eq(brainstormVersions.brainstormId, storm.id))
          .get()?.max ?? 0
      const now = this.ctx.nowIso()
      const snapshot: BrainstormSnapshot = {
        brainstorm: { id: storm.id, title: storm.title, seedIdea: storm.seedIdea },
        nodes: toSnapshotNodes(nodes),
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
        .set({ stage: 'finalized', updatedAt: now })
        .where(eq(brainstorms.id, storm.id))
        .run()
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
      const id = newId()
      const now = this.ctx.nowIso()
      const title = truncate(input.title?.trim() || `${sourceStorm.title}（副本）`, 500)
      this.ctx.db
        .insert(brainstorms)
        .values({
          id,
          title,
          seedIdea: version.snapshot.brainstorm.seedIdea,
          stage: 'structure',
          status: 'active',
          forkedFromVersionId: version.id,
          createdAt: now,
          updatedAt: now
        })
        .run()
      const idMap = new Map<string, string>()
      for (const node of version.snapshot.nodes) idMap.set(node.id, newId())
      const depth = (node: BrainstormNode): number => {
        let current = node
        let value = 0
        const visited = new Set<string>()
        while (current.parentId && !visited.has(current.id)) {
          visited.add(current.id)
          const parentId = current.parentId
          const parent = version.snapshot.nodes.find((item) => item.id === parentId)
          if (!parent) break
          value += 1
          current = parent
        }
        return value
      }
      const ordered = [...version.snapshot.nodes].sort(
        (a, b) => depth(a) - depth(b) || a.createdAt.localeCompare(b.createdAt)
      )
      for (const node of ordered) {
        const newIdValue = idMap.get(node.id)
        if (!newIdValue) continue
        const parentId = node.parentId ? (idMap.get(node.parentId) ?? null) : null
        this.ctx.db
          .insert(brainstormNodes)
          .values({
            id: newIdValue,
            brainstormId: id,
            parentId,
            type: node.type,
            content: node.content,
            status: node.status,
            source: node.source,
            positionX: node.positionX,
            positionY: node.positionY,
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
      return detail
    })
  }

  generatePreview(input: GenerateTasksPreviewInput): BrainstormGenerationPreview {
    return planToPreview(this.buildPlanForInput(input))
  }

  generateTasks(input: GenerateTasksPreviewInput, wc: WriteContext): BrainstormGenerationResult {
    assertUiOnly(wc, '只有界面可以把头脑风暴生成任务')
    return this.ctx.runWrite(() => {
      const plan = this.buildPlanForInput(input)
      const storm = this.requireStorm(input.brainstormId)
      const parentTaskId = plan.parentTaskId
      const createdTaskIds: string[] = []
      const rootTaskIds: string[] = []
      let linkCount = 0
      if (parentTaskId) getTaskOrThrow(this.ctx, parentTaskId)
      let topParentId = parentTaskId
      if (!topParentId) {
        const wrapperId = insertTaskNode(this.ctx, null, {
          title: plan.rootTitle,
          description: '',
          priority: 'medium'
        })
        createdTaskIds.push(wrapperId)
        rootTaskIds.push(wrapperId)
        topParentId = wrapperId
      }
      const insertPlan = (parentId: string, nodes: PlanNode[], isTop: boolean): void => {
        for (const node of nodes) {
          const taskId = insertTaskNode(this.ctx, parentId, {
            title: node.title,
            description: node.description,
            priority: 'medium',
            acceptanceCriteria: node.criteria.map((content) => ({
              content,
              requireManualReview: false
            }))
          })
          createdTaskIds.push(taskId)
          if (isTop && parentTaskId) rootTaskIds.push(taskId)
          this.ctx.db
            .insert(brainstormTaskLinks)
            .values({
              id: newId(),
              brainstormId: storm.id,
              versionId: input.versionId,
              nodeId: node.nodeId,
              taskId,
              createdAt: this.ctx.nowIso()
            })
            .run()
          linkCount += 1
          insertPlan(taskId, node.children, false)
        }
      }
      insertPlan(topParentId, plan.tasks, true)
      const after = buildTaskSnapshots(this.ctx, createdTaskIds)
      writeTaskAudit(this.ctx, {
        action: 'brainstorm.generate_tasks',
        entityId: createdTaskIds[0] ?? storm.id,
        summary: `从头脑风暴「${storm.title}」生成 ${createdTaskIds.length} 个任务`,
        before: [],
        after,
        wc
      })
      this.ctx.emitEvent(
        'tasks.changed',
        'brainstorm.generate_tasks',
        wc.source,
        storm.id,
        createdTaskIds
      )
      this.ctx.emitEvent('brainstorms.changed', 'brainstorm.generate_tasks', wc.source, storm.id)
      return {
        rootTaskIds,
        createdTaskIds,
        linkCount,
        preview: planToPreview(plan)
      }
    })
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
    return buildPlan(storm, version.snapshot, parentTaskId)
  }

  private requireStorm(brainstormId: string): typeof brainstorms.$inferSelect {
    const storm = this.ctx.db
      .select()
      .from(brainstorms)
      .where(eq(brainstorms.id, brainstormId))
      .get()
    if (!storm) throw new FlowTaskError('NOT_FOUND', '头脑风暴不存在')
    return storm
  }

  private requireNode(
    brainstormId: string,
    nodeId: string
  ): typeof brainstormNodes.$inferSelect {
    const node = this.ctx.db
      .select()
      .from(brainstormNodes)
      .where(and(eq(brainstormNodes.id, nodeId), eq(brainstormNodes.brainstormId, brainstormId)))
      .get()
    if (!node) throw new FlowTaskError('NOT_FOUND', '头脑风暴节点不存在')
    return node
  }

  private afterFormalNodeMutation(
    storm: typeof brainstorms.$inferSelect,
    now: string
  ): void {
    this.ctx.db
      .update(brainstorms)
      .set({
        stage: storm.stage === 'finalized' ? 'structure' : storm.stage,
        updatedAt: now
      })
      .where(eq(brainstorms.id, storm.id))
      .run()
  }
}

function nodeTypeLabel(type: string): string {
  const labels: Record<string, string> = {
    idea: '想法',
    question: '问题',
    answer: '回答',
    requirement: '需求',
    acceptance: '验收要点',
    constraint: '约束',
    risk: '风险'
  }
  return labels[type] ?? '内容'
}
