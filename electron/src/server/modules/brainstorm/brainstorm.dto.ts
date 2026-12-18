import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min
} from 'class-validator'
import { Transform } from 'class-transformer'
import {
  type BrainstormMode,
  type BrainstormSource,
  type BrainstormStatus,
  type BrainstormNode,
  type BrainstormAIHistory,
  type BrainstormFinalScheme
} from '../../entities/brainstorm.entity'

export const BRAINSTORM_MODES: BrainstormMode[] = ['expand_refine', 'multi_compare', 'risk_complete']
export const BRAINSTORM_SOURCES: BrainstormSource[] = ['project', 'task', 'conversation', 'navigation']
export const BRAINSTORM_STATUSES: BrainstormStatus[] = ['draft', 'in_progress', 'completed', 'archived']

/**
 * 创建头脑风暴 DTO
 */
export class CreateBrainstormDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  title: string

  @IsOptional()
  @IsString()
  description?: string

  @IsOptional()
  @IsString()
  taskId?: string | null

  @IsOptional()
  @IsIn(BRAINSTORM_MODES)
  mode?: BrainstormMode

  @IsOptional()
  @IsString()
  content?: string

  @IsOptional()
  @IsIn(BRAINSTORM_SOURCES)
  source?: BrainstormSource

  @IsOptional()
  @IsString()
  conversationId?: string | null

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[]

  // 初始节点树（可选，通常仅含根节点）
  @IsOptional()
  @IsArray()
  nodeTree?: BrainstormNode[]

  // 父风暴 ID（基于历史方案衍生时传入）
  @IsOptional()
  @IsString()
  parentBrainstormId?: string | null
}

/**
 * 更新头脑风暴 DTO
 */
export class UpdateBrainstormDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  title?: string

  @IsOptional()
  @IsString()
  description?: string

  @IsOptional()
  @IsIn(BRAINSTORM_MODES)
  mode?: BrainstormMode

  @IsOptional()
  @IsIn(BRAINSTORM_STATUSES)
  status?: BrainstormStatus

  @IsOptional()
  @IsString()
  content?: string

  @IsOptional()
  @IsArray()
  nodeTree?: BrainstormNode[]

  @IsOptional()
  @IsArray()
  aiHistory?: BrainstormAIHistory[]

  @IsOptional()
  @IsObject()
  finalScheme?: BrainstormFinalScheme

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  mappedTaskIds?: string[]

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[]

  // 版本号（衍生新版本时递增）
  @IsOptional()
  @IsInt()
  @Min(1)
  version?: number
}

/**
 * 查询头脑风暴列表 DTO
 */
export class QueryBrainstormDto {
  @IsOptional()
  @IsString()
  taskId?: string

  @IsOptional()
  @IsString()
  conversationId?: string

  @IsOptional()
  @IsIn(BRAINSTORM_SOURCES)
  source?: BrainstormSource

  @IsOptional()
  @IsString()
  tag?: string

  // 是否仅返回最终方案已生成的（归档方案）
  @IsOptional()
  @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean()
  archivedOnly?: boolean
}

/**
 * 衍生新版本 DTO（基于已有方案创建新版本）
 */
export class ForkBrainstormDto {
  // 新版本标题
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  title?: string

  // 是否继承节点树
  @IsOptional()
  @IsBoolean()
  inheritNodeTree?: boolean
}

/** 更新节点树 */
export class UpdateNodeTreeDto {
  @IsArray()
  nodeTree: unknown[]
}

/** 追加上下文 AI 历史记录 */
export class AppendAIHistoryDto {
  @IsObject()
  history: unknown
}

/** 保存最终方案 */
export class SaveFinalSchemeDto {
  @IsObject()
  scheme: unknown
}

/** 更新映射任务 ID 列表 */
export class UpdateMappedTasksDto {
  @IsArray()
  @IsString({ each: true })
  taskIds: string[]
}
