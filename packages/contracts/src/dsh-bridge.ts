import { z } from 'zod'
import {
  AcceptBrainstormNodeInputSchema,
  BrainstormIdInputSchema,
  BrainstormMergeNodesInputSchema,
  BrainstormMoveNodeInputSchema,
  BrainstormNodeActionInputSchema,
  BrainstormRevisionSchema,
  BrainstormVersionDiffInputSchema,
  BrainstormVersionInputSchema,
  BrainstormVoteInputSchema,
  CloseBrainstormRoundInputSchema,
  CreateBrainstormInputSchema,
  CreateBrainstormNodeInputSchema,
  FinalizeBrainstormInputSchema,
  ForkBrainstormInputSchema,
  GenerateBrainstormTasksInputSchema,
  GenerateTasksPreviewInputSchema,
  ListBrainstormsInputSchema,
  RejectBrainstormNodeInputSchema,
  StartBrainstormRoundInputSchema,
  UndoBrainstormInputSchema,
  UpdateBrainstormInputSchema,
  UpdateBrainstormNodeInputSchema
} from './brainstorm'
import { CursorSchema, LimitSchema, UUIDSchema } from './common'

/**
 * FlowTask 桌面端与 DSH Host 之间的独立回环协议。
 * 此协议不属于 REST/MCP，仅供经配对授权的画布界面通道使用。
 */
export const CANVAS_BRIDGE_PROTOCOL_VERSION = 1

export const CanvasBridgeHelloSchema = z.object({
  service: z.literal('flowtask-canvas-bridge'),
  protocolVersion: z.literal(CANVAS_BRIDGE_PROTOCOL_VERSION),
  appVersion: z.string()
})
export type CanvasBridgeHello = z.infer<typeof CanvasBridgeHelloSchema>

export const CanvasBridgePairRequestSchema = z.object({
  code: z.string().trim().min(4).max(64),
  label: z.string().trim().min(1).max(120)
})
export type CanvasBridgePairRequest = z.infer<typeof CanvasBridgePairRequestSchema>

export const CanvasBridgePairResponseSchema = z.object({
  clientId: UUIDSchema,
  label: z.string(),
  credential: z.string().min(32)
})
export type CanvasBridgePairResponse = z.infer<typeof CanvasBridgePairResponseSchema>

export const CanvasBridgeClientSchema = z.object({
  id: UUIDSchema,
  label: z.string(),
  createdAt: z.string(),
  lastSeenAt: z.string().nullable(),
  revokedAt: z.string().nullable()
})
export type CanvasBridgeClient = z.infer<typeof CanvasBridgeClientSchema>

export const CanvasBridgeQuerySchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('brainstorm.list'), input: ListBrainstormsInputSchema }),
  z.object({ type: z.literal('brainstorm.counts') }),
  z.object({ type: z.literal('brainstorm.overview'), input: BrainstormIdInputSchema }),
  z.object({ type: z.literal('brainstorm.readiness'), input: BrainstormIdInputSchema }),
  z.object({ type: z.literal('brainstorm.traceability'), input: BrainstormIdInputSchema }),
  z.object({ type: z.literal('brainstorm.similarGroups'), input: BrainstormIdInputSchema }),
  z.object({ type: z.literal('brainstorm.version'), input: BrainstormVersionInputSchema }),
  z.object({
    type: z.literal('brainstorm.versionDiff'),
    input: BrainstormVersionDiffInputSchema
  }),
  z.object({
    type: z.literal('brainstorm.generatePreview'),
    input: GenerateTasksPreviewInputSchema
  }),
  z.object({ type: z.literal('canvas.taskOptions') })
])
export type CanvasBridgeQuery = z.infer<typeof CanvasBridgeQuerySchema>

