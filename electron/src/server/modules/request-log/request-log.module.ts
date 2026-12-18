import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { RequestLog } from '../../entities/request-log.entity'
import { RequestLogService } from './request-log.service'
import { RequestLogController } from './request-log.controller'

@Module({
  imports: [TypeOrmModule.forFeature([RequestLog])],
  controllers: [RequestLogController],
  providers: [RequestLogService],
  exports: [RequestLogService]
})
export class RequestLogModule {}
