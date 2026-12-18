import { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * 索引补充与废弃表清理迁移
 *
 * - 清理 task_dependencies 历史重复行后建立唯一索引
 * - 清理已移除功能遗留的三张表（projects / request_logs / ai_snapshots）
 */
export class IndexesAndCleanup1700000000001 implements MigrationInterface {
  name = 'IndexesAndCleanup1700000000001'

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 依赖去重（保留每组最小 rowid），避免创建唯一索引失败
    await queryRunner.query(`
      DELETE FROM "task_dependencies"
      WHERE rowid NOT IN (
        SELECT MIN(rowid) FROM "task_dependencies" GROUP BY "taskId", "dependsOnTaskId"
      )
    `)
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "uq_task_dependencies_pair" ON "task_dependencies" ("taskId", "dependsOnTaskId")`
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_task_dependencies_task_id" ON "task_dependencies" ("taskId")`
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_task_dependencies_depends_on" ON "task_dependencies" ("dependsOnTaskId")`
    )

    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_tasks_parent_id" ON "tasks" ("parentId")`)
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_tasks_status" ON "tasks" ("status")`)
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_tasks_parent_order" ON "tasks" ("parentId", "order", "createdAt")`
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_mcp_logs_config_timestamp" ON "mcp_logs" ("configId", "timestamp")`
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_notification_logs_timestamp" ON "notification_logs" ("timestamp")`
    )

    // 清理已移除功能遗留的数据表（对应实体已删除，无业务写入）
    await queryRunner.query(`DROP TABLE IF EXISTS "projects"`)
    await queryRunner.query(`DROP TABLE IF EXISTS "request_logs"`)
    await queryRunner.query(`DROP TABLE IF EXISTS "ai_snapshots"`)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "uq_task_dependencies_pair"`)
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_tasks_parent_id"`)
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_tasks_status"`)
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_tasks_parent_order"`)
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_mcp_logs_config_timestamp"`)
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_notification_logs_timestamp"`)
  }
}
