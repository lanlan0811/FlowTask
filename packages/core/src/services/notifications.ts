import { and, eq, inArray, isNotNull, lte, type SQL } from 'drizzle-orm'
import type {
  NotificationLog,
  RecordCognitiveEscalationNotificationInput,
  Task
} from '@flowtask/contracts'
import type { CoreContext } from '../context'
import { notificationLogs, tasks } from '../db/schema'
import { newId, truncate } from '../util'

export interface FiredDueNotification {
  task: Task
  dueAt: string
  firedAt: string
}

export interface RecordedNotification {
  log: NotificationLog
  recorded: boolean
}

export class NotificationsService {
  constructor(private readonly ctx: CoreContext) {}

  /**
   * 每个 (task_id, due_at) 只提醒一次。通知日志表上的唯一索引做最后一道保证。
   */
  fireDueNotifications(now: Date = this.ctx.nowDate()): FiredDueNotification[] {
    const nowIso = now.toISOString()
    return this.ctx.runWrite(() => {
      const conditions: SQL[] = [
        isNotNull(tasks.dueAt),
        inArray(tasks.status, ['pending', 'in_progress']),
        lte(tasks.dueAt, nowIso)
      ]
      const dueTasks = this.ctx.db
        .select()
        .from(tasks)
        .where(and(...conditions))
        .all()
      const fired: FiredDueNotification[] = []
      for (const task of dueTasks) {
        if (!task.dueAt) continue
        const existing = this.ctx.db
          .select({ id: notificationLogs.id })
          .from(notificationLogs)
          .where(
            and(eq(notificationLogs.taskId, task.id), eq(notificationLogs.dueAt, task.dueAt))
          )
          .get()
        if (existing) continue
        this.ctx.db
          .insert(notificationLogs)
          .values({
            id: newId(),
            taskId: task.id,
            sessionId: null,
            kind: 'due',
            title: '简程 FlowTask',
            body: truncate(`任务到期：${task.title}`, 4000),
            dueAt: task.dueAt,
            firedAt: nowIso,
            sourceEventId: null
          })
          .run()
        fired.push({ task, dueAt: task.dueAt, firedAt: nowIso })
      }
      if (fired.length > 0) {
        this.ctx.emitEvent('logs.changed', 'notifications.fire', 'ui')
      }
      return fired
    })
  }

  /**
   * FCVM 升级提醒的系统通知已经发出后记录一条通知日志。
   * 以触发事件的 id 去重，避免同一升级周期因重复事件写多条。
   */
  recordCognitiveEscalation(
    input: RecordCognitiveEscalationNotificationInput
  ): RecordedNotification {
    return this.ctx.runWrite(() => {
      const existing = this.ctx.db
        .select()
        .from(notificationLogs)
        .where(eq(notificationLogs.sourceEventId, input.eventId))
        .get()
      if (existing) return { log: existing, recorded: false }

      const row: NotificationLog = {
        id: newId(),
        taskId: input.taskId,
        sessionId: input.sessionId,
        kind: 'cognitive_escalation',
        title: truncate(input.title, 500),
        body: truncate(input.body, 4000),
        dueAt: null,
        firedAt: this.ctx.nowIso(),
        sourceEventId: input.eventId
      }
      this.ctx.db.insert(notificationLogs).values(row).run()
      this.ctx.emitEvent('logs.changed', 'notifications.cognitive_escalation', 'fcvm', input.taskId)
      return { log: row, recorded: true }
    })
  }
}
