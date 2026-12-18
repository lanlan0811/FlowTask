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
import { AILogModule } from '../ai-log/ai-log.module'
import { OperationLogModule } from '../operation-log/operation-log.module'
import { AIOperationLogInterceptor } from '../../common/interceptors/ai-operation-log.interceptor'

@Module({
  imports: [
    TypeOrmModule.forFeature([Task, TaskDependency, AcceptanceCriterion, Issue, IssueAcceptanceCriterion]),
    AILogModule,
    AcceptanceCriteriaModule,
    OperationLogModule
  ],
  controllers: [TaskController],
  providers: [TaskService, AIOperationLogInterceptor]
})
export class TaskModule {}
