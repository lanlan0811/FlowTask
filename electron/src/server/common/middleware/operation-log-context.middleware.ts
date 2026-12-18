import { Injectable, NestMiddleware } from '@nestjs/common'
import { Request, Response, NextFunction } from 'express'
import { operationLogStorage } from '../../modules/operation-log/operation-log.context'

/**
 * 操作日志请求上下文中间件
 *
 * 全局中间件，在每个 HTTP 请求开始时从请求头提取操作来源（source）和操作人（operator），
 * 存入 AsyncLocalStorage，供 service 层调用 OperationLogService.logOperation() 时自动获取。
 *
 * 来源识别规则：
 * - x-ai-request: 'true' → source='ai'（兼容历史 AI 请求来源标识）
 * - x-mcp-source: 'true' → source='mcp'（MCP 工具调用，不带 AI 请求头）
 * - 都不存在 → source='user'（用户界面操作）
 *
 * operator 提取：
 * - 从 x-operator header 提取（若存在），否则为 null
 */
@Injectable()
export class OperationLogContextMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    const aiRequest = req.headers['x-ai-request']
    const mcpSource = req.headers['x-mcp-source']
    const operator = req.headers['x-operator']

    const source: 'mcp' | 'user' | 'ai' =
      aiRequest === 'true' ? 'ai' : mcpSource === 'true' ? 'mcp' : 'user'

    const operatorStr = typeof operator === 'string' ? operator : null

    operationLogStorage.run({ source, operator: operatorStr }, () => next())
  }
}
