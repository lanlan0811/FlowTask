import type { CognitiveSessionDetail, DomainEvent } from '@flowtask/contracts'

const MAX_BODY_LENGTH = 220

/**
 * 只有一次新的 escalate 周期才提醒；遵守通知总开关与平台 Notification 能力。
 */
export function shouldNotifyCognitiveEscalation(
  event: Pick<DomainEvent, 'type' | 'action'>,
  notificationsEnabled: boolean,
  notificationSupported: boolean
): boolean {
  return (
    notificationsEnabled &&
    notificationSupported &&
    event.type === 'cognitive.changed' &&
    event.action === 'cognitive.cycle.escalate'
  )
}

export function buildCognitiveEscalationNotice(session: CognitiveSessionDetail): {
  title: string
  body: string
} {
  const control = session.state?.state.control
  const reason = control?.waitReasonText ?? control?.waitReason ?? '需要人工介入'
  const raw = `「${session.session.objective.title}」${reason}`
  const body = raw.length > MAX_BODY_LENGTH ? `${raw.slice(0, MAX_BODY_LENGTH - 1)}…` : raw
  return { title: 'FCVM 需要人工介入', body }
}

export interface CognitiveEscalationDispatchDeps {
  notificationsEnabled: boolean
  notificationSupported: boolean
  getSession: (sessionId: string) => Promise<CognitiveSessionDetail>
  show: (notice: { title: string; body: string }, onClick: () => void) => void
  record: (input: {
    eventId: string
    sessionId: string
    taskId: string
    title: string
    body: string
  }) => Promise<unknown>
  openSession: (sessionId: string) => void
  reportError: (error: unknown) => void
}

/**
 * 主进程的 FCVM 升级通知调度：先实际 show，再把同一条通知写入持久化通知日志。
 * 纯依赖注入形式便于单测；返回是否完成了一次通知与记录。
 */
export async function dispatchCognitiveEscalationNotification(
  event: DomainEvent,
  deps: CognitiveEscalationDispatchDeps
): Promise<boolean> {
  if (
    !shouldNotifyCognitiveEscalation(
      event,
      deps.notificationsEnabled,
      deps.notificationSupported
    )
  ) {
    return false
  }
  const sessionId = event.entityId
  if (!sessionId) return false
  try {
    const session = await deps.getSession(sessionId)
    const notice = buildCognitiveEscalationNotice(session)
    deps.show(notice, () => deps.openSession(sessionId))
    await deps.record({
      eventId: event.id,
      sessionId,
      taskId: session.session.rootTaskId,
      title: notice.title,
      body: notice.body
    })
    return true
  } catch (error) {
    deps.reportError(error)
    return false
  }
}
