import {
  type BrainstormMode,
  type BrainstormSource,
  type BrainstormStatus,
  type BrainstormNode,
  type BrainstormAIHistory,
  type BrainstormFinalScheme
} from '../../entities/brainstorm.entity'

/**
 * 创建头脑风暴 DTO
 */
export class CreateBrainstormDto {
  title: string
  description?: string
  taskId?: string | null
  mode?: BrainstormMode
  content?: string
  source?: BrainstormSource
  conversationId?: string | null
  tags?: string[]
  // 初始节点树（可选，通常仅含根节点）
  nodeTree?: BrainstormNode[]
  // 父风暴 ID（基于历史方案衍生时传入）
  parentBrainstormId?: string | null
}

/**
 * 更新头脑风暴 DTO
 */
export class UpdateBrainstormDto {
  title?: string
  description?: string
  mode?: BrainstormMode
  status?: BrainstormStatus
  content?: string
  nodeTree?: BrainstormNode[]
  aiHistory?: BrainstormAIHistory[]
  finalScheme?: BrainstormFinalScheme
  mappedTaskIds?: string[]
  tags?: string[]
  // 版本号（衍生新版本时递增）
  version?: number
}

/**
 * 查询头脑风暴列表 DTO
 */
export class QueryBrainstormDto {
  taskId?: string
  conversationId?: string
  source?: BrainstormSource
  tag?: string
  // 是否仅返回最终方案已生成的（归档方案）
  archivedOnly?: boolean
}

/**
 * 衍生新版本 DTO（基于已有方案创建新版本）
 */
export class ForkBrainstormDto {
  // 新版本标题
  title?: string
  // 是否继承节点树
  inheritNodeTree?: boolean
}
