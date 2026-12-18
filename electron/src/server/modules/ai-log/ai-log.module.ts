import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AIOperationLog } from '../../entities/ai-operation-log.entity'
import { AISnapshot } from '../../entities/ai-snapshot.entity'
import { Task } from '../../entities/task.entity'
import { AIOperationLogService } from './ai-log.service'
import { AILogController, AISnapshotController } from './ai-log.controller'

@Module({
  imports: [TypeOrmModule.forFeature([AIOperationLog, AISnapshot, Task])],
  controllers: [AILogController, AISnapshotController],
  providers: [AIOperationLogService],
  exports: [AIOperationLogService]
})
export class AILogModule {}
