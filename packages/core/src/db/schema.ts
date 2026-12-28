import { sql } from 'drizzle-orm'
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn
} from 'drizzle-orm/sqlite-core'
import type {
  AcceptanceMode,
  BrainstormNodeSource,
  BrainstormNodeStatus,
  BrainstormNodeType,
  BrainstormGenerationOptions,
  BrainstormRoundLens,
  BrainstormSnapshot,
  BrainstormStage,
  BrainstormStatus,
  CognitiveAutomationJobStatus,
  CognitiveAutomationMode,
  CognitiveAutomationOutcome,
  CognitiveActionResult,
  CognitiveDecision,
  CognitiveEvaluation,
  CognitiveGoalSnapshot,
  CognitiveInnerLoop,
  CognitivePerception,
  CognitivePolicy,
  CognitiveGoalPhase,
  CognitiveSessionController,
  CognitiveSessionOrigin,
  CognitiveSessionStatus,
  CognitiveSignalKind,
  CognitiveSignalValue,
  CognitiveStatePayload,
  CognitiveTriggerKind,
  CognitiveVerify,
  CriterionStatus,
  DeliveryCheckKey,
  DeliveryCheckKind,
  DeliveryCheckStatus,
  DeliveryEvidenceType,
  DeliveryGateOutcome,
  DeliveryGateStatus,
  DeliveryJsonObject,
  DeliveryPolicy,
  DeliveryProfile,
  DeliveryRunnerExecutionStatus,
  DeliverySnapshot,
  EvidenceKind,
  IssueCriterionStatus,
  IssueSeverity,
  IssueStatus,
  Source,
  TaskPriority,
  TaskStatus,
  TemplateTaskDefinition
} from '@flowtask/contracts'

const sourceColumn = (name = 'source') =>
  text(name, { enum: ['ui', 'rest', 'mcp', 'fcvm'] }).$type<Source>().notNull()

export const tasks = sqliteTable(
  'tasks',
  {
    id: text('id').primaryKey(),
    parentId: text('parent_id').references((): AnySQLiteColumn => tasks.id),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    status: text('status', { enum: ['pending', 'in_progress', 'completed', 'cancelled'] })
      .$type<TaskStatus>()
      .notNull()
      .default('pending'),
    priority: text('priority', { enum: ['low', 'medium', 'high', 'urgent'] })
      .$type<TaskPriority>()
      .notNull()
      .default('medium'),
    dueAt: text('due_at'),
    blockDeep: integer('block_deep', { mode: 'boolean' }).notNull().default(false),
    position: integer('position').notNull().default(0),
    tags: text('tags', { mode: 'json' }).$type<string[]>().notNull().default(sql`'[]'`),
    startedAt: text('started_at'),
    completedAt: text('completed_at'),
    progressPercent: integer('progress_percent'),
    progressNote: text('progress_note'),
    progressUpdatedAt: text('progress_updated_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    revision: integer('revision').notNull().default(1)
  },
  (table) => [
    index('tasks_parent_position_idx').on(table.parentId, table.position),
    index('tasks_status_idx').on(table.status),
    index('tasks_due_at_idx').on(table.dueAt),
    index('tasks_priority_idx').on(table.priority),
    index('tasks_created_at_idx').on(table.createdAt)
  ]
)

export const taskDependencies = sqliteTable(
  'task_dependencies',
  {
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    dependsOnTaskId: text('depends_on_task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' })
  },
  (table) => [
    primaryKey({ columns: [table.taskId, table.dependsOnTaskId] }),
    index('task_dependencies_depends_on_idx').on(table.dependsOnTaskId)
  ]
)

export const acceptanceCriteria = sqliteTable(
  'acceptance_criteria',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    content: text('content').notNull(),
    status: text('status', { enum: ['pending', 'passed', 'rejected'] })
      .$type<CriterionStatus>()
      .notNull()
      .default('pending'),
    requireManualReview: integer('require_manual_review', { mode: 'boolean' }).notNull().default(false),
    position: integer('position').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (table) => [
    index('acceptance_criteria_task_idx').on(table.taskId),
    index('acceptance_criteria_task_status_idx').on(table.taskId, table.status),
    index('acceptance_criteria_position_idx').on(table.taskId, table.position)
  ]
)

export const acceptanceSubmissions = sqliteTable(
  'acceptance_submissions',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    passed: integer('passed', { mode: 'boolean' }).notNull(),
    mode: text('mode', { enum: ['ai_self', 'user_spot', 'user_manual'] })
      .$type<AcceptanceMode>()
      .notNull(),
    notes: text('notes'),
    criteriaResults: text('criteria_results', { mode: 'json' }).$type<unknown>().notNull(),
    source: sourceColumn(),
    createdAt: text('created_at').notNull()
  },
  (table) => [
    index('acceptance_submissions_task_idx').on(table.taskId, table.createdAt),
    index('acceptance_submissions_created_idx').on(table.createdAt)
  ]
)

