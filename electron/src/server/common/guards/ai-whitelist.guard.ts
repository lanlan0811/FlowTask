import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common'
import { AiConfigService } from '../../modules/ai-config/ai-config.service'

interface RequestWithHeaders {
  method: string
  url: string
  headers: Record<string, string | undefined>
  body?: Record<string, unknown>
}

@Injectable()
export class AIWhitelistGuard implements CanActivate {
  constructor(private readonly aiConfigService: AiConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<RequestWithHeaders>()
    const isAIRequest = request.headers['x-ai-request'] === 'true'

    // 非 AI 请求不受限制
    if (!isAIRequest) {
      return true
    }

    const { method, url } = request
    // 提取路径（去掉 query string）
    const path = url.split('?')[0]

    // 从配置服务获取当前规则（支持环境变量 / 配置文件 / 默认值）
    const blacklistRules = this.aiConfigService.getBlacklistRules()
    const whitelistRules = this.aiConfigService.getWhitelistRules()

    // 检查黑名单
    for (const rule of blacklistRules) {
      if (rule.method === method && rule.pathPattern.test(path)) {
        throw new ForbiddenException(`AI 请求不允许访问 ${method} ${path}`)
      }
    }

    // 检查白名单
    for (const rule of whitelistRules) {
      if (rule.method === method && rule.pathPattern.test(path)) {
        // PUT /api/tasks/:id 需要校验请求体字段（仅允许低风险字段）
        if (rule.hasFieldRestriction && !this.aiConfigService.validateUpdateFields(request)) {
          throw new ForbiddenException(`AI 请求不满足该接口的调用条件: ${method} ${path}`)
        }
        return true
      }
    }

    // AI 请求访问未在白名单中的接口，拒绝
    throw new ForbiddenException(`AI 请求不允许访问 ${method} ${path}`)
  }
}
