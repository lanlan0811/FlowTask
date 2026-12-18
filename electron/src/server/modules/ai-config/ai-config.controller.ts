import {
  Controller,
  Get,
  Put,
  Body,
  BadRequestException
} from '@nestjs/common'
import { AiConfigService } from './ai-config.service'

/** 更新配置的请求体 */
interface UpdateWhitelistConfigDto {
  whitelist: string[]
  blacklist: string[]
  allowedUpdateFields?: string[]
}

@Controller('api/ai-whitelist-config')
export class AiConfigController {
  constructor(private readonly aiConfigService: AiConfigService) {}

  /** 查询当前白名单/黑名单配置 */
  @Get()
  async getConfig() {
    return this.aiConfigService.getConfig()
  }

  /** 修改白名单/黑名单配置（校验路由格式、写入配置文件、刷新内存） */
  @Put()
  async updateConfig(@Body() dto: UpdateWhitelistConfigDto) {
    // 基础校验：whitelist 和 blacklist 必须为字符串数组
    if (!dto || !Array.isArray(dto.whitelist) || !Array.isArray(dto.blacklist)) {
      throw new BadRequestException('whitelist 和 blacklist 必须为数组')
    }
    if (dto.whitelist.some((r) => typeof r !== 'string')) {
      throw new BadRequestException('whitelist 中存在非字符串项')
    }
    if (dto.blacklist.some((r) => typeof r !== 'string')) {
      throw new BadRequestException('blacklist 中存在非字符串项')
    }

    // 校验 allowedUpdateFields（如果提供）
    if (
      dto.allowedUpdateFields !== undefined &&
      (!Array.isArray(dto.allowedUpdateFields) ||
        dto.allowedUpdateFields.some((f) => typeof f !== 'string'))
    ) {
      throw new BadRequestException('allowedUpdateFields 必须为字符串数组')
    }

    // 调用服务更新配置（内部会校验路由格式、写入文件、刷新内存）
    try {
      const result = this.aiConfigService.updateConfig({
        whitelist: dto.whitelist,
        blacklist: dto.blacklist,
        allowedUpdateFields: dto.allowedUpdateFields
      })
      return {
        success: result.success,
        source: result.source,
        updatedAt: result.updatedAt
      }
    } catch (err) {
      throw new BadRequestException(`更新配置失败: ${(err as Error).message}`)
    }
  }
}