export const issues = sqliteTable(
  'issues',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    severity: text('severity', { enum: ['fatal', 'serious', 'normal', 'suggestion'] })
      .$type<IssueSeverity>()
      .notNull()
      .default('normal'),
    status: text('status', { enum: ['open', 'in_progress', 'resolved'] })
      .$type<IssueStatus>()
      .notNull()
      .default('open'),
    acceptanceMode: text('acceptance_mode', { enum: ['ai_self', 'user_spot', 'user_manual'] })
      .$type<AcceptanceMode>()
      .notNull()
      .default('ai_self'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    resolvedAt: text('resolved_at'),
    revision: integer('revision').notNull().default(1)
  },
  (table) => [
    index('issues_task_idx').on(table.taskId),
    index('issues_status_idx').on(table.status),
    index('issues_severity_idx').on(table.severity),
    index('issues_created_idx').on(table.createdAt)
  ]
)

export const issueCriteria = sqliteTable(
  'issue_criteria',
  {
    id: text('id').primaryKey(),
    issueId: text('issue_id')
      .notNull()
      .references(() => issues.id, { onDelete: 'cascade' }),
    content: text('content').notNull(),
    status: text('status', { enum: ['pending', 'passed', 'failed'] })
      .$type<IssueCriterionStatus>()
      .notNull()
      .default('pending'),
    position: integer('position').notNull().default(0)
  },
  (table) => [index('issue_criteria_issue_idx').on(table.issueId, table.position)]
)

export const issueVerifications = sqliteTable(
  'issue_verifications',
  {
    id: text('id').primaryKey(),
    issueId: text('issue_id')
      .notNull()
      .references(() => issues.id, { onDelete: 'cascade' }),
    passed: integer('passed', { mode: 'boolean' }).notNull(),
    mode: text('mode', { enum: ['ai_self', 'user_spot', 'user_manual'] })
      .$type<AcceptanceMode>()
      .notNull(),
    notes: text('notes'),
    results: text('results', { mode: 'json' }).$type<unknown>().notNull(),
    source: sourceColumn(),
    createdAt: text('created_at').notNull()
  },
  (table) => [index('issue_verifications_issue_idx').on(table.issueId, table.createdAt)]
)

export const artifacts = sqliteTable('artifacts', {
  id: text('id').primaryKey(),
  originalName: text('original_name').notNull(),
  mime: text('mime').notNull(),
  size: integer('size').notNull(),
  sha256: text('sha256').notNull(),
  relativePath: text('relative_path').notNull(),
  createdAt: text('created_at').notNull()
})

export const evidence = sqliteTable(
  'evidence',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    issueId: text('issue_id').references(() => issues.id, { onDelete: 'set null' }),
    criterionId: text('criterion_id').references(() => acceptanceCriteria.id, { onDelete: 'set null' }),
    kind: text('kind', { enum: ['note', 'link', 'file'] }).$type<EvidenceKind>().notNull(),
    title: text('title').notNull(),
    content: text('content').notNull(),
    artifactId: text('artifact_id').references(() => artifacts.id, { onDelete: 'set null' }),
    source: sourceColumn(),
    createdAt: text('created_at').notNull()
  },
  (table) => [
    index('evidence_task_idx').on(table.taskId, table.createdAt),
    index('evidence_issue_idx').on(table.issueId),
    index('evidence_criterion_idx').on(table.criterionId),
    index('evidence_artifact_idx').on(table.artifactId)
  ]
)

export const taskTemplates = sqliteTable(
  'task_templates',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    definition: text('definition', { mode: 'json' }).$type<TemplateTaskDefinition>().notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (table) => [index('task_templates_updated_idx').on(table.updatedAt)]
)

export const brainstorms = sqliteTable(
  'brainstorms',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    seedIdea: text('seed_idea').notNull(),
    stage: text('stage', { enum: ['idea', 'clarify', 'structure', 'finalized'] })
      .$type<BrainstormStage>()
      .notNull()
      .default('idea'),
    status: text('status', { enum: ['active', 'archived'] })
      .$type<BrainstormStatus>()
      .notNull()
      .default('active'),
    forkedFromVersionId: text('forked_from_version_id'),
    deletedAt: text('deleted_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    revision: integer('revision').notNull().default(0)
  },
  (table) => [
    index('brainstorms_status_idx').on(table.status),
    index('brainstorms_created_idx').on(table.createdAt),
    index('brainstorms_updated_idx').on(table.updatedAt, table.id)
  ]
)

export const dshBridgeClients = sqliteTable(
  'dsh_bridge_clients',
  {
    id: text('id').primaryKey(),
    label: text('label').notNull(),
    tokenHash: text('token_hash').notNull(),
    createdAt: text('created_at').notNull(),
    lastSeenAt: text('last_seen_at'),
    revokedAt: text('revoked_at')
  },
  (table) => [
    uniqueIndex('dsh_bridge_clients_token_unique').on(table.tokenHash),
    index('dsh_bridge_clients_created_idx').on(table.createdAt)
  ]
)

export const brainstormRounds = sqliteTable(
  'brainstorm_rounds',
  {
    id: text('id').primaryKey(),
    brainstormId: text('brainstorm_id')
      .notNull()
      .references(() => brainstorms.id, { onDelete: 'cascade' }),
    roundNo: integer('round_no').notNull(),
    lens: text('lens').$type<BrainstormRoundLens>().notNull(),
    title: text('title').notNull(),
    prompt: text('prompt').notNull(),
    createdAt: text('created_at').notNull(),
    closedAt: text('closed_at')
  },
  (table) => [
    uniqueIndex('brainstorm_rounds_no_unique').on(table.brainstormId, table.roundNo),
    uniqueIndex('brainstorm_rounds_open_unique')
      .on(table.brainstormId)
      .where(sql`closed_at IS NULL`),
    index('brainstorm_rounds_brainstorm_idx').on(table.brainstormId, table.createdAt)
  ]
)

