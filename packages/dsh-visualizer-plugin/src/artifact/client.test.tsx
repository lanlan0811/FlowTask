// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ArtifactCenter, RelatedArtifacts } from './client'
import type { ArtifactCapabilities, ArtifactDetailResponse, ArtifactListResponse } from './types'

const capabilities: ArtifactCapabilities = {
  enabled: true,
  snapshotsEnabled: false,
  snapshotMaxFileBytes: 1_048_576,
  snapshotMaxSessionBytes: 20_971_520,
  previewTextMaxBytes: 262_144,
  previewHtmlMaxBytes: 1_048_576,
  previewMediaMaxBytes: 209_715_200,
  previewImageMaxBytes: 10_485_760,
  previewPdfMaxBytes: 10_485_760,
  maxPageSize: 100
}

const artifact = {
  id: 'art:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  sessionId: 'session-1',
  identityKey: 'file:report.md',
  type: 'report' as const,
  status: 'available' as const,
  currentStatus: 'available' as const,
  name: 'report.md',
  relativePath: 'report.md',
  sizeBytes: 128,
  contentHash: 'a'.repeat(64),
  createdAt: 1_000,
  updatedAt: 2_000,
  firstEventSeq: 1,
  latestEventSeq: 2,
  sourceAgentId: 'session-1',
  sourceToolCallId: 'call-1',
  latestVersionId: 'ver:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  latestConfidence: 'verified' as const,
  versionCount: 1,
  metadata: {}
}

const listResponse: ArtifactListResponse = {
  artifacts: [artifact],
  total: 1
}

const detailResponse: ArtifactDetailResponse = {
  artifact,
  versions: [{
    id: 'ver:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    artifactId: artifact.id,
    sessionId: 'session-1',
    version: 1,
    sourceEventSeq: 2,
    sourceToolCallId: 'call-1',
    sourceType: 'tool-result',
    changeType: 'created',
    createdAt: 1_000,
    dedupeKey: 'seq:2:call-1:created:hash',
    metadata: {},
    snapshotRef: 'hash'
  }],
  provenance: [{
    id: 'prov:1',
    artifactId: artifact.id,
    artifactVersionId: 'ver:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    sessionId: 'session-1',
    agentId: 'session-1',
    eventSeq: 2,
    toolCallId: 'call-1',
    sourceType: 'tool-result',
    confidence: 'verified',
    evidence: {},
    createdAt: 1_000
  }],
  relations: [],
  snapshotAvailable: true
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('ArtifactCenter UI', () => {
  it('加载产物列表与详情，显示无快照提示并安全渲染文本预览', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      let body: unknown
      if (url.includes('/artifacts/capabilities')) body = { ok: true, capabilities }
      else if (url.includes('/artifacts?') || url.endsWith('/artifacts')) body = { ok: true, ...listResponse }
      else if (url.includes('/preview')) {
        body = {
          ok: true,
          preview: {
            artifactId: artifact.id,
            kind: 'text',
            source: 'current',
            historical: false,
            historicalFallback: false,
            mimeType: 'text/plain',
            name: 'report.md',
            text: 'safe preview text',
            truncated: false
          }
        }
      } else body = { ok: true, ...detailResponse }
      return {
        ok: true,
        status: 200,
        json: async () => body
      } as unknown as Response
    }))
    const onSelect = vi.fn()
    render(
      <ArtifactCenter
        sessionId="session-1"
        cursorSeq={null}
        selectedArtifactId={artifact.id}
        artifactTick={0}
        onSelectArtifact={onSelect}
        onJumpToEvent={vi.fn()}
      />
    )
    expect((await screen.findAllByText('report.md')).length).toBeGreaterThan(0)
    expect(await screen.findByText('历史快照未开启')).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: '预览' }))
    await waitFor(() => expect(screen.getByText('safe preview text')).toBeTruthy())
    expect(screen.getAllByText('report.md').length).toBeGreaterThan(0)
  })

  it('产物来源可跳转执行，检查器关联产物可反向打开', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      let body: unknown
      if (url.includes('/artifacts/capabilities')) body = { ok: true, capabilities }
      else if (url.includes('/artifacts?')) body = { ok: true, ...listResponse }
      else body = { ok: true, ...detailResponse }
      return { ok: true, status: 200, json: async () => body } as unknown as Response
    }))
    const onJump = vi.fn()
    render(
      <ArtifactCenter
        sessionId="session-1"
        cursorSeq={null}
        selectedArtifactId={artifact.id}
        artifactTick={0}
        onSelectArtifact={vi.fn()}
        onJumpToEvent={onJump}
      />
    )
    const jumpButton = await screen.findByRole('button', { name: /定位来源执行/ })
    fireEvent.click(jumpButton)
    expect(onJump).toHaveBeenCalledWith(2, 'call-1')

    const onOpen = vi.fn()
    const relatedView = render(
      <RelatedArtifacts
        sessionId="session-1"
        callId="call-1"
        seqs={[2]}
        cursorSeq={null}
        onOpenArtifact={onOpen}
      />
    )
    const related = await within(relatedView.container).findByRole('button', { name: /report\.md/ })
    fireEvent.click(related)
    expect(onOpen).toHaveBeenCalledWith(artifact.id)
  })
})
