import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator'

/** 创建通知日志 */
export class CreateNotificationLogDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  type: string

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title: string

  @IsString()
  @MaxLength(2000)
  message: string

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  source: string

  @IsOptional()
  @IsInt()
  timestamp?: number

  @IsOptional()
  @IsBoolean()
  read?: boolean

  @IsOptional()
  @IsString()
  taskId?: string | null
}
