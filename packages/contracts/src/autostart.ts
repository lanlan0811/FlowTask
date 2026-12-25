import { z } from 'zod'

export const AutoStartStateSchema = z.object({
  supported: z.boolean(),
  enabled: z.boolean()
})
export type AutoStartState = z.infer<typeof AutoStartStateSchema>

export const AutoStartGetInputSchema = z.object({}).strict()
export type AutoStartGetInput = z.infer<typeof AutoStartGetInputSchema>

export const AutoStartSetInputSchema = z.object({ enabled: z.boolean() }).strict()
export type AutoStartSetInput = z.infer<typeof AutoStartSetInputSchema>
