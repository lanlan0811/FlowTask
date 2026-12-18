import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested
} from 'class-validator'
import { Type } from 'class-transformer'

export type AcceptanceCriterionStatus = 'pending' | 'passed' | 'rejected'

export const ACCEPTANCE_CRITERION_STATUS_VALUES: AcceptanceCriterionStatus[] = [
  'pending',
  'passed',
  'rejected'
]

/**
 * 验收标准状态枚举说明：
 * - pending:  待验收
 * - passed:   通过
 * - rejected: 未通过
 */

export class CreateAcceptanceCriterionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  content: string

  @IsOptional()
  @IsIn(ACCEPTANCE_CRITERION_STATUS_VALUES)
  status?: AcceptanceCriterionStatus

  @IsOptional()
  @IsInt()
  @Min(0)
  order?: number

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null

  // 是否强制人工验收（可选，默认 false）。true 表示 AI 不可代验，必须用户人工验收
  @IsOptional()
  @IsBoolean()
  requireManualReview?: boolean
}

export class UpdateAcceptanceCriterionDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  content?: string

  @IsOptional()
  @IsIn(ACCEPTANCE_CRITERION_STATUS_VALUES)
  status?: AcceptanceCriterionStatus

  @IsOptional()
  @IsInt()
  @Min(0)
  order?: number

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null

  // 是否强制人工验收（可选）。true 表示 AI 不可代验，必须用户人工验收
  @IsOptional()
  @IsBoolean()
  requireManualReview?: boolean
}

/**
 * 批量保存验收标准 DTO（任务创建/更新时一并写入）
 * - 传入完整列表，后端按 order 顺序 upsert
 * - 未传入的已有记录将被删除（全量替换语义）
 */
export class BatchSaveAcceptanceCriteriaDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateAcceptanceCriterionDto)
  items: CreateAcceptanceCriterionDto[]
}
