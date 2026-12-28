import { z } from 'zod'
import { CursorSchema, ErrorCodeSchema, ISODateTimeSchema, LimitSchema, SourceSchema, UUIDSchema } from './common'

const auditFilterFields = {
  entityType: z.string().max(100).optional(),
  entityId: z.string().max(100).optional(),
  action: z.string().max(200).optional(),
  source: SourceSchema.optional(),
  from: ISODateTimeSchema.optional(),
  to: ISODateTimeSchema.optional()
}

export const ListAuditLogsInputSchema = z.object({
  ...auditFilterFields,
  /** Omit heavy before/after snapshots until the detail dialog opens. */
  summaryOnly: z.boolean().optional(),
  cursor: CursorSchema.optional(),
  limit: LimitSchema.optional()
})
export type ListAuditLogsInput = z.infer<typeof ListAuditLogsInputSchema>

export const AuditLogIdInputSchema = z.object({ logId: UUIDSchema })
export type AuditLogIdInput = z.infer<typeof AuditLogIdInputSchema>

export const AuditLogSchema = z.object({
  id: UUIDSchema,
  entityType: z.string(),
  entityId: z.string(),
  action: z.string(),
  source: SourceSchema,
  actor: z.string(),
  deviceId: UUIDSchema.nullable(),
  before: z.unknown().nullable(),
  after: z.unknown().nullable(),
  summary: z.string(),
  createdAt: ISODateTimeSchema,
  rollbackable: z.boolean()
})
export type AuditLog = z.infer<typeof AuditLogSchema>

export const AuditLogPageSchema = z.object({
  items: z.array(AuditLogSchema),
  nextCursor: z.string().nullable()
})
export type AuditLogPage = z.infer<typeof AuditLogPageSchema>

export const IntegrationLogSchema = z.object({
  id: UUIDSchema,
  kind: z.enum(['rest', 'mcp']),
  toolOrRoute: z.string(),
  client: z.string(),
  durationMs: z.number().int(),
  ok: z.boolean(),
  errorCode: ErrorCodeSchema.nullable(),
  requestSummary: z.string(),
  createdAt: ISODateTimeSchema
})
export type IntegrationLog = z.infer<typeof IntegrationLogSchema>

export const ListIntegrationLogsInputSchema = z.object({
  kind: z.enum(['rest', 'mcp']).optional(),
  ok: z.boolean().optional(),
  toolOrRoute: z.string().max(500).optional(),
  client: z.string().max(200).optional(),
  from: ISODateTimeSchema.optional(),
  to: ISODateTimeSchema.optional(),
  cursor: CursorSchema.optional(),
  limit: LimitSchema.optional()
})
export type ListIntegrationLogsInput = z.infer<typeof ListIntegrationLogsInputSchema>

export const IntegrationLogPageSchema = z.object({
  items: z.array(IntegrationLogSchema),
  nextCursor: z.string().nullable()
})
export type IntegrationLogPage = z.infer<typeof IntegrationLogPageSchema>

export const NOTIFICATION_LOG_KINDS = ['due', 'cognitive_escalation'] as const
export const NotificationLogKindSchema = z.enum(NOTIFICATION_LOG_KINDS)
export type NotificationLogKind = z.infer<typeof NotificationLogKindSchema>

export const NotificationLogSchema = z.object({
  id: UUIDSchema,
  taskId: UUIDSchema,
  sessionId: UUIDSchema.nullable(),
  kind: NotificationLogKindSchema,
  title: z.string().max(500),
  body: z.string().max(4000),
  dueAt: ISODateTimeSchema.nullable(),
  firedAt: ISODateTimeSchema,
  sourceEventId: z.string().max(200).nullable()
})
export type NotificationLog = z.infer<typeof NotificationLogSchema>

export const RecordCognitiveEscalationNotificationInputSchema = z.object({
  eventId: z.string().min(1).max(200),
  sessionId: UUIDSchema,
  taskId: UUIDSchema,
  title: z.string().min(1).max(500),
  body: z.string().max(4000)
})
export type RecordCognitiveEscalationNotificationInput = z.infer<
  typeof RecordCognitiveEscalationNotificationInputSchema
>

export const ListNotificationLogsInputSchema = z.object({
  taskId: UUIDSchema.optional(),
  kind: NotificationLogKindSchema.optional(),
  cursor: CursorSchema.optional(),
  limit: LimitSchema.optional()
})
export type ListNotificationLogsInput = z.infer<typeof ListNotificationLogsInputSchema>

export const NotificationLogPageSchema = z.object({
  items: z.array(NotificationLogSchema),
  nextCursor: z.string().nullable()
})
export type NotificationLogPage = z.infer<typeof NotificationLogPageSchema>

export const RollbackPreviewSchema = z.object({
  logId: UUIDSchema,
  action: z.string(),
  summary: z.string(),
  canRollback: z.boolean(),
  conflicts: z.array(z.string()),
  warnings: z.array(z.string()),
  changes: z.array(z.string())
})
export type RollbackPreview = z.infer<typeof RollbackPreviewSchema>

export const RollbackResultSchema = z.object({
  log: AuditLogSchema,
  restoredTaskIds: z.array(UUIDSchema),
  deletedTaskIds: z.array(UUIDSchema)
})
export type RollbackResult = z.infer<typeof RollbackResultSchema>
