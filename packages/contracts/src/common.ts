import { z } from 'zod'

export const SOURCES = ['ui', 'rest', 'mcp', 'fcvm'] as const
export const SourceSchema = z.enum(SOURCES)
export type Source = z.infer<typeof SourceSchema>

export const ERROR_CODES = [
  'VALIDATION_FAILED',
  'NOT_FOUND',
  'STATE_CONFLICT',
  'DEPENDENCY_CYCLE',
  'DEPENDENCY_INVALID',
  'MANUAL_REVIEW_FORBIDDEN',
  'VERSION_NOT_FINALIZED',
  'ALREADY_EXISTS',
  'ROLLBACK_CONFLICT',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'BODY_TOO_LARGE',
  'RESULT_TOO_LARGE',
  'RATE_LIMITED',
  'INTERNAL_ERROR'
] as const
export const ErrorCodeSchema = z.enum(ERROR_CODES)
export type ErrorCode = z.infer<typeof ErrorCodeSchema>

export interface ErrorEnvelope {
  error: {
    code: ErrorCode
    message: string
    details?: unknown
  }
}

export const UUIDSchema = z.string().uuid()
export type Uuid = string

export const ISODateTimeSchema = z
  .string()
  .max(64)
  .refine((value) => !Number.isNaN(Date.parse(value)), { message: '必须是合法的 ISO 日期时间' })
export type ISODateTime = string

export const CursorSchema = z.string().max(1000)
export const LimitSchema = z.number().int().min(1).max(100)

export const PaginationInputSchema = z.object({
  cursor: CursorSchema.optional(),
  limit: LimitSchema.optional()
})

export interface PageResult<T> {
  items: T[]
  nextCursor: string | null
}

export function encodeCursor(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
}

export function decodeCursor<T>(cursor: string): T | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    return parsed as T
  } catch {
    return null
  }
}

export type WriteContext = {
  source: Source
  actor?: string
}

export function makeWriteContext(source: Source, actor?: string): WriteContext {
  return { source, actor }
}

export interface DomainEvent {
  type:
    | 'tasks.changed'
    | 'issues.changed'
    | 'evidence.changed'
    | 'git.changed'
    | 'brainstorms.changed'
    | 'templates.changed'
    | 'logs.changed'
    | 'settings.changed'
    | 'cognitive.changed'
  action: string
  entityId?: string
  source: Source
  createdAt: string
}
