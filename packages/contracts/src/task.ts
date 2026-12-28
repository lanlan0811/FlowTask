import { z } from 'zod'
import { AcceptanceCriterionSeedSchema } from './acceptance'
import { CursorSchema, ISODateTimeSchema, LimitSchema, UUIDSchema } from './common'
import { IssueSeveritySchema } from './issue'

export const TASK_STATUSES = ['pending', 'in_progress', 'completed', 'cancelled'] as const
export const TaskStatusSchema = z.enum(TASK_STATUSES)
export type TaskStatus = z.infer<typeof TaskStatusSchema>

export const TASK_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const
export const TaskPrioritySchema = z.enum(TASK_PRIORITIES)
export type TaskPriority = z.infer<typeof TaskPrioritySchema>

export const TaskSchema = z.object({
  id: UUIDSchema,
  parentId: UUIDSchema.nullable(),
  title: z.string(),
  description: z.string(),
  status: TaskStatusSchema,
  priority: TaskPrioritySchema,
  dueAt: ISODateTimeSchema.nullable(),
  blockDeep: z.boolean(),
  position: z.number().int(),
  tags: z.array(z.string()),
  startedAt: ISODateTimeSchema.nullable(),
  completedAt: ISODateTimeSchema.nullable(),
  // 旧任务与历史审计快照没有进度字段，解析时统一补为 null。
  progressPercent: z.number().int().min(0).max(100).nullable().default(null),
  progressNote: z.string().max(500).nullable().default(null),
  progressUpdatedAt: ISODateTimeSchema.nullable().default(null),
  createdAt: ISODateTimeSchema,
  updatedAt: ISODateTimeSchema,
  /** 真实持久的任务修订号；初始 1，同一事务内随任务自身字段成功写入递增。 */
  revision: z.number().int().min(1)
})
export type Task = z.infer<typeof TaskSchema>

export interface TaskTreeNode extends Task {
  children: TaskTreeNode[]
}

export const TaskTreeNodeSchema: z.ZodType<TaskTreeNode> = TaskSchema.extend({
  children: z.lazy(() => z.array(TaskTreeNodeSchema))
})

export interface TaskDetail {
  task: Task
  parent: Task | null
  children: Task[]
  criteria: Array<import('./acceptance').AcceptanceCriterion>
  dependsOn: Task[]
  dependents: Task[]
  issues: Array<import('./issue').IssueDetail>
  evidence: Array<import('./evidence').Evidence>
  gitRepo: import('./git').GitRepo | null
  gitCommits: Array<import('./git').GitCommit>
  acceptanceSubmissions: Array<import('./acceptance').AcceptanceSubmission>
  auditLogs: Array<import('./logs').AuditLog>
  brainstormSources?: Array<import('./brainstorm').BrainstormTaskSource>
}

export interface NextTaskResult {
  task: Task
  path: Task[]
}

export const CreateTaskInputSchema = z.object({
  title: z.string().trim().min(1).max(500),
  parentId: UUIDSchema.nullable().optional(),
  description: z.string().max(20000).optional(),
  priority: TaskPrioritySchema.optional(),
  dueAt: ISODateTimeSchema.nullable().optional(),
  blockDeep: z.boolean().optional(),
  tags: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
  acceptanceCriteria: z.array(AcceptanceCriterionSeedSchema).max(100).optional(),
  position: z.number().int().min(0).optional()
})
export type CreateTaskInput = z.infer<typeof CreateTaskInputSchema>

export const UpdateTaskInputSchema = z
  .object({
    taskId: UUIDSchema,
    title: z.string().trim().min(1).max(500).optional(),
    description: z.string().max(20000).optional(),
    priority: TaskPrioritySchema.optional(),
    dueAt: ISODateTimeSchema.nullable().optional(),
    blockDeep: z.boolean().optional(),
    tags: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
    status: TaskStatusSchema.optional()
  })
  .refine(
    (value) =>
      value.title !== undefined ||
      value.description !== undefined ||
      value.priority !== undefined ||
      value.dueAt !== undefined ||
      value.blockDeep !== undefined ||
      value.tags !== undefined ||
      value.status !== undefined,
    { message: '至少需要修改一个字段' }
  )
export type UpdateTaskInput = z.infer<typeof UpdateTaskInputSchema>

export const ReportTaskProgressInputSchema = z.object({
  taskId: UUIDSchema,
  percent: z
    .number()
    .int()
    .min(0)
    .max(99, '执行中进度为 0–99；100 仅在任务完成时由系统写入'),
  note: z.string().trim().min(1).max(500)
})
export type ReportTaskProgressInput = z.infer<typeof ReportTaskProgressInputSchema>

export const MoveTaskInputSchema = z.object({
  taskId: UUIDSchema,
  parentId: UUIDSchema.nullable(),
  position: z.number().int().min(0).optional()
})
export type MoveTaskInput = z.infer<typeof MoveTaskInputSchema>

export const SetDependenciesInputSchema = z.object({
  taskId: UUIDSchema,
  dependsOnTaskIds: z.array(UUIDSchema).max(200)
})
export type SetDependenciesInput = z.infer<typeof SetDependenciesInputSchema>

export const ListTasksInputSchema = z.object({
  status: TaskStatusSchema.optional(),
  priority: TaskPrioritySchema.optional(),
  parentId: UUIDSchema.optional(),
  rootOnly: z.boolean().optional(),
  search: z.string().max(200).optional(),
  tag: z.string().max(50).optional(),
  dueBefore: ISODateTimeSchema.optional(),
  cursor: CursorSchema.optional(),
  limit: LimitSchema.optional()
})
export type ListTasksInput = z.infer<typeof ListTasksInputSchema>

export const TreeQuerySchema = z.object({
  rootTaskId: UUIDSchema.optional(),
  maxDepth: z.number().int().min(1).max(100).optional()
})
export type TreeQuery = z.infer<typeof TreeQuerySchema>

export const NextTaskInputSchema = z.object({
  rootTaskId: UUIDSchema.optional()
})
export type NextTaskInput = z.infer<typeof NextTaskInputSchema>

export const TaskIdInputSchema = z.object({ taskId: UUIDSchema })
export type TaskIdInput = z.infer<typeof TaskIdInputSchema>

export const DeleteTaskInputSchema = z.object({
  taskId: UUIDSchema,
  cascade: z.boolean().optional()
})
export type DeleteTaskInput = z.infer<typeof DeleteTaskInputSchema>

export interface TaskListResult {
  items: Task[]
  nextCursor: string | null
}

export interface TaskDeleteResult {
  deletedTaskIds: string[]
}

// Re-exported here so API filters can validate the full issue filter vocabulary.
export const TaskIssueSeveritySchema = IssueSeveritySchema
