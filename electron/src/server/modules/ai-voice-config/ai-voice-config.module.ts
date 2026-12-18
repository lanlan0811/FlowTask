/**
 * AI 语音配置模块（B2.3 统一配置管理）
 *
 * 统一管理热词、音色、prompt 模板三大配置维度。
 *
 * 模块组成：
 * - ai-voice-config.service.ts: 配置服务（环境变量 > 配置文件 > 默认值）
 * - ai-voice-config.controller.ts: REST API（查询/更新/按维度查询）
 * - defaults.ts: 默认配置（与前端兜底保持一致）
 * - types.ts: 统一类型定义
 *
 * 使用 @Global() 装饰器，使 AiVoiceConfigService 可被 ASR/TTS Registry 等其他模块注入。
 */

import { Module, Global } from '@nestjs/common'
import { AiVoiceConfigService } from './ai-voice-config.service'
import { AiVoiceConfigController } from './ai-voice-config.controller'

@Global()
@Module({
  controllers: [AiVoiceConfigController],
  providers: [AiVoiceConfigService],
  exports: [AiVoiceConfigService]
})
export class AiVoiceConfigModule {}
