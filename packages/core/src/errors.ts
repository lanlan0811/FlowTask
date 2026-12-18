import type { ErrorCode } from '@flowtask/contracts'

export class FlowTaskError extends Error {
  readonly code: ErrorCode
  readonly details?: unknown

  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message)
    this.name = 'FlowTaskError'
    this.code = code
    this.details = details
  }
}

export function fail(code: ErrorCode, message: string, details?: unknown): never {
  throw new FlowTaskError(code, message, details)
}

export function isFlowTaskError(error: unknown): error is FlowTaskError {
  return error instanceof FlowTaskError
}
