import { z } from 'zod'
import { ISODateTimeSchema } from './common'

export const MemoryStatusSchema = z
  .object({
    autoOptimize: z.boolean(),
    lowMemoryTier: z.boolean(),
    totalSystemBytes: z.number().int().nonnegative(),
    privateBytes: z.number().int().nonnegative(),
    workingSetBytes: z.number().int().nonnegative(),
    thresholdBytes: z.number().int().nonnegative(),
    /** Re-arm point for hysteresis after an automatic optimization. */
    lowThresholdBytes: z.number().int().nonnegative(),
    hysteresisArmed: z.boolean(),
    lastOptimizationAt: ISODateTimeSchema.nullable(),
    optimizationCount: z.number().int().nonnegative(),
    lastReason: z.string().nullable()
  })
  .strict()
export type MemoryStatus = z.infer<typeof MemoryStatusSchema>

export const MemoryOptimizationEventSchema = z
  .object({
    phase: z.enum(['requested', 'completed']),
    reason: z.string(),
    at: ISODateTimeSchema,
    beforeBytes: z.number().int().nonnegative(),
    afterBytes: z.number().int().nonnegative()
  })
  .strict()
export type MemoryOptimizationEvent = z.infer<typeof MemoryOptimizationEventSchema>

export const MemoryOptimizeInputSchema = z.object({}).strict()
export const MemoryStatusInputSchema = z.object({}).strict()
