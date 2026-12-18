import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common'
import { Request } from 'express'
import { getApiToken, isValidApiToken } from '../../api-token'

export const FLOWTASK_TOKEN_HEADER = 'x-flowtask-token'

/**
 * 本地 API 访问令牌守卫
 *
 * 所有 NestJS 控制器（均为本地内嵌服务的 /api 接口）默认需要携带
 * x-flowtask-token 请求头，令牌由 server/api-token.ts 管理。
 */
@Injectable()
export class ApiAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>()

    // CORS 预检由中间件处理，不进入鉴权
    if (request.method === 'OPTIONS') {
      return true
    }

    const headerValue = request.headers[FLOWTASK_TOKEN_HEADER]
    const provided = Array.isArray(headerValue) ? headerValue[0] : headerValue

    if (!isValidApiToken(provided, getApiToken())) {
      throw new UnauthorizedException('缺少或无效的访问令牌（x-flowtask-token）')
    }

    return true
  }
}
