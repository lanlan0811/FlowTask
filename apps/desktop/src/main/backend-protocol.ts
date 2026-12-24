import type { AppConfig, DomainEvent } from '@flowtask/contracts'

/**
 * Internal parent/utility-process protocol. It is intentionally private to the
 * desktop app: the renderer and external clients never speak these messages.
 */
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
}

export interface BackendSerializedError {
  code: string
  message: string
  details?: unknown
}

export type BackendParentMessage =
  | { kind: 'init'; dataDir: string; appVersion: string }
  | { kind: 'request'; id: number; method: string; params?: unknown }
  | { kind: 'shutdown' }

export type BackendChildMessage =
  | { kind: 'ready'; snapshot: BackendSnapshot; pid: number }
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
