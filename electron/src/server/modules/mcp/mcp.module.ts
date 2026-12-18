import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { McpConfig } from '../../entities/mcp-config.entity'
import { McpLog } from '../../entities/mcp-log.entity'
import { McpService } from './mcp.service'
import { McpController } from './mcp.controller'

@Module({
  imports: [TypeOrmModule.forFeature([McpConfig, McpLog])],
  controllers: [McpController],
  providers: [McpService],
  exports: [McpService]
})
export class McpModule {}
