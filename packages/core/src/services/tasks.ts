import { and, desc, eq, inArray, isNotNull, like, lt, lte, or, sql, type SQL } from 'drizzle-orm'
import {
  type ApplyOutlineInput,
  type CreateTaskInput,
  type DeleteTaskInput,
  type ListTasksInput,
  type NextTaskInput,
  type NextTaskResult,
  type OutlineApplicationResult,
  type OutlinePreview,
  type ParseOutlineInput,
  type ReportTaskProgressInput,
  type SetDependenciesInput,
  type Task,
  type TaskDeleteResult,
  type TaskDetail,
  type TaskListResult,
  type TaskTreeNode,
  type TreeQuery,
  type UpdateTaskInput,
  type WriteContext,
  type MoveTaskInput,
  type IssueDetail
} from '@flowtask/contracts'
import type { CoreContext } from '../context'
import { FlowTaskError } from '../errors'
import {
  acceptanceSubmissions,
  artifacts,
  brainstormNodes,
  brainstormTaskLinks,
  brainstormVersions,
  brainstorms,
  deliveryGateConfigs,
  evidence,
  gitRepos,
  issueVerifications,
  taskDependencies,
  taskGitCommits,
  tasks
} from '../db/schema'
import {
  assertExpectedRevision,
  buildTaskSnapshots,
  childrenOf,
  listAuditLogsForTask,
  getCriteriaForTask,
  getDependenciesForTask,
  getIssueRowsForTask,
  getTaskById,
  getTaskOrThrow,
  isDescendant,
  reorderSiblings,
  taskRevisionIncrementSql,
  assertTaskCanComplete,
  writeTaskAudit,
  withIssueCriteria
} from './shared'
import { decodeListCursor, encodeListCursor, normalizeIsoDate } from '../util'
import { insertTaskNode, insertTaskTree, type NewTaskNode } from './task-creation'
import { parseOutline } from './outline'
import { findNextTask } from './scheduler'
import { cleanupUnreferencedArtifacts } from './evidence'

function collapseSpaces(tags: string[] | undefined): string[] {
  if (!tags) return []
  return [...new Set(tags.map((tag) => tag.trim()).filter(Boolean))]
}

export class TasksService {
  constructor(private readonly ctx: CoreContext) {}

  next(input: NextTaskInput = {}): NextTaskResult | null {
    const taskRows = this.ctx.db.select().from(tasks).all()
    const dependencyRows = this.ctx.db.select().from(taskDependencies).all()
    const candidate = findNextTask({
      tasks: taskRows.map((task) => ({
        id: task.id,
        title: task.title,
        parentId: task.parentId,
        status: task.status,
        position: task.position,
        blockDeep: task.blockDeep
      })),
      dependencies: dependencyRows,
      rootTaskId: input.rootTaskId
    })
    if (!candidate) return null
    const byId = new Map(taskRows.map((task) => [task.id, task]))
    const task = byId.get(candidate.taskId)
    if (!task) return null
    return {
      task,
      path: candidate.path
        .map((id) => byId.get(id))
        .filter((item): item is Task => Boolean(item))
    }
  }

  tree(query: TreeQuery = {}): TaskTreeNode[] {
    const rows = this.ctx.db
      .select()
      .from(tasks)
      .orderBy(sql`${tasks.position} ASC, ${tasks.id} ASC`)
      .all()
    const children = new Map<string | null, Task[]>()
    for (const row of rows) {
      const list = children.get(row.parentId) ?? []
      list.push(row)
      children.set(row.parentId, list)
    }
    const build = (task: Task, depth: number): TaskTreeNode => {
      const childrenList =
        depth >= (query.maxDepth ?? 100)
          ? []
          : (children.get(task.id) ?? []).map((child) => build(child, depth + 1))
      return { ...task, children: childrenList }
    }
    if (query.rootTaskId) {
      const root = rows.find((row) => row.id === query.rootTaskId)
      if (!root) throw new FlowTaskError('NOT_FOUND', '任务不存在')
      return [build(root, 1)]
    }
    return (children.get(null) ?? []).map((root) => build(root, 1))
  }