export const brainstormNodes = sqliteTable(
  'brainstorm_nodes',
  {
    id: text('id').primaryKey(),
    brainstormId: text('brainstorm_id')
      .notNull()
      .references(() => brainstorms.id, { onDelete: 'cascade' }),
    parentId: text('parent_id').references((): AnySQLiteColumn => brainstormNodes.id, {
      onDelete: 'set null'
    }),
    type: text('type', {
      enum: ['idea', 'question', 'answer', 'requirement', 'acceptance', 'constraint', 'risk']
    })
      .$type<BrainstormNodeType>()
      .notNull(),
    content: text('content').notNull(),
    status: text('status', { enum: ['proposed', 'accepted', 'rejected'] })
      .$type<BrainstormNodeStatus>()
      .notNull()
      .default('proposed'),
    source: text('source', { enum: ['user', 'external'] }).$type<BrainstormNodeSource>().notNull(),
    positionX: real('position_x'),
    positionY: real('position_y'),
    sortOrder: integer('sort_order').notNull().default(0),
    roundId: text('round_id').references(() => brainstormRounds.id, { onDelete: 'set null' }),
    proposalBatchId: text('proposal_batch_id'),
    rejectionReason: text('rejection_reason'),
    voteCount: integer('vote_count').notNull().default(0),
    mergedIntoId: text('merged_into_id').references((): AnySQLiteColumn => brainstormNodes.id, {
      onDelete: 'set null'
    }),
    deletedAt: text('deleted_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (table) => [
    index('brainstorm_nodes_brainstorm_idx').on(table.brainstormId),
    index('brainstorm_nodes_parent_idx').on(table.parentId),
    index('brainstorm_nodes_status_idx').on(table.brainstormId, table.status),
    index('brainstorm_nodes_round_idx').on(table.roundId),
    index('brainstorm_nodes_live_idx').on(table.brainstormId, table.deletedAt)
  ]
)

export const brainstormVersions = sqliteTable(
  'brainstorm_versions',
  {
    id: text('id').primaryKey(),
    brainstormId: text('brainstorm_id')
      .notNull()
      .references(() => brainstorms.id, { onDelete: 'cascade' }),
    versionNo: integer('version_no').notNull(),
    snapshot: text('snapshot', { mode: 'json' }).$type<BrainstormSnapshot>().notNull(),
    note: text('note'),
    createdAt: text('created_at').notNull()
  },
  (table) => [
    uniqueIndex('brainstorm_versions_brainstorm_version_unique').on(table.brainstormId, table.versionNo),
    index('brainstorm_versions_brainstorm_idx').on(table.brainstormId)
  ]
)

export const brainstormGenerations = sqliteTable(
  'brainstorm_generations',
  {
    id: text('id').primaryKey(),
    brainstormId: text('brainstorm_id')
      .notNull()
      .references(() => brainstorms.id, { onDelete: 'cascade' }),
    versionId: text('version_id')
      .notNull()
      .references(() => brainstormVersions.id, { onDelete: 'cascade' }),
    parentTaskId: text('parent_task_id'),
    requestKey: text('request_key'),
    options: text('options_json', { mode: 'json' })
      .$type<BrainstormGenerationOptions>()
      .notNull()
      .default(sql`'{}'`),
    rootTaskIds: text('root_task_ids_json', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    createdTaskIds: text('created_task_ids_json', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    createdAt: text('created_at').notNull(),
    createdBySource: text('created_by_source').notNull(),
    createdByActor: text('created_by_actor').notNull()
  },
  (table) => [
    uniqueIndex('brainstorm_generations_request_unique')
      .on(table.brainstormId, table.requestKey)
      .where(sql`request_key IS NOT NULL`),
    index('brainstorm_generations_lookup_idx').on(
      table.brainstormId,
      table.versionId,
      table.parentTaskId
    ),
    index('brainstorm_generations_created_idx').on(table.brainstormId, table.createdAt)
  ]
)

export const brainstormGenerationTasks = sqliteTable(
  'brainstorm_generation_tasks',
  {
    generationId: text('generation_id')
      .notNull()
      .references(() => brainstormGenerations.id, { onDelete: 'cascade' }),
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['wrapper', 'requirement'] }).notNull()
  },
  (table) => [
    primaryKey({ columns: [table.generationId, table.taskId] }),
    index('brainstorm_generation_tasks_task_idx').on(table.taskId)
  ]
)

export const brainstormUndo = sqliteTable('brainstorm_undo', {
  brainstormId: text('brainstorm_id')
    .primaryKey()
    .references(() => brainstorms.id, { onDelete: 'cascade' }),
  action: text('action').notNull(),
  summary: text('summary').notNull(),
  payload: text('payload_json', { mode: 'json' }).$type<unknown>().notNull(),
  createdAt: text('created_at').notNull()
})

export const brainstormTaskLinks = sqliteTable(
  'brainstorm_task_links',
  {
    id: text('id').primaryKey(),
    brainstormId: text('brainstorm_id')
      .notNull()
      .references(() => brainstorms.id, { onDelete: 'cascade' }),
    versionId: text('version_id')
      .notNull()
      .references(() => brainstormVersions.id, { onDelete: 'cascade' }),
    nodeId: text('node_id').notNull(),
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    generationId: text('generation_id').references(() => brainstormGenerations.id, {
      onDelete: 'set null'
    }),
    createdAt: text('created_at').notNull()
  },
  (table) => [
    index('brainstorm_task_links_brainstorm_idx').on(table.brainstormId),
    index('brainstorm_task_links_task_idx').on(table.taskId),
    index('brainstorm_task_links_version_idx').on(table.versionId)
  ]
)

export const gitRepos = sqliteTable(
  'git_repos',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .unique()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    createdAt: text('created_at').notNull()
  },
  (table) => [index('git_repos_task_idx').on(table.taskId)]
)

