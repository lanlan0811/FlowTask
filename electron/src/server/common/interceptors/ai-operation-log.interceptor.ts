import { Injectable, NestInterceptor, ExecutionContext, CallHandler, Logger } from '@nestjs/common'
import { Observable } from 'rxjs'

interface RequestWithHeaders {
  method: string
  url: string
  headers: Record<string, string | undefined>
  body?: Record<string, unknown>
  params?: Record<string, string>
}

/**
 * AI 操作追踪拦截器（只读，不写入日志）
 *
 * 新旧日志系统边界说明（2026-06-29 重构）：
 * - 旧逻辑：拦截 x-ai-request: 'true' 请求，写入 ai_operation_logs 表（含 before/after 数据）
 * - 新逻辑：业务 Service 层通过 OperationLogService.logOperation 统一记录到 operation_logs 表
 *   覆盖所有来源（mcp/user/ai），通过 AsyncLocalStorage 自动捕获 source/operator 上下文
 * - 本拦截器保留用于 AI 请求追踪（Logger.debug），不再写入 ai_operation_logs 表，避免重复记录
 * - 覆盖范围扩展：同时识别 x-ai-request 和 x-mcp-source，便于追踪 AI 经 MCP 调用的请求
 *
 * 注意：业务数据的 before/after 快照、operationType 分类日志，均由各 Service 层调用
 * OperationLogService.logOperation 统一记录，本拦截器不再承担日志写入职责。
 */
@Injectable()
export class AIOperationLogInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AIOperationLogInterceptor.name)

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const request = context.switchToHttp().getRequest<RequestWithHeaders>()
    const isAIRequest =
      request.headers['x-ai-request'] === 'true' || request.headers['x-mcp-source'] === 'true'

    // 仅拦截 AI 请求
    if (!isAIRequest) {
      return next.handle()
    }

    // 仅输出调试日志，用于追踪 AI 请求；业务数据日志由 Service 层的 OperationLogService 统一记录
    this.logger.debug(`AI 请求追踪: ${request.method} ${request.url.split('?')[0]}`)

    return next.handle()
  }
}
