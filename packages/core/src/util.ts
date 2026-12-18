import { randomUUID } from 'node:crypto'
import { decodeCursor, encodeCursor } from '@flowtask/contracts'
import { FlowTaskError } from './errors'

export function newId(): string {
  return randomUUID()
}

export type CursorOrder = { createdAt: string; id: string }

export function encodeListCursor(value: CursorOrder): string {
  return encodeCursor(value)
}

export function decodeListCursor(cursor: string | undefined): CursorOrder | null {
  if (!cursor) return null
  const decoded = decodeCursor<CursorOrder>(cursor)
  if (
    !decoded ||
    typeof decoded.createdAt !== 'string' ||
    typeof decoded.id !== 'string' ||
    Number.isNaN(Date.parse(decoded.createdAt))
  ) {
    throw new FlowTaskError('VALIDATION_FAILED', '分页游标无效')
  }
  return decoded
}

export function clampLimit(limit: number | undefined, fallback: number, max = 100): number {
  return Math.min(Math.max(limit ?? fallback, 1), max)
}

export function normalizeIsoDate(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    throw new FlowTaskError('VALIDATION_FAILED', '时间格式无效')
  }
  return date.toISOString()
}

export function truncate(value: string, max: number): string {
  if (value.length <= max) return value
  return `${value.slice(0, max - 1)}…`
}

export function summarizeJson(value: unknown, max = 1000): string {
  let text: string
  try {
    text = JSON.stringify(value)
  } catch {
    text = String(value)
  }
  return truncate(text ?? 'null', max)
}

export function ensureNonEmpty(value: string, message: string): string {
  const trimmed = value.trim()
  if (!trimmed) throw new FlowTaskError('VALIDATION_FAILED', message)
  return trimmed
}

export function toSafeFileStem(value: string): string {
  const stem = value
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return stem.slice(0, 60) || 'file'
}