export const taskGitCommits = sqliteTable(
  'task_git_commits',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    sha: text('sha').notNull(),
    branch: text('branch').notNull(),
    subject: text('subject').notNull(),
    author: text('author').notNull(),
    committedAt: text('committed_at').notNull(),
    filesChanged: integer('files_changed').notNull(),
    insertions: integer('insertions').notNull(),
    deletions: integer('deletions').notNull(),
    source: sourceColumn(),
    createdAt: text('created_at').notNull()
  },
  (table) => [
    uniqueIndex('task_git_commits_task_sha_unique').on(table.taskId, table.sha),
    index('task_git_commits_task_idx').on(table.taskId, table.committedAt)
  ]
)

export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    action: text('action').notNull(),
    source: sourceColumn(),
    actor: text('actor').notNull(),
    deviceId: text('device_id'),
    before: text('before', { mode: 'json' }).$type<unknown>(),
    after: text('after', { mode: 'json' }).$type<unknown>(),
    summary: text('summary').notNull(),
    createdAt: text('created_at').notNull()
  },
  (table) => [
    index('audit_logs_created_idx').on(table.createdAt, table.id),
    index('audit_logs_entity_idx').on(table.entityType, table.entityId),
    index('audit_logs_action_idx').on(table.action),
    index('audit_logs_source_idx').on(table.source)
  ]
)

/** 移动写操作成功结果（独立于业务表/回滚快照）；主键为设备+方法+路径+幂等键。 */
export const mobileIdempotency = sqliteTable(
  'mobile_idempotency',
  {
    deviceId: text('device_id').notNull(),
    method: text('method').notNull(),
    path: text('path').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    requestHash: text('request_hash').notNull(),
    statusCode: integer('status_code').notNull(),
    responseJson: text('response_json').notNull(),
    createdAt: text('created_at').notNull(),
    expiresAt: text('expires_at').notNull()
  },
  (table) => [
    primaryKey({
      columns: [table.deviceId, table.method, table.path, table.idempotencyKey]
    }),
    index('mobile_idempotency_expires_idx').on(table.expiresAt)
  ]
)

export const integrationLogs = sqliteTable(
  'integration_logs',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: ['rest', 'mcp'] }).notNull(),
    toolOrRoute: text('tool_or_route').notNull(),
    client: text('client').notNull(),
    durationMs: integer('duration_ms').notNull(),
    ok: integer('ok', { mode: 'boolean' }).notNull(),
    errorCode: text('error_code'),
    requestSummary: text('request_summary').notNull(),
    createdAt: text('created_at').notNull()
  },
  (table) => [
    index('integration_logs_created_idx').on(table.createdAt, table.id),
    index('integration_logs_kind_idx').on(table.kind),
    index('integration_logs_ok_idx').on(table.ok),
    index('integration_logs_route_idx').on(table.toolOrRoute)
  ]
)

export const notificationLogs = sqliteTable(
  'notification_logs',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id').notNull(),
    sessionId: text('session_id'),
    kind: text('kind', { enum: ['due', 'cognitive_escalation'] }).notNull().default('due'),
    title: text('title').notNull(),
    body: text('body').notNull(),
    dueAt: text('due_at'),
    firedAt: text('fired_at').notNull(),
    sourceEventId: text('source_event_id')
  },
  (table) => [
    uniqueIndex('notification_logs_task_due_unique').on(table.taskId, table.dueAt),
    uniqueIndex('notification_logs_source_event_unique').on(table.sourceEventId),
    index('notification_logs_fired_idx').on(table.firedAt),
    index('notification_logs_task_idx').on(table.taskId),
    index('notification_logs_kind_fired_idx').on(table.kind, table.firedAt)
  ]
)

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).$type<unknown>().notNull()
})

