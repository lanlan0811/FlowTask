import type { ArtifactNotification } from './artifact/types'

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue }

export type NodeKind =
  | 'session'
  | 'turn'
  | 'step'
  | 'user'
  | 'assistant'
  | 'attempt'
  | 'tool'
  | 'request'
  | 'subagent'
  | 'inherited'
  | 'error'
  | 'event'
  | 'unknown'

export type NodeStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'error'
  | 'aborted'
  | 'waiting'
  | 'info'

export type NodeProvenance = 'session' | 'runtime-linked' | 'runtime-only' | 'cache'

export interface SessionSummary {
  id: string
  title?: string
  createdAt: number
  cwd?: string
  parentSessionId?: string
  origin?: string
  delegationDepth?: number
  agentPreset?: string
  live: boolean
  lastSeq: number
  inheritedEventCount?: number
  turnCount: number
  stepCount: number
  status: NodeStatus
  updatedAt: number
  formatStatus?: 'current' | 'migration-required'
}

export interface ExecutionNode {
  id: string
  sessionId: string
  parentId: string | null
  kind: NodeKind
  label: string
  status: NodeStatus
  provenance: NodeProvenance
  replayable: boolean
  anchorSeq?: number
  logicalKey?: string
  turn?: number
  step?: number
  startedAt?: number
  endedAt?: number
  text?: string
  reasoning?: string
  toolName?: string
  callId?: string
  childSessionId?: string
  attemptId?: string
  error?: string
  replaced?: boolean
  seqs?: number[]
  meta?: Record<string, JsonValue>
  payload?: JsonValue
}

export interface ExecutionEdge {
  id: string
  sessionId: string
  from: string
  to: string
  kind: 'hierarchy' | 'causal' | 'delegates' | 'replaces'
}

export interface RuntimeOnlyObservation {
  id: string
  sessionId: string
  kind: string
  label: string
  status: NodeStatus
  createdAt: number
  endedAt?: number
  detail?: string
  payload?: JsonValue
}

export interface SessionSnapshot {
  session: SessionSummary
  nodes: ExecutionNode[]
  edges: ExecutionEdge[]
  revision: number
  asOfSeq: number
  source: 'native' | 'cache'
  stale: boolean
  live: boolean
  inheritedEventCount: number
  runtimeOnly: RuntimeOnlyObservation[]
  relatedSessions?: SessionSummary[]
}

export interface SessionDelta {
  sessionId: string
  revision: number
  asOfSeq: number
  upsertNodes: ExecutionNode[]
  removeNodeIds: string[]
  edges?: ExecutionEdge[]
  runtimeOnly?: RuntimeOnlyObservation[]
  session: SessionSummary
  source: 'native' | 'cache'
  stale: boolean
  live: boolean
  reset?: boolean
}

export interface SessionCatalog {
  revision: number
  generatedAt: number
  source: 'native' | 'cache' | 'mixed'
  stale: boolean
  error?: string
  sessions: SessionSummary[]
}

export type SessionStreamMessage =
  | { type: 'snapshot'; snapshot: SessionSnapshot }
  | { type: 'delta'; delta: SessionDelta }
  | { type: 'artifact'; notification: ArtifactNotification }
  | { type: 'resync'; reason: string }
  | { type: 'heartbeat'; at: number }

export interface SessionEventLike {
  type: string
  seq: number
  time: number
  data: unknown
  surfaceOp?: unknown
  sourceEventSeqs?: readonly number[]
  ignorable?: true
}

export interface SessionHeaderLike {
  id: string
  createdAt: number
  cwd?: string
  parentSession?: string
  origin?: string
  delegationDepth?: number
  agentPreset?: string
  version?: number
  isSeeded?: boolean
}

export interface SessionLogLike {
  session: SessionHeaderLike
  inheritedEventCount?: number
  events: readonly SessionEventLike[]
}

export interface AgentLike {
  session?: { id?: string; header?: { id?: string } }
  status?: string
}

export interface AssistantStreamFrameLike {
  type: 'start' | 'chunk' | 'end'
  attemptId: string
  revision?: number
  turn?: number
  step?: number
  index?: number
  time?: number
  chunk?: {
    type?: string
    text?: string
    argumentsDelta?: string
    index?: number
  }
  outcome?:
    | {
        kind: 'committed'
        eventType: 'assistant/message' | 'assistant/attempt'
        seq: number
      }
    | { kind: 'abandoned' }
}

export interface SubagentRunInfoLike {
  runId: string
  provider: string
  parentSessionId: string
  id: string
  local: boolean
  stopReason?: string
  lastAssistantMessage?: unknown
}

export interface SessionQueryLike {
  listSessions(signal?: AbortSignal): Promise<
    readonly {
      header: SessionHeaderLike
      live: boolean
      persisted: boolean
      formatStatus?: 'current' | 'migration-required'
    }[]
  >
  readSession(sessionId: string): Promise<SessionLogLike>
  readTitleSnapshots?(
    sessionIds: readonly string[],
    signal?: AbortSignal
  ): Promise<
    readonly (
      | {
          sessionId: string
          status: 'fulfilled'
          value: { title?: { title?: string } }
        }
      | { sessionId: string; status: 'rejected'; reason: unknown }
    )[]
  >
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

export function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export function sessionIdFrom(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined
  return (
    asString(value.id) ??
    (isRecord(value.session) ? asString(value.session.id) : undefined) ??
    (isRecord(value.header) ? asString(value.header.id) : undefined)
  )
}

export function sessionSummaryFromHeader(
  header: SessionHeaderLike,
  live = false
): SessionSummary {
  return {
    id: header.id,
    createdAt: header.createdAt,
    cwd: header.cwd,
    parentSessionId: header.parentSession,
    origin: header.origin,
    delegationDepth: header.delegationDepth,
    agentPreset: header.agentPreset,
    live,
    lastSeq: -1,
    turnCount: 0,
    stepCount: 0,
    status: 'info',
    updatedAt: header.createdAt
  }
}
