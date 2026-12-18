export type AcceptanceCriterionStatus = 'pending' | 'passed' | 'rejected'

/**
 * 验收标准状态枚举说明：
 * - pending:  待验收
 * - passed:   通过
 * - rejected: 未通过
 */

export class CreateAcceptanceCriterionDto {
  content: string
  status?: AcceptanceCriterionStatus
  order?: number
  notes?: string | null
  // 是否强制人工验收（可选，默认 false）。true 表示 AI 不可代验，必须用户人工验收
  requireManualReview?: boolean
}

export class UpdateAcceptanceCriterionDto {
  content?: string
  status?: AcceptanceCriterionStatus
  order?: number
  notes?: string | null
  // 是否强制人工验收（可选）。true 表示 AI 不可代验，必须用户人工验收
  requireManualReview?: boolean
}

/**
 * 批量保存验收标准 DTO（任务创建/更新时一并写入）
 * - 传入完整列表，后端按 order 顺序 upsert
 * - 未传入的已有记录将被删除（全量替换语义）
 */
export class BatchSaveAcceptanceCriteriaDto {
  items: CreateAcceptanceCriterionDto[]
}
