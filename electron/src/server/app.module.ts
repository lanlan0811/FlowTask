import { Module, MiddlewareConsumer, NestModule } from '@nestjs/common'
import { APP_GUARD } from '@nestjs/core'
import { TypeOrmModule } from '@nestjs/typeorm'
import { getSqliteConfig } from './database/sqlite.config'
import { TaskModule } from './modules/task/task.module'
import { IssueModule } from './modules/issue/issue.module'
import { AcceptanceCriteriaModule } from './modules/acceptance-criteria/acceptance-criteria.module'
import { OperationLogModule } from './modules/operation-log/operation-log.module'
import { McpModule } from './modules/mcp/mcp.module'
import { BrainstormModule } from './modules/brainstorm/brainstorm.module'
import { SettingsModule } from './modules/settings/settings.module'
import { NotificationLogModule } from './modules/notification-log/notification-log.module'
import { OperationLogContextMiddleware } from './common/middleware/operation-log-context.middleware'
import { ApiAuthGuard } from './common/guards/api-auth.guard'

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
    OperationLogModule,
    McpModule,
    BrainstormModule,
    SettingsModule,
    NotificationLogModule
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ApiAuthGuard
    }
  ]
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // 操作日志上下文中间件：从 HTTP header 提取 source/operator 注入 AsyncLocalStorage
    consumer.apply(OperationLogContextMiddleware).forRoutes('api/{*path}')
  }
}
