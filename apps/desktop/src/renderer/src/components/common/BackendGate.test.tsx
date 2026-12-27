// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { BackendPhase, BackendStatus } from '@flowtask/contracts'
import { BackendGate } from './BackendGate'

function makeStatus(
  phase: BackendPhase,
  overrides: Partial<BackendStatus> = {}
): BackendStatus {
  return {
    phase,
    detail: phase === 'starting-core' ? '正在启动 FlowTask 后台服务…' : '后台状态详情',
    attempt: 0,
    maxAttempts: 6,
    lastError: null,
    changedAt: '2026-01-01T00:00:00.000Z',
    revision: 1,
    generation: 1,
    pid: 100,
    ...overrides
  }
}

function mount(initial: BackendStatus, retryResult: BackendStatus = makeStatus('ready')) {
  let listener: ((next: BackendStatus) => void) | null = null
  const retry = vi.fn().mockResolvedValue(retryResult)
  window.flowtask = {
    backend: { status: vi.fn().mockResolvedValue(initial), retry },
    events: {
      onBackendStatus: vi.fn((callback: (next: BackendStatus) => void) => {
        listener = callback
        return () => undefined
      })
    }
  } as unknown as typeof window.flowtask
  const view = render(
    <BackendGate>
      <div data-testid="ready-content">任务总览</div>
    </BackendGate>
  )
  return {
    ...view,
    retry,
    emit(next: BackendStatus) {
      act(() => listener?.(next))
    }
  }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

function stubPointerEnvironment(options: { fine?: boolean; reduced?: boolean } = {}) {
  const { fine = true } = options
  let reduced = options.reduced ?? false
  const motionListeners: Array<() => void> = []
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      get matches() {
        return query.includes('prefers-reduced-motion')
          ? reduced
          : query.includes('pointer: fine')
            ? fine
            : false
      },
      media: query,
      onchange: null,
      addEventListener: vi.fn((type: string, listener: () => void) => {
        if (type === 'change' && query.includes('prefers-reduced-motion')) {
          motionListeners.push(listener)
        }
      }),
      removeEventListener: vi.fn((type: string, listener: () => void) => {
        if (type !== 'change') return
        const index = motionListeners.indexOf(listener)
        if (index >= 0) motionListeners.splice(index, 1)
      }),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn()
    }))
  )
  const frames: FrameRequestCallback[] = []
  const requestAnimationFrame = vi.fn((callback: FrameRequestCallback) => {
    frames.push(callback)
    return frames.length
  })
  const cancelAnimationFrame = vi.fn()
  vi.stubGlobal('requestAnimationFrame', requestAnimationFrame)
  vi.stubGlobal('cancelAnimationFrame', cancelAnimationFrame)
  return {
    frames,
    requestAnimationFrame,
    cancelAnimationFrame,
    setReduced(next: boolean) {
      reduced = next
      for (const listener of [...motionListeners]) listener()
    }
  }
}

function pointerAt(frame: HTMLElement, x: number, y: number) {
  vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue({
    left: 100,
    top: 100,
    right: 700,
    bottom: 500,
    width: 600,
    height: 400,
    x: 100,
    y: 100,
    toJSON: () => ({})
  } as DOMRect)
  fireEvent.pointerMove(frame, { clientX: x, clientY: y, pointerType: 'mouse' })
}