export const cognitiveSessions = sqliteTable(
  'cognitive_sessions',
  {
    id: text('id').primaryKey(),
    rootTaskId: text('root_task_id').notNull(),
    status: text('status', {
      enum: [
        'created',
        'running',
        'waiting',
        'paused',
        'escalated',
        'halted',
        'completed',
        'failed'
      ]
    })
      .$type<CognitiveSessionStatus>()
      .notNull()
      .default('created'),
    origin: text('origin', { enum: ['manual', 'mcp-auto'] })
      .$type<CognitiveSessionOrigin>()
      .notNull()
      .default('manual'),
    controller: text('controller', { enum: ['auto', 'user'] })
      .$type<CognitiveSessionController>()
      .notNull()
      .default('user'),
    goalEpoch: integer('goal_epoch').notNull().default(1),
    triggerTool: text('trigger_tool'),
    triggerClient: text('trigger_client'),
    triggeredAt: text('triggered_at'),
    policy: text('policy', { mode: 'json' }).$type<CognitivePolicy>().notNull(),
    objective: text('objective', { mode: 'json' }).$type<CognitiveGoalSnapshot>().notNull(),
    revision: integer('revision').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    startedAt: text('started_at'),
    endedAt: text('ended_at'),
    lastCycleAt: text('last_cycle_at')
  },
  (table) => [
    index('cognitive_sessions_root_idx').on(table.rootTaskId),
    index('cognitive_sessions_status_idx').on(table.status),
    index('cognitive_sessions_created_idx').on(table.createdAt),
    uniqueIndex('cognitive_sessions_active_auto_unique')
      .on(table.rootTaskId)
      .where(sql`origin = 'mcp-auto' AND status IN ('created', 'running', 'waiting')`)
  ]
)

export const cognitiveRootControls = sqliteTable('cognitive_root_controls', {
  rootTaskId: text('root_task_id').primaryKey(),
  mode: text('mode', { enum: ['auto', 'manual'] })
    .$type<CognitiveAutomationMode>()
    .notNull()
    .default('auto'),
  goalEpoch: integer('goal_epoch').notNull().default(1),
  goalPhase: text('goal_phase', { enum: ['active', 'achieved', 'inactive'] })
    .$type<CognitiveGoalPhase>()
    .notNull()
    .default('active'),
  autoAttempts: integer('auto_attempts').notNull().default(0),
  failureCount: integer('failure_count').notNull().default(0),
  backoffUntil: text('backoff_until'),
  rearmedAt: text('rearmed_at'),
  updatedAt: text('updated_at').notNull(),
  updatedBySource: text('updated_by_source'),
  updatedByActor: text('updated_by_actor')
})

export const cognitiveTriggerOutbox = sqliteTable(
  'cognitive_trigger_outbox',
  {
    id: text('id').primaryKey(),
    batchId: text('batch_id').notNull(),
    eventId: text('event_id').notNull(),
    taskIds: text('task_ids', { mode: 'json' }).$type<string[]>().notNull(),
    cause: text('cause').notNull(),
    action: text('action').notNull(),
    actor: text('actor'),
    createdAt: text('created_at').notNull(),
    status: text('status', { enum: ['pending', 'consumed', 'discarded'] })
      .notNull()
      .default('pending'),
    consumedAt: text('consumed_at')
  },
  (table) => [
    uniqueIndex('cognitive_trigger_outbox_event_unique').on(table.eventId),
    index('cognitive_trigger_outbox_status_created_idx').on(table.status, table.createdAt),
    index('cognitive_trigger_outbox_batch_idx').on(table.batchId)
  ]
)

export const cognitiveAutomationJobs = sqliteTable(
  'cognitive_automation_jobs',
  {
    id: text('id').primaryKey(),
    rootTaskId: text('root_task_id'),
    taskId: text('task_id'),
    batchId: text('batch_id'),
    intentKey: text('intent_key').notNull(),
    cause: text('cause').notNull(),
    action: text('action'),
    actorSource: text('actor_source'),
    actorClient: text('actor_client'),
    status: text('status', {
      enum: ['queued', 'start_pending', 'running', 'retrying', 'succeeded', 'skipped', 'dead', 'cancelled']
    })
      .$type<CognitiveAutomationJobStatus>()
      .notNull()
      .default('queued'),
    outcome: text('outcome', { enum: ['created', 'started', 'reused', 'skipped', 'failed'] })
      .$type<CognitiveAutomationOutcome>(),
    reasonCode: text('reason_code'),
    detail: text('detail'),
    sessionId: text('session_id'),
    goalEpoch: integer('goal_epoch'),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    nextAttemptAt: text('next_attempt_at'),
    leaseUntil: text('lease_until'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    finishedAt: text('finished_at')
  },
  (table) => [
    uniqueIndex('cognitive_automation_jobs_intent_unique').on(table.intentKey),
    index('cognitive_automation_jobs_root_created_idx').on(table.rootTaskId, table.createdAt),
    index('cognitive_automation_jobs_status_next_idx').on(table.status, table.nextAttemptAt)
  ]
)

export const cognitiveStates = sqliteTable('cognitive_states', {
  sessionId: text('session_id')
    .primaryKey()
    .references(() => cognitiveSessions.id, { onDelete: 'cascade' }),
  revision: integer('revision').notNull(),
  state: text('state', { mode: 'json' }).$type<CognitiveStatePayload>().notNull(),
  updatedAt: text('updated_at').notNull()
})

export const cognitiveCycles = sqliteTable(
  'cognitive_cycles',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => cognitiveSessions.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    triggerKind: text('trigger_kind', {
      enum: ['start', 'manual', 'event', 'timer', 'recovery', 'resume', 'reassess']
    })
      .$type<CognitiveTriggerKind>()
      .notNull(),
    triggerKey: text('trigger_key').notNull(),
    triggerDetail: text('trigger_detail'),
    attempt: integer('attempt').notNull().default(1),
    perception: text('perception', { mode: 'json' }).$type<CognitivePerception>().notNull(),
    evaluation: text('evaluation', { mode: 'json' }).$type<CognitiveEvaluation>().notNull(),
    innerLoop: text('inner_loop', { mode: 'json' }).$type<CognitiveInnerLoop>().notNull(),
    decision: text('decision', {
      enum: ['continue', 'wait', 'retry', 'reassess', 'escalate', 'halt', 'complete']
    }).$type<CognitiveDecision>(),
    decisionId: text('decision_id'),
    action: text('action', { mode: 'json' }).$type<CognitiveActionResult>(),
    verify: text('verify', { mode: 'json' }).$type<CognitiveVerify>().notNull(),
    status: text('status', { enum: ['completed', 'failed'] }).notNull(),
    startedAt: text('started_at').notNull(),
    finishedAt: text('finished_at').notNull(),
    createdAt: text('created_at').notNull()
  },
  (table) => [
    uniqueIndex('cognitive_cycles_session_seq_unique').on(table.sessionId, table.seq),
    uniqueIndex('cognitive_cycles_session_trigger_unique').on(table.sessionId, table.triggerKey),
    index('cognitive_cycles_session_created_idx').on(table.sessionId, table.createdAt)
  ]
)

