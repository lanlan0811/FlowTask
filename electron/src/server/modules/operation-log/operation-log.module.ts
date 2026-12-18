import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { OperationLog } from '../../entities/operation-log.entity'
import { AIOperationLog } from '../../entities/ai-operation-log.entity'
import { Task } from '../../entities/task.entity'
import { OperationLogMigrationService } from './operation-log-migration.service'
import { OperationLogService } from './operation-log.service'
import { OperationLogController } from './operation-log.controller'

/**
 * 操作日志模块
 *
 * 注册 operation_logs 实体、迁移服务与统一日志服务。
 * - 迁移服务在应用启动时自动执行（OnApplicationBootstrap），将 ai_operation_logs 数据迁移至 operation_logs。
 * - OperationLogService 提供统一 logOperation() 方法，供各业务 service 注入调用。
 * - OperationLogController 提供日志查询与回滚 REST 接口。
 */
@Module({
  imports: [TypeOrmModule.forFeature([OperationLog, AIOperationLog, Task])],
  controllers: [OperationLogController],
  providers: [OperationLogMigrationService, OperationLogService],
  exports: [TypeOrmModule, OperationLogMigrationService, OperationLogService]
})
export class OperationLogModule {}