  list(input: ListTasksInput = {}): TaskListResult {
    const conditions: SQL[] = []
    if (input.status) conditions.push(eq(tasks.status, input.status))
    if (input.priority) conditions.push(eq(tasks.priority, input.priority))
    if (input.parentId) conditions.push(eq(tasks.parentId, input.parentId))
    if (input.rootOnly) conditions.push(sql`${tasks.parentId} IS NULL`)
    if (input.search?.trim()) {
      const search = `%${input.search.trim()}%`
      const searchCondition = or(like(tasks.title, search), like(tasks.description, search))
      if (searchCondition) conditions.push(searchCondition)
    }
    if (input.tag?.trim()) {
      conditions.push(
        sql`EXISTS (SELECT 1 FROM json_each(${tasks.tags}) AS tag_filter WHERE tag_filter.value = ${input.tag.trim()})`
      )
    }
    if (input.dueBefore) {
      const dueBefore = normalizeIsoDate(input.dueBefore)
      if (dueBefore) conditions.push(lte(tasks.dueAt, dueBefore))
    }
    const cursor = decodeListCursor(input.cursor)
    if (cursor) {
      const cursorCondition = or(
        lt(tasks.createdAt, cursor.createdAt),
        and(eq(tasks.createdAt, cursor.createdAt), lt(tasks.id, cursor.id))
      )
      if (cursorCondition) conditions.push(cursorCondition)
    }
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 100)
    const rows = this.ctx.db
      .select()
      .from(tasks)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(tasks.createdAt), desc(tasks.id))
      .limit(limit + 1)
      .all()
    const hasMore = rows.length > limit
    const items = rows.slice(0, limit)
    const last = items[items.length - 1]
    return {
      items,
      nextCursor: hasMore && last ? encodeListCursor({ createdAt: last.createdAt, id: last.id }) : null
    }
  }

  detail(taskId: string): TaskDetail {
    const task = getTaskOrThrow(this.ctx, taskId)
    const parent = task.parentId ? getTaskById(this.ctx, task.parentId) : null
    const childRows = childrenOf(this.ctx, taskId)

    const issueRows = getIssueRowsForTask(this.ctx, taskId)
    const issueDetails: IssueDetail[] = withIssueCriteria(this.ctx, issueRows).map((issue) => {
      const verifications = this.ctx.db
        .select()
        .from(issueVerifications)
        .where(eq(issueVerifications.issueId, issue.id))
        .orderBy(desc(issueVerifications.createdAt), desc(issueVerifications.id))
        .all()
      return { ...issue, verifications } as IssueDetail
    })

    const evidenceRows = this.ctx.db
      .select()
      .from(evidence)
      .where(eq(evidence.taskId, taskId))
      .orderBy(desc(evidence.createdAt), desc(evidence.id))
      .all()
    const artifactIds = [...new Set(evidenceRows.map((row) => row.artifactId).filter((id): id is string => Boolean(id)))]
    const artifactRows =
      artifactIds.length > 0
        ? this.ctx.db.select().from(artifacts).where(inArray(artifacts.id, artifactIds)).all()
        : []
    const artifactById = new Map(artifactRows.map((artifact) => [artifact.id, artifact]))
    const evidenceDtos = evidenceRows.map((row) => ({
      ...row,
      artifact: row.artifactId ? (artifactById.get(row.artifactId) ?? null) : null
    }))

    const dependsOnIds = getDependenciesForTask(this.ctx, taskId)
    const dependsOn =
      dependsOnIds.length > 0
        ? this.ctx.db.select().from(tasks).where(inArray(tasks.id, dependsOnIds)).all()
        : []
    const dependentRows = this.ctx.db
      .select({ taskId: taskDependencies.taskId })
      .from(taskDependencies)
      .where(eq(taskDependencies.dependsOnTaskId, taskId))
      .all()
    const dependents =
      dependentRows.length > 0
        ? this.ctx.db
            .select()
            .from(tasks)
            .where(inArray(tasks.id, dependentRows.map((row) => row.taskId)))
            .all()
        : []

    const gitRepo =
      this.ctx.db.select().from(gitRepos).where(eq(gitRepos.taskId, taskId)).get() ?? null
    const gitCommits = this.ctx.db
      .select()
      .from(taskGitCommits)
      .where(eq(taskGitCommits.taskId, taskId))
      .orderBy(desc(taskGitCommits.committedAt), desc(taskGitCommits.id))
      .all()
    const submissions = this.ctx.db
      .select()
      .from(acceptanceSubmissions)
      .where(eq(acceptanceSubmissions.taskId, taskId))
      .orderBy(desc(acceptanceSubmissions.createdAt), desc(acceptanceSubmissions.id))
      .all() as TaskDetail['acceptanceSubmissions']
    const auditLogs = listAuditLogsForTask(this.ctx, taskId)
    const sourceLinks = this.ctx.db
      .select()
      .from(brainstormTaskLinks)
      .where(eq(brainstormTaskLinks.taskId, taskId))
      .all()
    const brainstormSources: NonNullable<TaskDetail['brainstormSources']> = sourceLinks.flatMap(
      (link) => {
        const storm = this.ctx.db
          .select({
            id: brainstorms.id,
            title: brainstorms.title,
            deletedAt: brainstorms.deletedAt
          })
          .from(brainstorms)
          .where(eq(brainstorms.id, link.brainstormId))
          .get()
        const version = this.ctx.db
          .select({ versionNo: brainstormVersions.versionNo })
          .from(brainstormVersions)
          .where(eq(brainstormVersions.id, link.versionId))
          .get()
        const node = this.ctx.db
          .select({ content: brainstormNodes.content })
          .from(brainstormNodes)
          .where(eq(brainstormNodes.id, link.nodeId))
          .get()
        if (!storm) return []
        return [
          {
            brainstormId: storm.id,
            brainstormTitle: storm.title,
            brainstormDeletedAt: storm.deletedAt ?? null,
            versionId: link.versionId,
            versionNo: version?.versionNo ?? null,
            nodeId: link.nodeId,
            nodeTitle: node ? (node.content.trim().split(/\r?\n/)[0] ?? node.content).slice(0, 500) : link.nodeId,
            generationId: link.generationId ?? null
          }
        ]
      }
    )

    return {
      task,
      parent,
      children: childRows,
      criteria: getCriteriaForTask(this.ctx, taskId),
      dependsOn,
      dependents,
      issues: issueDetails,
      evidence: evidenceDtos,
      gitRepo,
      gitCommits,
      acceptanceSubmissions: submissions,
      auditLogs,
      brainstormSources
    }
  }

  create(input: CreateTaskInput, wc: WriteContext, expectedParentRevision?: number): Task {
    return this.ctx.runWrite(() => {
      const parentId = input.parentId ?? null
      if (parentId) {
        const parent = getTaskOrThrow(this.ctx, parentId)
        assertExpectedRevision('父任务', parent.revision, expectedParentRevision)
      } else if (expectedParentRevision !== undefined) {
        throw new FlowTaskError('VALIDATION_FAILED', '根任务不支持父任务期望修订号')
      }
      const siblingsBefore = childrenOf(this.ctx, parentId)
      const position =
        input.position === undefined
          ? undefined
          : Math.min(Math.max(input.position, 0), siblingsBefore.length)
      const affectedBefore =
        position !== undefined && position < siblingsBefore.length ? siblingsBefore.map((task) => task.id) : []
      const before = buildTaskSnapshots(this.ctx, affectedBefore)
      const id = insertTaskNode(
        this.ctx,
        parentId,
        {
          title: input.title.trim(),
          description: input.description,
          priority: input.priority,
          blockDeep: input.blockDeep,
          dueAt: normalizeIsoDate(input.dueAt),
          tags: collapseSpaces(input.tags),
          acceptanceCriteria: input.acceptanceCriteria
        },
        position
      )
      const affectedAfter = position !== undefined ? [...affectedBefore, id] : [id]
      const after = buildTaskSnapshots(this.ctx, affectedAfter)
      writeTaskAudit(this.ctx, {
        action: 'task.create',
        entityId: id,
        summary: `新建任务「${input.title.trim()}」`,
        before,
        after,
        wc
      })
      this.ctx.emitEvent('tasks.changed', 'task.create', wc.source, id, [id], wc.actor)
      return getTaskOrThrow(this.ctx, id)
    })
  }

  update(input: UpdateTaskInput, wc: WriteContext, expectedRevision?: number): Task {
    return this.ctx.runWrite(() => {
      const task = getTaskOrThrow(this.ctx, input.taskId)
      assertExpectedRevision('任务', task.revision, expectedRevision)
      if (
        input.title === undefined &&
        input.description === undefined &&
        input.priority === undefined &&
        input.dueAt === undefined &&
        input.blockDeep === undefined &&
        input.tags === undefined &&
        input.status === undefined
      ) {
        throw new FlowTaskError('VALIDATION_FAILED', '任务更新至少需要修改一个字段')
      }
      const before = buildTaskSnapshots(this.ctx, [task.id])
      const now = this.ctx.nowIso()
      const patch: Partial<typeof tasks.$inferInsert> = { updatedAt: now }
      const changed: string[] = []

      if (input.title !== undefined) {
        patch.title = input.title.trim()
        changed.push('标题')
      }
      if (input.description !== undefined) {
        patch.description = input.description
        changed.push('描述')
      }
      if (input.priority !== undefined) {
        patch.priority = input.priority
        changed.push('优先级')
      }
      if (input.dueAt !== undefined) {
        patch.dueAt = normalizeIsoDate(input.dueAt)
        changed.push('截止时间')
      }
      if (input.blockDeep !== undefined) {
        patch.blockDeep = input.blockDeep
        changed.push('阻塞深入')
      }
      if (input.tags !== undefined) {
        patch.tags = collapseSpaces(input.tags)
        changed.push('标签')
      }
      if (input.status !== undefined && input.status !== task.status) {
        const target = input.status
        if (target === 'in_progress') {
          if (task.status !== 'pending') {
            throw new FlowTaskError('STATE_CONFLICT', '只有待办任务可以开始执行')
          }
          patch.status = 'in_progress'
          patch.startedAt = task.startedAt ?? now
          patch.completedAt = null
        } else if (target === 'completed') {
          if (task.status !== 'pending' && task.status !== 'in_progress') {
            throw new FlowTaskError('STATE_CONFLICT', '当前状态不能直接完成')
          }
          assertTaskCanComplete(this.ctx, task.id)
          patch.status = 'completed'
          patch.startedAt = task.startedAt ?? now
          patch.completedAt = now
          patch.progressPercent = 100
          patch.progressUpdatedAt = now
        } else if (target === 'cancelled') {
          if (task.status !== 'pending' && task.status !== 'in_progress') {
            throw new FlowTaskError('STATE_CONFLICT', '当前状态不能取消')
          }
          patch.status = 'cancelled'
          patch.completedAt = null
        } else if (target === 'pending') {
          if (task.status !== 'completed' && task.status !== 'cancelled') {
            throw new FlowTaskError('STATE_CONFLICT', '只有已完成或已取消的任务可以重开')
          }
          patch.status = 'pending'
          patch.startedAt = null
          patch.completedAt = null
          patch.progressPercent = null
          patch.progressNote = null
          patch.progressUpdatedAt = null
        }
        changed.push('状态')
      }
      this.ctx.db
        .update(tasks)
        .set({ ...patch, revision: taskRevisionIncrementSql() })
        .where(eq(tasks.id, task.id))
        .run()
      const after = buildTaskSnapshots(this.ctx, [task.id])
      writeTaskAudit(this.ctx, {
        action: 'task.update',
        entityId: task.id,
        summary: `更新任务「${task.title}」：${changed.length ? changed.join('、') : '字段'}`,
        before,
        after,
        wc
      })
      this.ctx.emitEvent('tasks.changed', 'task.update', wc.source, task.id, [task.id], wc.actor)
      return getTaskOrThrow(this.ctx, task.id)
    })
  }

  reportProgress(input: ReportTaskProgressInput, wc: WriteContext, expectedRevision?: number): Task {
    return this.ctx.runWrite(() => {
      const task = getTaskOrThrow(this.ctx, input.taskId)
      assertExpectedRevision('任务', task.revision, expectedRevision)
      const note = input.note.trim()
      if (!Number.isInteger(input.percent) || input.percent < 0 || input.percent > 99) {
        throw new FlowTaskError('VALIDATION_FAILED', '执行中进度必须是 0–99 的整数')
      }
      if (note.length === 0 || note.length > 500) {
        throw new FlowTaskError('VALIDATION_FAILED', '进度说明不能为空且不能超过 500 字')
      }
      if (task.status !== 'in_progress') {
        throw new FlowTaskError(
          'STATE_CONFLICT',
          task.status === 'pending'
            ? '只有进行中的任务可以更新进度，请先开始执行'
            : '任务已结束，不能再更新进度'
        )
      }
      const before = buildTaskSnapshots(this.ctx, [task.id])
      const now = this.ctx.nowIso()
      this.ctx.db
        .update(tasks)
        .set({
          progressPercent: input.percent,
          progressNote: note,
          progressUpdatedAt: now,
          updatedAt: now,
          revision: taskRevisionIncrementSql()
        })
        .where(eq(tasks.id, task.id))
        .run()
      const after = buildTaskSnapshots(this.ctx, [task.id])
      writeTaskAudit(this.ctx, {
        action: 'task.progress',
        entityId: task.id,
        summary: `更新任务「${task.title}」进度：${input.percent}% · ${note}`,
        before,
        after,
        wc
      })
      this.ctx.emitEvent('tasks.changed', 'task.progress', wc.source, task.id, [task.id], wc.actor)
      return getTaskOrThrow(this.ctx, task.id)
    })
  }

  move(input: MoveTaskInput, wc: WriteContext): Task {
    return this.ctx.runWrite(() => {
      const task = getTaskOrThrow(this.ctx, input.taskId)
      const newParentId = input.parentId
      if (newParentId !== null) {
        const gateConfig = this.ctx.db
          .select({
            rootTaskId: deliveryGateConfigs.rootTaskId,
            policyOrigin: deliveryGateConfigs.policyOrigin
          })
          .from(deliveryGateConfigs)
          .where(eq(deliveryGateConfigs.rootTaskId, task.id))
          .get()
        // 自动默认策略不应阻止正常调整任务层级；watcher 会在提交后解除该根的
        // 单独策略并由新的顶层根统一接管。只有用户明确配置的策略绑定不可绕过。
        if (gateConfig?.policyOrigin === 'user') {
          throw new FlowTaskError(
            'DELIVERY_GATE_FORBIDDEN',
            '已保存用户交付门禁策略的根任务不能移动为子任务；请先由桌面用户恢复自动策略后再调整层级'
          )
        }
      }
      if (newParentId !== null) {
        getTaskOrThrow(this.ctx, newParentId)
        if (isDescendant(this.ctx, task.id, newParentId)) {
          throw new FlowTaskError('STATE_CONFLICT', '不能把任务移动到自身或自身子树下')
        }
      }
      const oldParentId = task.parentId
      const oldSiblings = childrenOf(this.ctx, oldParentId)
      const targetSiblings =
        newParentId === oldParentId ? oldSiblings : childrenOf(this.ctx, newParentId)
      const beforeIds = [...new Set([...oldSiblings.map((item) => item.id), ...targetSiblings.map((item) => item.id)])]
      const before = buildTaskSnapshots(this.ctx, beforeIds)
      const now = this.ctx.nowIso()

      if (newParentId === oldParentId) {
        const remaining = oldSiblings.filter((item) => item.id !== task.id)
        const targetIndex = Math.min(
          Math.max(input.position ?? remaining.length, 0),
          remaining.length
        )
        remaining.splice(targetIndex, 0, task)
        remaining.forEach((item, index) => {
          this.ctx.db
            .update(tasks)
            .set({ position: index, updatedAt: now, revision: taskRevisionIncrementSql() })
            .where(eq(tasks.id, item.id))
            .run()
        })
      } else {
        const oldRemaining = oldSiblings.filter((item) => item.id !== task.id)
        oldRemaining.forEach((item, index) => {
          this.ctx.db
            .update(tasks)
            .set({ position: index, updatedAt: now, revision: taskRevisionIncrementSql() })
            .where(eq(tasks.id, item.id))
            .run()
        })
        const targetIndex = Math.min(
          Math.max(input.position ?? targetSiblings.length, 0),
          targetSiblings.length
        )
        const targetList = [...targetSiblings]
        targetList.splice(targetIndex, 0, task)
        this.ctx.db
          .update(tasks)
          .set({
            parentId: newParentId,
            position: targetIndex,
            updatedAt: now,
            revision: taskRevisionIncrementSql()
          })
          .where(eq(tasks.id, task.id))
          .run()
        targetList.forEach((item, index) => {
          if (item.id === task.id) return
          this.ctx.db
            .update(tasks)
            .set({ position: index, updatedAt: now, revision: taskRevisionIncrementSql() })
            .where(eq(tasks.id, item.id))
            .run()
        })
      }
      const afterIds = [...new Set([...oldSiblings.map((item) => item.id), ...targetSiblings.map((item) => item.id), task.id])]
      const after = buildTaskSnapshots(this.ctx, afterIds)
      writeTaskAudit(this.ctx, {
        action: 'task.move',
        entityId: task.id,
        summary: `移动任务「${task.title}」`,
        before,
        after,
        wc
      })
      this.ctx.emitEvent(
        'tasks.changed',
        'task.move',
        wc.source,
        task.id,
        [task.id, oldParentId, newParentId].filter((id): id is string => id !== null),
        wc.actor
      )
      return getTaskOrThrow(this.ctx, task.id)
    })
  }

  deleteTask(input: DeleteTaskInput, wc: WriteContext): TaskDeleteResult {
    return this.ctx.runWrite(() => {
      const task = getTaskOrThrow(this.ctx, input.taskId)
      const children = childrenOf(this.ctx, task.id)
      if (children.length > 0 && !input.cascade) {
        throw new FlowTaskError('STATE_CONFLICT', '任务存在子任务，需确认级联删除')
      }
      const deletedIds = input.cascade ? getSubtreeIdsSafe(this.ctx, task.id) : [task.id]
      const deletedSet = new Set(deletedIds)
      const oldAncestorIds = collectAncestorIds(this.ctx, task.id)
      const parentSiblings = childrenOf(this.ctx, task.parentId)
      const dependentRows = this.ctx.db
        .select({ taskId: taskDependencies.taskId, dependsOnTaskId: taskDependencies.dependsOnTaskId })
        .from(taskDependencies)
        .where(inArray(taskDependencies.dependsOnTaskId, deletedIds))
        .all()
      const dependentIds = [...new Set(dependentRows.map((row) => row.taskId))].filter(
        (id) => !deletedSet.has(id)
      )
      const affectedIds = [
        ...new Set([
          ...deletedIds,
          ...parentSiblings.map((item) => item.id),
          ...dependentIds
        ])
      ]
      const before = buildTaskSnapshots(this.ctx, affectedIds)
      const artifactIds = this.ctx.db
        .select({ artifactId: evidence.artifactId })
        .from(evidence)
        .where(inArray(evidence.taskId, deletedIds))
        .all()
        .map((row) => row.artifactId)
        .filter((artifactId): artifactId is string => Boolean(artifactId))
      const deletedOrder = [...deletedIds].reverse()
      for (const id of deletedOrder) {
        this.ctx.db.delete(tasks).where(eq(tasks.id, id)).run()
      }
      reorderSiblings(this.ctx, task.parentId)
      const afterIds = affectedIds.filter((id) => !deletedSet.has(id))
      const after = buildTaskSnapshots(this.ctx, afterIds)
      writeTaskAudit(this.ctx, {
        action: input.cascade ? 'task.delete_cascade' : 'task.delete',
        entityId: task.id,
        summary: `删除任务「${task.title}」${deletedIds.length > 1 ? `及其 ${deletedIds.length - 1} 个子任务` : ''}`,
        before,
        after,
        wc
      })
      cleanupUnreferencedArtifacts(this.ctx, artifactIds)
      this.ctx.emitEvent(
        'tasks.changed',
        'task.delete',
        wc.source,
        task.id,
        [...new Set([...deletedIds, ...oldAncestorIds, ...dependentIds])],
        wc.actor
      )
      return { deletedTaskIds: deletedIds }
    })
  }

  setDependencies(input: SetDependenciesInput, wc: WriteContext): TaskDetail {
    return this.ctx.runWrite(() => {
      const task = getTaskOrThrow(this.ctx, input.taskId)
      const uniqueTargets = [...new Set(input.dependsOnTaskIds)]
      if (uniqueTargets.includes(task.id)) {
        throw new FlowTaskError('DEPENDENCY_INVALID', '任务不能依赖自身')
      }
      for (const targetId of uniqueTargets) {
        if (!getTaskById(this.ctx, targetId)) {
          throw new FlowTaskError('DEPENDENCY_INVALID', '依赖的任务不存在', { taskId: targetId })
        }
      }
      const allDeps = this.ctx.db.select().from(taskDependencies).all()
      const adjacency = new Map<string, string[]>()
      for (const dep of allDeps) {
        if (dep.taskId === task.id) continue
        const list = adjacency.get(dep.taskId) ?? []
        list.push(dep.dependsOnTaskId)
        adjacency.set(dep.taskId, list)
      }
      adjacency.set(task.id, uniqueTargets)
      const reaches = (from: string, target: string): boolean => {
        const seen = new Set<string>()
        const stack = [from]
        while (stack.length > 0) {
          const current = stack.pop()
          if (!current) continue
          if (current === target) return true
          if (seen.has(current)) continue
          seen.add(current)
          for (const next of adjacency.get(current) ?? []) stack.push(next)
        }
        return false
      }
      for (const targetId of uniqueTargets) {
        if (reaches(targetId, task.id)) {
          throw new FlowTaskError('DEPENDENCY_CYCLE', '任务依赖会形成环')
        }
      }
      const before = buildTaskSnapshots(this.ctx, [task.id])
      this.ctx.db.delete(taskDependencies).where(eq(taskDependencies.taskId, task.id)).run()
      for (const targetId of [...uniqueTargets].sort()) {
        this.ctx.db.insert(taskDependencies).values({ taskId: task.id, dependsOnTaskId: targetId }).run()
      }
      this.ctx.db
        .update(tasks)
        .set({ updatedAt: this.ctx.nowIso(), revision: taskRevisionIncrementSql() })
        .where(eq(tasks.id, task.id))
        .run()
      const after = buildTaskSnapshots(this.ctx, [task.id])
      writeTaskAudit(this.ctx, {
        action: 'task.dependencies',
        entityId: task.id,
        summary: `设置任务「${task.title}」的依赖`,
        before,
        after,
        wc
      })
      this.ctx.emitEvent('tasks.changed', 'task.dependencies', wc.source, task.id, [task.id], wc.actor)
      return this.detail(task.id)
    })
  }

  outlinePreview(input: ParseOutlineInput): OutlinePreview {
    return parseOutline(input.text)
  }

  dueCount(nowIso: string): number {
    const row = this.ctx.db
      .select({ count: sql<number>`count(*)` })
      .from(tasks)
      .where(
        and(
          isNotNull(tasks.dueAt),
          lte(tasks.dueAt, nowIso),
          inArray(tasks.status, ['pending', 'in_progress'])
        )
      )
      .get()
    return row?.count ?? 0
  }

  outlineApply(input: ApplyOutlineInput, wc: WriteContext): OutlineApplicationResult {
    return this.ctx.runWrite(() => {
      const preview = parseOutline(input.text)
      if (!preview.ok) {
        throw new FlowTaskError('VALIDATION_FAILED', '大纲解析存在错误，未写入任何任务', {
          errors: preview.errors
        })
      }
      const parentId = input.parentTaskId ?? null
      if (parentId) getTaskOrThrow(this.ctx, parentId)
      const nodes: NewTaskNode[] = preview.nodes.map((node) => ({
        title: node.title,
        description: '',
        children: toNewTaskNodes(node.children)
      }))
      const created = insertTaskTree(this.ctx, parentId, nodes)
      const after = buildTaskSnapshots(this.ctx, created.createdTaskIds)
      writeTaskAudit(this.ctx, {
        action: 'task.outline_apply',
        entityId: created.rootTaskIds[0] ?? 'outline',
        summary: `按大纲批量新建 ${created.createdTaskIds.length} 个任务`,
        before: [],
        after,
        wc
      })
      this.ctx.emitEvent(
        'tasks.changed',
        'task.outline_apply',
        wc.source,
        created.rootTaskIds[0],
        created.createdTaskIds,
        wc.actor
      )
      return created
    })
  }
}

