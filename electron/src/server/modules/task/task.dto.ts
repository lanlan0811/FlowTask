import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested
} from 'class-validator'
import { Type, Transform } from 'class-transformer'

/** 与 UI 保持一致的任务优先级取值（含 UI 使用的 urgent） */
export const TASK_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const
/** 任务状态取值 */
export const TASK_STATUSES = ['pending', 'in_progress', 'completed', 'cancelled'] as const
/** 验收标准状态取值 */
export const ACCEPTANCE_CRITERION_STATUSES = ['pending', 'passed', 'rejected'] as const
/** 验收模式取值 */
export const ACCEPTANCE_MODES = ['ai_self', 'user_spot', 'user_manual'] as const

const toNullableDate = ({ value }: { value: unknown }): unknown => (value === '' ? null : value)

export class AcceptanceCriterionInputDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  content: string

  @IsOptional()
  @IsIn(ACCEPTANCE_CRITERION_STATUSES)
  status?: 'pending' | 'passed' | 'rejected'

  @IsOptional()
  @IsInt()
  @Min(0)
  order?: number

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null

  @IsOptional()
  @IsBoolean()
  requireManualReview?: boolean
}

/** 创建任务请求体 */
export class CreateTaskDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  title: string

  @IsOptional()
  @IsString()
  @MaxLength(20000)
  description?: string | null

  @IsOptional()
  @IsString()
  parentId?: string | null

  @IsOptional()
  @IsIn(TASK_PRIORITIES)
  priority?: string

  @IsOptional()
  @IsIn(TASK_STATUSES)
  status?: string

  @IsOptional()
  @Transform(toNullableDate)
  @IsString()
  startTime?: string | null

  @IsOptional()
  @Transform(toNullableDate)
  @IsString()
  endTime?: string | null

  @IsOptional()
  @Transform(toNullableDate)
  @IsString()
  actualStartTime?: string | null

  @IsOptional()
  @Transform(toNullableDate)
  @IsString()
  actualEndTime?: string | null

  @IsOptional()
  @IsInt()
  @Min(0)
  duration?: number | null

  @IsOptional()
  @IsInt()
  @Min(0)
  order?: number

  /** executionOrder：支持 JSON 字符串或字符串数组，由服务层规范化并校验子任务 ID */
  @IsOptional()
  executionOrder?: string | string[] | null

  @IsOptional()
  @IsBoolean()
  blockDeep?: boolean

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  progress?: number

  /** tags：支持 JSON 字符串、字符串数组或 null，由服务层规范化 */
  @IsOptional()
  @Transform(({ value }) => (Array.isArray(value) ? JSON.stringify(value) : value))
  @IsString()
  tags?: string | null

  @IsOptional()
  @IsString()
  projectId?: string | null

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AcceptanceCriterionInputDto)
  acceptanceCriteria?: AcceptanceCriterionInputDto[]
}

/** 更新任务请求体（所有字段可选，由服务层做字段白名单与业务校验） */
export class UpdateTaskDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  title?: string

  @IsOptional()
  @IsString()
  @MaxLength(20000)
  description?: string | null

  @IsOptional()
  @IsString()
  parentId?: string | null

  @IsOptional()
  @IsIn(TASK_PRIORITIES)
  priority?: string

  @IsOptional()
  @IsIn(TASK_STATUSES)
  status?: string

  @IsOptional()
  @Transform(toNullableDate)
  @IsString()
  startTime?: string | null

  @IsOptional()
  @Transform(toNullableDate)
  @IsString()
  endTime?: string | null

  @IsOptional()
  @Transform(toNullableDate)
  @IsString()
  actualStartTime?: string | null

  @IsOptional()
  @Transform(toNullableDate)
  @IsString()
  actualEndTime?: string | null

  @IsOptional()
  @IsInt()
  @Min(0)
  duration?: number | null

  @IsOptional()
  @IsInt()
  @Min(0)
  order?: number

  @IsOptional()
  executionOrder?: string | string[] | null

  @IsOptional()
  @IsBoolean()
  blockDeep?: boolean

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  progress?: number

  @IsOptional()
  @Transform(({ value }) => (Array.isArray(value) ? JSON.stringify(value) : value))
  @IsString()
  tags?: string | null

  @IsOptional()
  @IsString()
  projectId?: string | null

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AcceptanceCriterionInputDto)
  acceptanceCriteria?: AcceptanceCriterionInputDto[]
}

/** 任务列表查询参数 */
export class QueryTasksDto {
  @IsOptional()
  @IsString()
  parentId?: string

  @IsOptional()
  @IsIn(TASK_STATUSES)
  status?: string

  @IsOptional()
  @IsIn(TASK_PRIORITIES)
  priority?: string

  @IsOptional()
  @IsString()
  keyword?: string

  @IsOptional()
  @IsString()
  tag?: string

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pageSize?: number
}

export class BatchPriorityDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  taskIds: string[]

  @IsIn(TASK_PRIORITIES)
  priority: string
}

export class BatchStatusDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  taskIds: string[]

  @IsIn(TASK_STATUSES)
  status: string
}

export class BatchDeleteDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  taskIds: string[]

  @IsBoolean()
  confirm: boolean
}

export class BatchTagsDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  taskIds: string[]

  @IsArray()
  @IsString({ each: true })
  tags: string[]

  @IsIn(['replace', 'add', 'remove'])
  mode: 'replace' | 'add' | 'remove'
}

export class BatchMoveDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  taskIds: string[]

  @IsOptional()
  @IsString()
  parentId: string | null
}

export class UpdateProgressDto {
  @IsInt()
  @Min(0)
  @Max(100)
  progress: number
}

export class UpdateExecutionFlowDto {
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  executionOrder?: string[] | null

  @IsOptional()
  @IsBoolean()
  blockDeep?: boolean
}

export class CreateDependencyDto {
  @IsString()
  @IsNotEmpty()
  dependsOnTaskId: string
}

export class CriteriaCheckResultItemDto {
  @IsString()
  @IsNotEmpty()
  criterionId: string

  @IsIn(['passed', 'rejected', 'pending'])
  actualStatus: 'passed' | 'rejected' | 'pending'

  @IsOptional()
  @IsString()
  evidence?: string
}

export class SubmitAcceptanceDto {
  @IsBoolean()
  passed: boolean

  @IsOptional()
  @IsString()
  notes?: string

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CriteriaCheckResultItemDto)
  criteriaCheckResult?: CriteriaCheckResultItemDto[]

  @IsOptional()
  @IsIn(ACCEPTANCE_MODES)
  acceptanceMode?: 'ai_self' | 'user_spot' | 'user_manual'
}
