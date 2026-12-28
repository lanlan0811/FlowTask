import fs from 'node:fs'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import type Database from 'better-sqlite3'
import type { DomainEvent } from '@flowtask/contracts'
import { ConfigStore } from './config-store'
import { CoreContext, createContext, type CoreDb } from './context'
import { closeDatabase, openDatabase } from './db/connection'
import { AcceptanceService } from './services/acceptance'
import { BrainstormsService } from './services/brainstorms'
import { CognitiveService } from './services/cognitive'
import { DeliveryGateService } from './services/delivery-gate'
import { DshCanvasBridgeService } from './services/dsh-canvas-bridge'
import { EvidenceService } from './services/evidence'
import { GitService } from './services/git'
import { IssuesService } from './services/issues'
import { LogsService } from './services/logs'
import { MobileService } from './services/mobile'
import { NotificationsService } from './services/notifications'
import { SettingsService } from './services/settings'
import { TasksService } from './services/tasks'
import { TemplatesService } from './services/templates'

export interface CoreOptions {
  dataDir: string
  now?: () => Date
  appVersion?: string
  events?: EventEmitter
}

export class FlowTaskCore {
  readonly sqlite: Database.Database
  readonly db: CoreDb
  readonly context: CoreContext
  readonly configStore: ConfigStore
  readonly events: EventEmitter
  readonly dbPath: string
  readonly migrationBackupPath: string | null
  readonly dataDir: string
  readonly tasks: TasksService
  readonly acceptance: AcceptanceService
  readonly issues: IssuesService
  readonly evidence: EvidenceService
  readonly git: GitService
  readonly brainstorms: BrainstormsService
  readonly templates: TemplatesService
  readonly logs: LogsService
  readonly mobile: MobileService
  readonly settings: SettingsService
  readonly notifications: NotificationsService
  readonly cognitive: CognitiveService
  readonly deliveryGate: DeliveryGateService
  readonly dshBridge: DshCanvasBridgeService
  private closed = false

  constructor(options: CoreOptions) {
    this.dataDir = path.resolve(options.dataDir)
    fs.mkdirSync(this.dataDir, { recursive: true })
    fs.mkdirSync(path.join(this.dataDir, 'artifacts'), { recursive: true })
    fs.mkdirSync(path.join(this.dataDir, 'backups'), { recursive: true })
    this.configStore = new ConfigStore(this.dataDir)
    this.configStore.load()
    const now = options.now ?? (() => new Date())
    const opened = openDatabase(this.dataDir, { now: now() })
    this.sqlite = opened.sqlite
    this.db = opened.db
    this.dbPath = opened.dbPath
    this.migrationBackupPath = opened.backupPath
    this.events = options.events ?? new EventEmitter()
    this.context = createContext({
      sqlite: this.sqlite,
      db: this.db,
      dataDir: this.dataDir,
      events: this.events,
      now
    })
    this.tasks = new TasksService(this.context)
    this.issues = new IssuesService(this.context)
    this.acceptance = new AcceptanceService(this.context)
    this.evidence = new EvidenceService(this.context)
    this.git = new GitService(this.context, (taskId) =>
      this.deliveryGate.notifyExplicitGitRepoBound(taskId)
    )
    this.brainstorms = new BrainstormsService(this.context)
    this.templates = new TemplatesService(this.context)
    this.logs = new LogsService(this.context)
    this.settings = new SettingsService(
      this.context,
      this.configStore,
      this.logs,
      options.appVersion ?? '2.5.3'
    )
    this.notifications = new NotificationsService(this.context)
    this.deliveryGate = new DeliveryGateService(this.context)
    this.dshBridge = new DshCanvasBridgeService(this.context)
    this.cognitive = new CognitiveService(this.context, this.configStore, this.deliveryGate)
    this.mobile = new MobileService(
      this.context,
      this.tasks,
      this.issues,
      this.evidence,
      this.git,
      this.cognitive,
      this.deliveryGate
    )
    this.context.setAfterCommitHook((events) => this.cognitive.onAfterCommit(events))
    this.deliveryGate.start()
  }

  onDomainEvent(listener: (event: DomainEvent) => void): () => void {
    this.events.on('domain-event', listener)
    return () => this.events.off('domain-event', listener)
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.context.setAfterCommitHook(null)
    this.deliveryGate.dispose()
    closeDatabase(this.sqlite)
  }
}

export function createCore(options: CoreOptions): FlowTaskCore {
  return new FlowTaskCore(options)
}

export { resolveDataDir, generateApiToken } from './config-store'
export { ConfigStore } from './config-store'
export { FlowTaskError, fail, isFlowTaskError } from './errors'
export { findNextTask } from './services/scheduler'
export { parseOutline } from './services/outline'
export { createBackup, listBackups } from './db/connection'
export { CognitiveService } from './services/cognitive'
export {
  COGNITIVE_AUTOMATION_LIMITS,
  AUTO_TRIGGER_REASON_TEXT,
  automationReasonText,
  automationRetryDelayMs,
  decideAutoRegistration,
  isTerminalCognitiveStatus,
  isUnfinishedCognitiveStatus
} from './services/cognitive/automation'
export { DeliveryGateService } from './services/delivery-gate'
export { MobileService } from './services/mobile'
export { DshCanvasBridgeService, type IssuedCanvasBridgeClient } from './services/dsh-canvas-bridge'
export { MAX_RETAINED_CYCLES_PER_SESSION } from './services/cognitive'
export {
  DEFAULT_COGNITIVE_POLICY,
  resolveCognitivePolicy
} from './services/cognitive/policy'
export type { CoreContext, CoreDb } from './context'
