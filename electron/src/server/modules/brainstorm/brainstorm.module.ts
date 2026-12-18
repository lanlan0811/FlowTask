import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { Brainstorm } from '../../entities/brainstorm.entity'
import { BrainstormService } from './brainstorm.service'
import { BrainstormController } from './brainstorm.controller'
import { AILogModule } from '../ai-log/ai-log.module'
import { AIOperationLogInterceptor } from '../../common/interceptors/ai-operation-log.interceptor'

@Module({
  imports: [TypeOrmModule.forFeature([Brainstorm]), AILogModule],
  controllers: [BrainstormController],
  providers: [BrainstormService, AIOperationLogInterceptor],
  exports: [BrainstormService]
})
export class BrainstormModule {}
