// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { DeliveryGatePage } from './DeliveryGatePage'

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() })
}))

const rootId = '11111111-1111-4111-8111-111111111111'

function mount(overview: Record<string, unknown>) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  })
  window.flowtask = {
    tasks: {
      list: vi.fn().mockResolvedValue({
        items: [{ id: rootId, title: '被阻断根任务', status: 'pending' }],
        nextCursor: null
      })
    },
    deliveryGate: {
      overview: vi.fn().mockResolvedValue(overview),
      history: vi.fn().mockResolvedValue({ items: [] }),
      request: vi.fn()
    }
  } as unknown as typeof window.flowtask
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/delivery-gate']}>
        <DeliveryGatePage />
      </MemoryRouter>
    </QueryClientProvider>
  )
  return { queryClient }
}

function manualPendingOverview(options: {
  cancelled: boolean
  snapshotMatches?: boolean
  ready?: boolean
  currentSnapshotAvailable?: boolean
}): Record<string, unknown> {
  const ready = options.ready ?? true
  const currentSnapshotAvailable = options.currentSnapshotAvailable ?? true
  const snapshotMatches = options.snapshotMatches ?? true
  const hash = 'a'.repeat(64)
  const currentSnapshotHash = snapshotMatches ? hash : 'c'.repeat(64)
  const runId = '22222222-2222-4222-8222-222222222222'
  const policy = {
    schemaVersion: 1,
    profile: 'custom',
    version: 1,
    requiredChecks: ['manual_review'],
    optionalChecks: [],
    requireTaskAcceptance: false,
    requireIssueClosure: false,
    requireEvidenceCoverage: false,
    requireManualReview: true,
    requireCodeReview: false,
    requireRegressionTest: false,
    allowUnverifiedChecks: false,
    workspaceRoot: 'D:\\project',
    snapshotIncludePaths: [],
    snapshotExcludePaths: [],
    commands: []
  }
  const check = options.cancelled
    ? {
        id: '33333333-3333-4333-8333-333333333333',
        runId,
        checkKey: 'manual_review',
        title: '人工审核',
        required: true,
        kind: 'manual',
        status: 'blocked',
        evidenceType: null,
        exitCode: null,
        startedAt: null,
        completedAt: '2026-12-27T00:00:02.000Z',
        summary: '验证被用户取消',
        details: { code: 'cancelled' },
        position: 0,
        revision: 1
      }
    : {
        id: '33333333-3333-4333-8333-333333333333',
        runId,
        checkKey: 'manual_review',
        title: '人工审核',
        required: true,
        kind: 'manual',
        status: 'pending',
        evidenceType: null,
        exitCode: null,
        startedAt: null,
        completedAt: null,
        summary: '等待用户人工审核',
        details: { code: 'manual_review_pending' },
        position: 0,
        revision: 0
      }
  return {
    rootTaskId: rootId,
    rootTitle: '人工审核边界根任务',
    rootExists: true,
    required: true,
    enforced: true,
    policy,
    policyOrigin: 'user',
    workspaceSource: 'user',
    legacyUngated: false,
    currentRun: {
      id: runId,
      rootTaskId: rootId,
      sessionId: null,
      status: 'blocked',
      outcome: 'blocked',
      profile: 'custom',
      snapshotHash: hash,
      snapshot: {},
      policyVersion: 1,
      policySnapshot: policy,
      policyHash: 'b'.repeat(64),
      attempt: 1,
      revision: 1,
      createdAt: '2026-12-27T00:00:00.000Z',
      startedAt: '2026-12-27T00:00:01.000Z',
      completedAt: '2026-12-27T00:00:02.000Z',
      invalidatedAt: null,
      invalidationReason: null,
      checks: [check],
      evidence: [],
      executions: [],
      repairs: []
    },
    readiness: {
      ready,
      reasons: ready ? [] : ['任务尚未完成']
    },
    currentSnapshotHash,
    currentSnapshotAvailable,
    snapshotMatches,
    completionAllowed: false,
    revalidationRequired: Boolean(options.cancelled && ready),
    autoRevalidationSuppressedReason: options.cancelled ? 'cancelled' : null,
    blockingCodes: options.cancelled ? ['delivery_gate_blocked'] : ['manual_review_pending'],
    counts: {
      required: 1,
      total: 1,
      passed: 0,
      failed: 0,
      blocked: options.cancelled ? 1 : 0,
      pending: options.cancelled ? 0 : 1,
      running: 0,
      skipped: 0
    }
  }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('DeliveryGatePage 阻断状态的呈现边界', () => {
  it('未绑定工作区时显示阻断原因与完成禁止提示，不提供绕过放行入口', async () => {
    mount({
      rootTaskId: rootId,
      rootTitle: '被阻断根任务',
      rootExists: true,
      required: true,
      enforced: true,
      policy: {
        schemaVersion: 1,
        profile: 'development',
        version: 3,
        requiredChecks: ['task_tree'],
        optionalChecks: [],
        requireTaskAcceptance: false,
        requireIssueClosure: false,
        requireEvidenceCoverage: false,
        requireManualReview: false,
        requireCodeReview: false,
        requireRegressionTest: false,
        allowUnverifiedChecks: false,
        workspaceRoot: null,
        snapshotIncludePaths: [],
        snapshotExcludePaths: [],
        commands: []
      },
      policyOrigin: 'automatic',
      workspaceSource: null,
      legacyUngated: false,
      currentRun: null,
      readiness: { ready: false, reasons: ['任务尚未完成'] },
      currentSnapshotHash: null,
      currentSnapshotAvailable: false,
      workspaceError: '尚未绑定交付工作区',
      snapshotMatches: false,
      completionAllowed: false,
      revalidationRequired: false,
      autoRevalidationSuppressedReason: null,
      blockingCodes: ['WORKSPACE_UNBOUND'],
      counts: {
        required: 1,
        total: 0,
        passed: 0,
        failed: 0,
        blocked: 0,
        pending: 0,
        running: 0,
        skipped: 0
      }
    })

    await waitFor(() =>
      expect(screen.getByTestId('delivery-gate-completion').textContent).toContain('门禁尚未通过')
    )
    expect(screen.getByTestId('delivery-gate-workspace-error').textContent).toContain(
      '尚未绑定交付工作区'
    )
    expect(screen.getByText(/任务尚未完成/)).toBeTruthy()
    expect(screen.getByText('WORKSPACE_UNBOUND')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /强制通过/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /跳过/ })).toBeNull()
  })

  it('取消终态与失效旧 PASS 不自动重开，显示原因并只提供桌面主动重新验证', async () => {
    const policy = {
      schemaVersion: 1,
      profile: 'development',
      version: 2,
      requiredChecks: ['task_tree', 'code_review'],
      optionalChecks: [],
      requireTaskAcceptance: true,
      requireIssueClosure: true,
      requireEvidenceCoverage: true,
      requireManualReview: false,
      requireCodeReview: true,
      requireRegressionTest: false,
      allowUnverifiedChecks: false,
      workspaceRoot: 'D:\\project',
      snapshotIncludePaths: [],
      snapshotExcludePaths: [],
      commands: []
    }
    const hash = 'a'.repeat(64)
    const runId = '22222222-2222-4222-8222-222222222222'
    mount({
      rootTaskId: rootId,
      rootTitle: '已取消门禁根任务',
      rootExists: true,
      required: true,
      enforced: true,
      policy,
      policyOrigin: 'automatic',
      workspaceSource: 'user',
      legacyUngated: false,
      currentRun: {
        id: runId,
        rootTaskId: rootId,
        sessionId: null,
        status: 'blocked',
        outcome: 'blocked',
        profile: 'development',
        snapshotHash: hash,
        snapshot: {},
        policyVersion: 2,
        policySnapshot: policy,
        policyHash: 'b'.repeat(64),
        attempt: 1,
        revision: 1,
        createdAt: '2026-12-27T00:00:00.000Z',
        startedAt: '2026-12-27T00:00:01.000Z',
        completedAt: '2026-12-27T00:00:02.000Z',
        invalidatedAt: null,
        invalidationReason: null,
        checks: [
          {
            id: '33333333-3333-4333-8333-333333333333',
            runId,
            checkKey: 'code_review',
            title: 'AI 交付审查',
            required: true,
            kind: 'ai_review',
            status: 'blocked',
            evidenceType: null,
            exitCode: null,
            startedAt: null,
            completedAt: '2026-12-27T00:00:02.000Z',
            summary: '验证被用户取消',
            details: { code: 'cancelled' },
            position: 0,
            revision: 1
          }
        ],
        evidence: [],
        executions: [],
        repairs: []
      },
      readiness: { ready: true, reasons: [] },
      currentSnapshotHash: hash,
      currentSnapshotAvailable: true,
      snapshotMatches: true,
      completionAllowed: false,
      revalidationRequired: true,
      autoRevalidationSuppressedReason: 'cancelled',
      blockingCodes: ['delivery_gate_blocked'],
      counts: {
        required: 2,
        total: 2,
        passed: 1,
        failed: 0,
        blocked: 1,
        pending: 0,
        running: 0,
        skipped: 0
      }
    })

    await waitFor(() =>
      expect(screen.getByTestId('delivery-gate-revalidation-needed').textContent).toContain(
        '不会在后台自动重开'
      )
    )
  expect(screen.getByTestId('delivery-gate-retry')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /强制通过/ })).toBeNull()
})

