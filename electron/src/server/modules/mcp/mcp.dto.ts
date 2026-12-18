import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Min
} from 'class-validator'

export const MCP_TRANSPORTS = ['stdio', 'http', 'sse'] as const

/** 创建 MCP 配置 */
export class CreateMcpConfigDto {
  @IsString()
  @IsNotEmpty()
  name: string

  @IsOptional()
  @IsIn(MCP_TRANSPORTS)
  transport?: string

  @IsOptional()
  @IsString()
  host?: string

  @IsOptional()
  @IsString()
  publicHost?: string | null

  @IsOptional()
  @IsInt()
  port?: number | null

  @IsOptional()
  @IsBoolean()
  exposePort?: boolean

  @IsOptional()
  @IsBoolean()
  enabled?: boolean

  @IsOptional()
  @IsString()
  exposedTools?: string

  @IsOptional()
  @IsInt()
  @Min(1)
  rateLimit?: number

  @IsOptional()
  @IsBoolean()
  logEnabled?: boolean

  @IsOptional()
  @IsBoolean()
  useWhitelist?: boolean

  @IsOptional()
  @IsBoolean()
  lastRunning?: boolean

  @IsOptional()
  @IsInt()
  lastListenPort?: number | null

  @IsOptional()
  @IsString()
  description?: string | null
}

/** 更新 MCP 配置 */
export class UpdateMcpConfigDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string

  @IsOptional()
  @IsIn(MCP_TRANSPORTS)
  transport?: string

  @IsOptional()
  @IsString()
  host?: string

  @IsOptional()
  @IsString()
  publicHost?: string | null

  @IsOptional()
  @IsInt()
  port?: number | null

  @IsOptional()
  @IsBoolean()
  exposePort?: boolean

  @IsOptional()
  @IsBoolean()
  enabled?: boolean

  @IsOptional()
  @IsString()
  exposedTools?: string

  @IsOptional()
  @IsInt()
  @Min(1)
  rateLimit?: number

  @IsOptional()
  @IsBoolean()
  logEnabled?: boolean

  @IsOptional()
  @IsBoolean()
  useWhitelist?: boolean

  @IsOptional()
  @IsBoolean()
  lastRunning?: boolean

  @IsOptional()
  @IsInt()
  lastListenPort?: number | null

  @IsOptional()
  @IsString()
  description?: string | null
}

/** 写入 MCP 日志 */
export class CreateMcpLogDto {
  @IsString()
  @IsNotEmpty()
  configId: string

  @IsString()
  @IsNotEmpty()
  logType: string

  @IsString()
  @IsNotEmpty()
  level: string

  @IsString()
  message: string

  @IsOptional()
  @IsString()
  details?: string | null

  @IsOptional()
  @IsInt()
  duration?: number | null
}
