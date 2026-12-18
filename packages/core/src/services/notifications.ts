import { and, eq, inArray, isNotNull, lte, type SQL } from 'drizzle-orm'
import type { Task } from '@flowtask/contracts'
import type { CoreContext } from '../context'
import { notificationLogs, tasks } from '../db/schema'
import { newId } from '../util'

export interface FiredDueNotification {
  task: Task
  dueAt: string
  firedAt: string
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
            kind: 'due',
            dueAt: task.dueAt,
            firedAt: nowIso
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
}
