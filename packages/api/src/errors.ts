import { z } from 'zod'
import type { ErrorCode, ErrorEnvelope } from '@flowtask/contracts'
import { FlowTaskError } from '@flowtask/core'

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  VALIDATION_FAILED: 400,
  NOT_FOUND: 404,
  STATE_CONFLICT: 409,
  REVISION_CONFLICT: 409,
  IDEMPOTENCY_CONFLICT: 409,
  DEPENDENCY_CYCLE: 409,
  DEPENDENCY_INVALID: 400,
  MANUAL_REVIEW_FORBIDDEN: 403,
  VERSION_NOT_FINALIZED: 409,
  ALREADY_EXISTS: 409,
  ROLLBACK_CONFLICT: 409,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  BODY_TOO_LARGE: 413,
  RESULT_TOO_LARGE: 413,
  RATE_LIMITED: 429,
  CONCURRENT_CALL_REJECTED: 429,
  DELIVERY_GATE_REQUIRED: 409,
  DELIVERY_GATE_STALE: 409,
  DELIVERY_GATE_FORBIDDEN: 403,
  DELIVERY_GATE_IDEMPOTENCY_CONFLICT: 409,
  INTERNAL_ERROR: 500
}

export function statusForCode(code: ErrorCode): number {
  return STATUS_BY_CODE[code] ?? 500
}

export function errorEnvelope(code: ErrorCode, message: string, details?: unknown): ErrorEnvelope {
  return details === undefined ? { error: { code, message } } : { error: { code, message, details } }
}

export function validationDetails(error: z.ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message
  }))
}

export function parse<T extends z.ZodType>(
  schema: T,
  data: unknown,
  label = '参数'
): z.infer<T> {
  const result = schema.safeParse(data)
  if (!result.success) {
    throw new FlowTaskError('VALIDATION_FAILED', `${label}校验失败`, {
      issues: validationDetails(result.error)
    })
  }
  return result.data
}

export function firstQueryValue(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (Array.isArray(value)) return firstQueryValue(value[0])
  return String(value)
}

export function optionalNumber(value: unknown, label: string): number | undefined {
  const raw = firstQueryValue(value)
  if (raw === undefined || raw === '') return undefined
  if (value !== undefined && typeof value === 'number') return value
  const parsed = Number(raw)
  if (!Number.isFinite(parsed)) {
    throw new FlowTaskError('VALIDATION_FAILED', `${label}必须是数字`)
  }
  return parsed
}

export function optionalBoolean(value: unknown, label: string): boolean | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'boolean') return value
  const raw = firstQueryValue(value)
  if (raw === 'true' || raw === '1') return true
  if (raw === 'false' || raw === '0') return false
  throw new FlowTaskError('VALIDATION_FAILED', `${label}必须是布尔值`)
}