export const cognitiveDecisions = sqliteTable(
  'cognitive_decisions',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => cognitiveSessions.id, { onDelete: 'cascade' }),
    cycleId: text('cycle_id')
      .notNull()
      .references(() => cognitiveCycles.id, { onDelete: 'cascade' }),
    decision: text('decision', {
      enum: ['continue', 'wait', 'retry', 'reassess', 'escalate', 'halt', 'complete']
    })
      .$type<CognitiveDecision>()
      .notNull(),
    reasonCode: text('reason_code').notNull(),
    reason: text('reason').notNull(),
    taskId: text('task_id'),
    action: text('action', { mode: 'json' }).$type<CognitiveActionResult>().notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    createdAt: text('created_at').notNull()
  },
  (table) => [
    uniqueIndex('cognitive_decisions_idempotency_unique').on(table.idempotencyKey),
    index('cognitive_decisions_session_created_idx').on(table.sessionId, table.createdAt)
  ]
)

export const cognitiveSignals = sqliteTable(
  'cognitive_signals',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => cognitiveSessions.id, { onDelete: 'cascade' }),
    cycleId: text('cycle_id').references(() => cognitiveCycles.id, { onDelete: 'cascade' }),
    kind: text('kind', {
      enum: [
        'progress',
        'dependency',
        'acceptance',
        'evidence',
        'manual_review',
        'failure',
        'retry',
        'stall',
        'risk'
      ]
    })
      .$type<CognitiveSignalKind>()
      .notNull(),
    value: text('value', { mode: 'json' }).$type<CognitiveSignalValue>().notNull(),
    createdAt: text('created_at').notNull()
  },
  (table) => [
    index('cognitive_signals_session_created_idx').on(table.sessionId, table.createdAt),
    index('cognitive_signals_kind_idx').on(table.sessionId, table.kind)
  ]
)

export const cognitiveCheckpoints = sqliteTable(
  'cognitive_checkpoints',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => cognitiveSessions.id, { onDelete: 'cascade' }),
    cycleId: text('cycle_id').references(() => cognitiveCycles.id, { onDelete: 'cascade' }),
    revision: integer('revision').notNull(),
    reason: text('reason').notNull(),
    state: text('state', { mode: 'json' }).$type<CognitiveStatePayload>().notNull(),
    createdAt: text('created_at').notNull()
  },
  (table) => [
    index('cognitive_checkpoints_session_created_idx').on(table.sessionId, table.createdAt)
  ]
)

// ---------------------------------------------------------------------------
// FCVM Delivery Gate（v2.4.0 引入，v2.4.1 加固）
// 门禁历史与任务表解耦：root_task_id/session_id 故意不设级联外键，
// 删除任务或会话不能删除已经形成的交付事实。
// ---------------------------------------------------------------------------

export const deliveryGateConfigs = sqliteTable(
  'delivery_gate_configs',
  {
    rootTaskId: text('root_task_id').primaryKey(),
    profile: text('profile', { enum: ['development', 'bugfix', 'custom'] })
      .$type<DeliveryProfile>()
      .notNull(),
    enforced: integer('enforced', { mode: 'boolean' }).notNull(),
    policyOrigin: text('policy_origin', { enum: ['automatic', 'user'] })
      .$type<'automatic' | 'user'>()
      .notNull()
      .default('user'),
    workspaceSource: text('workspace_source', { enum: ['automatic', 'user'] })
      .$type<'automatic' | 'user'>()
      .notNull()
      .default('user'),
    // 终态锁：通过或用户手动取消后，当前完成周期不允许后台自动重开。
    // 只有工作先退出完成态（完成周期递增）、显式重新验证或显式配置变更才解冻。
    completionEpoch: integer('completion_epoch').notNull().default(0),
    observedWorkReady: integer('observed_work_ready', { mode: 'boolean' }).notNull().default(false),
    terminalLatchEpoch: integer('terminal_latch_epoch'),
    terminalLatchRunId: text('terminal_latch_run_id'),
    terminalLatchReason: text('terminal_latch_reason', {
      enum: ['passed', 'cancelled']
    }).$type<'passed' | 'cancelled'>(),
    policyVersion: integer('policy_version').notNull(),
    policyJson: text('policy_json', { mode: 'json' }).$type<DeliveryPolicy>().notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull()
  },
  (table) => [index('delivery_gate_configs_updated_idx').on(table.updatedAt)]
)

