import { and, desc, eq, lt, or, type SQL } from 'drizzle-orm'
import {
  TemplateTaskDefinitionSchema,
  type ApplyTemplateInput,
  type CreateTemplateFromTaskInput,
  type ListTemplatesInput,
  type PageResult,
  type TaskTemplate,
  type TemplateApplicationResult,
  type TemplateTaskDefinition,
  type UpdateTemplateInput,
  type WriteContext,
  type AcceptanceCriterion
} from '@flowtask/contracts'
import type { CoreContext } from '../context'
import { FlowTaskError } from '../errors'
import { taskTemplates } from '../db/schema'
import { decodeListCursor, encodeListCursor, newId } from '../util'
import {
  buildTaskSnapshots,
  childrenOf,
  getCriteriaForTask,
  getTaskOrThrow,
  writeAudit,
  writeTaskAudit
} from './shared'
import { insertTaskTree, type NewTaskNode } from './task-creation'
import {
  BUILT_IN_TEMPLATES,
  builtInTemplate,
  isBuiltInTemplateId
} from './builtin-templates'

function assertUiOnly(wc: WriteContext): void {
  if (wc.source !== 'ui') {
    throw new FlowTaskError('FORBIDDEN', '模板保存、应用与删除只能由界面完成')
  }
}

function countDefinitionNodes(definition: TemplateTaskDefinition): number {
  return definition.children.reduce(
    (total, child) => total + countDefinitionNodes(child),
    1
  )
}

function definitionToDto(
  row: typeof taskTemplates.$inferSelect
): TaskTemplate {
  return { ...row, nodeCount: countDefinitionNodes(row.definition), builtIn: false }
}

function definitionToNewTask(node: TemplateTaskDefinition): NewTaskNode {
  return {
    title: node.title,
    description: node.description,
    priority: node.priority,
    blockDeep: node.blockDeep,
    acceptanceCriteria: node.acceptanceCriteria.map((criterion) => ({
      content: criterion.content,
      requireManualReview: criterion.requireManualReview
    })),
    children: node.children.map(definitionToNewTask)
  }
}

export class TemplatesService {
  constructor(private readonly ctx: CoreContext) {}

