import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode
} from 'react'
import {
  AlertTriangle,
  BrainCircuit,
  Check,
  Database,
  Loader2,
  RefreshCw,
  Server,
  ShieldCheck
} from 'lucide-react'
import type { BackendPhase, BackendStatus } from '@flowtask/contracts'
import { BrandMark } from '@/components/common/BrandMark'
import { errorMessage } from '@/lib/format'
import { chooseBackendStatus } from '@/lib/backend-status-order'
import { startupTiltForPointer } from '@/lib/startup-tilt'
import { cn } from '@/lib/utils'

const PHASE_LABEL: Record<BackendPhase, string> = {
  idle: '等待启动',
  'starting-core': '打开数据目录与数据库',
  'starting-api': '启动本地 API / MCP 服务',
  'starting-bridge': '启动画布桥与认知运行时',
  ready: '已就绪',
  recovering: '后台服务中断，正在自动恢复',
  restarting: '正在安全重启后台服务',
  blocked: '已安全阻断启动',
  failed: '启动失败',
  stopped: '后台服务已停止'
}

const STARTUP_STEPS = [
  {
    label: '数据与数据库',
    description: '打开本机数据库并校验迁移',
    icon: Database
  },
  {
    label: '本地 API / MCP',
    description: '启动只监听 127.0.0.1 的服务',
    icon: Server
  },
  {
    label: '画布桥与认知运行时',
    description: '恢复画布连接与认知调度',
    icon: BrainCircuit
  }
] as const

const TILTABLE_PHASES: ReadonlySet<BackendPhase> = new Set([
  'idle',
  'starting-core',
  'starting-api',
  'starting-bridge'
])

function activeStepIndex(phase: BackendPhase | 'loading'): number {
  if (phase === 'starting-api') return 1
  if (phase === 'starting-bridge') return 2
  return 0
}

function StatusIcon({ failure, recovering }: { failure: boolean; recovering: boolean }) {
  if (failure) return <AlertTriangle className="ts-icon" aria-hidden="true" />
  if (recovering) return <RefreshCw className="ts-icon animate-spin" aria-hidden="true" />
  return <Loader2 className="ts-icon animate-spin" aria-hidden="true" />
}

/**
 * Unified startup/recovery screen. The main process owns backend phases so a
 * stuck or repeatedly crashing service always has an actionable state instead
 * of leaving the renderer on a spinner or generic query error.
 */
