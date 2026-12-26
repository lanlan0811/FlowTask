// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PolicyDialog } from './PolicyDialog'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

function mount(
  options: {
    enforced?: boolean
    policy?: Parameters<typeof PolicyDialog>[0]['policy']
  } = {}
) {
  const savePolicy = vi.fn().mockResolvedValue({})
  const onClose = vi.fn()
  const onSaved = vi.fn().mockResolvedValue(undefined)
  window.flowtask = {
    deliveryGate: {
      savePolicy,
      removePolicy: vi.fn(),
      pickWorkspace: vi.fn(),
      pickExecutable: vi.fn()
    }
  } as unknown as typeof window.flowtask
  render(
    <PolicyDialog
      rootTaskId="11111111-1111-4111-8111-111111111111"
      policy={options.policy ?? null}
      enforced={options.enforced ?? true}
      onClose={onClose}
      onSaved={onSaved}
    />
  )
  return { savePolicy, onClose, onSaved }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('PolicyDialog 门禁策略交互', () => {
  it('自定义配置可显式选择必检项并提示缺命令会阻断', async () => {
    const user = userEvent.setup()
    const { savePolicy, onClose, onSaved } = mount({ enforced: false })

    fireEvent.change(screen.getByTestId('gate-policy-profile'), { target: { value: 'custom' } })
    expect(screen.getByTestId('gate-enforced')).toBeTruthy()
    await user.click(screen.getByTestId('gate-check-toggle-unit_test'))
    expect(screen.getByText(/未配置可执行命令/)).toBeTruthy()
    fireEvent.change(screen.getByTestId('gate-workspace'), { target: { value: 'D:\\repo' } })
    fireEvent.change(screen.getByTestId('gate-command-exe-unit_test'), {
      target: { value: 'C:\\Windows\\System32\\cmd.exe' }
    })
    await user.click(screen.getByTestId('gate-policy-save'))

    await waitFor(() => expect(savePolicy).toHaveBeenCalledTimes(1))
    const payload = savePolicy.mock.calls[0]![0] as {
      profile: string
      enforced: boolean
      requiredChecks: string[]
      workspaceRoot: string
      commands: Array<{ checkKey: string; executable: string }>
    }
    expect(payload.profile).toBe('custom')
    expect(payload.enforced).toBe(false)
    expect(payload.requiredChecks).toContain('unit_test')
    expect(payload.workspaceRoot).toBe('D:\\repo')
    expect(payload.commands).toContainEqual(
      expect.objectContaining({ checkKey: 'unit_test', executable: 'C:\\Windows\\System32\\cmd.exe' })
    )
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(onClose).toHaveBeenCalled()
  })

  it('未选必检项或未绑定工作区时不发保存请求并显示错误', async () => {
    const user = userEvent.setup()
    const { savePolicy } = mount()
    fireEvent.change(screen.getByTestId('gate-policy-profile'), { target: { value: 'custom' } })
    for (const key of [
      'task_tree',
      'acceptance_coverage',
      'issue_closure',
      'evidence_coverage',
      'requirement_coverage',
      'code_review'
    ]) {
      await user.click(screen.getByTestId(`gate-check-toggle-${key}`))
    }
    await user.click(screen.getByTestId('gate-policy-save'))
    expect(toast.error).toHaveBeenCalledWith('至少选择一个必检项')
    expect(savePolicy).not.toHaveBeenCalled()

    await user.click(screen.getByTestId('gate-check-toggle-unit_test'))
    await user.click(screen.getByTestId('gate-policy-save'))
    expect(toast.error).toHaveBeenCalledWith('请先选择绑定工作区')
    expect(savePolicy).not.toHaveBeenCalled()
  })

  it('选检项只写 optionalChecks，不会混入 requiredChecks', async () => {
    const user = userEvent.setup()
    const { savePolicy } = mount({ enforced: false })
    fireEvent.change(screen.getByTestId('gate-policy-profile'), { target: { value: 'custom' } })
    await user.click(screen.getByTestId('gate-check-optional-unit_test'))
    fireEvent.change(screen.getByTestId('gate-workspace'), { target: { value: 'D:\\repo' } })
    await user.click(screen.getByTestId('gate-policy-save'))
    await waitFor(() => expect(savePolicy).toHaveBeenCalledTimes(1))
    const payload = savePolicy.mock.calls[0]![0] as {
      requiredChecks: string[]
      optionalChecks: string[]
    }
    expect(payload.requiredChecks).not.toContain('unit_test')
    expect(payload.optionalChecks).toContain('unit_test')
  })
})
