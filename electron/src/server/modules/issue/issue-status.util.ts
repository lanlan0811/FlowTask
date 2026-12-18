/**
 * Issue 验收状态判定纯函数
 */

export interface IssueAcceptanceLike {
  accepted: boolean
  status: string
}

/** 单条 Issue 是否已通过验收：accepted=true 且状态为 verified 或 completed */
export function isIssueAccepted(issue: IssueAcceptanceLike): boolean {
  return (
    issue.accepted === true &&
    (issue.status === 'verified' || issue.status === 'completed')
  )
}

/** 任务下所有 Issue 是否均已通过验收；无 Issue 时返回 false（不触发重新验收） */
export function areAllIssuesAccepted(issues: IssueAcceptanceLike[]): boolean {
  if (issues.length === 0) return false
  return issues.every(isIssueAccepted)
}