export function BackendGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<BackendStatus | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [retrying, setRetrying] = useState(false)
  const mounted = useRef(true)
  const frameRef = useRef<HTMLDivElement>(null)
  const tiltFrameRequest = useRef<number | null>(null)
  const pointerPosition = useRef<{ x: number; y: number } | null>(null)

  const acceptStatus = useCallback((next: BackendStatus): void => {
    setStatus((previous) => chooseBackendStatus(previous, next))
  }, [])

  useEffect(() => {
    let alive = true
    mounted.current = true
    const unsubscribe = window.flowtask.events.onBackendStatus((next) => {
      if (!alive) return
      acceptStatus(next)
      setLoadError(null)
    })
    window.flowtask.backend
      .status()
      .then((next) => {
        if (alive) acceptStatus(next)
      })
      .catch((error: unknown) => {
        if (alive) setLoadError(errorMessage(error))
      })
    return () => {
      alive = false
      mounted.current = false
      unsubscribe()
    }
  }, [acceptStatus])

  const retry = useCallback(async () => {
    if (retrying) return
    setRetrying(true)
    setLoadError(null)
    try {
      const next = await window.flowtask.backend.retry()
      if (mounted.current) acceptStatus(next)
    } catch (error) {
      if (mounted.current) setLoadError(errorMessage(error))
    } finally {
      if (mounted.current) setRetrying(false)
    }
  }, [acceptStatus, retrying])

  // 只在真正的等待启动阶段提供景深反馈；失败、阻断、重试、恢复与停止状态
  // 一律保持静止，优先保证错误信息和操作按钮稳定。
  const interactive =
    !loadError && !retrying && (status === null || TILTABLE_PHASES.has(status.phase))

  const resetTilt = useCallback(() => {
    if (tiltFrameRequest.current !== null) {
      window.cancelAnimationFrame?.(tiltFrameRequest.current)
      tiltFrameRequest.current = null
    }
    pointerPosition.current = null
    const frame = frameRef.current
    if (frame) {
      frame.style.removeProperty('--ft-startup-rx')
      frame.style.removeProperty('--ft-startup-ry')
      delete frame.dataset.pointerActive
    }
    const root = document.documentElement
    root.style.removeProperty('--ft-startup-parallax-x')
    root.style.removeProperty('--ft-startup-parallax-y')
    delete root.dataset.startupPointer
  }, [])

  const canTilt = useCallback((): boolean => {
    if (typeof window.matchMedia !== 'function') return false
    return (
      window.matchMedia('(hover: hover) and (pointer: fine)').matches &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
  }, [])

  const applyTilt = useCallback(() => {
    tiltFrameRequest.current = null
    const frame = frameRef.current
    const pointer = pointerPosition.current
    if (!frame || !pointer || !canTilt()) return
    const rect = frame.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const normalizedX = ((pointer.x - rect.left) / rect.width) * 2 - 1
    const normalizedY = ((pointer.y - rect.top) / rect.height) * 2 - 1
    const tilt = startupTiltForPointer(normalizedX, normalizedY)
    frame.style.setProperty('--ft-startup-rx', `${tilt.rotateX.toFixed(3)}deg`)
    frame.style.setProperty('--ft-startup-ry', `${tilt.rotateY.toFixed(3)}deg`)
    frame.dataset.pointerActive = 'true'
    const root = document.documentElement
    root.style.setProperty('--ft-startup-parallax-x', `${tilt.parallaxX.toFixed(2)}px`)
    root.style.setProperty('--ft-startup-parallax-y', `${tilt.parallaxY.toFixed(2)}px`)
    root.dataset.startupPointer = 'active'
  }, [canTilt])

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!interactive || event.pointerType === 'touch' || !canTilt()) return
      pointerPosition.current = { x: event.clientX, y: event.clientY }
      if (tiltFrameRequest.current === null) {
        tiltFrameRequest.current = window.requestAnimationFrame(applyTilt)
      }
    },
    [applyTilt, canTilt, interactive]
  )

  useEffect(() => {
    if (!interactive) {
      resetTilt()
      return
    }
    const handleBlur = (): void => resetTilt()
    const handleVisibility = (): void => {
      if (document.hidden) resetTilt()
    }
    const motionQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null
    const handleMotionChange = (): void => {
      if (motionQuery?.matches) resetTilt()
    }
    window.addEventListener('blur', handleBlur)
    document.addEventListener('visibilitychange', handleVisibility)
    motionQuery?.addEventListener?.('change', handleMotionChange)
    return () => {
      window.removeEventListener('blur', handleBlur)
      document.removeEventListener('visibilitychange', handleVisibility)
      motionQuery?.removeEventListener?.('change', handleMotionChange)
      resetTilt()
    }
  }, [interactive, resetTilt])

  if (status?.phase === 'ready') return <>{children}</>

  const blocked = status?.phase === 'blocked'
  const failure = status?.phase === 'failed' || blocked || Boolean(loadError)
  const recovering = status?.phase === 'recovering' || status?.phase === 'restarting'
  const detail = loadError ?? status?.detail ?? '正在连接 FlowTask 后台服务…'
  const phase = status?.phase ?? 'loading'
  const label = status ? PHASE_LABEL[status.phase] : '正在连接后台服务'
  const attemptLabel =
    status && status.attempt > 0 && !blocked
      ? status.phase === 'failed'
        ? `已自动恢复 ${status.attempt}/${status.maxAttempts} 次，仍未成功`
        : `自动恢复第 ${status.attempt}/${status.maxAttempts} 次`
      : null
  const title = blocked
    ? 'FlowTask 已安全停止启动'
    : failure
      ? 'FlowTask 启动失败'
      : '正在启动 FlowTask'
  const activeStep = failure ? -1 : activeStepIndex(phase)
  const stepCounter = activeStep >= 0 ? `${activeStep + 1} / ${STARTUP_STEPS.length}` : '需要处理'

  return (
    <div
      className={cn(
        'ft-backend-gate',
        failure && 'ft-backend-gate--failure',
        recovering && 'ft-backend-gate--recovering',
        interactive && 'ft-backend-gate--interactive'
      )}
      data-testid="backend-gate"
      data-phase={phase}
      data-revision={status?.revision ?? 0}
      data-generation={status?.generation ?? 0}
    >
      <div
        className="ft-startup__frame"
        ref={frameRef}
        data-testid="startup-frame"
        onPointerMove={handlePointerMove}
        onPointerLeave={resetTilt}
        onPointerCancel={resetTilt}
      >
        <aside className="ft-startup__brand" aria-hidden="true">
          <div className="ft-startup__brandline">
            <BrandMark className="ft-startup__mark" />
            <span>
              <strong>简程 FlowTask</strong>
              <small>LOCAL TASK DESK</small>
            </span>
          </div>
          <div className="ft-startup__pitch">
            <span className="ft-startup__eyebrow">LOCAL-FIRST · VIBE CODING</span>
            <p>
              把想法变成任务，
              <br />
              把每次交付留在本机。
            </p>
          </div>
          <div className="ft-startup__facts">
            <span>
              <ShieldCheck className="ts-icon" />
              仅本机
            </span>
            <span>SQLite</span>
            <span>127.0.0.1</span>
          </div>
        </aside>

        <main
          className="ft-startup__panel"
          role={failure ? 'alert' : 'status'}
          aria-live="polite"
          aria-atomic="true"
        >
          <div className="ft-startup__topline">
            <span className="ft-startup__kicker">系统启动</span>
            <span className="ft-startup__stepcounter">阶段 {stepCounter}</span>
          </div>

          <div className="ft-startup__title">
            <StatusIcon failure={failure} recovering={recovering} />
            <h1>{title}</h1>
          </div>
          <p className="ft-startup__phase" data-testid="backend-gate-phase">
            {label}
          </p>
          <p className="ft-startup__detail" data-testid="backend-gate-detail">
            {detail}
          </p>
          {attemptLabel ? (
            <p className="ft-startup__attempt" data-testid="backend-gate-attempt">
              {attemptLabel}
            </p>
          ) : null}

          <ol className="ft-startup__steps" aria-label="启动进度">
            {STARTUP_STEPS.map((step, index) => {
              const Icon = step.icon
              const state =
                activeStep > index ? 'done' : activeStep === index ? 'active' : 'pending'
              return (
                <li key={step.label} className="ft-startup__step" data-state={state}>
                  <span className="ft-startup__stepicon" aria-hidden="true">
                    {state === 'done' ? (
                      <Check className="ts-icon" />
                    ) : state === 'active' ? (
                      <Loader2 className="ts-icon animate-spin" />
                    ) : (
                      <Icon className="ts-icon" />
                    )}
                  </span>
                  <span className="ft-startup__stepcopy">
                    <strong>{step.label}</strong>
                    <small>{step.description}</small>
                  </span>
                  <span className="ft-startup__stepstate">
                    {state === 'done' ? '已完成' : state === 'active' ? '进行中' : '等待'}
                  </span>
                </li>
              )
            })}
          </ol>

          {failure ? (
            <div className="ft-startup__alerts">
              {status?.lastError && status.lastError !== detail ? (
                <pre className="ft-startup__error">{status.lastError}</pre>
              ) : null}
              <div className="ft-startup__actions">
                {blocked ? null : (
                  <button
                    type="button"
                    className="ts-btn ts-btn--primary"
                    onClick={() => void retry()}
                    disabled={retrying}
                    data-testid="backend-gate-retry"
                  >
                    <RefreshCw
                      className={`ts-icon${retrying ? ' animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    {retrying ? '正在重试…' : '重试'}
                  </button>
                )}
                <button
                  type="button"
                  className="ts-btn ts-btn--secondary"
                  onClick={() => window.location.reload()}
                  data-testid="backend-gate-reload"
                >
                  重新加载界面
                </button>
              </div>
              {blocked ? (
                <p className="ft-startup__hint">
                  {
                    '未能确认旧后台进程已经退出。为防止两个数据库写入实例同时运行，FlowTask 不会启动新后台；请彻底退出应用，必要时在任务管理器中结束残留的简程 FlowTask 进程后再重新启动。'
                  }
                </p>
              ) : (
                <p className="ft-startup__hint">
                  重试会先安全结束旧后台，确认退出后才启动新的写入实例；如数据文件损坏，请先修复或备份后恢复再重试。
                </p>
              )}
            </div>
          ) : (
            <p className="ft-startup__hint">
              窗口保持可响应；后台服务就绪后会自动进入任务页面。
            </p>
          )}
        </main>
      </div>
    </div>
  )
}
