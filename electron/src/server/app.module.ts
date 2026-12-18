import { Module, MiddlewareConsumer, NestModule } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { getSqliteConfig } from './database/sqlite.config'
import { TaskModule } from './modules/task/task.module'
import { IssueModule } from './modules/issue/issue.module'
import { AcceptanceCriteriaModule } from './modules/acceptance-criteria/acceptance-criteria.module'
import { AILogModule } from './modules/ai-log/ai-log.module'
import { OperationLogModule } from './modules/operation-log/operation-log.module'
import { AIProxyModule } from './modules/ai-proxy/ai-proxy.module'
import { AiAsrModule } from './modules/ai-asr/ai-asr.module'
import { AiTtsModule } from './modules/ai-tts/ai-tts.module'
import { FileUploadModule } from './modules/file-upload/file-upload.module'
import { McpModule } from './modules/mcp/mcp.module'
import { AiConfigModule } from './modules/ai-config/ai-config.module'
import { AiVoiceConfigModule } from './modules/ai-voice-config/ai-voice-config.module'
import { BrainstormModule } from './modules/brainstorm/brainstorm.module'
import { SettingsModule } from './modules/settings/settings.module'
import { NotificationLogModule } from './modules/notification-log/notification-log.module'
import { RequestLogModule } from './modules/request-log/request-log.module'
import { AIRateLimitMiddleware } from './common/middleware/ai-rate-limit.middleware'
import { OperationLogContextMiddleware } from './common/middleware/operation-log-context.middleware'

/**
 * Electron 内嵌后端根模块
 *
 * 仅使用本地 SQLite 数据源；业务模块通过注入 DataSource 访问数据库。
 */
@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      useFactory: () => getSqliteConfig()
    }),
    TaskModule,
    IssueModule,
    AcceptanceCriteriaModule,
    AILogModule,
    OperationLogModule,
    AIProxyModule,
    AiAsrModule,
    AiTtsModule,
    FileUploadModule,
    McpModule,
    AiConfigModule,
    AiVoiceConfigModule,
    BrainstormModule,
    SettingsModule,
    NotificationLogModule,
    RequestLogModule
  ]
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(AIRateLimitMiddleware).forRoutes('api/{*path}')
    // 操作日志上下文中间件：从 HTTP header 提取 source/operator 注入 AsyncLocalStorage
    consumer.apply(OperationLogContextMiddleware).forRoutes('api/{*path}')
  }
}
