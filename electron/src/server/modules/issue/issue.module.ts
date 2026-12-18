import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { Issue } from '../../entities/issue.entity'
import { Task } from '../../entities/task.entity'
import { IssueVerifyLog } from '../../entities/issue-verify-log.entity'
import { IssueService } from './issue.service'
import { IssueAcceptanceService } from './issue-acceptance.service'
import { IssueVerifyLogService } from './issue-verify-log.service'
import { IssueController } from './issue.controller'
import { OperationLogModule } from '../operation-log/operation-log.module'

@Module({
  imports: [TypeOrmModule.forFeature([Issue, Task, IssueVerifyLog]), OperationLogModule],
  controllers: [IssueController],
  providers: [IssueService, IssueAcceptanceService, IssueVerifyLogService],
  exports: [IssueService, IssueAcceptanceService, IssueVerifyLogService]
})
export class IssueModule {}
