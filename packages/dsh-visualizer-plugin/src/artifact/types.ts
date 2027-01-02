import type { JsonValue } from '../protocol'

export type ArtifactType =
  | 'file'
  | 'code'
  | 'image'
  | 'video'
  | 'audio'
  | 'document'
  | 'web-page'
  | 'report'
  | 'test-result'
  | 'dataset'
  | 'diagram'
  | 'other'

export type ArtifactStatus =
  | 'detected'
  | 'available'
  | 'updated'
  | 'deleted'
  | 'unavailable'
  | 'unverified'

export type ArtifactConfidence = 'verified' | 'correlated' | 'unverified'

export type ArtifactChangeType = 'created' | 'modified' | 'deleted' | 'restored' | 'unknown'

export type ArtifactSourceType =
  | 'tool-result'
  | 'session-event'
  | 'filesystem'
  | 'git'
  | 'external-resource'
  | 'manual'

export type ArtifactRelationType =
  | 'derived-from'
  | 'references'
  | 'supersedes'
  | 'contains'
  | 'related-to'

export interface ArtifactRecord {
  id: string
  sessionId: string
  identityKey: string
  type: ArtifactType
  status: ArtifactStatus
  name: string
  displayName?: string
  mimeType?: string
  extension?: string
  resourceRef?: string
  relativePath?: string
  sizeBytes?: number
  contentHash?: string
  createdAt: number
  updatedAt: number
  firstEventSeq?: number
  latestEventSeq?: number
  sourceAgentId?: string
  parentAgentId?: string
  sourceToolCallId?: string
  latestVersionId?: string
  latestConfidence?: ArtifactConfidence
  versionCount: number
  metadata: Record<string, JsonValue>
}

export interface ArtifactVersionRecord {
  id: string
  artifactId: string
  sessionId: string
  version: number
  contentHash?: string
  sizeBytes?: number
  sourceEventSeq?: number
  sourceToolCallId?: string
  sourceType?: ArtifactSourceType
  changeType: ArtifactChangeType
  snapshotRef?: string
  observedAt?: number
  createdAt: number
  dedupeKey: string
  metadata: Record<string, JsonValue>
}

export interface ArtifactProvenanceRecord {
  id: string
  artifactId: string
  artifactVersionId?: string
  sessionId: string
  agentId?: string
  parentAgentId?: string
  turnId?: string
  eventSeq?: number
  toolCallId?: string
  sourceType: ArtifactSourceType
  sourceRef?: string
  confidence: ArtifactConfidence
  evidence: Record<string, JsonValue>
  createdAt: number
}

export interface ArtifactRelationRecord {
  id: string
  sourceArtifactId: string
  targetArtifactId: string
  relationType: ArtifactRelationType
  evidence: Record<string, JsonValue>
  createdAt: number
}

export interface ArtifactSnapshotRecord {
  versionId: string
  content: string
  byteSize: number
  snapshotHash: string
  redacted: true
  createdAt: number
}

export interface ArtifactSessionState {
  sessionId: string
  lastIndexedSeq: number
  indexVersion: number
  lastError?: string
  updatedAt: number
}

export interface ArtifactCapabilities {
  enabled: boolean
  snapshotsEnabled: boolean
  snapshotMaxFileBytes: number
  snapshotMaxSessionBytes: number
  previewTextMaxBytes: number
  previewHtmlMaxBytes: number
  previewMediaMaxBytes: number
  previewImageMaxBytes: number
  previewPdfMaxBytes: number
  maxPageSize: number
  unavailableReason?: string
}

export interface ArtifactStateAtCursor {
  visible: boolean
  status: ArtifactStatus
  versionId?: string
  version?: number
  sourceEventSeq?: number
}

export interface ArtifactListItem extends ArtifactRecord {
  latestProvenance?: ArtifactProvenanceRecord
  currentStatus: ArtifactStatus
  stateAtCursor?: ArtifactStateAtCursor
}

export interface ArtifactListResponse {
  artifacts: ArtifactListItem[]
  nextCursor?: string
  total: number
  asOfSeq?: number
}

export interface ArtifactDetailResponse {
  artifact: ArtifactListItem
  versions: ArtifactVersionRecord[]
  provenance: ArtifactProvenanceRecord[]
  relations: ArtifactRelationRecord[]
  snapshotAvailable: boolean
}

export interface ArtifactSnapshotAtCursor {
  sessionId: string
  cursorSeq: number
  artifacts: Array<{
    artifactId: string
    visible: boolean
    versionId?: string
    status: ArtifactStatus
  }>
}

export interface ArtifactNotification {
  type:
    | 'artifact.created'
    | 'artifact.updated'
    | 'artifact.version.created'
    | 'artifact.unavailable'
  artifactId: string
  sessionId: string
  versionId?: string
  status?: ArtifactStatus
}
