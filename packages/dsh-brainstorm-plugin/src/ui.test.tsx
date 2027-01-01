// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { CanvasBridgeStatus } from './manager'
import {
  DisconnectedView,
  LoadingView,
  PairingView,
  StormLobbyView,
  summarizeStorms,
  type StormCardModel,
  type StormLobbyViewProps
} from './ui'

afterEach(() => {
  cleanup()
})

function status(overrides: Partial<CanvasBridgeStatus> = {}): CanvasBridgeStatus {
  return {
    state: 'offline',
    protocolVersion: null,
    appVersion: null,
    label: null,
    message: null,
    ...overrides
  }
}

function storm(overrides: Partial<StormCardModel> = {}): StormCardModel {
  return {
    id: 'storm-active',
    title: '把想法铺开',
    archived: false,
    statusLabel: '进行中',
    stageLabel: '结构化',
    nodeCount: 8,
    pendingProposalCount: 2,
    updatedLabel: '01/01 12:00',
    ...overrides
  }
}

function lobbyProps(overrides: Partial<StormLobbyViewProps> = {}): StormLobbyViewProps {
  return {
    storms: [storm(), storm({ id: 'storm-archived', title: '旧画布', archived: true, statusLabel: '已归档', pendingProposalCount: 0 })],
    summary: { activeCount: 1, pendingProposalCount: 2 },
    loading: false,
    error: null,
    title: '',
    seed: '',
    creating: false,
    message: null,
    onTitleChange: vi.fn(),
    onSeedChange: vi.fn(),
    onCreate: vi.fn(),
    onSelect: vi.fn(),
    onRetry: vi.fn(),
    ...overrides
  }
}

