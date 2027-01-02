import path from 'node:path'
import type { ArtifactType } from './types'

export type CandidateOperation = 'changed' | 'deleted'

export interface PendingToolCall {
  callId: string
  name: string
  arguments: Record<string, unknown>
  seq: number
  turn?: number
  step?: number
}

export interface ArtifactCandidate {
  sessionId: string
  rawPath?: string
  virtualResourceId?: string
  operation: CandidateOperation
  name: string
  typeHint?: ArtifactType
  sourceEventSeq: number
  callSeq: number
  toolCallId: string
  toolName: string
  turn?: number
  step?: number
  confidence: 'verified' | 'correlated' | 'unverified'
  evidence: Record<string, unknown>
  metadata: Record<string, unknown>
  moveFrom?: string
  moveTo?: string
  external?: boolean
}

export interface ToolResultEventLike {
  type: string
  seq: number
  time: number
  data: unknown
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {}
}

export function parseToolArguments(value: unknown): Record<string, unknown> | undefined {
  if (isRecord(value)) return value
  if (typeof value !== 'string' || value.trim().length === 0) return undefined
  try {
    const parsed = JSON.parse(value) as unknown
    return isRecord(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

export function pendingCallFromEvent(event: ToolResultEventLike): PendingToolCall | undefined {
  if (event.type !== 'tool/call') return undefined
  const data = asRecord(event.data)
  const callId = asString(data.callId)
  const name = asString(data.name)
  if (!callId || !name) return undefined
  const args = parseToolArguments(data.arguments)
  if (!args) return undefined
  return {
    callId,
    name,
    arguments: args,
    seq: event.seq,
    ...(asNumber(data.turn) !== undefined ? { turn: asNumber(data.turn) } : {}),
    ...(asNumber(data.step) !== undefined ? { step: asNumber(data.step) } : {})
  }
}

export function resultCallId(event: ToolResultEventLike): string | undefined {
  if (event.type !== 'tool/result') return undefined
  const data = asRecord(event.data)
  const message = asRecord(data.message)
  const source = asRecord(message.source)
  return asString(data.callId) ?? asString(data.callID) ?? asString(message.toolCallId) ??
    asString(source.callId) ?? asString(source.toolCallId)
}

export function isSuccessfulToolResult(event: ToolResultEventLike): boolean {
  const data = asRecord(event.data)
  const message = asRecord(data.message)
  if (message.isError === true) return false
  if (data.isError === true) return false
  if (asString(data.error)) return false
  if (asString(message.error)) return false
  return true
}

function basename(input: string): string {
  const normalized = input.replace(/\\/g, '/')
  const value = path.posix.basename(normalized)
  return value || 'artifact'
}

interface PatchEntry {
  operation: 'add' | 'update' | 'delete'
  filePath: string
  moveTo?: string
}

export function parseApplyPatch(input: string): PatchEntry[] {
  const entries: PatchEntry[] = []
  let current: PatchEntry | undefined
  for (const rawLine of input.split(/\r?\n/)) {
    const line = rawLine.trim()
    const add = /^\*\*\* Add File:\s*(.+)$/.exec(line)
    if (add) {
      current = { operation: 'add', filePath: add[1]!.trim() }
      entries.push(current)
      continue
    }
    const update = /^\*\*\* Update File:\s*(.+)$/.exec(line)
    if (update) {
      current = { operation: 'update', filePath: update[1]!.trim() }
      entries.push(current)
      continue
    }
    const remove = /^\*\*\* Delete File:\s*(.+)$/.exec(line)
    if (remove) {
      current = { operation: 'delete', filePath: remove[1]!.trim() }
      entries.push(current)
      continue
    }
    const move = /^\*\*\* Move to:\s*(.+)$/.exec(line)
    if (move && current && current.operation === 'update') {
      current.moveTo = move[1]!.trim()
      continue
    }
    if (line === '*** End Patch') current = undefined
  }
  return entries.filter((entry) => entry.filePath.length > 0)
}

function candidate(
  sessionId: string,
  call: PendingToolCall,
  result: ToolResultEventLike,
  input: {
    rawPath?: string
    virtualResourceId?: string
    operation: CandidateOperation
    name?: string
    typeHint?: ArtifactType
    metadata?: Record<string, unknown>
    moveFrom?: string
    moveTo?: string
  }
): ArtifactCandidate {
  const turn = call.turn ?? asNumber(asRecord(result.data).turn)
  const step = call.step ?? asNumber(asRecord(result.data).step)
  return {
    sessionId,
    ...(input.rawPath ? { rawPath: input.rawPath } : {}),
    ...(input.virtualResourceId ? { virtualResourceId: input.virtualResourceId } : {}),
    operation: input.operation,
    name: input.name ?? basename(input.rawPath ?? input.virtualResourceId ?? 'artifact'),
    ...(input.typeHint ? { typeHint: input.typeHint } : {}),
    sourceEventSeq: result.seq,
    callSeq: call.seq,
    toolCallId: call.callId,
    toolName: call.name,
    ...(turn !== undefined ? { turn } : {}),
    ...(step !== undefined ? { step } : {}),
    confidence: 'verified',
    evidence: {
      toolName: call.name,
      callId: call.callId,
      callSeq: call.seq,
      resultSeq: result.seq,
      ...(turn !== undefined ? { turn } : {}),
      ...(step !== undefined ? { step } : {})
    },
    metadata: {
      sourceTool: call.name,
      declaredOperation: input.operation,
      ...(input.metadata ?? {})
    },
    ...(input.moveFrom ? { moveFrom: input.moveFrom } : {}),
    ...(input.moveTo ? { moveTo: input.moveTo } : {})
  }
}

export function extractToolCandidates(
  sessionId: string,
  call: PendingToolCall,
  result: ToolResultEventLike
): ArtifactCandidate[] {
  if (!isSuccessfulToolResult(result)) return []
  if (call.name === 'write' || call.name === 'edit') {
    const filePath = asString(call.arguments.file_path)
    if (!filePath) return []
    return [candidate(sessionId, call, result, { rawPath: filePath, operation: 'changed' })]
  }
  if (call.name === 'apply_patch') {
    const input = asString(call.arguments.input)
    if (!input) return []
    const output: ArtifactCandidate[] = []
    for (const entry of parseApplyPatch(input)) {
      if (entry.operation === 'delete') {
        output.push(candidate(sessionId, call, result, {
          rawPath: entry.filePath,
          operation: 'deleted',
          metadata: { patchOperation: 'delete' }
        }))
        continue
      }
      if (entry.operation === 'update' && entry.moveTo) {
        output.push(candidate(sessionId, call, result, {
          rawPath: entry.moveTo,
          operation: 'changed',
          moveFrom: entry.filePath,
          moveTo: entry.moveTo,
          metadata: { patchOperation: 'move' }
        }))
        output.push(candidate(sessionId, call, result, {
          rawPath: entry.filePath,
          operation: 'deleted',
          metadata: { patchOperation: 'move-source' }
        }))
        continue
      }
      output.push(candidate(sessionId, call, result, {
        rawPath: entry.filePath,
        operation: 'changed',
        metadata: { patchOperation: entry.operation }
      }))
    }
    return output
  }
  return []
}

export function virtualCandidate(
  sessionId: string,
  call: PendingToolCall,
  result: ToolResultEventLike,
  input: {
    resourceId: string
    name: string
    typeHint: ArtifactType
    metadata?: Record<string, unknown>
  }
): ArtifactCandidate {
  return candidate(sessionId, call, result, {
    virtualResourceId: input.resourceId,
    operation: 'changed',
    name: input.name,
    typeHint: input.typeHint,
    metadata: input.metadata
  })
}
