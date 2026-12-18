import { IsBoolean, IsOptional, IsString, Matches } from 'class-validator'

/**
 * 更新通知设置（增量合并，所有字段可选）
 */
export class UpdateNotificationSettingsDto {
  @IsOptional()
  @IsBoolean()
  taskCreate?: boolean

  @IsOptional()
  @IsBoolean()
  taskUpdate?: boolean

  @IsOptional()
  @IsBoolean()
  taskVerify?: boolean

  @IsOptional()
  @IsBoolean()
  system?: boolean

  @IsOptional()
  @IsBoolean()
  silentEnabled?: boolean

  @IsOptional()
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'silentStart 必须为 HH:MM 格式' })
  silentStart?: string

  @IsOptional()
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'silentEnd 必须为 HH:MM 格式' })
  silentEnd?: string
}
