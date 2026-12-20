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
    if (isTop) this.pendingEvents = []
    this.transactionDepth += 1
    try {
      const result = this.sqlite.transaction(fn)()
      this.transactionDepth -= 1
      if (isTop) {
        const events = this.pendingEvents
        this.pendingEvents = []
        for (const event of events) this.events.emit('domain-event', event)
      }
      return result
    } catch (error) {
      this.transactionDepth -= 1
      if (isTop) this.pendingEvents = []
      throw error
    }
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
