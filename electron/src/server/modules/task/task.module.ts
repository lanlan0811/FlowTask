import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { Task } from '../../entities/task.entity'
import { TaskDependency } from '../../entities/task-dependency.entity'
import { AcceptanceCriterion } from '../../entities/acceptance-criterion.entity'
import { Issue } from '../../entities/issue.entity'
import { IssueAcceptanceCriterion } from '../../entities/issue-acceptance-criterion.entity'
import { AcceptanceCriteriaModule } from '../acceptance-criteria/acceptance-criteria.module'
import { TaskService } from './task.service'
import { TaskController } from './task.controller'
import { OperationLogModule } from '../operation-log/operation-log.module'

@Module({
  imports: [
    TypeOrmModule.forFeature([Task, TaskDependency, AcceptanceCriterion, Issue, IssueAcceptanceCriterion]),
    AcceptanceCriteriaModule,
    OperationLogModule
  ],
  controllers: [TaskController],
  providers: [TaskService]
})
export class TaskModule {}
