import { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * 幂等基线迁移：建立当前全部实体表与索引
 *
 * - 新库：完整建表建索引
 * - 由旧版 synchronize 创建的已有库：CREATE ... IF NOT EXISTS 全部跳过，不丢数据
 */
export class InitialSchema1700000000000 implements MigrationInterface {
  name = 'InitialSchema1700000000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "tasks" (
        "id" varchar PRIMARY KEY NOT NULL,
        "parentId" varchar,
        "title" varchar NOT NULL,
        "description" text,
        "priority" varchar NOT NULL DEFAULT ('medium'),
        "status" varchar NOT NULL DEFAULT ('pending'),
        "startTime" datetime,
        "endTime" datetime,
        "actualStartTime" datetime,
        "actualEndTime" datetime,
        "duration" integer,
        "order" integer NOT NULL DEFAULT (0),
        "executionOrder" text,
        "blockDeep" boolean NOT NULL DEFAULT (0),
        "progress" integer NOT NULL DEFAULT (0),
        "tags" text,
        "projectId" varchar,
        "acceptanceMode" varchar DEFAULT ('ai_self'),
        "createdAt" datetime NOT NULL DEFAULT (datetime('now')),
        "updatedAt" datetime NOT NULL DEFAULT (datetime('now'))
      )
    `)
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_tasks_parent_id" ON "tasks" ("parentId")`)
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_tasks_status" ON "tasks" ("status")`)
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_tasks_parent_order" ON "tasks" ("parentId", "order", "createdAt")`
    )

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "task_dependencies" (
        "id" varchar PRIMARY KEY NOT NULL,
        "taskId" varchar NOT NULL,
        "dependsOnTaskId" varchar NOT NULL,
        "createdAt" datetime NOT NULL DEFAULT (datetime('now'))
      )
    `)
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_task_dependencies_task_id" ON "task_dependencies" ("taskId")`
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_task_dependencies_depends_on" ON "task_dependencies" ("dependsOnTaskId")`
    )

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "acceptance_criteria" (
        "id" varchar PRIMARY KEY NOT NULL,
        "taskId" varchar NOT NULL,
        "content" text NOT NULL,
        "status" varchar NOT NULL DEFAULT ('pending'),
        "order" integer NOT NULL DEFAULT (0),
        "notes" text,
        "requireManualReview" boolean NOT NULL DEFAULT (0),
        "createdAt" datetime NOT NULL DEFAULT (datetime('now')),
        "updatedAt" datetime NOT NULL DEFAULT (datetime('now'))
      )
    `)
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_acceptance_criteria_task_id" ON "acceptance_criteria" ("taskId")`
    )

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "issues" (
        "id" varchar PRIMARY KEY NOT NULL,
        "taskId" varchar NOT NULL,
        "title" varchar NOT NULL,
        "description" text NOT NULL,
        "severity" varchar NOT NULL DEFAULT ('normal'),
        "status" varchar NOT NULL DEFAULT ('pending'),
        "acceptanceCriteria" text,
        "acceptanceMode" varchar NOT NULL DEFAULT ('ai_self'),
        "accepted" boolean NOT NULL DEFAULT (0),
        "contextHistory" text,
        "order" integer NOT NULL DEFAULT (0),
        "createdAt" datetime NOT NULL DEFAULT (datetime('now')),
        "updatedAt" datetime NOT NULL DEFAULT (datetime('now')),
        "fixedAt" datetime
      )
    `)
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_issues_task_id" ON "issues" ("taskId")`)
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_issues_status" ON "issues" ("status")`)
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_issues_severity" ON "issues" ("severity")`)

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "issue_acceptance_criteria" (
        "id" varchar PRIMARY KEY NOT NULL,
        "issueId" varchar NOT NULL,
        "content" text NOT NULL,
        "status" varchar NOT NULL DEFAULT ('pending'),
        "notes" text,
        "order" integer NOT NULL DEFAULT (0),
        "createdAt" datetime NOT NULL DEFAULT (datetime('now')),
        "updatedAt" datetime NOT NULL DEFAULT (datetime('now'))
      )
    `)
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_issue_acceptance_criteria_issue_id" ON "issue_acceptance_criteria" ("issueId")`
    )

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "issue_verify_logs" (
        "id" varchar PRIMARY KEY NOT NULL,
        "issueId" varchar NOT NULL,
        "taskId" varchar NOT NULL,
        "method" varchar NOT NULL,
        "passed" boolean NOT NULL,
        "notes" text,
        "verifier" varchar NOT NULL DEFAULT ('ai'),
        "createdAt" datetime NOT NULL DEFAULT (datetime('now'))
      )
    `)
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_issue_verify_logs_issue_id" ON "issue_verify_logs" ("issueId")`
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_issue_verify_logs_task_id" ON "issue_verify_logs" ("taskId")`
    )

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "brainstorms" (
        "id" varchar PRIMARY KEY NOT NULL,
        "taskId" varchar,
        "title" varchar NOT NULL,
        "description" text,
        "mode" varchar NOT NULL,
        "status" varchar NOT NULL DEFAULT ('draft'),
        "content" text NOT NULL,
        "nodeTree" text,
        "aiHistory" text,
        "finalScheme" text,
        "mappedTaskIds" text,
        "source" varchar,
        "tags" text,
        "version" int NOT NULL DEFAULT (1),
        "parentBrainstormId" varchar,
        "conversationId" varchar,
        "createdAt" datetime NOT NULL DEFAULT (datetime('now')),
        "updatedAt" datetime NOT NULL DEFAULT (datetime('now'))
      )
    `)
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_brainstorms_task_id" ON "brainstorms" ("taskId")`)
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_brainstorms_conversation_id" ON "brainstorms" ("conversationId")`
    )
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_brainstorms_source" ON "brainstorms" ("source")`)

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "operation_logs" (
        "id" varchar PRIMARY KEY NOT NULL,
        "taskId" varchar NOT NULL,
        "operationType" varchar NOT NULL,
        "operator" varchar,
        "source" varchar NOT NULL,
        "beforeSnapshot" text,
        "afterSnapshot" text,
        "description" text,
        "createdAt" datetime NOT NULL DEFAULT (datetime('now')),
        "updatedAt" datetime NOT NULL DEFAULT (datetime('now'))
      )
    `)
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_operation_logs_task_created" ON "operation_logs" ("taskId", "createdAt")`
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_operation_logs_task_id" ON "operation_logs" ("taskId")`
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_operation_logs_source" ON "operation_logs" ("source")`
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_operation_logs_created_at" ON "operation_logs" ("createdAt")`
    )

    // 旧 AI 操作日志表：OperationLogMigrationService 启动时会读取并迁移历史数据
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "ai_operation_logs" (
        "id" varchar PRIMARY KEY NOT NULL,
        "operationType" varchar NOT NULL,
        "targetType" varchar NOT NULL,
        "targetId" varchar NOT NULL,
        "method" varchar,
        "path" varchar,
        "beforeData" text,
        "afterData" text,
        "description" text,
        "timestamp" datetime NOT NULL,
        "snapshotId" varchar,
        "isRollback" boolean NOT NULL DEFAULT (0)
      )
    `)

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "mcp_configs" (
        "id" varchar PRIMARY KEY NOT NULL,
        "name" varchar NOT NULL,
        "transport" varchar NOT NULL DEFAULT ('stdio'),
        "host" varchar NOT NULL DEFAULT ('127.0.0.1'),
        "publicHost" varchar,
        "port" integer,
        "exposePort" boolean NOT NULL DEFAULT (0),
        "lastListenPort" integer,
        "enabled" boolean NOT NULL DEFAULT (0),
        "exposedTools" text NOT NULL,
        "rateLimit" integer NOT NULL DEFAULT (100),
        "logEnabled" boolean NOT NULL DEFAULT (1),
        "useWhitelist" boolean NOT NULL DEFAULT (1),
        "lastRunning" boolean NOT NULL DEFAULT (0),
        "description" text,
        "createdAt" datetime NOT NULL DEFAULT (datetime('now')),
        "updatedAt" datetime NOT NULL DEFAULT (datetime('now'))
      )
    `)

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "mcp_logs" (
        "id" varchar PRIMARY KEY NOT NULL,
        "configId" varchar NOT NULL,
        "logType" varchar NOT NULL,
        "level" varchar NOT NULL,
        "message" text NOT NULL,
        "details" text,
        "clientInfo" varchar,
        "duration" integer,
        "timestamp" datetime NOT NULL DEFAULT (datetime('now'))
      )
    `)
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_mcp_logs_config_timestamp" ON "mcp_logs" ("configId", "timestamp")`
    )

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "notification_logs" (
        "id" varchar PRIMARY KEY NOT NULL,
        "type" varchar NOT NULL,
        "title" varchar NOT NULL,
        "message" text NOT NULL,
        "source" varchar NOT NULL,
        "timestamp" bigint NOT NULL,
        "read" boolean NOT NULL DEFAULT (0),
        "taskId" varchar
      )
    `)
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_notification_logs_timestamp" ON "notification_logs" ("timestamp")`
    )
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const tables = [
      'notification_logs',
      'mcp_logs',
      'mcp_configs',
      'ai_operation_logs',
      'operation_logs',
      'brainstorms',
      'issue_verify_logs',
      'issue_acceptance_criteria',
      'issues',
      'acceptance_criteria',
      'task_dependencies',
      'tasks'
    ]
    for (const table of tables) {
      await queryRunner.query(`DROP TABLE IF EXISTS "${table}"`)
    }
  }
}
