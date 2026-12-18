import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AcceptanceCriterion } from '../../entities/acceptance-criterion.entity'
import { AcceptanceCriteriaService } from './acceptance-criteria.service'
import { AcceptanceCriteriaController } from './acceptance-criteria.controller'
import { OperationLogModule } from '../operation-log/operation-log.module'

@Module({
  imports: [TypeOrmModule.forFeature([AcceptanceCriterion]), OperationLogModule],
  controllers: [AcceptanceCriteriaController],
  providers: [AcceptanceCriteriaService],
  exports: [AcceptanceCriteriaService]
})
export class AcceptanceCriteriaModule {}
