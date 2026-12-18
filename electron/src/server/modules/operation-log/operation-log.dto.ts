import { IsBoolean, IsOptional, IsString } from 'class-validator'

/** 操作日志回滚请求体 */
export class RollbackDto {
  /** 是否已确认回滚核心字段（title/parentId/acceptanceCriteria/executionOrder） */
  @IsOptional()
  @IsBoolean()
  requireConfirm?: boolean

  /** 操作人（可选，默认从请求上下文获取） */
  @IsOptional()
  @IsString()
  operator?: string | null
}