describe('BackendGate 启动工作台', () => {
  it('真实阶段推进三阶段轨道，ready 后进入业务内容', async () => {
    const view = mount(makeStatus('starting-core'))
    await screen.findByTestId('backend-gate')
    expect(screen.getByTestId('backend-gate').getAttribute('data-phase')).toBe('starting-core')
    expect(screen.getByTestId('backend-gate-phase').textContent).toBe('打开数据目录与数据库')
    expect(
      [...view.container.querySelectorAll('.ft-startup__step')].map((node) =>
        node.getAttribute('data-state')
      )
    ).toEqual(['active', 'pending', 'pending'])

    view.emit(
      makeStatus('starting-api', {
        revision: 2,
        detail: '正在启动本地 API / MCP 服务…'
      })
    )
    await waitFor(() =>
      expect(screen.getByTestId('backend-gate').getAttribute('data-phase')).toBe('starting-api')
    )
    expect(
      [...view.container.querySelectorAll('.ft-startup__step')].map((node) =>
        node.getAttribute('data-state')
      )
    ).toEqual(['done', 'active', 'pending'])

    view.emit(makeStatus('starting-bridge', { revision: 3 }))
    await waitFor(() =>
      expect(screen.getByTestId('backend-gate').getAttribute('data-phase')).toBe('starting-bridge')
    )
    expect(
      [...view.container.querySelectorAll('.ft-startup__step')].map((node) =>
        node.getAttribute('data-state')
      )
    ).toEqual(['done', 'done', 'active'])

    view.emit(makeStatus('ready', { revision: 4, detail: '后台服务已就绪' }))
    expect(await screen.findByTestId('ready-content')).toBeTruthy()
    expect(screen.queryByTestId('backend-gate')).toBeNull()
  })

  it('失败时保留详情与最后一次错误，点击重试成功后恢复业务内容', async () => {
    const user = userEvent.setup()
    const view = mount(
      makeStatus('failed', {
        revision: 3,
        detail: '后台初始化失败（数据库损坏）',
        lastError: 'SqliteError: file is not a database',
        attempt: 2
      }),
      makeStatus('ready', { revision: 99, detail: '后台服务已就绪' })
    )
    await screen.findByTestId('backend-gate')
    expect(screen.getByRole('alert')).toBeTruthy()
    expect(screen.getByTestId('backend-gate-detail').textContent).toContain('后台初始化失败')
    expect(screen.getByTestId('backend-gate-attempt').textContent).toContain('2/6')
    expect(screen.getByText('SqliteError: file is not a database')).toBeTruthy()
    expect(
      [...view.container.querySelectorAll('.ft-startup__step')].every(
        (node) => node.getAttribute('data-state') === 'pending'
      )
    ).toBe(true)

    await user.click(screen.getByTestId('backend-gate-retry'))
    expect(view.retry).toHaveBeenCalledTimes(1)
    expect(await screen.findByTestId('ready-content')).toBeTruthy()
  })

  it('blocked 不提供重试，保留重新加载入口和安全说明', async () => {
    mount(
      makeStatus('blocked', {
        detail: '无法确认旧后台进程已退出',
        lastError: '无法确认旧后台进程已退出'
      })
    )
    await screen.findByTestId('backend-gate')
    expect(screen.getByRole('alert').textContent).toContain('已安全停止启动')
    expect(screen.queryByTestId('backend-gate-retry')).toBeNull()
    expect(screen.getByTestId('backend-gate-reload')).toBeTruthy()
    expect(screen.getByText(/不能确认旧后台进程已经退出|未能确认旧后台进程已经退出/)).toBeTruthy()
  })

  it('自动恢复/重启显示恢复次数但不当作失败告警', async () => {
    mount(
      makeStatus('recovering', {
        detail: '后台服务中断，正在安全停止旧后台进程并恢复…',
        attempt: 2,
        maxAttempts: 6
      })
    )
    await screen.findByTestId('backend-gate')
    expect(screen.getByTestId('backend-gate').getAttribute('data-phase')).toBe('recovering')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByTestId('backend-gate-attempt').textContent).toContain('自动恢复第 2/6 次')
    expect(screen.queryByTestId('backend-gate-retry')).toBeNull()
    expect(screen.getByText(/后台服务就绪后会自动进入任务页面/)).toBeTruthy()
  })

  it('等待阶段按帧合并指针位置并限制倾角，离开、失焦后立即回正', async () => {
    const env = stubPointerEnvironment()
    const view = mount(makeStatus('starting-core'))
    await screen.findByTestId('backend-gate')
    const gate = screen.getByTestId('backend-gate')
    await waitFor(() => expect(gate.getAttribute('data-phase')).toBe('starting-core'))
    expect(gate.classList.contains('ft-backend-gate--interactive')).toBe(true)
    const frame = screen.getByTestId('startup-frame')

    pointerAt(frame, 650, 100)
    pointerAt(frame, 680, 120)
    expect(env.requestAnimationFrame).toHaveBeenCalledTimes(1)
    expect(frame.style.getPropertyValue('--ft-startup-ry')).toBe('')
    act(() => env.frames.shift()?.(0))
    const rotateY = Number.parseFloat(frame.style.getPropertyValue('--ft-startup-ry'))
    const rotateX = Number.parseFloat(frame.style.getPropertyValue('--ft-startup-rx'))
    expect(rotateY).toBeGreaterThan(0)
    // 写入 DOM 时保留三位小数，允许显示精度带来的极小舍入差。
    expect(Math.hypot(rotateX, rotateY)).toBeLessThanOrEqual(5 + 0.001)
    expect(Number.parseFloat(document.documentElement.style.getPropertyValue('--ft-startup-parallax-x'))).toBeLessThan(0)
    expect(frame.dataset.pointerActive).toBe('true')
    expect(document.documentElement.dataset.startupPointer).toBe('active')

    fireEvent.pointerOut(frame, { relatedTarget: document.body })
    expect(frame.style.getPropertyValue('--ft-startup-rx')).toBe('')
    expect(frame.style.getPropertyValue('--ft-startup-ry')).toBe('')
    expect(frame.dataset.pointerActive).toBeUndefined()
    expect(document.documentElement.dataset.startupPointer).toBeUndefined()
    expect(document.documentElement.style.getPropertyValue('--ft-startup-parallax-x')).toBe('')

    pointerAt(frame, 620, 300)
    act(() => env.frames.shift()?.(0))
    expect(frame.dataset.pointerActive).toBe('true')
    act(() => {
      window.dispatchEvent(new Event('blur'))
    })
    expect(frame.dataset.pointerActive).toBeUndefined()
    expect(document.documentElement.dataset.startupPointer).toBeUndefined()

    view.emit(makeStatus('failed', { revision: 2 }))
    await waitFor(() =>
      expect(screen.getByTestId('backend-gate').classList.contains('ft-backend-gate--interactive')).toBe(false)
    )
    const failedFrame = screen.getByTestId('startup-frame')
    pointerAt(failedFrame, 650, 200)
    expect(env.requestAnimationFrame).toHaveBeenCalledTimes(2)
  })

  it('失败、阻断、恢复期间不启用倾斜，减少动态效果与粗指针同样不启用', async () => {
    const env = stubPointerEnvironment()
    mount(makeStatus('recovering', { revision: 2 }))
    const gate = await screen.findByTestId('backend-gate')
    await waitFor(() => expect(gate.getAttribute('data-phase')).toBe('recovering'))
    expect(gate.classList.contains('ft-backend-gate--interactive')).toBe(false)
    pointerAt(screen.getByTestId('startup-frame'), 650, 200)
    expect(env.requestAnimationFrame).not.toHaveBeenCalled()

    for (const phase of ['blocked', 'failed', 'restarting', 'stopped'] as const) {
      cleanup()
      vi.clearAllMocks()
      mount(makeStatus(phase, { revision: 3 }))
      const phaseGate = await screen.findByTestId('backend-gate')
      await waitFor(() => expect(phaseGate.getAttribute('data-phase')).toBe(phase))
      expect(phaseGate.classList.contains('ft-backend-gate--interactive')).toBe(false)
      pointerAt(screen.getByTestId('startup-frame'), 650, 200)
      expect(env.requestAnimationFrame).not.toHaveBeenCalled()
    }
    cleanup()
    vi.clearAllMocks()

    const reduced = stubPointerEnvironment({ reduced: true })
    mount(makeStatus('starting-core'))
    await screen.findByTestId('backend-gate')
    pointerAt(screen.getByTestId('startup-frame'), 650, 200)
    expect(reduced.requestAnimationFrame).not.toHaveBeenCalled()
    cleanup()
    vi.clearAllMocks()

    const coarse = stubPointerEnvironment({ fine: false })
    mount(makeStatus('starting-core'))
    await screen.findByTestId('backend-gate')
    pointerAt(screen.getByTestId('startup-frame'), 650, 200)
    expect(coarse.requestAnimationFrame).not.toHaveBeenCalled()
  })

  it('真实启动框轴边缘写入 5°，四角合计不超过 5°，取消、隐藏、减少动态与恢复均会复位', async () => {
    const env = stubPointerEnvironment()
    const view = mount(makeStatus('starting-bridge'))
    await screen.findByTestId('backend-gate')
    const frame = screen.getByTestId('startup-frame')
    const root = document.documentElement

    // 主框矩形为 left=100/top=100/width=600/height=400；右下轴边缘对应 x=1, y=0。
    pointerAt(frame, 700, 300)
    act(() => env.frames.shift()?.(0))
    expect(Number.parseFloat(frame.style.getPropertyValue('--ft-startup-ry'))).toBe(5)
    expect(Number.parseFloat(frame.style.getPropertyValue('--ft-startup-rx'))).toBe(0)
    expect(root.style.getPropertyValue('--ft-startup-parallax-x')).toBe('-5.00px')
    expect(root.style.getPropertyValue('--ft-startup-parallax-y')).toBe('0.00px')
    expect(frame.dataset.pointerActive).toBe('true')

    // 左上角 x=-1, y=-1：两个轴各约 3.536°，三位小数写入后合成角仍受 5° 约束。
    pointerAt(frame, 100, 100)
    act(() => env.frames.shift()?.(0))
    const cornerX = Number.parseFloat(frame.style.getPropertyValue('--ft-startup-rx'))
    const cornerY = Number.parseFloat(frame.style.getPropertyValue('--ft-startup-ry'))
    expect(cornerX).toBeGreaterThan(0)
    expect(cornerY).toBeLessThan(0)
    expect(Math.hypot(cornerX, cornerY)).toBeLessThanOrEqual(5 + 0.002)
    expect(root.style.getPropertyValue('--ft-startup-parallax-x')).toBe('5.00px')
    expect(root.style.getPropertyValue('--ft-startup-parallax-y')).toBe('4.00px')

    fireEvent.pointerCancel(frame)
    expect(frame.style.getPropertyValue('--ft-startup-rx')).toBe('')
    expect(frame.style.getPropertyValue('--ft-startup-ry')).toBe('')
    expect(frame.dataset.pointerActive).toBeUndefined()
    expect(root.dataset.startupPointer).toBeUndefined()

    pointerAt(frame, 700, 300)
    act(() => env.frames.shift()?.(0))
    expect(frame.dataset.pointerActive).toBe('true')
    env.setReduced(true)
    expect(frame.style.getPropertyValue('--ft-startup-rx')).toBe('')
    expect(frame.style.getPropertyValue('--ft-startup-ry')).toBe('')
    expect(frame.dataset.pointerActive).toBeUndefined()
    expect(root.style.getPropertyValue('--ft-startup-parallax-x')).toBe('')
    env.setReduced(false)

    pointerAt(frame, 700, 300)
    act(() => env.frames.shift()?.(0))
    expect(frame.dataset.pointerActive).toBe('true')
    const originalHidden = Object.getOwnPropertyDescriptor(document, 'hidden')
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    try {
      document.dispatchEvent(new Event('visibilitychange'))
      expect(frame.style.getPropertyValue('--ft-startup-ry')).toBe('')
      expect(frame.dataset.pointerActive).toBeUndefined()
      expect(root.dataset.startupPointer).toBeUndefined()
    } finally {
      if (originalHidden) Object.defineProperty(document, 'hidden', originalHidden)
      else delete (document as unknown as { hidden?: boolean }).hidden
    }

    pointerAt(frame, 700, 300)
    act(() => env.frames.shift()?.(0))
    expect(frame.dataset.pointerActive).toBe('true')
    view.emit(makeStatus('recovering', { revision: 2 }))
    await waitFor(() =>
      expect(screen.getByTestId('backend-gate').classList.contains('ft-backend-gate--interactive')).toBe(false)
    )
    const recoveringFrame = screen.getByTestId('startup-frame')
    expect(recoveringFrame.style.getPropertyValue('--ft-startup-ry')).toBe('')
    expect(recoveringFrame.dataset.pointerActive).toBeUndefined()
    expect(root.style.getPropertyValue('--ft-startup-parallax-x')).toBe('')
    expect(root.dataset.startupPointer).toBeUndefined()
  })
})
