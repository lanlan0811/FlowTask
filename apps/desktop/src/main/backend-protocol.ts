import type { AppConfig, BackendPhase, DomainEvent } from '@flowtask/contracts'
import type { BackendSchedulerStats } from './backend-scheduler'

/**
 * Internal parent/utility-process protocol. It is intentionally private to the
 * desktop app: the renderer and external clients never speak these messages.
 */
export const BACKEND_PROTOCOL_VERSION = 1

/** 主进程可通过私有 core.call 访问的服务白名单（backend-entry 与 remote core 共用）。 */
export const CORE_SERVICE_NAMES = [
  'tasks',
  'acceptance',
  'issues',
  'evidence',
  'git',
  'brainstorms',
  'templates',
  'logs',
  'settings',
  'notifications',
  'cognitive',
  'deliveryGate',
  'mobile'
] as const

export interface BackendSnapshot {
  config: AppConfig
  api: {
    running: boolean
    port: number | null
    error: string | null
  }
  bridge: {
    endpoint: string | null
    error: string | null
  }
  scheduler: BackendSchedulerStats
}

export interface BackendSerializedError {
  code: string
  message: string
  details?: unknown
}

/** Fault injection is only accepted by an unpackaged main process for E2E. */
export interface BackendGenerationFault {
  generation: number
  delayCoreMs?: number
  exitAfterMs?: number
  exitCode?: number
  ignoreShutdownMs?: number
}

export type BackendParentMessage =
  | {
      kind: 'init'
      protocolVersion: number
      dataDir: string
      appVersion: string
      fault?: BackendGenerationFault
    }
  | { kind: 'request'; id: number; method: string; params?: unknown }
  | { kind: 'cancel'; id: number }
  | { kind: 'shutdown' }

export type BackendChildMessage =
  | { kind: 'ready'; protocolVersion: number; snapshot: BackendSnapshot; pid: number }
  | { kind: 'phase'; phase: BackendPhase; detail: string }
  | {
      kind: 'response'
      id: number
      ok: true
      data?: unknown
      snapshot: BackendSnapshot
    }
  | {
      kind: 'response'
      id: number
      ok: false
      error: BackendSerializedError
      snapshot: BackendSnapshot | null
    }
  | { kind: 'event'; event: DomainEvent; snapshot: BackendSnapshot }
  | { kind: 'events'; events: DomainEvent[]; snapshot: BackendSnapshot }
  | { kind: 'shutdown-complete' }

export interface CoreCallParams {
  service: string
  method: string
  args: unknown[]
}

export interface BridgeCallParams {
  method: 'createPairingCode' | 'revokeClient' | 'listClients'
  args: unknown[]
}
