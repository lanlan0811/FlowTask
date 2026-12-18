import { Injectable, NestMiddleware } from '@nestjs/common'
import { Request, Response, NextFunction } from 'express'
import { AIRateLimitConfigService } from '../../modules/ai-config/ai-rate-limit-config.service'

interface RateLimitEntry {
  count: number
  resetTime: number
}

@Injectable()
export class AIRateLimitMiddleware implements NestMiddleware {
  private rateLimitMap = new Map<string, RateLimitEntry>()
  // 使用单例配置服务，避免依赖 AppModule 的 DI 注册（防止与其他子代理创建的模块冲突）
  private configService = AIRateLimitConfigService.getInstance()

  use(req: Request, res: Response, next: NextFunction): void {
    const isAIRequest = req.headers['x-ai-request'] === 'true'

    // 仅对 AI 请求生效
    if (!isAIRequest) {
      next()
      return
    }

    const path = req.url.split('?')[0]
    const key = `${req.method}:${path}`
    const now = Date.now()

    // 从配置服务读取可配置的阈值（环境变量 > 配置文件 > 默认值）
    const limit = this.configService.getLimit()
    const windowMs = this.configService.getWindowMs()

    const entry = this.rateLimitMap.get(key)

    if (!entry || now >= entry.resetTime) {
      // 新窗口
      this.rateLimitMap.set(key, {
        count: 1,
        resetTime: now + windowMs
      })
      next()
      return
    }

    if (entry.count >= limit) {
      res.status(429).json({
        statusCode: 429,
        message: 'AI 请求过于频繁，请稍后再试',
        error: 'Too Many Requests'
      })
      return
    }

    entry.count++
    next()
  }
}