export const CanvasBridgeCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('brainstorm.create'), input: CreateBrainstormInputSchema }),
  z.object({ type: z.literal('brainstorm.update'), input: UpdateBrainstormInputSchema }),
  z.object({ type: z.literal('brainstorm.createNode'), input: CreateBrainstormNodeInputSchema }),
  z.object({ type: z.literal('brainstorm.updateNode'), input: UpdateBrainstormNodeInputSchema }),
  z.object({ type: z.literal('brainstorm.acceptNode'), input: AcceptBrainstormNodeInputSchema }),
  z.object({
    type: z.literal('brainstorm.acceptSubtree'),
    input: BrainstormNodeActionInputSchema
  }),
  z.object({ type: z.literal('brainstorm.rejectNode'), input: RejectBrainstormNodeInputSchema }),
  z.object({ type: z.literal('brainstorm.mergeNodes'), input: BrainstormMergeNodesInputSchema }),
  z.object({ type: z.literal('brainstorm.vote'), input: BrainstormVoteInputSchema }),
  z.object({ type: z.literal('brainstorm.moveNode'), input: BrainstormMoveNodeInputSchema }),
  z.object({
    type: z.literal('brainstorm.deleteNode'),
    input: BrainstormNodeActionInputSchema
  }),
  z.object({ type: z.literal('brainstorm.undo'), input: UndoBrainstormInputSchema }),
  z.object({
    type: z.literal('brainstorm.startRound'),
    input: StartBrainstormRoundInputSchema
  }),
  z.object({
    type: z.literal('brainstorm.closeRound'),
    input: CloseBrainstormRoundInputSchema
  }),
  z.object({ type: z.literal('brainstorm.finalize'), input: FinalizeBrainstormInputSchema }),
  z.object({
    type: z.literal('brainstorm.generateTasks'),
    input: GenerateBrainstormTasksInputSchema
  }),
  z.object({ type: z.literal('brainstorm.fork'), input: ForkBrainstormInputSchema })
])
export type CanvasBridgeCommand = z.infer<typeof CanvasBridgeCommandSchema>

export const CanvasBridgeRevisionEnvelopeSchema = z.object({
  revision: BrainstormRevisionSchema.nullable(),
  data: z.unknown()
})
export type CanvasBridgeRevisionEnvelope = z.infer<typeof CanvasBridgeRevisionEnvelopeSchema>

export const CanvasBridgeListQuerySchema = z.object({
  status: z.enum(['active', 'archived']).optional(),
  cursor: CursorSchema.optional(),
  limit: LimitSchema.optional()
})

export const CanvasBridgeEventSchema = z.object({
  type: z.literal('invalidate'),
  brainstormId: UUIDSchema.nullable(),
  revision: BrainstormRevisionSchema.nullable()
})
export type CanvasBridgeEvent = z.infer<typeof CanvasBridgeEventSchema>

/** 仅画布生成任务选择父任务所需的字段，不返回通用任务详情接口。 */
export const CanvasBridgeTaskOptionSchema = z.object({
  id: UUIDSchema,
  parentId: UUIDSchema.nullable(),
  title: z.string()
})
export type CanvasBridgeTaskOption = z.infer<typeof CanvasBridgeTaskOptionSchema>

export const DshBridgeRevokeClientInputSchema = z.object({ clientId: UUIDSchema })
export type DshBridgeRevokeClientInput = z.infer<typeof DshBridgeRevokeClientInputSchema>

export interface DshBridgePairingCode {
  code: string
  expiresAt: string
}

export interface DshBridgePluginInfo {
  pluginDirectory: string
  pluginVersion: string
  enginesDsh: string | null
  bridgeRunning: boolean
  bridgeProtocolVersion: number
  bridgeEndpoint: string | null
  clients: CanvasBridgeClient[]
}

export type DshDesktopState =
  | 'ready'
  | 'not-found'
  | 'ambiguous'
  | 'unsupported'
  | 'uninitialized'
  | 'error'

export type DshDesktopPluginState =
  | 'missing'
  | 'current'
  | 'outdated'
  | 'disabled'
  | 'broken'
  | 'incompatible'
  | 'source-missing'

export interface DshDesktopStatus {
  state: DshDesktopState
  desktopVersion: string | null
  installedVersion: string | null
  pluginState: DshDesktopPluginState | null
  canInstall: boolean
  reason: string | null
}

export const DshPluginIdSchema = z.enum(['brainstorm', 'visualizer'])
export type DshPluginId = z.infer<typeof DshPluginIdSchema>

export interface DshPluginDescriptor {
  id: DshPluginId
  packageName: string
  title: string
  description: string
  resourceDirectory: string
  capabilities: string[]
}

export interface DshPluginStatus {
  id: DshPluginId
  packageName: string
  title: string
  description: string
  capabilities: string[]
  version: string | null
  installedVersion: string | null
  state: DshDesktopPluginState | null
  canInstall: boolean
  reason: string | null
  enginesDsh: string | null
  compatible: boolean
}

export interface DshDesktopCatalogStatus {
  state: DshDesktopState
  desktopVersion: string | null
  reason: string | null
  dshRunning: boolean
  plugins: DshPluginStatus[]
}
