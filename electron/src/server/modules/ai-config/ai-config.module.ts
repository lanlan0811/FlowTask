import { Global, Module } from '@nestjs/common'
import { AiConfigService } from './ai-config.service'
import { AiConfigController } from './ai-config.controller'
import { AIWhitelistGuard } from '../../common/guards/ai-whitelist.guard'

@Global()
@Module({
  controllers: [AiConfigController],
  providers: [AiConfigService, AIWhitelistGuard],
  exports: [AiConfigService, AIWhitelistGuard]
})
export class AiConfigModule {}
