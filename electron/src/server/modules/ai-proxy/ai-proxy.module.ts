import { Module } from '@nestjs/common'
import { AIProxyController } from './ai-proxy.controller'
import { AiProviderConfigController } from './ai-provider-config.controller'
import { AiAdapterService } from './ai-adapter.service'
import { AiProviderConfigService } from './ai-provider-config.service'

@Module({
  controllers: [AIProxyController, AiProviderConfigController],
  providers: [AiAdapterService, AiProviderConfigService],
  exports: [AiAdapterService, AiProviderConfigService]
})
export class AIProxyModule {}
