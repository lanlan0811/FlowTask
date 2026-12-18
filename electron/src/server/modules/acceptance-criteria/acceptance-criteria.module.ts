import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AcceptanceCriterion } from '../../entities/acceptance-criterion.entity'
import { AcceptanceCriteriaService } from './acceptance-criteria.service'
import { AcceptanceCriteriaController } from './acceptance-criteria.controller'
import { AILogModule } from '../ai-log/ai-log.module'
import { OperationLogModule } from '../operation-log/operation-log.module'
import { AIOperationLogInterceptor } from '../../common/interceptors/ai-operation-log.interceptor'

@Module({
  imports: [TypeOrmModule.forFeature([AcceptanceCriterion]), AILogModule, OperationLogModule],
  controllers: [AcceptanceCriteriaController],
  providers: [AcceptanceCriteriaService, AIOperationLogInterceptor],
  exports: [AcceptanceCriteriaService]
})
export class AcceptanceCriteriaModule {}
