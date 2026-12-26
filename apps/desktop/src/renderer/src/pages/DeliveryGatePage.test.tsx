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
})