export const deliveryGateRuns = sqliteTable(
  'delivery_gate_runs',
  {
    id: text('id').primaryKey(),
    rootTaskId: text('root_task_id').notNull(),
    sessionId: text('session_id'),
    status: text('status', {
      enum: [
        'pending',
        'requested',
        'validating',
        'passed',
        'failed',
        'repair_required',
        'blocked',
        'stale'
      ]
    })
      .$type<DeliveryGateStatus>()
      .notNull(),
    outcome: text('outcome', { enum: ['passed', 'failed', 'blocked'] }).$type<DeliveryGateOutcome>(),
    profile: text('profile', { enum: ['development', 'bugfix', 'custom'] })
      .$type<DeliveryProfile>()
      .notNull(),
    snapshotHash: text('snapshot_hash').notNull(),
    snapshotJson: text('snapshot_json', { mode: 'json' }).$type<DeliverySnapshot>().notNull(),
    policyVersion: integer('policy_version').notNull(),
    policyJson: text('policy_json', { mode: 'json' }).$type<DeliveryPolicy>().notNull(),
    policyHash: text('policy_hash').notNull(),
    attempt: integer('attempt').notNull(),
    revision: integer('revision').notNull().default(0),
    createdAt: text('created_at').notNull(),
    startedAt: text('started_at'),
    completedAt: text('completed_at'),
    invalidatedAt: text('invalidated_at'),
    invalidationReason: text('invalidation_reason'),
    // 内部取消标记，不进入公开 DTO；迟到的 Runner/评估不得覆盖用户取消。
    cancelledAt: text('cancelled_at')
  },
  (table) => [
    uniqueIndex('delivery_gate_runs_root_attempt_unique').on(table.rootTaskId, table.attempt),
    uniqueIndex('delivery_gate_runs_root_open_unique')
      .on(table.rootTaskId)
      .where(
        sql`${table.status} IN ('pending', 'requested', 'validating', 'repair_required', 'blocked')`
      ),
    index('delivery_gate_runs_root_created_idx').on(table.rootTaskId, table.createdAt),
    index('delivery_gate_runs_snapshot_idx').on(table.snapshotHash)
  ]
)

export const deliveryGateChecks = sqliteTable(
  'delivery_gate_checks',
  {
    id: text('id').primaryKey(),
    runId: text('run_id')
      .notNull()
      .references(() => deliveryGateRuns.id, { onDelete: 'cascade' }),
    checkKey: text('check_key').$type<DeliveryCheckKey>().notNull(),
    title: text('title').notNull(),
    required: integer('required', { mode: 'boolean' }).notNull(),
    kind: text('kind', { enum: ['core', 'ai_review', 'runner', 'regression', 'manual'] })
      .$type<DeliveryCheckKind>()
      .notNull(),
    status: text('status', {
      enum: ['pending', 'running', 'passed', 'failed', 'blocked', 'skipped']
    })
      .$type<DeliveryCheckStatus>()
      .notNull(),
    evidenceType: text('evidence_type', {
      enum: ['deterministic', 'ai_review', 'acceptance', 'regression', 'manual', 'environment']
    }).$type<DeliveryEvidenceType>(),
    exitCode: integer('exit_code'),
    startedAt: text('started_at'),
    completedAt: text('completed_at'),
    summary: text('summary'),
    details: text('details', { mode: 'json' }).$type<DeliveryJsonObject>(),
    position: integer('position').notNull().default(0),
    revision: integer('revision').notNull().default(0)
  },
  (table) => [
    uniqueIndex('delivery_gate_checks_run_key_unique').on(table.runId, table.checkKey),
    index('delivery_gate_checks_run_position_idx').on(table.runId, table.position)
  ]
)

export const deliveryGateEvidence = sqliteTable(
  'delivery_gate_evidence',
  {
    id: text('id').primaryKey(),
    runId: text('run_id')
      .notNull()
      .references(() => deliveryGateRuns.id, { onDelete: 'cascade' }),
    checkId: text('check_id').references(() => deliveryGateChecks.id, {
      onDelete: 'set null'
    }),
    source: text('source').notNull(),
    evidenceType: text('evidence_type', {
      enum: ['deterministic', 'ai_review', 'acceptance', 'regression', 'manual', 'environment']
    })
      .$type<DeliveryEvidenceType>()
      .notNull(),
    snapshotHash: text('snapshot_hash').notNull(),
    content: text('content', { mode: 'json' }).$type<DeliveryJsonObject>().notNull(),
    contentHash: text('content_hash').notNull(),
    createdAt: text('created_at').notNull(),
    valid: integer('valid', { mode: 'boolean' }).notNull().default(true),
    invalidatedAt: text('invalidated_at'),
    invalidatedReason: text('invalidated_reason'),
    createdBy: text('created_by'),
    idempotencyKey: text('idempotency_key')
  },
  (table) => [
    uniqueIndex('delivery_gate_evidence_run_idempotency_unique').on(
      table.runId,
      table.idempotencyKey
    ),
    index('delivery_gate_evidence_run_created_idx').on(table.runId, table.createdAt),
    index('delivery_gate_evidence_check_idx').on(table.checkId),
    index('delivery_gate_evidence_snapshot_idx').on(table.snapshotHash)
  ]
)

