import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { Brainstorm } from '../../entities/brainstorm.entity'
import { BrainstormService } from './brainstorm.service'
import { BrainstormController } from './brainstorm.controller'

@Module({
  imports: [TypeOrmModule.forFeature([Brainstorm])],
  controllers: [BrainstormController],
  providers: [BrainstormService],
  exports: [BrainstormService]
})
export class BrainstormModule {}
