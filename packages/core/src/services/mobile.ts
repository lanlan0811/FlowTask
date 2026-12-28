import { eq } from 'drizzle-orm'
import { z } from 'zod'
import type { AuditLog, WriteContext } from '@flowtask/contracts'
import type { CoreContext } from '../context'
import { auditLogs } from '../db/schema'
import { FlowTaskError } from '../errors'
import { auditRowToDto, writeAudit } from './shared'

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

const MobileDeviceActorSchema = z
  .object({
    deviceId: z.string().uuid(),
    deviceName: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .refine((value) => !hasControlCharacters(value))
  })
  .strict()

const MobileAuditInputSchema = z
  .object({
    actor: MobileDeviceActorSchema,
    action: z.string().regex(/^[a-z][a-z0-9._-]{0,99}$/),
    entityType: z.string().regex(/^[a-z][a-z0-9._-]{0,63}$/),
    entityId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/),
    summary: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .refine((value) => !hasControlCharacters(value))
  })
  .strict()

export type MobileDeviceActor = z.infer<typeof MobileDeviceActorSchema>
export type MobileAuditInput = z.infer<typeof MobileAuditInputSchema>

function parseStrict<T>(schema: z.ZodType<T>, value: unknown, message: string): T {
  try {
    return schema.parse(value)
  } catch {
    // 不把 Zod 原始错误/客户端输入回显到错误消息中。
    throw new FlowTaskError('VALIDATION_FAILED', message)
  }
}

/**
 * 移动端可信门面。
 *
 * - source=mobile、actor（设备显示名）、deviceId 一律由 Core 构造，输入中的
 *   source/actor/deviceId 等额外字段会被严格 Schema 拒绝。
 * - 业务写方法（M2 起）必须只接受 createWriteContext 返回的 WriteContext。
 * - recordAudit 不接收 before/after，避免调用方把 Token、请求体或私钥写入审计。
 */
export class MobileService {
  constructor(private readonly ctx: CoreContext) {}

  createWriteContext(input: MobileDeviceActor): WriteContext {
    const actor = parseStrict(MobileDeviceActorSchema, input, '移动设备身份无效')
    return {
      source: 'mobile',
      actor: actor.deviceName,
      deviceId: actor.deviceId
    }
  }

  recordAudit(input: MobileAuditInput): AuditLog {
    const parsed = parseStrict(MobileAuditInputSchema, input, '移动审计输入无效')
    const wc = this.createWriteContext(parsed.actor)
    const logId = this.ctx.runWrite(() =>
      writeAudit(this.ctx, {
        entityType: parsed.entityType,
        entityId: parsed.entityId,
        action: parsed.action,
        summary: parsed.summary,
        before: null,
        after: null,
        wc
      })
    )
    const row = this.ctx.db.select().from(auditLogs).where(eq(auditLogs.id, logId)).get()
    if (!row) throw new FlowTaskError('INTERNAL_ERROR', '移动审计记录未保存')
    return auditRowToDto(row)
  }
}