describe('DSH 状态页展示组件', () => {
  it('空配对码时禁用连接按钮，输入后提交 trim 前的当前值', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn()
    const { rerender } = render(
      <PairingView
        code=""
        busy={false}
        message={null}
        messageTone={null}
        onCodeChange={vi.fn()}
        onSubmit={onSubmit}
      />
    )
    expect((screen.getByRole('button', { name: '连接画布' }) as HTMLButtonElement).disabled).toBe(true)

    rerender(
      <PairingView
        code="  pair-code  "
        busy={false}
        message={null}
        messageTone={null}
        onCodeChange={vi.fn()}
        onSubmit={onSubmit}
      />
    )
    await user.click(screen.getByRole('button', { name: '连接画布' }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })

  it('配对忙碌态、错误提示和宿主提示保持可见', () => {
    render(
      <PairingView
        code="pair-code"
        busy
        message="配对码无效或已过期"
        messageTone="error"
        notice="宿主连接状态异常"
        onCodeChange={vi.fn()}
        onSubmit={vi.fn()}
      />
    )
    expect((screen.getByRole('button', { name: '正在连接…' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByLabelText('配对码') as HTMLInputElement).value).toBe('pair-code')
    expect(screen.getAllByRole('alert').some((node) => node.textContent?.includes('宿主连接状态异常'))).toBe(true)
    expect(screen.getAllByRole('alert').some((node) => node.textContent?.includes('配对码无效或已过期'))).toBe(true)
  })

  it('离线页提供重新检查和解除配对，两个操作都走回调', async () => {
    const user = userEvent.setup()
    const onRefresh = vi.fn()
    const onUnpair = vi.fn()
    render(<DisconnectedView status={status()} onRefresh={onRefresh} onUnpair={onUnpair} />)
    expect(screen.getByText('FlowTask 暂时不可用')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: '重新检查' }))
    await user.click(screen.getByRole('button', { name: '解除本机配对' }))
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(onUnpair).toHaveBeenCalledTimes(1)
  })

  it('不兼容页展示协议说明且不提供离线重试', () => {
    render(
      <DisconnectedView
        status={status({ state: 'incompatible', message: '协议版本不一致' })}
        onRefresh={vi.fn()}
        onUnpair={vi.fn()}
      />
    )
    expect(screen.getByText('画布桥协议不兼容')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('协议不兼容')
    expect(screen.queryByRole('button', { name: '重新检查' })).toBeNull()
  })

  it('加载态有状态语义和忙碌标记', () => {
    render(<LoadingView />)
    expect(screen.getByRole('status').getAttribute('aria-busy')).toBe('true')
    expect(screen.getByText('正在检查连接')).toBeTruthy()
  })
})

describe('DSH 风暴大厅展示组件', () => {
  it('从列表计算进行中与待审提议摘要', () => {
    expect(
      summarizeStorms([
        { status: 'active', pendingProposalCount: 2 },
        { status: 'archived', pendingProposalCount: 3 },
        { status: 'active', pendingProposalCount: 0 }
      ])
    ).toEqual({ activeCount: 2, pendingProposalCount: 5 })
  })

  it('展示风暴状态、阶段、待审数量并支持整卡选择', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    render(<StormLobbyView {...lobbyProps({ onSelect })} />)
    expect(screen.getByRole('heading', { name: 'FlowTask 头脑风暴' })).toBeTruthy()
    expect(screen.getByText('2 张画布')).toBeTruthy()
    expect(screen.getByText('2 个待审提议')).toBeTruthy()
    expect(screen.getByText('已归档')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /把想法铺开/ }))
    expect(onSelect).toHaveBeenCalledWith('storm-active')
  })

  it('加载时显示骨架并隐藏列表按钮', () => {
    render(<StormLobbyView {...lobbyProps({ loading: true, storms: [] })} />)
    expect(screen.getByLabelText('正在加载头脑风暴').getAttribute('aria-busy')).toBe('true')
    expect(screen.queryByRole('button', { name: /把想法铺开/ })).toBeNull()
  })

  it('空列表显示引导而不伪造风暴', () => {
    render(
      <StormLobbyView
        {...lobbyProps({ storms: [], summary: { activeCount: 0, pendingProposalCount: 0 } })}
      />
    )
    expect(screen.getByText('还没有头脑风暴')).toBeTruthy()
    expect(screen.getByText('0 张画布')).toBeTruthy()
  })

  it('列表失败显示错误并可重试', async () => {
    const user = userEvent.setup()
    const onRetry = vi.fn()
    render(
      <StormLobbyView
        {...lobbyProps({ storms: [], error: '画布桥请求失败', onRetry })}
      />
    )
    expect(screen.getByRole('alert').textContent).toContain('画布桥请求失败')
    await user.click(screen.getByRole('button', { name: '重试' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('新建表单按标题和种子想法校验，并保留忙碌态', async () => {
    const user = userEvent.setup()
    const onCreate = vi.fn()
    const { rerender } = render(<StormLobbyView {...lobbyProps({ onCreate })} />)
    expect((screen.getByRole('button', { name: '创建并打开画布' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByLabelText('标题').getAttribute('aria-required')).toBe('true')
    expect(screen.getByLabelText('种子想法').getAttribute('required')).toBe('')
    expect(screen.getByText('标题和种子想法均为必填项。').getAttribute('id')).toBe('ftwb-dsh-create-hint')

    rerender(<StormLobbyView {...lobbyProps({ title: '新想法', seed: '一句话', onCreate })} />)
    await user.click(screen.getByRole('button', { name: '创建并打开画布' }))
    expect(onCreate).toHaveBeenCalledTimes(1)
    expect(screen.getByText('3/500')).toBeTruthy()
    expect(screen.getByText('3/20000')).toBeTruthy()

    rerender(
      <StormLobbyView
        {...lobbyProps({ title: '新想法', seed: '一句话', creating: true, onCreate })}
      />
    )
    expect((screen.getByRole('button', { name: '正在创建…' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('创建失败时保留输入并显示错误', () => {
    render(
      <StormLobbyView
        {...lobbyProps({ title: '新想法', seed: '一句话', message: '无法创建风暴' })}
      />
    )
    expect((screen.getByLabelText('标题') as HTMLInputElement).value).toBe('新想法')
    expect((screen.getByLabelText('种子想法') as HTMLTextAreaElement).value).toBe('一句话')
    expect(screen.getByLabelText('标题').getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByLabelText('标题').getAttribute('aria-describedby')).toContain('ftwb-dsh-create-error')
    expect(screen.getByRole('alert').getAttribute('id')).toBe('ftwb-dsh-create-error')
    expect(screen.getByRole('alert').textContent).toContain('无法创建风暴')
  })
})