export const deliveryGateRunnerExecutions = sqliteTable(
  'delivery_gate_runner_executions',
  {
    id: text('id').primaryKey(),
    runId: text('run_id')
      .notNull()
      .references(() => deliveryGateRuns.id, { onDelete: 'cascade' }),
    checkId: text('check_id')
      .notNull()
      .references(() => deliveryGateChecks.id, { onDelete: 'cascade' }),
    snapshotHash: text('snapshot_hash').notNull(),
    commandFingerprint: text('command_fingerprint').notNull(),
    status: text('status', {
      enum: ['running', 'exited', 'timed_out', 'cancelled', 'interrupted', 'spawn_failed', 'output_limit']
    })
      .$type<DeliveryRunnerExecutionStatus>()
      .notNull(),
    exitCode: integer('exit_code'),
    timedOut: integer('timed_out', { mode: 'boolean' }).notNull().default(false),
    cancelled: integer('cancelled', { mode: 'boolean' }).notNull().default(false),
    stdoutHash: text('stdout_hash'),
    stderrHash: text('stderr_hash'),
    stdoutBytes: integer('stdout_bytes').notNull().default(0),
    stderrBytes: integer('stderr_bytes').notNull().default(0),
    outputLocation: text('output_location'),
    environment: text('environment', { mode: 'json' }).$type<DeliveryJsonObject>().notNull(),
    errorSummary: text('error_summary'),
    startedAt: text('started_at').notNull(),
    completedAt: text('completed_at'),
    createdAt: text('created_at').notNull()
  },
  (table) => [
    index('delivery_gate_executions_run_idx').on(table.runId, table.startedAt),
    index('delivery_gate_executions_check_idx').on(table.checkId)
  ]
)

export const deliveryGateRepairs = sqliteTable(
  'delivery_gate_repairs',
  {
    id: text('id').primaryKey(),
    runId: text('run_id')
      .notNull()
      .references(() => deliveryGateRuns.id, { onDelete: 'cascade' }),
    checkId: text('check_id')
      .notNull()
      .references(() => deliveryGateChecks.id, { onDelete: 'cascade' }),
    rootTaskId: text('root_task_id').notNull(),
    targetTaskId: text('target_task_id'),
    issueId: text('issue_id'),
    failedEvidenceId: text('failed_evidence_id'),
    filePaths: text('file_paths', { mode: 'json' }).$type<string[]>().notNull().default(sql`'[]'`),
    description: text('description').notNull(),
    wasTaskCreated: integer('was_task_created', { mode: 'boolean' }).notNull().default(false),
    createdAt: text('created_at').notNull()
  },
  (table) => [
    uniqueIndex('delivery_gate_repairs_run_check_unique').on(table.runId, table.checkId),
    index('delivery_gate_repairs_root_idx').on(table.rootTaskId, table.createdAt)
  ]
)

export type Schema = {
  tasks: typeof tasks
  taskDependencies: typeof taskDependencies
  acceptanceCriteria: typeof acceptanceCriteria
  acceptanceSubmissions: typeof acceptanceSubmissions
  issues: typeof issues
  issueCriteria: typeof issueCriteria
  issueVerifications: typeof issueVerifications
  artifacts: typeof artifacts
  evidence: typeof evidence
  taskTemplates: typeof taskTemplates
  brainstorms: typeof brainstorms
  brainstormRounds: typeof brainstormRounds
  brainstormNodes: typeof brainstormNodes
  brainstormVersions: typeof brainstormVersions
  brainstormTaskLinks: typeof brainstormTaskLinks
  brainstormGenerations: typeof brainstormGenerations
  brainstormGenerationTasks: typeof brainstormGenerationTasks
  brainstormUndo: typeof brainstormUndo
  gitRepos: typeof gitRepos
  taskGitCommits: typeof taskGitCommits
  auditLogs: typeof auditLogs
  integrationLogs: typeof integrationLogs
  notificationLogs: typeof notificationLogs
  settings: typeof settings
  cognitiveSessions: typeof cognitiveSessions
  cognitiveStates: typeof cognitiveStates
  cognitiveCycles: typeof cognitiveCycles
  cognitiveDecisions: typeof cognitiveDecisions
  cognitiveSignals: typeof cognitiveSignals
  cognitiveCheckpoints: typeof cognitiveCheckpoints
  deliveryGateConfigs: typeof deliveryGateConfigs
  deliveryGateRuns: typeof deliveryGateRuns
  deliveryGateChecks: typeof deliveryGateChecks
  deliveryGateEvidence: typeof deliveryGateEvidence
  deliveryGateRunnerExecutions: typeof deliveryGateRunnerExecutions
  deliveryGateRepairs: typeof deliveryGateRepairs
}
