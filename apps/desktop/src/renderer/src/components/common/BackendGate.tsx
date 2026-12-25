import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react'
import type { BackendPhase, BackendStatus } from '@flowtask/contracts'
import { errorMessage } from '@/lib/format'
import { chooseBackendStatus } from '@/lib/backend-status-order'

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

function StatusIcon({ failure }: { failure: boolean }) {
  if (failure) return <AlertTriangle className="ts-icon" aria-hidden="true" />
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

  if (status?.phase === 'ready') return <>{children}</>

  const blocked = status?.phase === 'blocked'
  const failure = status?.phase === 'failed' || blocked || Boolean(loadError)
  const detail = loadError ?? status?.detail ?? '正在连接 FlowTask 后台服务…'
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

  return (
    <div
      className="ft-backend-gate"
      data-testid="backend-gate"
      data-phase={status?.phase ?? 'loading'}
      data-revision={status?.revision ?? 0}
      data-generation={status?.generation ?? 0}
    >
      <main className="ft-backend-gate__card" role="status" aria-live="polite">
        <span className="ft-backend-gate__brand">简程 FlowTask</span>
        <div className="ft-backend-gate__title">
          <StatusIcon failure={failure} />
          <h1>{title}</h1>
        </div>
        <p className="ft-backend-gate__phase" data-testid="backend-gate-phase">
          {label}
        </p>
        <p className="ft-backend-gate__detail" data-testid="backend-gate-detail">
          {detail}
        </p>
        {attemptLabel ? (
          <p className="ft-backend-gate__attempt" data-testid="backend-gate-attempt">
            {attemptLabel}
          </p>
        ) : null}
        {failure ? (
          <>
            {status?.lastError && status.lastError !== detail ? (
              <pre className="ft-backend-gate__error">{status.lastError}</pre>
            ) : null}
            <div className="ft-backend-gate__actions">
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
              <p className="ft-backend-gate__hint">
                {'未能确认旧后台进程已经退出。为防止两个数据库写入实例同时运行，FlowTask 不会启动新后台；请彻底退出应用，必要时在任务管理器中结束残留的简程 FlowTask 进程后再重新启动。'}
              </p>
            ) : (
              <p className="ft-backend-gate__hint">
                重试会先安全结束旧后台，确认退出后才启动新的写入实例；如数据文件损坏，请先修复或备份后恢复再重试。
              </p>
            )}
          </>
        ) : (
          <p className="ft-backend-gate__hint">
            窗口保持可响应；后台服务就绪后会自动进入任务页面。
          </p>
        )}
      </main>
    </div>
  )
}
