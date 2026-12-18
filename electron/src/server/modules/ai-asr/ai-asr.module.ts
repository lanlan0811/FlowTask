/**
 * ASR 模块定义
 *
 * 提供本地语音识别能力，对接 FunASR runtime WebSocket 服务。
 *
 * 模块组成：
 * - AsrAdapterRegistry: 适配器注册表（@Global，可被其他模块注入）
 * - AiAsrService: 核心业务编排层（会话管理、音频转发）
 * - AiAsrGateway: WebSocket 网关（前端音频流接入）
 * - AiAsrController: REST 控制器（会话/配置/健康检查）
 *
 * P2 阶段拓展云端适配器时，仅需在 AsrAdapterRegistry 注册新适配器，
 * 无需修改 Gateway / Controller / Service 代码。
 */

import { Module, Global } from '@nestjs/common'
import { AiAsrController } from './ai-asr.controller'
import { AiAsrGateway } from './ai-asr.gateway'
import { AiAsrService } from './ai-asr.service'
import { AsrAdapterRegistry } from './adapters/asr-adapter.registry'

@Global()
@Module({
  controllers: [AiAsrController],
  providers: [AsrAdapterRegistry, AiAsrService, AiAsrGateway],
  exports: [AsrAdapterRegistry, AiAsrService]
})
export class AiAsrModule {}
