import { and, desc, eq, gte, like, lt, lte, or, type SQL } from 'drizzle-orm'
import {
  type AuditLog,
  type AuditLogPage,
  type IntegrationLogPage,
  type ListAuditLogsInput,
  type ListIntegrationLogsInput,
  type ListNotificationLogsInput,
  type NotificationLogPage,
  type RollbackPreview,
  type RollbackResult,
  type Source,
  type WriteContext
} from '@flowtask/contracts'
import type { CoreContext } from '../context'
import { FlowTaskError } from '../errors'
import { auditLogs, integrationLogs, notificationLogs } from '../db/schema'
import { decodeListCursor, encodeListCursor, newId, normalizeIsoDate, summarizeJson, truncate } from '../util'
import { assertAuditWriteContext, auditRowToDto, actorOf } from './shared'
import { analyzeRollback, applyRollback } from './rollback'

export interface IntegrationLogInput {
  kind: 'rest' | 'mcp'
  toolOrRoute: string
  client: string
  durationMs: number
  ok: boolean
  errorCode?: string | null
  requestSummary: string
}

export class LogsService {
  constructor(private readonly ctx: CoreContext) {}

  audit(input: ListAuditLogsInput = {}): AuditLogPage {
    const conditions: SQL[] = []
    if (input.entityType) conditions.push(eq(auditLogs.entityType, input.entityType))
    if (input.entityId) conditions.push(eq(auditLogs.entityId, input.entityId))
    if (input.action) conditions.push(eq(auditLogs.action, input.action))
    if (input.source) conditions.push(eq(auditLogs.source, input.source))
    const from = normalizeIsoDate(input.from ?? null)
    const to = normalizeIsoDate(input.to ?? null)
    if (from) conditions.push(gte(auditLogs.createdAt, from))
    if (to) conditions.push(lte(auditLogs.createdAt, to))
    const cursor = decodeListCursor(input.cursor)
    if (cursor) {
      const condition = or(
        lt(auditLogs.createdAt, cursor.createdAt),
        and(eq(auditLogs.createdAt, cursor.createdAt), lt(auditLogs.id, cursor.id))
      )
      if (condition) conditions.push(condition)
    }
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 100)
    const rows = this.ctx.db
      .select()
      .from(auditLogs)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(limit + 1)
      .all()
    const hasMore = rows.length > limit
    const page = rows.slice(0, limit)
    const last = page[page.length - 1]
    const items = page.map(auditRowToDto)
    if (input.summaryOnly) {
      for (const item of items) {
        item.before = null
        item.after = null
      }
    }
    return {
      items,
      nextCursor:
        hasMore && last
          ? encodeListCursor({ createdAt: last.createdAt, id: last.id })
          : null
    }
  }

  auditDetail(logId: string): AuditLog {
    const row = this.ctx.db.select().from(auditLogs).where(eq(auditLogs.id, logId)).get()
    if (!row) throw new FlowTaskError('NOT_FOUND', '操作日志不存在')
    return auditRowToDto(row)
  }

  integrations(input: ListIntegrationLogsInput = {}): IntegrationLogPage {
    const conditions: SQL[] = []
    if (input.kind) conditions.push(eq(integrationLogs.kind, input.kind))
    if (input.ok !== undefined) conditions.push(eq(integrationLogs.ok, input.ok))
    if (input.toolOrRoute?.trim()) {
      conditions.push(like(integrationLogs.toolOrRoute, `%${input.toolOrRoute.trim()}%`))
    }
    if (input.client?.trim()) {
      conditions.push(like(integrationLogs.client, `%${input.client.trim()}%`))
    }
    const from = normalizeIsoDate(input.from ?? null)
    const to = normalizeIsoDate(input.to ?? null)
    if (from) conditions.push(gte(integrationLogs.createdAt, from))
    if (to) conditions.push(lte(integrationLogs.createdAt, to))
    const cursor = decodeListCursor(input.cursor)
    if (cursor) {
      const condition = or(
        lt(integrationLogs.createdAt, cursor.createdAt),
        and(eq(integrationLogs.createdAt, cursor.createdAt), lt(integrationLogs.id, cursor.id))
      )
      if (condition) conditions.push(condition)
    }
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 100)
    const rows = this.ctx.db
      .select()
      .from(integrationLogs)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(integrationLogs.createdAt), desc(integrationLogs.id))
      .limit(limit + 1)
      .all()
    const hasMore = rows.length > limit
    const page = rows.slice(0, limit)
    const last = page[page.length - 1]
    return {
      items: page.map((row) => ({
        ...row,
        errorCode: row.errorCode as IntegrationLogPage['items'][number]['errorCode']
      })),
      nextCursor:
        hasMore && last
          ? encodeListCursor({ createdAt: last.createdAt, id: last.id })
          : null
    }
  }

  notifications(input: ListNotificationLogsInput = {}): NotificationLogPage {
    const conditions: SQL[] = []
    if (input.taskId) conditions.push(eq(notificationLogs.taskId, input.taskId))
    if (input.kind) conditions.push(eq(notificationLogs.kind, input.kind))
    const cursor = decodeListCursor(input.cursor)
    if (cursor) {
      const condition = or(
        lt(notificationLogs.firedAt, cursor.createdAt),
        and(
          eq(notificationLogs.firedAt, cursor.createdAt),
          lt(notificationLogs.id, cursor.id)
        )
      )
      if (condition) conditions.push(condition)
    }
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 100)
    const rows = this.ctx.db
      .select()
      .from(notificationLogs)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(notificationLogs.firedAt), desc(notificationLogs.id))
      .limit(limit + 1)
      .all()
    const hasMore = rows.length > limit
    const page = rows.slice(0, limit)
    const last = page[page.length - 1]
    return {
      items: page.map((row) => ({
        ...row,
        kind: row.kind as NotificationLogPage['items'][number]['kind']
      })),
      nextCursor:
        hasMore && last
          ? encodeListCursor({ createdAt: last.firedAt, id: last.id })
          : null
    }
  }

  recordIntegration(input: IntegrationLogInput): void {
    this.ctx.runWrite(() => {
      this.ctx.db
        .insert(integrationLogs)
        .values({
          id: newId(),
          kind: input.kind,
          toolOrRoute: truncate(input.toolOrRoute || 'unknown', 500),
          client: truncate(input.client || 'unknown', 200),
          durationMs: Math.max(0, Math.trunc(input.durationMs)),
          ok: input.ok,
          errorCode: input.errorCode ? truncate(input.errorCode, 100) : null,
          requestSummary: truncate(input.requestSummary || '', 2000),
          createdAt: this.ctx.nowIso()
        })
        .run()
      this.ctx.emitEvent('logs.changed', 'integration.record', 'rest')
    })
  }

  previewRollback(logId: string): RollbackPreview {
    const log = this.auditDetail(logId)
    const analysis = analyzeRollback(this.ctx, log)
    return {
      logId,
      action: log.action,
      summary: log.summary,
      canRollback: analysis.canRollback,
      conflicts: analysis.conflicts,
      warnings: analysis.warnings,
      changes: analysis.changes
    }
  }

  rollback(logId: string, wc: WriteContext): RollbackResult {
    const log = this.auditDetail(logId)
    return applyRollback(this.ctx, log, wc)
  }

  writeSettingsAudit(
    action: string,
    summary: string,
    before: unknown,
    after: unknown,
    wc: WriteContext
  ): void {
    this.ctx.runWrite(() => {
      assertAuditWriteContext(wc)
      this.ctx.db
        .insert(auditLogs)
        .values({
          id: newId(),
          entityType: 'settings',
          entityId: 'config',
          action,
          source: wc.source,
          actor: actorOf(wc),
          deviceId: wc.source === 'mobile' ? wc.deviceId ?? null : null,
          before,
          after,
          summary,
          createdAt: this.ctx.nowIso()
        })
        .run()
      this.ctx.emitEvent('logs.changed', action, wc.source, 'config')
    })
  }
}

export function summarizeIntegrationRequest(value: unknown): string {
  return summarizeJson(value, 1000)
}

export type { Source }
