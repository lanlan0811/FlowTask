import { IssueSeverity, IssueStatus, IssueAcceptanceMode } from '../../entities/issue.entity'

/**
 * 验收标准数组项结构
 */
export interface IssueAcceptanceCriterionItem {
  content: string
  status?: 'pending' | 'passed' | 'failed'
  notes?: string
}

/**
 * 创建问题 DTO
 */
export class CreateIssueDto {
  taskId: string
  title: string
  description: string
  severity: IssueSeverity
  // 改为数组结构，与 create_task/update_task 的 acceptanceCriteria 数组类型统一
  acceptanceCriteria: IssueAcceptanceCriterionItem[]
  acceptanceMode?: IssueAcceptanceMode
  order?: number
}

/**
 * 更新问题 DTO
 */
export class UpdateIssueDto {
  title?: string
  description?: string
  severity?: IssueSeverity
  // 改为数组结构（全量替换语义）
  acceptanceCriteria?: IssueAcceptanceCriterionItem[]
  order?: number
}

/**
 * 状态流转 DTO
 */
export class UpdateIssueStatusDto {
  status: IssueStatus
  notes?: string
}

/**
 * 验收判定 DTO
 */
export class VerifyIssueDto {
  /** 是否通过验收 */
  passed: boolean
  /** 验收说明 */
  notes?: string
  /** 验收模式：ai_self（AI 自验）/ user_spot（用户抽查）/ user_manual（人工验收） */
  mode?: IssueAcceptanceMode
  /** 修复失败时补充的上下文信息（passed=false 时使用） */
  contextAppend?: string
}

/**
 * 列表查询 DTO
 */
export class QueryIssueDto {
  /** 按关联任务过滤 */
  taskId?: string
  /** 按主任务过滤（筛选属于该主任务及其所有子任务的问题） */
  mainTaskId?: string
  /** 按状态筛选 */
  status?: IssueStatus
  /** 按严重级别筛选 */
  severity?: IssueSeverity
  /** 排序字段：severity（默认）/ status / createdAt */
  sortBy?: 'severity' | 'status' | 'createdAt'
  /** 排序方向 */
  order?: 'ASC' | 'DESC'
  /** 页码（从 1 开始） */
  page?: number
  /** 每页数量 */
  pageSize?: number
}
