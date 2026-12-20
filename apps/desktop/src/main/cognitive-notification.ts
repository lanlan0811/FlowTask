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
