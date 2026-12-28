import type {
  MobileActivityPage,
  MobileAttentionPage,
  MobileAuditItem,
  MobileAuditPage,
  MobileAuditQuery,
  MobileCognitiveCyclePage,
  MobileCognitiveSessionDetail,
  MobileCognitiveSessionPage,
  MobileCognitiveSessionsQuery,
  MobileCreateEvidenceRequest,
  MobileCreateIssueRequest,
  MobileCreateTaskRequest,
  MobileDashboardResponse,
  MobileDeliveryGateOverview,
  MobileDeliveryGateRunDetail,
  MobileDeliveryGateRunsQuery,
  MobileDeliveryGateRunsResponse,
  MobileEvidenceItem,
  MobileEvidencePage,
  MobileGitCommitListQuery,
  MobileGitCommitListResponse,
  MobileIssueDetail,
  MobileIssueListQuery,
  MobileIssuePage,
  MobilePageQuery,
  MobileTaskDetail,
  MobileTaskListQuery,
  MobileTaskPage,
  MobileTaskProgressRequest,
  MobileTaskSummary,
  MobileTaskTreeQuery,
  MobileTaskTreeResponse,
  MobileUpdateTaskRequest
} from '@flowtask/mobile-contracts'

/** Gateway 使用的可信设备身份，来自已认证设备上下文，绝不从请求体读取。 */
export interface MobileCoreActor {
  deviceId: string
  deviceName: string
}

export interface MobileCoreIdempotentResult<T> {
  result: T
  replayed: boolean
  statusCode: number
}

export class MobileCoreUnavailableError extends Error {
  constructor() {
    super('移动 Core 门面暂不可用')
    this.name = 'MobileCoreUnavailableError'
  }
}

export class MobileCoreTimeoutError extends Error {
  constructor() {
    super('移动 Core 调用超时')
    this.name = 'MobileCoreTimeoutError'
  }
}

/**
 * Gateway 与 Core 移动门面的最小边界；由主进程适配器实现（真实进程为异步 RPC）。
 * Gateway 目录内不导入 Core 数据库/Repository/RPC 私有实现，只依赖该白名单接口。
 */
export interface MobileCoreClient {
  createTask(
    actor: MobileCoreActor,
    input: MobileCreateTaskRequest,
    idempotencyKey: string
  ): Promise<MobileCoreIdempotentResult<MobileTaskSummary>>
  updateTask(
    actor: MobileCoreActor,
    taskId: string,
    input: MobileUpdateTaskRequest
  ): Promise<MobileTaskSummary>
  reportTaskProgress(
    actor: MobileCoreActor,
    taskId: string,
    input: MobileTaskProgressRequest,
    idempotencyKey: string
  ): Promise<MobileCoreIdempotentResult<MobileTaskSummary>>
  createIssue(
    actor: MobileCoreActor,
    input: MobileCreateIssueRequest,
    idempotencyKey: string
  ): Promise<MobileCoreIdempotentResult<MobileIssueDetail>>
  createEvidence(
    actor: MobileCoreActor,
    taskId: string,
    input: MobileCreateEvidenceRequest,
    idempotencyKey: string
  ): Promise<MobileCoreIdempotentResult<MobileEvidenceItem>>
  getDashboard(permissions: readonly string[]): Promise<MobileDashboardResponse>
  getAttention(permissions: readonly string[], query: MobilePageQuery): Promise<MobileAttentionPage>
  getActivities(permissions: readonly string[], query: MobilePageQuery): Promise<MobileActivityPage>
  listTasks(permissions: readonly string[], query: MobileTaskListQuery): Promise<MobileTaskPage>
  getTaskTree(permissions: readonly string[], query: MobileTaskTreeQuery): Promise<MobileTaskTreeResponse>
  getTaskDetail(permissions: readonly string[], taskId: string): Promise<MobileTaskDetail>
  listIssues(permissions: readonly string[], query: MobileIssueListQuery): Promise<MobileIssuePage>
  getIssueDetail(permissions: readonly string[], issueId: string): Promise<MobileIssueDetail>
  listEvidence(
    permissions: readonly string[],
    taskId: string,
    query: MobilePageQuery
  ): Promise<MobileEvidencePage>
  listGitCommits(
    permissions: readonly string[],
    taskId: string,
    query: MobileGitCommitListQuery
  ): Promise<MobileGitCommitListResponse>
  listCognitiveSessions(
    permissions: readonly string[],
    query: MobileCognitiveSessionsQuery
  ): Promise<MobileCognitiveSessionPage>
  getCognitiveSessionDetail(
    permissions: readonly string[],
    sessionId: string
  ): Promise<MobileCognitiveSessionDetail>
  listCognitiveCycles(
    permissions: readonly string[],
    sessionId: string,
    query: MobilePageQuery
  ): Promise<MobileCognitiveCyclePage>
  getTaskDeliveryGate(permissions: readonly string[], taskId: string): Promise<MobileDeliveryGateOverview>
  listDeliveryGateRuns(
    permissions: readonly string[],
    taskId: string,
    query: MobileDeliveryGateRunsQuery
  ): Promise<MobileDeliveryGateRunsResponse>
  getDeliveryGateRunDetail(
    permissions: readonly string[],
    runId: string
  ): Promise<MobileDeliveryGateRunDetail>
  listAudit(permissions: readonly string[], query: MobileAuditQuery): Promise<MobileAuditPage>
  getAuditDetail(permissions: readonly string[], auditId: string): Promise<MobileAuditItem>
}