function toNewTaskNodes(nodes: Array<{ title: string; children: unknown[] }>): NewTaskNode[] {
  return nodes.map((node) => ({
    title: node.title,
    description: '',
    children: toNewTaskNodes(node.children as Array<{ title: string; children: unknown[] }>)
  }))
}

function getSubtreeIdsSafe(ctx: CoreContext, rootId: string): string[] {
  const all = ctx.db.select({ id: tasks.id, parentId: tasks.parentId }).from(tasks).all()
  const children = new Map<string | null, string[]>()
  for (const row of all) {
    const list = children.get(row.parentId) ?? []
    list.push(row.id)
    children.set(row.parentId, list)
  }
  const result: string[] = []
  const stack = [rootId]
  while (stack.length > 0) {
    const current = stack.pop()
    if (!current) continue
    result.push(current)
    for (const child of children.get(current) ?? []) stack.push(child)
  }
  return result
}

function collectAncestorIds(ctx: CoreContext, taskId: string): string[] {
  const result: string[] = []
  const visited = new Set<string>()
  let current = getTaskById(ctx, taskId)
  while (current?.parentId && !visited.has(current.parentId)) {
    visited.add(current.parentId)
    result.push(current.parentId)
    current = getTaskById(ctx, current.parentId)
  }
  return result
}
