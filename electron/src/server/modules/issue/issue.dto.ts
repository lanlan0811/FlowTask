import {
  ArrayMinSize,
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
import { Type, Transform } from 'class-transformer'
import {
  IssueAcceptanceMode,
  IssueSeverity,
  IssueStatus
} from '../../entities/issue.entity'

export const ISSUE_SEVERITIES: IssueSeverity[] = ['fatal', 'serious', 'normal', 'suggestion']
export const ISSUE_STATUSES: IssueStatus[] = ['pending', 'fixing', 'verified', 'completed']
export const ISSUE_ACCEPTANCE_MODES: IssueAcceptanceMode[] = ['ai_self', 'user_spot', 'user_manual']

/**
 * 归一化 acceptanceCriteria 入参：
 * - 新旧客户端兼容：非空字符串视为单条验收标准内容（如编辑器手动输入）
 * - 数组形式原样透传给后续嵌套校验
 */
const normalizeAcceptanceCriteria = ({ value }: { value: unknown }): unknown => {
  if (typeof value === 'string') {
    const content = value.trim()
    if (content.length > 0) {
      return [Object.assign(new IssueAcceptanceCriterionDto(), { content })]
    }
    return []
  }
  return value
}

/** 验收标准数组项结构 */
export class IssueAcceptanceCriterionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  content: string

  @IsOptional()
  @IsIn(['pending', 'passed', 'failed'])
  status?: 'pending' | 'passed' | 'failed'

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string
}

/** 创建问题 DTO */
export class CreateIssueDto {
  @IsString()
  @IsNotEmpty()
  taskId: string

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  title: string

  @IsOptional()
  @IsString()
  @MaxLength(20000)
  description?: string

  @IsOptional()
  @IsIn(ISSUE_SEVERITIES)
  severity?: IssueSeverity

  // 支持数组结构；兼容旧字符串入参自动归一化为单条验收标准
  @Transform(normalizeAcceptanceCriteria)
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => IssueAcceptanceCriterionDto)
  acceptanceCriteria: IssueAcceptanceCriterionDto[]

  @IsOptional()
  @IsIn(ISSUE_ACCEPTANCE_MODES)
  acceptanceMode?: IssueAcceptanceMode

  @IsOptional()
  @IsInt()
  @Min(0)
  order?: number
}

/** 更新问题 DTO */
export class UpdateIssueDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  title?: string

  @IsOptional()
  @IsString()
  @MaxLength(20000)
  description?: string

  @IsOptional()
  @IsIn(ISSUE_SEVERITIES)
  severity?: IssueSeverity

  // 全量替换语义；兼容旧字符串入参
  @IsOptional()
  @Transform(normalizeAcceptanceCriteria)
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => IssueAcceptanceCriterionDto)
  acceptanceCriteria?: IssueAcceptanceCriterionDto[]

  @IsOptional()
  @IsInt()
  @Min(0)
  order?: number
}

/** 状态流转 DTO */
export class UpdateIssueStatusDto {
  @IsIn(ISSUE_STATUSES)
  status: IssueStatus

  @IsOptional()
  @IsString()
  notes?: string
}

/** 验收判定 DTO */
export class VerifyIssueDto {
  @IsBoolean()
  passed: boolean

  @IsOptional()
  @IsString()
  notes?: string

  @IsOptional()
  @IsIn(ISSUE_ACCEPTANCE_MODES)
  mode?: IssueAcceptanceMode

  @IsOptional()
  @IsString()
  contextAppend?: string
}

/** 列表查询 DTO */
export class QueryIssueDto {
  @IsOptional()
  @IsString()
  taskId?: string

  @IsOptional()
  @IsString()
  mainTaskId?: string

  @IsOptional()
  @IsIn(ISSUE_STATUSES)
  status?: IssueStatus

  @IsOptional()
  @IsIn(ISSUE_SEVERITIES)
  severity?: IssueSeverity

  @IsOptional()
  @IsIn(['severity', 'status', 'createdAt'])
  sortBy?: 'severity' | 'status' | 'createdAt'

  @IsOptional()
  @IsIn(['ASC', 'DESC'])
  order?: 'ASC' | 'DESC'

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

/** 追加问题上下文 */
export class AppendContextDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  content: string

  @IsOptional()
  @IsString()
  source?: string
}

/** AI 自验 */
export class SelfCheckDto {
  @IsBoolean()
  passed: boolean

  @IsOptional()
  @IsString()
  notes?: string

  @IsOptional()
  @IsString()
  contextAppend?: string
}

/** 用户抽查 */
export class SpotCheckDto {
  @IsBoolean()
  passed: boolean

  @IsString()
  @IsNotEmpty()
  verifier: string

  @IsOptional()
  @IsString()
  notes?: string
}

/** 核心问题人工验收 */
export class ManualVerifyDto {
  @IsBoolean()
  passed: boolean

  @IsString()
  @IsNotEmpty()
  verifier: string

  @IsOptional()
  @IsString()
  notes?: string
}

/** 混合验收人工复核级别配置 */
export class UpdateVerifyConfigDto {
  @IsArray()
  @IsString({ each: true })
  manualVerifySeverities: string[]
}
