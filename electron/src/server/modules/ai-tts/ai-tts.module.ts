/**
 * AI TTS 模块
 *
 * 提供本地文本转语音合成能力，基于 Piper 神经网络 TTS 引擎。
 *
 * 模块组成：
 * - ai-tts.controller.ts: REST API（健康检查、音色列表）
 * - ai-tts.gateway.ts: WebSocket 网点（流式合成）
 * - ai-tts.service.ts: 核心业务编排
 * - adapters/piper.adapter.ts: Piper 适配器
 * - adapters/tts-adapter.registry.ts: 适配器注册表
 * - types.ts: 统一类型定义
 *
 * 与 ai-asr 模块设计对齐，保障 P2 阶段可拓展云端 TTS 服务商。
 */

import { Module, Global } from '@nestjs/common'
import { AiTtsController } from './ai-tts.controller'
import { AiTtsGateway } from './ai-tts.gateway'
import { AiTtsService } from './ai-tts.service'
import { TtsAdapterRegistry } from './adapters/tts-adapter.registry'

/**
 * TTS 模块（@Global）
 *
 * 使用 @Global() 装饰器与 ai-asr 模块对齐，使 TtsAdapterRegistry 可被其他模块注入
 * （如未来 B2 双路切换与容灾机制需要跨模块访问 TTS 适配器注册表）。
 *
 * 关键：AiTtsGateway 必须在 providers 中注册，否则 /tts-ws WebSocket 端点不会被实例化，
 * 前端 useStreamingTts composable 连接 /tts-ws 会失败，导致"没有语音播报"。
 */
@Global()
@Module({
  controllers: [AiTtsController],
  providers: [AiTtsService, TtsAdapterRegistry, AiTtsGateway],
  exports: [AiTtsService, TtsAdapterRegistry]
})
export class AiTtsModule {}
