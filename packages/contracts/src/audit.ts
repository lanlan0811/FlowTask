import { z } from 'zod'
import { AcceptanceCriterionSchema } from './acceptance'
import { IssueSummarySchema } from './issue'
import { TaskSchema } from './task'
import { UUIDSchema } from './common'

/**
 * 聚合快照是任务回滚的最小单位：任务行 + 验收标准 + 依赖 + 问题及其标准。
 * 证据、Git 提交、验收提交、问题验证记录与日志不参与回滚。
 */
// 旧审计快照没有 revision：仅历史快照 JSON 解析时回填为 1，在线任务/问题 DTO 始终要求真实修订号。
const TaskSnapshotSchema = TaskSchema.extend({
  revision: z.number().int().min(1).default(1)
})
const IssueSnapshotSummarySchema = IssueSummarySchema.extend({
  revision: z.number().int().min(1).default(1)
})

export const TaskAggregateSnapshotSchema = z.object({
  task: TaskSnapshotSchema,
  criteria: z.array(AcceptanceCriterionSchema),
  issues: z.array(IssueSnapshotSummarySchema),
  dependsOnTaskIds: z.array(UUIDSchema)
})
export type TaskAggregateSnapshot = z.infer<typeof TaskAggregateSnapshotSchema>

export const TaskSnapshotsPayloadSchema = z.object({
  version: z.literal(1),
  tasks: z.array(TaskAggregateSnapshotSchema)
})
export type TaskSnapshotsPayload = z.infer<typeof TaskSnapshotsPayloadSchema>

export function isTaskSnapshotsPayload(value: unknown): value is TaskSnapshotsPayload {
  const parsed = TaskSnapshotsPayloadSchema.safeParse(value)
  return parsed.success
}
