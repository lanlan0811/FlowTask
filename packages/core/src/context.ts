import { EventEmitter } from 'node:events'
import type Database from 'better-sqlite3'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import type { DomainEvent, Source } from '@flowtask/contracts'
import * as schema from './db/schema'
import type { Schema } from './db/schema'
import { newId } from './util'

export type CoreDb = BetterSQLite3Database<Schema>

export interface CoreContextOptions {
  sqlite: Database.Database
  db: CoreDb
  dataDir: string
  events: EventEmitter
  now: () => Date
}

export class CoreContext {
  readonly sqlite: Database.Database
  readonly db: CoreDb
  readonly dataDir: string
  readonly artifactsDir: string
  readonly backupsDir: string
  readonly events: EventEmitter
  private readonly now: () => Date
  private transactionDepth = 0
  private pendingEvents: DomainEvent[] = []
  private pendingAfterRollback: Array<() => void> = []

  constructor(options: CoreContextOptions) {
    this.sqlite = options.sqlite
    this.db = options.db
    this.dataDir = options.dataDir
    this.artifactsDir = `${options.dataDir}/artifacts`
    this.backupsDir = `${options.dataDir}/backups`
    this.events = options.events
    this.now = options.now
  }

  nowDate(): Date {
    return this.now()
  }

  nowIso(): string {
    return this.now().toISOString()
  }

  /**
   * 所有写操作都在这里包一层：同一连接上的 SQLite 事务 + 提交后统一发领域事件。
   * better-sqlite3 是同步 API，服务层也全部保持同步，避免事务跨 await。
   */
  runWrite<T>(fn: () => T): T {
    const isTop = this.transactionDepth === 0
    if (isTop) {
      this.pendingEvents = []
      this.pendingAfterRollback = []
    }
    this.transactionDepth += 1
    let result: T
    try {
      result = this.sqlite.transaction(fn)()
    } catch (error) {
      this.transactionDepth -= 1
      if (isTop) {
        this.pendingEvents = []
        const callbacks = this.pendingAfterRollback
        this.pendingAfterRollback = []
        // 完成保护会在事务内发现快照变化并抛错；若该失效写入随事务回滚，
        // 外部重试便看不到 stale。让调用方登记回滚后的补偿写，使失效与新
        // attempt 在回滚后以独立事务重新落盘。
        for (const callback of callbacks) {
          try {
            callback()
          } catch (callbackError) {
            console.error(
              '[flowtask] 事务回滚补偿失败:',
              callbackError instanceof Error ? callbackError.message : String(callbackError)
            )
          }
        }
      }
      throw error
    }
    this.transactionDepth -= 1
    if (isTop) {
      const events = this.pendingEvents
      this.pendingEvents = []
      this.pendingAfterRollback = []
      for (const event of events) this.events.emit('domain-event', event)
    }
    return result
  }

  /**
   * 在当前顶层写事务回滚后执行补偿函数。用于跨事务不变量修复（例如完成
   * guard 发现 stale 后必须先提交失效，再拒绝完成）。事务成功提交则丢弃；
   * 不在事务中调用时无操作（由调用方自己的常规写入保证）。
   */
  afterRollback(callback: () => void): void {
    if (this.transactionDepth > 0) this.pendingAfterRollback.push(callback)
  }

  emitEvent(
    type: DomainEvent['type'],
    action: string,
    source: Source,
    entityId?: string,
    scopeTaskIds?: string[]
  ): void {
    const event: DomainEvent = {
      id: newId(),
      type,
      action,
      source,
      entityId,
      createdAt: this.nowIso(),
      ...(scopeTaskIds !== undefined ? { scopeTaskIds: [...scopeTaskIds] } : {})
    }
    if (this.transactionDepth > 0) {
      this.pendingEvents.push(event)
    } else {
      this.events.emit('domain-event', event)
    }
  }
}

export function createContext(options: Omit<CoreContextOptions, 'db'> & { db?: CoreDb }): CoreContext {
  const db = options.db ?? drizzle(options.sqlite, { schema })
  return new CoreContext({ ...options, db })
}