  list(input: ListTemplatesInput = {}): PageResult<TaskTemplate> {
    const conditions: SQL[] = []
    const cursor = decodeListCursor(input.cursor)
    if (cursor) {
      const condition = or(
        lt(taskTemplates.updatedAt, cursor.createdAt),
        and(eq(taskTemplates.updatedAt, cursor.createdAt), lt(taskTemplates.id, cursor.id))
      )
      if (condition) conditions.push(condition)
    }
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 100)
    const rows = this.ctx.db
      .select()
      .from(taskTemplates)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(taskTemplates.updatedAt), desc(taskTemplates.id))
      .limit(limit + 1)
      .all()
    const hasMore = rows.length > limit
    const page = rows.slice(0, limit)
    const last = page[page.length - 1]
    return {
      items: [
        ...(cursor ? [] : BUILT_IN_TEMPLATES),
        ...page.map(definitionToDto)
      ],
      nextCursor:
        hasMore && last
          ? encodeListCursor({ createdAt: last.updatedAt, id: last.id })
          : null
    }
  }

  get(templateId: string): TaskTemplate {
    const builtIn = builtInTemplate(templateId)
    if (builtIn) return builtIn
    const row = this.ctx.db
      .select()
      .from(taskTemplates)
      .where(eq(taskTemplates.id, templateId))
      .get()
    if (!row) throw new FlowTaskError('NOT_FOUND', '模板不存在')
    return definitionToDto(row)
  }

  createFromTask(input: CreateTemplateFromTaskInput, wc: WriteContext): TaskTemplate {
    assertUiOnly(wc)
    return this.ctx.runWrite(() => {
      const root = getTaskOrThrow(this.ctx, input.taskId)
      const build = (taskId: string): TemplateTaskDefinition => {
        const task = getTaskOrThrow(this.ctx, taskId)
        const criteria: AcceptanceCriterion[] = getCriteriaForTask(this.ctx, taskId)
        return {
          title: task.title,
          description: task.description,
          priority: task.priority,
          blockDeep: task.blockDeep,
          acceptanceCriteria: criteria.map((criterion) => ({
            content: criterion.content,
            requireManualReview: criterion.requireManualReview
          })),
          children: childrenOf(this.ctx, taskId).map((child) => build(child.id))
        }
      }
      const definition = TemplateTaskDefinitionSchema.parse(build(root.id))
      const id = newId()
      const now = this.ctx.nowIso()
      this.ctx.db
        .insert(taskTemplates)
        .values({
          id,
          name: input.name.trim(),
          description: input.description ?? '',
          definition,
          createdAt: now,
          updatedAt: now
        })
        .run()
      const dto = this.get(id)
      writeAudit(this.ctx, {
        entityType: 'template',
        entityId: id,
        action: 'template.create',
        summary: `从任务「${root.title}」保存模板「${dto.name}」（${dto.nodeCount} 个节点）`,
        before: null,
        after: dto,
        wc
      })
      this.ctx.emitEvent('templates.changed', 'template.create', wc.source, id)
      return dto
    })
  }

  update(input: UpdateTemplateInput, wc: WriteContext): TaskTemplate {
    assertUiOnly(wc)
    if (isBuiltInTemplateId(input.templateId)) {
      throw new FlowTaskError('FORBIDDEN', '内置模板为只读，不能修改')
    }
    return this.ctx.runWrite(() => {
      const row = this.ctx.db
        .select()
        .from(taskTemplates)
        .where(eq(taskTemplates.id, input.templateId))
        .get()
      if (!row) throw new FlowTaskError('NOT_FOUND', '模板不存在')
      const before = definitionToDto(row)
      const changed = input.name !== undefined || input.description !== undefined
      if (!changed) throw new FlowTaskError('VALIDATION_FAILED', '至少需要修改一个字段')
      this.ctx.db
        .update(taskTemplates)
        .set({
          name: input.name?.trim() ?? row.name,
          description: input.description ?? row.description,
          updatedAt: this.ctx.nowIso()
        })
        .where(eq(taskTemplates.id, row.id))
        .run()
      const after = this.get(row.id)
      writeAudit(this.ctx, {
        entityType: 'template',
        entityId: row.id,
        action: 'template.update',
        summary: `修改模板「${before.name}」`,
        before,
        after,
        wc
      })
      this.ctx.emitEvent('templates.changed', 'template.update', wc.source, row.id)
      return after
    })
  }

  delete(templateId: string, wc: WriteContext): void {
    assertUiOnly(wc)
    if (isBuiltInTemplateId(templateId)) {
      throw new FlowTaskError('FORBIDDEN', '内置模板为只读，不能删除')
    }
    this.ctx.runWrite(() => {
      const row = this.ctx.db
        .select()
        .from(taskTemplates)
        .where(eq(taskTemplates.id, templateId))
        .get()
      if (!row) throw new FlowTaskError('NOT_FOUND', '模板不存在')
      const before = definitionToDto(row)
      this.ctx.db.delete(taskTemplates).where(eq(taskTemplates.id, templateId)).run()
      writeAudit(this.ctx, {
        entityType: 'template',
        entityId: templateId,
        action: 'template.delete',
        summary: `删除模板「${row.name}」`,
        before,
        after: null,
        wc
      })
      this.ctx.emitEvent('templates.changed', 'template.delete', wc.source, templateId)
    })
  }

  apply(input: ApplyTemplateInput, wc: WriteContext): TemplateApplicationResult {
    assertUiOnly(wc)
    return this.ctx.runWrite(() => {
      const template = this.get(input.templateId)
      const parentId = input.parentTaskId ?? null
      if (parentId) getTaskOrThrow(this.ctx, parentId)
      const nodes = definitionToNewTask(template.definition)
      const created = insertTaskTree(this.ctx, parentId, [nodes])
      const after = buildTaskSnapshots(this.ctx, created.createdTaskIds)
      writeTaskAudit(this.ctx, {
        action: 'template.apply',
        entityId: created.rootTaskIds[0] ?? 'template',
        summary: `应用模板「${template.name}」新建 ${created.createdTaskIds.length} 个任务`,
        before: [],
        after,
        wc
      })
      this.ctx.emitEvent(
        'tasks.changed',
        'template.apply',
        wc.source,
        created.rootTaskIds[0],
        created.createdTaskIds
      )
      return {
        templateId: template.id,
        rootTaskIds: created.rootTaskIds,
        createdTaskIds: created.createdTaskIds
      }
    })
  }
}