describe('取消终态下的人工审核与重新验证边界', () => {
  it('取消终态且含必检人工审核时只提供重新验证，不再显示人工审核入口', async () => {
    mount(manualPendingOverview({ cancelled: true }))

    await waitFor(() =>
      expect(screen.getByTestId('delivery-gate-revalidation-needed').textContent).toContain(
        '已由用户取消'
      )
    )
    expect(screen.getByTestId('delivery-gate-retry')).toBeTruthy()
    expect(screen.queryByTestId('delivery-gate-manual-approve')).toBeNull()
    expect(screen.queryByTestId('delivery-gate-manual-reject')).toBeNull()
  })

  it('取消终态后文件再次变化仍保留重新验证，不暴露已取消运行的人工审核入口', async () => {
    mount(manualPendingOverview({ cancelled: true, snapshotMatches: false }))

    await waitFor(() =>
      expect(screen.getByTestId('delivery-gate-revalidation-needed').textContent).toContain(
        '已由用户取消'
      )
    )
    expect(screen.getByTestId('delivery-gate-retry')).toBeTruthy()
    expect(screen.queryByTestId('delivery-gate-manual-approve')).toBeNull()
    expect(screen.queryByTestId('delivery-gate-manual-reject')).toBeNull()
  })

  it('非取消运行等待必检人工审核时继续显示人工审核并隐藏重新验证', async () => {
    mount(manualPendingOverview({ cancelled: false }))

    await waitFor(() => expect(screen.getByTestId('delivery-gate-manual-approve')).toBeTruthy())
    expect(screen.getByTestId('delivery-gate-manual-reject')).toBeTruthy()
    expect(screen.queryByTestId('delivery-gate-retry')).toBeNull()
    expect(screen.queryByTestId('delivery-gate-revalidation-needed')).toBeNull()
  })

  it('取消终态尚未满足工作前提时不提供重新验证或人工审核', async () => {
    mount(manualPendingOverview({ cancelled: true, ready: false }))

    await waitFor(() => expect(screen.getByTestId('delivery-gate-completion')).toBeTruthy())
    expect(screen.queryByTestId('delivery-gate-revalidation-needed')).toBeNull()
    expect(screen.queryByTestId('delivery-gate-retry')).toBeNull()
    expect(screen.queryByTestId('delivery-gate-manual-approve')).toBeNull()
    expect(screen.queryByTestId('delivery-gate-manual-reject')).toBeNull()
  })
})
})
