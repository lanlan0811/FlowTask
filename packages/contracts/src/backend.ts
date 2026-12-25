import { z } from 'zod'
import { ISODateTimeSchema } from './common'

export const BACKEND_PHASES = [
  'idle',
  'starting-core',
  'starting-api',
  'starting-bridge',
  'ready',
  'recovering',
  'restarting',
  'blocked',
  'failed',
  'stopped'
] as const

export const BackendPhaseSchema = z.enum(BACKEND_PHASES)
export type BackendPhase = z.infer<typeof BackendPhaseSchema>

export const BackendStatusSchema = z
  .object({
    phase: BackendPhaseSchema,
    detail: z.string().max(1000),
    attempt: z.number().int().nonnegative(),
    maxAttempts: z.number().int().positive(),
    lastError: z.string().max(2000).nullable(),
    changedAt: ISODateTimeSchema,
    /** Monotonic across the main process lifetime; snapshots/events use it to reject stale UI updates. */
    revision: z.number().int().nonnegative(),
    /** Increments only for a new backend process, never for a phase change. */
    generation: z.number().int().nonnegative(),
    /** PID of the active process; the last known PID while a blocked process is being handled. */
    pid: z.number().int().positive().nullable()
  })
  .strict()
export type BackendStatus = z.infer<typeof BackendStatusSchema>

export const BackendStatusInputSchema = z.object({}).strict()
export const BackendRetryInputSchema = z.object({}).strict()

export const IPC_BACKEND_STATUS_CHANNEL = 'flowtask:backend-status'
